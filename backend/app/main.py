from __future__ import annotations

import asyncio
from threading import Event
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.database import init_db
from app.routers import ai_lookup, books, calibre, covers, ebook_storage, highlights, integrations, koreader, kosync, lists, obsidian, search, stats

from app.services.calibre_sync import worker
from app.services.obsidian import WAKE
from app.services.ebook_storage import initialize_storage


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    initialize_storage()
    stop = Event()
    calibre_task = asyncio.create_task(asyncio.to_thread(worker, stop))
    notes_task = asyncio.create_task(obsidian.periodic_sync(stop))
    try:
        yield
    finally:
        stop.set()
        WAKE.set()
        await asyncio.gather(notes_task, calibre_task)

app = FastAPI(title="Reading Tracker API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(books.router)
app.include_router(ai_lookup.router)
app.include_router(calibre.router)
app.include_router(ebook_storage.router)
app.include_router(ebook_storage.settings_router)
app.include_router(covers.router)
app.include_router(kosync.router)
app.include_router(koreader.router)
app.include_router(koreader.admin)
app.include_router(integrations.router)
app.include_router(highlights.router)
app.include_router(obsidian.router)
app.include_router(search.router)
app.include_router(lists.router)
app.include_router(stats.router)


@app.get("/api/health")
def health():
    return {"status": "ok"}
