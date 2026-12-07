# Integrations

Use any of these integrations independently. Bombadil can track books, store uploaded ebooks, and save manual highlights with its built-in storage.

## OPDS

Add `/opds` on your Bombadil server as a catalog in Readest or KOReader. For example, use `https://books.example.com/opds`. The catalog is enabled by default and lists books with files stored in Bombadil. Downloads serve the stored bytes directly. The catalog and downloads use the same access controls as the web app.

If you have a book that exists only in Calibre, upload the file to Bombadil to make it available in the catalog.

## KOReader

Progress sync uses KOReader's built-in sync feature. Follow the credentials and server instructions in **Settings → KOReader → Progress sync**. Install the companion plugin for ebook delivery and highlight uploads. Those two features can be enabled separately for each paired reader.

1. Open **Settings → KOReader → Pair reader** and enter an address the reader can reach. The plugin endpoint ends in `/api/koreader`, for example `https://books.example.com/api/koreader`.
2. Before downloading the ZIP, check the protocol and certificate. For HTTPS, use a hostname that matches the certificate and a CA the reader trusts. The browser on your computer may trust a private CA that KOReader does not. On a trusted private LAN, you can instead use HTTP with the server's LAN address, for example `http://192.0.2.10:3201/api/koreader`. Replace the example IP and configure the [LAN bind address](self-hosting.md#network-and-settings) first. HTTP sends pairing and sync traffic without encryption.
3. Search for Bombadil in KOReader AppStore, or download the ZIP from Bombadil or the [Bombadil releases](https://github.com/papa-yoda/bombadil/releases). If you use a ZIP, extract `readingtracker.koplugin` into KOReader's plugins directory. Restart KOReader.
4. In KOReader, open **Tools → Reading Tracker → Pair reader**. If prompted, enter the address from step 1. In the web app, choose **Find pairing requests** and approve the code displayed on the reader.
5. Enable ebook delivery or highlight uploads for the paired device. Delivery queues stored EPUB, CBZ, and CBR files until the reader is online and syncs. CBZ delivery requires companion plugin 0.5.0 or newer. CBR delivery requires companion plugin 0.6.0 or newer and a KOReader version with native CBR support. Each book can have one uploaded file. Books that already have multiple attachments retain them and can remove the extras from the book editor. Highlight sync uploads annotations from linked books.

If pairing fails, first check the address and port from the reader's network. A timeout can indicate a loopback bind, firewall, or unreachable host. For an HTTPS connection that fails at the certificate check, inspect the certificate hostname, expiry, chain, and the reader's trust store. With a private CA, use the device's certificate installation procedure if available, or use the trusted LAN HTTP setup above.

## Markdown files and reader notes

Bombadil exports quotes and highlights to a writable folder on its server. In Docker, the template uses the backend container’s filesystem. To make an existing host folder available, use a writable bind mount. The bundled Compose override provides one option.

```sh
BOMBADIL_OBSIDIAN_VAULT_HOST=/path/to/your/vault \
  docker compose -f compose.yml -f compose.obsidian.yml up -d --build
```

In **Settings → Highlight Export → Markdown files**, set **Export folder** to an absolute path on the Bombadil server, such as `/obsidian-vault/Highlights` with the Compose override. The folder must be within the configured server locations or the optional `BOMBADIL_OBSIDIAN_VAULT`. Bombadil creates missing folders during sync. Keep journals and other writing in sibling folders in your vault.

Bombadil writes one note per book at `Author/Book Title.md`. Highlights appear as plain paragraphs with an indented chapter and page line when available. Personal annotations and source URLs appear below the quote. A hidden Markdown comment marks the end of the plain export so that sync preserves any personal quotations that follow it.

Enable **Add stable ID** to reference individual highlights. Choose **Obsidian** to place the ID directly below the quote or citation for embeds such as `![[Book Title#^highlight-42]]`, or **Logseq** for list blocks with UUIDs that you can reference with `((uuid))`. The next sync applies your choice and updates existing blockquote exports. Changing formats or turning IDs off can break existing block links and embeds. If Obsidian previously assigned an ID to a highlight, update the link to use Bombadil’s ID after syncing.

When upgrading an older export, sync replaces legacy section comments and generated highlight headings. Existing Logseq UUIDs are available when you select Logseq and the original export namespace is still in the database.

**Automated** is on by default. Editing the book title or author updates the note contents while preserving the assigned path. Deleting a highlight or book removes its exported content. Personal text outside the managed section stays at its original path. Turn **Automated** off and use **Sync now** to apply changes manually.

After upgrading from a custom filename or headings setup, the next sync rewrites exports into the per-book layout. Personal text stays at its original path. Update links to any exported files that moved during this one-time migration.

Update the paired KOReader companion plugin and enable **Tools → Reading Tracker → Sync Notes** on each reader that should receive copies. Set **Notes folder** independently of the EPUB folder. KOReader receives the complete exported notes, including your personal text, and keeps the export’s relative folder structure. The vault is the source for these copies. Edits on a reader stay on the reader and are reported if a subsequent download conflicts with them.

When sync removes an obsolete note, Bombadil and KOReader plugin 0.4.1 or later remove its empty parent folders up to their respective notes roots. To clear a folder left behind by an earlier sync, use `rmdir` on that empty folder. Updating the plugin keeps your existing pairing and settings.

## AI providers

Open **Settings → AI Integration** to configure a provider and enable the features you want. Use a provider URL reachable from the backend. If Ollama runs on the Docker host, the default URL is listed in [Self-hosting](self-hosting.md#network-and-settings). Ollama must listen on an address the container can reach. Cloud providers need their own credentials and receive the data sent in requests.
