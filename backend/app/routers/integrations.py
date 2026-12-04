from __future__ import annotations

import os
import sqlite3
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

from app.database import get_db
from app.services.integrations import (
    allowed_folder, allowed_roots, check_folder,
    get_settings, integration_operation,
)


def require_same_origin(request: Request) -> None:
    origin = request.headers.get("origin")
    if origin and urlsplit(origin).netloc.lower() != request.headers.get("host", "").lower():
        raise HTTPException(403, "Open Settings from Reading Tracker.")


router = APIRouter(
    prefix="/api/integrations", tags=["integrations"], dependencies=[Depends(require_same_origin)],
)


class FolderSelection(BaseModel):
    folder: str | None = Field(max_length=4096)


class IntegrationUpdate(FolderSelection):
    enabled: bool


def _state(conn: sqlite3.Connection) -> dict:
    settings = get_settings("ebook-library", conn)
    configured = False
    if settings.effective_folder:
        try:
            configured = check_folder(allowed_folder(settings.effective_folder))["writable"]
        except ValueError:
            pass
    return {
        "enabled": settings.enabled,
        "configured": configured,
        "folder": settings.folder,
        "deployment_folder": settings.deployment_folder,
        "effective_folder": settings.effective_folder,
    }


def _resolve(folder: str) -> Path:
    try:
        return allowed_folder(folder)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("")
def list_integrations(conn: sqlite3.Connection = Depends(get_db)):
    return {"ebook-library": _state(conn)}


@router.get("/ebook-library/folders")
def list_folders(parent: str | None = Query(None, max_length=4096)):
    if parent is None:
        return sorted(str(root) for root in allowed_roots() if root.is_dir())

    directory = _resolve(parent)
    folders = set()
    try:
        for child in directory.iterdir():
            # Keep the picker within the mounted tree.
            if not child.is_symlink() and child.is_dir():
                folders.add(str(child))
    except OSError as exc:
        raise HTTPException(422, "This folder cannot be listed.") from exc
    return sorted(folders, key=str.casefold)


def _metadata_file(directory: Path) -> Path | None:
    candidate = directory / "metadata.db"
    try:
        return candidate if candidate.is_file() and allowed_folder(str(candidate)).is_file() else None
    except ValueError:
        return None


@router.get("/ebook-library/browse")
def browse_library(path: str | None = Query(None, max_length=4096)):
    roots = allowed_roots()
    if path is None:
        locations = roots
        if roots == (Path("/"),) and Path.home().is_dir():
            locations = tuple(dict.fromkeys((Path.home(), *roots)))
        return {"directory": None, "parent": None, "directories": [str(root) for root in locations if root.is_dir()],
                "database": None}

    requested = Path(path)
    if requested.name == "metadata.db" and not requested.is_dir():
        directory = _resolve(str(requested.parent))
        if _metadata_file(directory) is None:
            raise HTTPException(422, "Could not find an accessible metadata.db at that path.")
    else:
        directory = _resolve(path)

    try:
        folders = sorted((str(child) for child in directory.iterdir() if not child.is_symlink() and child.is_dir()),
                         key=str.casefold)
    except OSError as exc:
        raise HTTPException(422, "This folder cannot be opened.") from exc

    parent = directory.parent
    can_go_up = parent != directory and any(parent.is_relative_to(root) for root in roots)
    metadata = _metadata_file(directory)
    return {"directory": str(directory), "parent": str(parent) if can_go_up else None,
            "directories": folders, "database": str(metadata) if metadata else None}


@router.get("/ebook-library/find")
def find_libraries(path: str = Query(..., max_length=4096)):
    directory = _resolve(path)
    if not directory.is_dir():
        raise HTTPException(422, "Choose a folder to search.")
    matches: list[str] = []
    for index, (name, folders, files) in enumerate(os.walk(directory)):
        current = Path(name)
        folders[:] = sorted(folder for folder in folders if not folder.startswith(".")
                            and (current != Path("/") or folder not in {"dev", "proc", "sys"}))
        if index >= 1500 or len(matches) >= 40:
            return {"matches": matches, "limited": True}
        if "metadata.db" in files and (metadata := _metadata_file(current)):
            matches.append(str(metadata))
    return {"matches": matches, "limited": False}


@router.post("/ebook-library/check")
def check_integration(data: FolderSelection, conn: sqlite3.Connection = Depends(get_db)):
    folder = data.folder if data.folder is not None else get_settings("ebook-library", conn).deployment_folder
    if not folder:
        raise HTTPException(422, "Choose a folder first.")
    return check_folder(_resolve(folder))


@router.put("/ebook-library")
@integration_operation
def save_integration(data: IntegrationUpdate, conn: sqlite3.Connection = Depends(get_db)):
    current = get_settings("ebook-library", conn)
    # Disabling must also work after a mount has been removed or its access revoked.
    unchanged = data.folder == current.folder
    if not data.enabled and unchanged:
        folder = current.folder
    else:
        folder = str(_resolve(data.folder)) if data.folder is not None else None
        effective = folder or current.deployment_folder
        if effective and (data.enabled or not unchanged):
            access = check_folder(_resolve(effective))
            if not access["readable"]:
                raise HTTPException(422, "Choose a readable Calibre library containing metadata.db.")
            if not access["writable"]:
                raise HTTPException(422, "Bombadil needs write access to both metadata.db and its library folder.")
        elif data.enabled and not effective:
            raise HTTPException(422, "Choose a folder before enabling this integration.")

    new_effective = folder or current.deployment_folder
    if not unchanged:
        previous_path = Path(current.effective_folder).resolve() if current.effective_folder else None
        next_path = Path(new_effective).resolve() if new_effective else None
        if next_path != previous_path:
            conn.execute("UPDATE books SET calibre_id=NULL WHERE calibre_id IS NOT NULL")
            conn.execute("""UPDATE books SET calibre_id=(SELECT remote_id FROM calibre_entries
                         WHERE library=? AND book_id=books.id LIMIT 1)
                         WHERE id IN (SELECT book_id FROM calibre_entries WHERE library=?)""",
                         (new_effective,new_effective))
    conn.execute(
        """INSERT INTO integration_settings (integration, enabled, folder) VALUES (?, ?, ?)
           ON CONFLICT(integration) DO UPDATE SET enabled=excluded.enabled, folder=excluded.folder""",
        ("ebook-library", data.enabled, folder),
    )
    conn.commit()
    return _state(conn)
