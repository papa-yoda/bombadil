# Development

Install Python 3.11 or later and Node.js 20.

On Linux, once the dependencies below are installed, you can start both live-reload servers with `./scripts/dev` from the checkout root. It uses frontend port 3002, backend port 8202, and the development database at `backend/data/dev/reading_tracker.db`. It starts any missing server and asks before restarting a running pair. Pass optional frontend and backend ports as positional arguments in that order, such as `./scripts/dev 3003 8203` (`FEP` and `BEP`); either can be omitted to use its default.

The frontend listens on all interfaces by default, so you can open http://localhost:3002 or use the network URL printed by the launcher. Set `BOMBADIL_DEV_HOST=127.0.0.1 ./scripts/dev` to bind the frontend to loopback when starting or restarting it. The launcher also prints the log paths.

For manual startup, run the backend and frontend commands in separate terminals from the checkout root.

```sh
cd backend
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -e .
uvicorn app.main:app --reload
```

The backend serves its API reference at http://localhost:8000/docs. It creates `backend/reading_tracker.db` by default. Set `DATABASE_PATH` before starting it to use a different file.

```sh
cd frontend
npm ci
NEXT_PUBLIC_API_URL= BOOKS_API_URL=http://localhost:8000 npm run dev
```

Open http://localhost:3000. The empty `NEXT_PUBLIC_API_URL` sends browser requests through Next.js. `BOOKS_API_URL` tells Next.js where to forward them.

Use `npm run lint` in `frontend` to check TypeScript and React lint rules. For Calibre features that invoke its CLI, install Calibre or use the backend Docker image.

## Reset to a sample library

Stop the backend if it is running. From `backend/`, reset the sample database using Python 3.11 or later:

```sh
python reset_dev_db.py
```

Activate the backend virtual environment to start the app with the sample database:

```sh
. .venv/bin/activate
DATABASE_PATH=data/dev/reading_tracker.db uvicorn app.main:app --reload
```

Open the frontend as usual to see fictional books, a custom list, highlights, and recent reading activity. Each reset replaces the disposable database at `backend/data/dev/reading_tracker.db` and discards edits made there.

## Author review in API imports

Use `GET /api/books/author-matches?author=…` to preview local matches for a credit. Create or update a book with the chosen spelling in `author` and the incoming spelling in `author_variant` to save the alias with the book. To keep the original credit, send `author` alone.

For `POST /api/books/bulk`, set `review_authors` to `true`. Rows marked `needs_author_review` have no book or list changes. Review each row's `incoming_author` and `author_matches`, then retry only those rows with `author_choice` containing `incoming` and `preferred`. Use `null` for `preferred` to keep the incoming credit. If enrichment returns a different credit on retry, the response provides a fresh review. If the new credit is absent, retry without the stale choice.
