FROM python:3.12-slim

WORKDIR /app

# Install calibre CLI dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    xvfb \
    xauth \
    calibre \
    imagemagick \
    curl \
    && rm -rf /var/lib/apt/lists/*

COPY pyproject.toml .
RUN pip install --no-cache-dir fastapi "uvicorn[standard]" pydantic httpx python-multipart

COPY app/ ./app/
COPY schema.sql .

ENV DATABASE_PATH=/data/reading_tracker.db
ENV CALIBRE_LIBRARY_PATH=/calibre

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
