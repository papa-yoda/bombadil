from __future__ import annotations

import os
import sqlite3
from contextlib import closing
from dataclasses import dataclass
from functools import wraps
from pathlib import Path
from threading import RLock
from typing import Literal

from app import database

Integration = Literal["ebook-library"]

# Keep folder changes ordered with operations that create or use external links.
_operation_lock = RLock()


def integration_operation(function):
    @wraps(function)
    def run(*args, **kwargs):
        with _operation_lock:
            return function(*args, **kwargs)

    return run


@dataclass(frozen=True)
class IntegrationSettings:
    enabled: bool
    folder: str | None
    deployment_folder: str | None

    @property
    def effective_folder(self) -> str | None:
        return self.folder or self.deployment_folder


def deployment_folder() -> str | None:
    configured = os.environ.get("CALIBRE_LIBRARY_PATH")
    if configured is not None:
        return configured or None
    return "/calibre" if Path("/calibre/metadata.db").is_file() else None


def get_settings(integration: Integration, conn: sqlite3.Connection | None = None) -> IntegrationSettings:
    if conn is None:
        with closing(sqlite3.connect(database.DB_PATH)) as connection:
            return get_settings(integration, connection)
    default = deployment_folder()
    row = conn.execute(
        "SELECT enabled, folder FROM integration_settings WHERE integration = ?", (integration,),
    ).fetchone()
    if row is None:
        return IntegrationSettings(enabled=bool(default and (Path(default) / "metadata.db").is_file()),
                                   folder=None, deployment_folder=default)
    return IntegrationSettings(enabled=bool(row[0]), folder=row[1], deployment_folder=default)


def allowed_roots() -> tuple[Path, ...]:
    paths = [path for path in os.environ.get("EBOOK_LIBRARY_ROOTS", "").split(os.pathsep) if path]
    if not paths:
        return (Path("/"),)
    if default := deployment_folder():
        paths.append(default)
    return tuple(dict.fromkeys(Path(path).resolve() for path in paths if path and Path(path).is_absolute()))


def allowed_folder(folder: str) -> Path:
    path = Path(folder)
    if not path.is_absolute():
        raise ValueError("Select an absolute folder path.")
    try:
        path = path.resolve()
    except (OSError, RuntimeError) as exc:
        raise ValueError("This folder cannot be resolved.") from exc
    if not any(path.is_relative_to(root) for root in allowed_roots()):
        raise ValueError("This folder is outside the configured integration roots.")
    return path


def active_folder(integration: Integration) -> Path | None:
    settings = get_settings(integration)
    if not settings.enabled or not settings.effective_folder:
        return None
    if settings.folder is None:
        return Path(settings.effective_folder)
    try:
        return allowed_folder(settings.folder)
    except ValueError:
        return None


def check_folder(path: Path) -> dict:
    readable = path.is_dir() and os.access(path, os.R_OK | os.X_OK)
    writable = readable and os.access(path, os.W_OK)
    metadata = path / "metadata.db"
    if readable and metadata.is_file():
        try:
            database_path = allowed_folder(str(metadata))
            with closing(sqlite3.connect(f"{database_path.as_uri()}?mode=ro", uri=True)) as conn:
                conn.execute("SELECT id, title, author_sort, path, has_cover FROM books LIMIT 1")
                conn.execute("SELECT book, name, format FROM data LIMIT 1")
                conn.execute("SELECT book, rating FROM books_ratings_link LIMIT 1")
                conn.execute("SELECT id, rating FROM ratings LIMIT 1")
        except (sqlite3.Error, OSError, ValueError):
            readable = False
    else:
        readable = False
    return {"readable": readable, "writable": readable and writable and os.access(metadata, os.W_OK)}
