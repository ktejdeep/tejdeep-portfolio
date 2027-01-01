# Recall

A local search companion for [Web Highlighter & Recall](https://github.com/ktejdeep/web-highlighter). Import your highlights and look up a passage by its words, the page title, its URL or a note you added.

[Try the three-passage portfolio demo](https://ktejdeep.github.io/tejdeep-portfolio/#recall). That demo runs in the browser with sample text. The archive below uses a Node.js server and SQLite on your computer.

## Run locally

Use Node.js 22.19 or newer with the built-in SQLite module. No package install or API key is required.

```sh
git clone https://github.com/ktejdeep/tejdeep-portfolio.git
cd tejdeep-portfolio/recall
node server.mjs
```

1. Open [the local archive](http://127.0.0.1:4310).
2. Choose **Import Markdown**. Paste the extension’s Markdown export or select **Fill example**.
3. Select **Import**. Try searching for `rank` or `motion` in the example. Select the page title to return to the original URL.

## How it works

- The extension handles highlighting and export. This separate prototype imports the clipboard text manually.
- `POST /api/import` accepts JSON with a `markdown` field. The server validates the export before opening a transaction. The maximum request size is 1 MiB.
- A URL and passage identify a saved highlight. Reimporting the same pair updates the note and page title. Removing a passage from the extension leaves the local copy intact.
- `GET /api/clips?q=motion` combines word prefixes with AND. SQLite FTS5 ranks results with BM25, weighting passages and notes above titles and URLs. Results are limited to 50 per search.
- The server listens on the loopback interface and stores data in `recall.sqlite` in the working directory. The database is unencrypted. Keep it private. Stop the server before moving the database and its sidecar files.

## Tests

Run `node --test test.mjs` inside the recall directory. Tests exercise the request handler with a temporary database, including a restart, repeated imports, prefix searches and rejected requests. Set the environment variable `RECALL_HTTP_TEST=1` to run the same checks with HTTP over loopback.
