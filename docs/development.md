# Development

Install Python 3.11 or later and Node.js 20. Run the backend and frontend in separate terminals from the app directory.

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

## Author review in API imports

Use `GET /api/books/author-matches?author=…` to preview local matches for a credit. Create or update a book with the chosen spelling in `author` and the incoming spelling in `author_variant` to save the alias with the book. To keep the original credit, send `author` alone.

For `POST /api/books/bulk`, set `review_authors` to `true`. Rows marked `needs_author_review` have no book or list changes. Review each row's `incoming_author` and `author_matches`, then retry only those rows with `author_choice` containing `incoming` and `preferred`. Use `null` for `preferred` to keep the incoming credit. If enrichment returns a different credit on retry, the response provides a fresh review. If the new credit is absent, retry without the stale choice.
