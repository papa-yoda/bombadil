from __future__ import annotations

import hashlib
import io
import json
import re
import secrets
import sqlite3
import time
from dataclasses import asdict
from pathlib import Path
from urllib.parse import urlsplit
from zipfile import ZIP_DEFLATED, ZipFile

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from pydantic import BaseModel, Field

from app.database import get_db
from app.routers.ebook_storage import stream_ebook
from app.routers.integrations import require_same_origin
from app.services import calibre_service, calibre_sync, obsidian
from app.services.ebook_storage import ebook_path, storage_backend, stored_ebook
from app.services.integrations import integration_operation
from app.services.koreader import ProgressAutomation, digest, settings
from app.services.koreader_documents import match_documents
from app.services.koreader_highlights import delete_highlight, store_highlight

PLUGIN_VERSION = "0.4.1"
PLUGIN_DIRECTORY = Path(__file__).resolve().parents[1] / "koreader_plugin"
PAIRING_SECONDS = 600
router = APIRouter(prefix="/api/koreader", tags=["KOReader plugin"])
admin = APIRouter(
    prefix="/api/koreader/settings", tags=["KOReader settings"],
    dependencies=[Depends(require_same_origin)],
)


class SettingsUpdate(BaseModel):
    progress_sync: bool
    ebook_delivery: bool
    auto_send: bool
    highlight_uploads: bool
    auto_device_ids: list[int] = Field(max_length=100)
    delivery_device_ids: list[int] | None = Field(None, max_length=100)
    highlight_device_ids: list[int] | None = Field(None, max_length=100)
    automation: ProgressAutomation | None = None


class PairingCode(BaseModel):
    code: str = Field(min_length=1, max_length=40)

    def code_digest(self) -> str:
        return digest(self.code.strip().replace("-", "").upper())


class PairDevice(PairingCode):
    name: str = Field(min_length=1, max_length=80)


class PairingRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class SendDevice(BaseModel):
    device_id: int


class AnnotationIdentity(BaseModel):
    pos0: str | int | dict[str, int | float]
    pos1: str | int | dict[str, int | float] | None = None
    datetime: str | None = Field(default=None, max_length=100)


class Annotation(AnnotationIdentity):
    text: str = Field(min_length=1, max_length=30000)
    note: str | None = Field(default=None, max_length=30000)
    chapter: str | None = Field(default=None, max_length=1000)
    pageno: int | None = None


class HighlightUpload(BaseModel):
    document: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")
    ebook_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")
    filename: str | None = Field(default=None, max_length=500)
    annotations: list[Annotation] = Field(default_factory=list, max_length=50)
    removed: list[AnnotationIdentity] = Field(default_factory=list, max_length=50)


def _settings_response(conn: sqlite3.Connection) -> dict:
    return {
        **asdict(settings(conn)),
        "devices": [
            {"id": row["id"], "name": row["name"], "last_seen": row["last_seen"],
             "auto_receive": bool(row["auto_receive"]), "ebook_delivery": bool(row["ebook_delivery"]),
             "highlight_uploads": bool(row["highlight_uploads"])}
            for row in conn.execute("""SELECT id, name, last_seen, auto_receive, ebook_delivery, highlight_uploads
                                       FROM koreader_devices ORDER BY name, id""")
        ],
        "plugin_version": PLUGIN_VERSION,
    }


@admin.get("")
def get_settings(conn: sqlite3.Connection = Depends(get_db)):
    return _settings_response(conn)


@admin.put("")
@integration_operation
def save_settings(data: SettingsUpdate, conn: sqlite3.Connection = Depends(get_db)):
    conn.execute("BEGIN IMMEDIATE")
    known_devices = {row["id"] for row in conn.execute("SELECT id FROM koreader_devices")}
    delivery_ids = (known_devices if data.ebook_delivery else set()) if data.delivery_device_ids is None else set(data.delivery_device_ids)
    highlight_ids = (known_devices if data.highlight_uploads else set()) if data.highlight_device_ids is None else set(data.highlight_device_ids)
    auto_ids = set(data.auto_device_ids)
    if not (auto_ids | delivery_ids | highlight_ids).issubset(known_devices):
        raise HTTPException(409, "A selected reader was disconnected. Refresh the device list.")
    if (data.ebook_delivery and not delivery_ids) or (data.highlight_uploads and not highlight_ids):
        raise HTTPException(422, "Pair a reader and select it before enabling ebook delivery or highlights.")
    if data.auto_send and (not auto_ids or not auto_ids.issubset(delivery_ids)):
        raise HTTPException(422, "Choose delivery-enabled readers for automatic delivery.")
    if not data.auto_send:
        auto_ids.clear()
    automation = data.automation if data.automation is not None else settings(conn).automation
    conn.execute(
        """INSERT INTO koreader_settings (
               id, progress_sync, ebook_delivery, auto_send, highlight_uploads, auto_link,
               show_untracked, auto_start, auto_finish, activity_window_minutes, completion_review_percent
           ) VALUES (
               1, :progress_sync, :ebook_delivery, :auto_send, :highlight_uploads, :auto_link,
               :show_untracked, :auto_start, :auto_finish, :activity_window_minutes, :completion_review_percent
           ) ON CONFLICT(id) DO UPDATE SET progress_sync=excluded.progress_sync,
               ebook_delivery=excluded.ebook_delivery, auto_send=excluded.auto_send,
               highlight_uploads=excluded.highlight_uploads, auto_link=excluded.auto_link,
               show_untracked=excluded.show_untracked, auto_start=excluded.auto_start, auto_finish=excluded.auto_finish,
               activity_window_minutes=excluded.activity_window_minutes,
               completion_review_percent=excluded.completion_review_percent""",
        {"progress_sync": data.progress_sync, "ebook_delivery": bool(delivery_ids),
         "auto_send": bool(auto_ids), "highlight_uploads": bool(highlight_ids), **asdict(automation)},
    )
    conn.executemany(
        "UPDATE koreader_devices SET ebook_delivery = ?, highlight_uploads = ?, auto_receive = ? WHERE id = ?",
        ((i in delivery_ids, i in highlight_ids, i in auto_ids and i in delivery_ids, i) for i in known_devices),
    )
    conn.commit()
    return _settings_response(conn)


@admin.post("/pairing")
@integration_operation
def new_pairing_code(conn: sqlite3.Connection = Depends(get_db)):
    code = secrets.token_hex(6).upper()
    expires_at = int(time.time()) + PAIRING_SECONDS
    conn.execute(
        """INSERT OR REPLACE INTO koreader_pairing (id, code_digest, expires_at) VALUES (1, ?, ?)""",
        (digest(code), expires_at),
    )
    conn.commit()
    return {"code": f"{code[:4]}-{code[4:8]}-{code[8:]}", "expires_at": expires_at}


@admin.post("/pairing/check")
def check_pairing(data: PairingCode, conn: sqlite3.Connection = Depends(get_db)):
    row = conn.execute("SELECT paired_device_id, expires_at FROM koreader_pairing WHERE code_digest = ?",
                       (data.code_digest(),)).fetchone()
    if row is None or (row["paired_device_id"] is None and row["expires_at"] <= int(time.time())):
        raise HTTPException(409, "Generate a new pairing code and try again.")
    return {"device_id": row["paired_device_id"]}


@admin.delete("/devices/{device_id}", status_code=204)
@integration_operation
def disconnect_device(device_id: int, conn: sqlite3.Connection = Depends(get_db)):
    conn.execute("DELETE FROM koreader_devices WHERE id = ?", (device_id,))
    conn.execute("""UPDATE koreader_settings SET
        ebook_delivery = EXISTS (SELECT 1 FROM koreader_devices WHERE ebook_delivery = 1),
        highlight_uploads = EXISTS (SELECT 1 FROM koreader_devices WHERE highlight_uploads = 1),
        auto_send = EXISTS (SELECT 1 FROM koreader_devices WHERE ebook_delivery = 1 AND auto_receive = 1)
    """)
    conn.commit()


@admin.post("/deliveries/{book_id}")
@integration_operation
def send_ebook(book_id: int, data: SendDevice, conn: sqlite3.Connection = Depends(get_db)):
    _require_delivery(conn, data.device_id)
    ebook = stored_ebook(conn, book_id)
    if ebook is None or not ebook_path(ebook).is_file():
        raise HTTPException(404, "Upload an EPUB to Reading Tracker storage first.")
    _check_calibre_copy(conn, ebook)
    # An explicit send can restore a book the reader has removed. A queued copy remains queued.
    conn.execute(
        """INSERT INTO koreader_deliveries (device_id, ebook_id) VALUES (?, ?)
           ON CONFLICT(device_id, ebook_id) DO UPDATE SET delivered_at = NULL""",
        (data.device_id, ebook["id"]),
    )
    conn.commit()
    return {"status": "queued"}


def _check_calibre_copy(conn: sqlite3.Connection, ebook: sqlite3.Row) -> None:
    folder = calibre_sync.library(conn)
    if not folder:
        return
    book_id = ebook["book_id"]
    linked = conn.execute(
        "SELECT remote_id FROM calibre_entries WHERE library=? AND book_id=?", (folder, book_id),
    ).fetchone()
    if linked is None:
        if conn.execute("SELECT 1 FROM calibre_entries WHERE book_id=?", (book_id,)).fetchone():
            return
        linked = conn.execute("SELECT calibre_id FROM books WHERE id=?", (book_id,)).fetchone()
    if linked is None or linked[0] is None:
        return
    try:
        path = calibre_service.get_book_file_path(linked[0], "EPUB")
        if path is None or calibre_sync.file_sha256(path) == ebook["sha256"]:
            return
    except (OSError, sqlite3.Error) as exc:
        raise HTTPException(503, "Could not verify the Calibre EPUB. Try again when the library is available.") from exc
    raise HTTPException(
        409, "Calibre and Bombadil have different EPUBs for this book. "
        "Upload the copy you want to keep to this book in Bombadil before sending it to KOReader.",
    )


@router.get("/plugin.zip")
def plugin_download(server: str | None = None):
    if server is not None:
        try:
            parsed = urlsplit(server)
            port = parsed.port
        except ValueError as exc:
            raise HTTPException(422, "Enter a valid reader server URL.") from exc
        if (len(server) > 300 or not re.fullmatch(r"https?://[a-zA-Z0-9.\[\]:-]+/api/koreader", server)
                or not parsed.hostname or port == 0):
            raise HTTPException(422, "Enter an HTTP or HTTPS reader server URL ending in /api/koreader.")
    buffer = io.BytesIO()
    with ZipFile(buffer, "w", ZIP_DEFLATED) as archive:
        for source in sorted(PLUGIN_DIRECTORY.iterdir()):
            if source.is_file():
                target = f"readingtracker.koplugin/{source.name}"
                if server and source.name == "main.lua":
                    archive.writestr(target, source.read_text().replace(
                        "local bundled_server = nil", f"local bundled_server = {json.dumps(server)}", 1,
                    ))
                else:
                    archive.write(source, target)
    return Response(
        buffer.getvalue(), media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="readingtracker-koreader-{PLUGIN_VERSION}.zip"',
                 "Cache-Control": "no-store"},
    )


@router.post("/pairing-requests", status_code=201)
def request_pairing(data: PairingRequest, conn: sqlite3.Connection = Depends(get_db)):
    name = data.name.strip()
    if not name or not name.isprintable():
        raise HTTPException(422, "Enter a valid reader name.")
    now = int(time.time())
    conn.execute("BEGIN IMMEDIATE")
    conn.execute("DELETE FROM koreader_pairing_requests WHERE expires_at <= ?", (now,))
    if conn.execute("SELECT COUNT(*) FROM koreader_pairing_requests WHERE device_id IS NULL").fetchone()[0] >= 24:
        raise HTTPException(429, "Too many readers are waiting. Try again after their requests expire.")
    request_id, secret = secrets.token_hex(16), secrets.token_urlsafe(32)
    code = f"{secrets.randbelow(1_000_000):06}"
    while conn.execute("SELECT 1 FROM koreader_pairing_requests WHERE code = ?", (code,)).fetchone():
        code = f"{secrets.randbelow(1_000_000):06}"
    conn.execute(
        "INSERT INTO koreader_pairing_requests (id, name, code, token_digest, expires_at) VALUES (?, ?, ?, ?, ?)",
        (request_id, name, code, digest(secret), now + PAIRING_SECONDS),
    )
    conn.commit()
    return {"id": request_id, "code": code, "secret": secret}


@admin.get("/pairing-requests")
def pending_pairings(conn: sqlite3.Connection = Depends(get_db)):
    return [dict(row) for row in conn.execute(
        """SELECT id, name, code FROM koreader_pairing_requests
           WHERE expires_at > ? AND device_id IS NULL ORDER BY expires_at DESC, id""", (int(time.time()),),
    )]


@admin.post("/pairing-requests/{request_id}")
def approve_pairing(request_id: str, conn: sqlite3.Connection = Depends(get_db)):
    now = int(time.time())
    conn.execute("BEGIN IMMEDIATE")
    row = conn.execute(
        """SELECT name, token_digest, device_id FROM koreader_pairing_requests
           WHERE id = ? AND expires_at > ?""", (request_id, now),
    ).fetchone()
    if row is None:
        raise HTTPException(404, "This request expired. Start pairing again on the reader.")
    device_id = row["device_id"]
    if device_id is None:
        device_id = conn.execute(
            "INSERT INTO koreader_devices (name, token_digest, last_seen) VALUES (?, ?, ?) RETURNING id",
            (row["name"], row["token_digest"], now),
        ).fetchone()[0]
        conn.execute("UPDATE koreader_pairing_requests SET device_id = ? WHERE id = ?", (device_id, request_id))
    conn.commit()
    return {"device_id": device_id}


@router.get("/pairing-requests/{request_id}")
def pairing_status(request_id: str, conn: sqlite3.Connection = Depends(get_db), authorization: str | None = Header(None)):
    if authorization and authorization.startswith("Bearer ") and len(authorization) <= 100:
        row = conn.execute(
            """SELECT device_id FROM koreader_pairing_requests WHERE id = ? AND token_digest = ?
               AND (expires_at > ? OR device_id IS NOT NULL)""",
            (request_id, digest(authorization[7:]), int(time.time())),
        ).fetchone()
        if row is not None:
            return {"approved": row["device_id"] is not None}
        # An approved reader can recover after its request record has been cleaned up.
        if conn.execute("SELECT 1 FROM koreader_devices WHERE token_digest = ?", (digest(authorization[7:]),)).fetchone():
            return {"approved": True}
    raise HTTPException(404, "This pairing request is no longer available.")


@router.post("/pair", status_code=201)
@integration_operation
def pair(data: PairDevice, conn: sqlite3.Connection = Depends(get_db)):
    now = int(time.time())
    name = data.name.strip()
    if not name:
        raise HTTPException(422, "Name this reader.")
    conn.execute("BEGIN IMMEDIATE")
    accepted = conn.execute(
        """SELECT id FROM koreader_pairing
           WHERE id = 1 AND expires_at > ? AND code_digest = ? AND paired_device_id IS NULL""",
        (now, data.code_digest()),
    ).fetchone()
    if accepted is None:
        raise HTTPException(403, "Pairing code is invalid, expired, or already used.")
    token = secrets.token_urlsafe(32)
    row = conn.execute(
        "INSERT INTO koreader_devices (name, token_digest, last_seen) VALUES (?, ?, ?) RETURNING id",
        (name, digest(token), now),
    ).fetchone()
    conn.execute("UPDATE koreader_pairing SET paired_device_id = ? WHERE id = 1", (row["id"],))
    conn.commit()
    return {"token": token, "device_id": row["id"]}


def _device(conn: sqlite3.Connection, authorization: str | None) -> int:
    if authorization and authorization.startswith("Bearer ") and len(authorization) <= 100:
        row = conn.execute(
            "SELECT id FROM koreader_devices WHERE token_digest = ?", (digest(authorization[7:]),),
        ).fetchone()
        if row:
            return row["id"]
    raise HTTPException(401, "Pair this reader in Reading Tracker.")


def _require_delivery(conn: sqlite3.Connection, device_id: int) -> None:
    device = conn.execute("SELECT ebook_delivery FROM koreader_devices WHERE id = ?", (device_id,)).fetchone()
    if device is None:
        raise HTTPException(404, "Reader is no longer paired.")
    if not device["ebook_delivery"] or storage_backend(conn) != "builtin":
        raise HTTPException(409, "Ebook delivery requires Reading Tracker storage and enabled delivery.")


@router.get("/sync")
@integration_operation
def poll(conn: sqlite3.Connection = Depends(get_db), authorization: str | None = Header(None)):
    device_id = _device(conn, authorization)
    device = conn.execute("SELECT ebook_delivery, highlight_uploads FROM koreader_devices WHERE id = ?",
                          (device_id,)).fetchone()
    delivery_enabled = device["ebook_delivery"] and storage_backend(conn) == "builtin"
    conn.execute("UPDATE koreader_devices SET last_seen = ? WHERE id = ?", (int(time.time()), device_id))
    conn.commit()
    deliveries = []
    if delivery_enabled:
        for row in conn.execute(
            """SELECT d.id, e.id AS ebook_id, b.title, e.size_bytes, e.sha256
               FROM koreader_deliveries d JOIN stored_ebooks e ON e.id = d.ebook_id
               JOIN books b ON b.id = e.book_id
               WHERE d.device_id = ? AND d.delivered_at IS NULL ORDER BY d.id LIMIT 10""",
            (device_id,),
        ):
            delivery = dict(row)
            title = delivery.pop("title").strip() or "Untitled"
            delivery["filename"] = title if title.lower().endswith(".epub") else f"{title}.epub"
            deliveries.append(delivery)
    return {"highlight_uploads": bool(device["highlight_uploads"]), "highlight_deletions": True, "deliveries": deliveries}


@router.get("/deliveries/{delivery_id}")
@integration_operation
def download(delivery_id: int, conn: sqlite3.Connection = Depends(get_db), authorization: str | None = Header(None)):
    device_id = _device(conn, authorization)
    _require_delivery(conn, device_id)
    row = conn.execute(
        """SELECT e.* FROM koreader_deliveries d JOIN stored_ebooks e ON e.id = d.ebook_id
           WHERE d.id = ? AND d.device_id = ?""", (delivery_id, device_id),
    ).fetchone()
    if row is None:
        raise HTTPException(404, "Delivery no longer exists.")
    _check_calibre_copy(conn, row)
    try:
        file = ebook_path(row).open("rb")
    except OSError as exc:
        raise HTTPException(404, "Stored EPUB is unavailable.") from exc
    return stream_ebook(file, row)


@router.post("/deliveries/{delivery_id}/received", status_code=204)
@integration_operation
def received(delivery_id: int, conn: sqlite3.Connection = Depends(get_db), authorization: str | None = Header(None)):
    device_id = _device(conn, authorization)
    _require_delivery(conn, device_id)
    result = conn.execute(
        """UPDATE koreader_deliveries SET delivered_at = COALESCE(delivered_at, ?)
           WHERE id = ? AND device_id = ?""", (int(time.time()), delivery_id, device_id),
    )
    if not result.rowcount:
        raise HTTPException(404, "Delivery no longer exists.")
    conn.commit()


@router.post("/highlights")
@integration_operation
def upload_highlights(data: HighlightUpload, conn: sqlite3.Connection = Depends(get_db), authorization: str | None = Header(None)):
    device_id = _device(conn, authorization)
    config = settings(conn)
    device = conn.execute("SELECT highlight_uploads FROM koreader_devices WHERE id = ?", (device_id,)).fetchone()
    if not device["highlight_uploads"]:
        raise HTTPException(409, "Highlight uploads are disabled for this reader.")
    book_id = None
    if data.ebook_id:
        row = conn.execute(
            """SELECT e.book_id FROM stored_ebooks e JOIN koreader_deliveries d ON e.id = d.ebook_id
               WHERE e.id = ? AND d.device_id = ? AND d.delivered_at IS NOT NULL""",
            (data.ebook_id, device_id),
        ).fetchone()
        book_id = row["book_id"] if row else None
    if book_id is None and data.document:
        linked = conn.execute(
            "SELECT book_id, manually_unlinked FROM kosync_documents WHERE document = ?", (data.document,),
        ).fetchone()
        if linked and linked["manually_unlinked"]:
            raise HTTPException(404, "Link this document in the Inbox.")
        if linked:
            book_id = linked["book_id"]
        if book_id is None:
            match = match_documents(conn, {data.document}).get(data.document)
            book_id = match.book_id if match else None
    if book_id is None:
        if config.automation.show_untracked and data.document and data.filename:
            conn.execute(
                """INSERT INTO kosync_documents (document, filename) VALUES (?, ?)
                   ON CONFLICT(document) DO UPDATE SET filename = COALESCE(kosync_documents.filename, excluded.filename)""",
                (data.document, data.filename),
            )
            conn.commit()
        raise HTTPException(404, "Link this document in the Inbox to import its highlights.")
    for entry in data.removed:
        delete_highlight(conn, book_id, entry.model_dump())
    for entry in data.annotations:
        if entry.text.strip():
            store_highlight(conn, book_id, entry.model_dump())
    conn.commit()
    obsidian.queue_after_commit(conn)
    return {"book_id": book_id}


@router.get("/notes")
def list_notes(conn: sqlite3.Connection = Depends(get_db), authorization: str | None = Header(None)):
    _device(conn, authorization)
    with obsidian.LOCK:
        try:
            notes = obsidian.synced_notes(conn)
            entries = []
            if notes:
                root = obsidian.reader_vault(conn)
                for relative, tracked in sorted(notes.items()):
                    body = obsidian.note_bytes(root, tracked)
                    entries.append({"id": obsidian.key(relative), "path": relative,
                                    "size_bytes": len(body), "sha256": hashlib.sha256(body).hexdigest()})
        except (OSError, ValueError) as exc:
            raise HTTPException(503, str(exc)) from exc
    return Response(json.dumps({"enabled": notes is not None, "notes": entries}),
                    media_type="application/json", headers={"Cache-Control": "no-store"})


@router.get("/notes/{note_id}")
def download_note(note_id: str, conn: sqlite3.Connection = Depends(get_db),
                  authorization: str | None = Header(None)):
    _device(conn, authorization)
    with obsidian.LOCK:
        try:
            notes = obsidian.synced_notes(conn) or {}
            tracked = next((path for relative, path in notes.items() if obsidian.key(relative) == note_id), None)
            if tracked is None:
                raise HTTPException(404, "Exported note not found.")
            body = obsidian.note_bytes(obsidian.reader_vault(conn), tracked)
        except (OSError, ValueError) as exc:
            raise HTTPException(503, str(exc)) from exc
    return Response(body, media_type="text/markdown", headers={"Cache-Control": "no-store"})
