# Self-hosting

Start with the [quickstart](../README.md). Run the examples below from the app directory.

## Network and settings

The web UI binds to `127.0.0.1:3201` by default. The backend is reachable from the frontend over the Compose network. Copy `.env.example` to `.env` to override the defaults, or add the individual variables to an existing `.env`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `READING_TRACKER_BIND_IP` | `127.0.0.1` | Bind to a specific LAN IP if a KOReader device needs access. |
| `READING_TRACKER_PORT` | `3201` | Host port for the web UI. |
| `OLLAMA_BASE_URL` | `http://host.docker.internal:11434` | Default Ollama address as seen from the backend container. |

The web app has no user login. Keep it on localhost or a trusted private network. For wider access, put it behind an access-controlled private network or an authenticated proxy. Check that your access controls work with any KOReader endpoints you intend to use.

## Back up and restore

Stop both services before copying the data. The backup contains `reading_tracker.db` and any uploaded EPUBs under `ebooks/`. Back up an external Calibre library separately. Keep backups private because they can contain reading data and integration credentials.

```sh
backup_dir="reading-tracker-backup-$(date +%Y%m%d-%H%M%S)"
mkdir -m 700 "$backup_dir"
docker compose stop
docker compose cp backend:/data/. "$backup_dir"
docker compose up -d
```

To restore, use a fresh Compose project and copy the complete backup into its empty volume. Run this from the directory containing the Compose file and replace the sample backup path.

```sh
docker compose -p reading-tracker-restore up --no-start --build
docker compose -p reading-tracker-restore cp ./reading-tracker-backup-YYYYMMDD-HHMMSS/. backend:/data/
READING_TRACKER_PORT=3202 docker compose -p reading-tracker-restore up -d
```

Open http://localhost:3202 and check that your books, highlights, and uploaded files are present.

## Upgrade and troubleshoot

Back up your data, check out the new release, then rerun the quickstart command. Use `docker compose ps` to check service status and `docker compose logs --tail=100` to see startup errors.
