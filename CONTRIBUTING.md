# Contributing to Bombadil

Open an issue for bugs or feature ideas. Include your Bombadil version, how you run it, and steps to reproduce a bug. For security issues, follow [SECURITY.md](SECURITY.md).

Fork the repository, clone your fork, and create a branch. Follow the [development guide](docs/development.md) to run Bombadil locally. You can also use Docker Compose with a fresh volume and a separate port:

```sh
READING_TRACKER_PORT=3202 docker compose -p bombadil-dev up -d --build
```

Run the checks below before opening a pull request against `main`:

```sh
(cd frontend && npm ci && npm run lint && npx tsc --noEmit)
(cd backend && python -m pip install -e . && python -m unittest discover -s tests)
docker compose config --quiet
```

In the PR, explain what changed and how you tested it. Use sample books and data in screenshots or logs. The maintainer reviews changes and squash-merges accepted PRs.
