# Bombadil

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Bombadil serves a reader managing a personal reading list. Between books, they want to decide what to read next. During a book, they want to record where they left off so they can pick it up again.

## Product Purpose

A reader can turn a backlog into an ordered **Up Next** queue, choose a book, and track it through reading, pausing, or finishing. A successful visit can be as small as moving one title to the front of the queue or updating progress on the current book.

## Operating Context

Bombadil is self-hosted. The reader uses a browser on localhost or a trusted private network. The default Docker Compose setup keeps library records in SQLite and uploaded EPUBs in persistent storage. The web app relies on the deployment to control access.

Home shows **Up Next**, **Reading**, **Paused**, and recently **Finished** books. The library also recognizes **TBR** (to be read) and **DNF** (did not finish). A reader can save highlights against a book and revisit them later.

## Capabilities and Constraints

- A book can enter the reading queue before the reader has an EPUB. Bombadil can also store uploaded EPUBs or link to a Calibre library.
- KOReader can sync reading progress. Its optional companion plugin handles ebook delivery and highlight uploads, which the reader can enable separately.
- Readers can enter highlights manually and export them as Markdown notes, one file per book. AI features require a configured provider.

## Product Principles

1. Give choosing the next book and updating progress priority when they compete with file management or integration setup.
2. Preserve the reader’s ordering of **Up Next**. Adding a title to the backlog and deciding to read it next are distinct decisions.
3. Keep the reading workflow usable on a fresh installation. A reader can add a book, track it, and save a passage before connecting any external tools.

## Evidence on Hand

- The Home board and its queue behavior are implemented in [the Home route](frontend/app/page.tsx) and [KanbanBoard](frontend/components/KanbanBoard.tsx).
- Deployment boundaries and optional workflows are documented in [Self-hosting](docs/self-hosting.md) and [Integrations](docs/integrations.md).
