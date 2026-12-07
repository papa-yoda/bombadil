# Bombadil

Bombadil is a self-hosted app for keeping a reading list, tracking progress, and saving highlights. It can store one uploaded ebook per book.

OPDS is enabled by default. KOReader and AI integrations are optional. Set up each integration independently when you need it.

## Quickstart

Install Docker with Compose, then run this from the app directory:

```sh
docker compose up -d --build
```

Open http://localhost:3201 and add a book. Compose keeps the SQLite database and uploaded ebooks in a named Docker volume. The first build downloads dependencies. Frontend fonts are bundled locally.

- [Self-hosting](docs/self-hosting.md) covers configuration, backups, and upgrades.
- [Integrations](docs/integrations.md) covers OPDS, KOReader, Markdown notes, and AI providers.
- [Development](docs/development.md) covers running the backend and frontend locally.

## Contributing

Open a GitHub issue for bugs and feature ideas, or send a pull request from a fork. See the [contribution guide](CONTRIBUTING.md) for local checks and the [security policy](SECURITY.md) for private reports.

## License

Bombadil is released under the [MIT License](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for bundled assets.
