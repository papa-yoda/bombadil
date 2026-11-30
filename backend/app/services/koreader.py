import hashlib
import sqlite3
from dataclasses import dataclass, field
from typing import Annotated

from pydantic import Field


@dataclass(frozen=True)
class ProgressAutomation:
    auto_link: bool = True
    show_untracked: bool = True
    auto_start: bool = True
    auto_finish: bool = True
    activity_window_minutes: Annotated[int, Field(ge=0, le=1440)] = 30
    completion_review_percent: Annotated[int, Field(ge=1, le=100)] = 95

    @property
    def completion_threshold(self) -> float:
        return self.completion_review_percent / 100


@dataclass(frozen=True)
class KOReaderSettings:
    progress_sync: bool = True
    ebook_delivery: bool = False
    auto_send: bool = False
    highlight_uploads: bool = False
    automation: ProgressAutomation = field(default_factory=ProgressAutomation)


def settings(conn: sqlite3.Connection) -> KOReaderSettings:
    row = conn.execute(
        """SELECT progress_sync, ebook_delivery, auto_send, highlight_uploads,
                  auto_link, show_untracked, auto_start, auto_finish, activity_window_minutes, completion_review_percent
           FROM koreader_settings WHERE id = 1"""
    ).fetchone()
    if row is None:
        return KOReaderSettings()
    return KOReaderSettings(
        *(bool(value) for value in row[:4]),
        automation=ProgressAutomation(*(bool(value) for value in row[4:8]), *row[8:]),
    )


def digest(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def enqueue_after_upload(conn: sqlite3.Connection, ebook_id: str) -> None:
    config = settings(conn)
    if config.ebook_delivery and config.auto_send:
        conn.execute(
            """INSERT OR IGNORE INTO koreader_deliveries (device_id, ebook_id)
               SELECT id, ? FROM koreader_devices WHERE ebook_delivery = 1 AND auto_receive = 1""",
            (ebook_id,),
        )
