import asyncio
import json
import logging
import sqlite3
from contextlib import closing
from threading import Event

from fastapi import APIRouter, Depends, HTTPException

from app.database import get_db
from app.routers.integrations import require_same_origin
from app.services import obsidian

RETRY_SECONDS = 60
logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/obsidian/settings", tags=["Markdown files"], dependencies=[Depends(require_same_origin)],
)


def state(conn: sqlite3.Connection) -> dict:
    row = conn.execute("SELECT synced_at, errors, successful_paths FROM obsidian_settings WHERE id = 1").fetchone()
    return {
        "config": obsidian.settings(conn),
        "synced_at": row["synced_at"] if row else None,
        "errors": json.loads(row["errors"]) if row else [],
        "successful_paths": json.loads(row["successful_paths"]) if row else [],
    }


@router.get("")
def get_settings(conn: sqlite3.Connection = Depends(get_db)):
    return state(conn)


@router.post("/validate")
def validate(config: obsidian.ExportSettings, conn: sqlite3.Connection = Depends(get_db)) -> bool:
    try:
        obsidian.validate_settings(conn, config)
    except (OSError, ValueError) as exc:
        raise HTTPException(422, str(exc)) from exc
    return True


@router.put("")
def save(config: obsidian.ExportSettings, conn: sqlite3.Connection = Depends(get_db)):
    with obsidian.LOCK:
        previous = obsidian.settings(conn)
        changed = previous.model_dump(exclude={"automated"}) != config.model_dump(exclude={"automated"})
        if config.enabled or (config.root_folder and config.root_folder != previous.root_folder):
            validate(config, conn)
        stored = {**config.model_dump(), "synced_folder": obsidian.stored_config(conn).get("synced_folder")}
        conn.execute(
            """INSERT INTO obsidian_settings (id, config) VALUES (1, ?)
               ON CONFLICT(id) DO UPDATE SET config = excluded.config""",
            (json.dumps(stored),),
        )
        conn.commit()
        if changed:
            obsidian.reconcile(conn, automatic=True)
        return state(conn)


@router.post("/sync")
def sync(conn: sqlite3.Connection = Depends(get_db)):
    with obsidian.LOCK:
        obsidian.reconcile(conn)
        return state(conn)


def worker(stop: Event):
    while True:
        obsidian.WAKE.clear()
        if stop.is_set():
            return
        try:
            with closing(get_db()) as connections:
                obsidian.reconcile(next(connections), automatic=True)
        except (ValueError, sqlite3.Error):
            logger.exception("Could not update the Markdown export")
        if obsidian.WAKE.wait(timeout=RETRY_SECONDS):
            stop.wait(0.25)


async def periodic_sync(stop: Event):
    await asyncio.to_thread(worker, stop)
