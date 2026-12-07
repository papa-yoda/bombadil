import os
from pathlib import Path
from functools import wraps
from threading import RLock


_operation_lock = RLock()


def integration_operation(function):
    @wraps(function)
    def run(*args, **kwargs):
        with _operation_lock:
            return function(*args, **kwargs)

    return run


def allowed_roots() -> tuple[Path, ...]:
    paths = [path for path in os.environ.get("EBOOK_LIBRARY_ROOTS", "").split(os.pathsep) if path]
    if not paths:
        return (Path("/"),)
    return tuple(dict.fromkeys(Path(path).resolve() for path in paths if Path(path).is_absolute()))
