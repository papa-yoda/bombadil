FROM python:3.12-slim

WORKDIR /app

COPY pyproject.toml .
RUN pip install --no-cache-dir fastapi "uvicorn[standard]" pydantic httpx python-multipart

COPY app/ ./app/
COPY schema.sql .

ENV DATABASE_PATH=/data/reading_tracker.db

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
