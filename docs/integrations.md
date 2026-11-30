# Integrations

Use any of these integrations independently. Bombadil can track books, store uploaded EPUBs, and save manual highlights with its built-in storage.

## Calibre

In **Settings → File Storage → Calibre library**, select the directory containing `metadata.db`. The backend needs access to the library files as well as the database. If Bombadil runs in Docker, create `compose.calibre.local.yml` with the following content and replace the example host path. Grant write access only if you intend to let Bombadil manage files in Calibre.

```yaml
services:
  backend:
    environment:
      CALIBRE_LIBRARY_PATH: /calibre
      EBOOK_LIBRARY_ROOTS: /calibre
    volumes:
      - /path/to/calibre/library:/calibre:ro
```

```sh
docker compose -f compose.yml -f compose.calibre.local.yml up -d --build
```

Use the container path `/calibre` in the web app. If you want to move linked EPUBs into Bombadil storage, preview and copy them before switching the storage setting.

## KOReader

Progress sync uses KOReader's built-in sync feature. Follow the credentials and server instructions in **Settings → KOReader → Progress sync**. Install the companion plugin for ebook delivery and highlight uploads. Those two features can be enabled separately for each paired reader.

1. Open **Settings → KOReader → Pair reader** and enter an address the reader can reach. The plugin endpoint ends in `/api/koreader`, for example `https://books.example.com/api/koreader`.
2. Before downloading the ZIP, check the protocol and certificate. For HTTPS, use a hostname that matches the certificate and a CA the reader trusts. The browser on your computer may trust a private CA that KOReader does not. On a trusted private LAN, you can instead use HTTP with the server's LAN address, for example `http://192.0.2.10:3201/api/koreader`. Replace the example IP and configure the [LAN bind address](self-hosting.md#network-and-settings) first. HTTP sends pairing and sync traffic without encryption.
3. Download the ZIP, extract `readingtracker.koplugin` into KOReader's plugins directory, and restart KOReader.
4. In KOReader, open **Tools → Reading Tracker → Pair reader**. The plugin menu still uses the Reading Tracker name. In the web app, choose **Find pairing requests** and approve the code displayed on the reader.
5. Enable ebook delivery or highlight uploads for the paired device. Delivery queues stored EPUBs until the reader is online and syncs. Highlight sync uploads annotations from linked books.

If pairing fails, first check the address and port from the reader's network. A timeout can indicate a loopback bind, firewall, or unreachable host. For an HTTPS connection that fails at the certificate check, inspect the certificate hostname, expiry, chain, and the reader's trust store. With a private CA, use the device's certificate installation procedure if available, or use the trusted LAN HTTP setup above.

## AI providers

Open **Settings → AI Integration** to configure a provider and enable the features you want. Use a provider URL reachable from the backend. If Ollama runs on the Docker host, the default URL is listed in [Self-hosting](self-hosting.md#network-and-settings). Ollama must listen on an address the container can reach. Cloud providers need their own credentials and receive the data sent in requests.
