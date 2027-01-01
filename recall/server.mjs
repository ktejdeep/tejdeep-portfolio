import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const page = readFileSync(new URL('./index.html', import.meta.url));
const maxBytes = 1024 * 1024;

export function parseExport(markdown) {
  if (typeof markdown !== 'string') throw new Error('Expected Markdown');
  const rows = [];
  let source, current;
  for (const line of markdown.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line.startsWith('- [')) {
      const m = /^- \[(.*)\]\((https?:\/\/.+)\)$/.exec(line);
      if (!m) throw new Error('Invalid source');
      const url = new URL(m[2]);
      if (url.username || url.password) throw new Error('Invalid link');
      source = { title: m[1].trim() || url.hostname, url: url.href };
      current = null;
    } else if (source && line.startsWith('  - **Highlight:** ')) {
      const quote = line.slice('  - **Highlight:** '.length).trim();
      if (!quote) throw new Error('Missing highlight');
      current = { ...source, quote, note: '' };
      rows.push(current);
    } else if (current && line.startsWith('    - *Note:* ')) {
      current.note = line.slice('    - *Note:* '.length).trim();
    } else throw new Error('Unrecognized row');
  }
  if (!rows.length) throw new Error('No highlights');
  return rows;
}

export function createArchive(filename) {
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA journal_mode=WAL');
  db.exec([
    'CREATE TABLE IF NOT EXISTS clips (id INTEGER PRIMARY KEY, title TEXT, url TEXT, quote TEXT, note TEXT, UNIQUE(url, quote))',
    'CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(title,quote,note,url)',
    'CREATE TRIGGER IF NOT EXISTS added AFTER INSERT ON clips BEGIN INSERT INTO words(rowid,title,quote,note,url) VALUES(new.id,new.title,new.quote,new.note,new.url); END',
    'CREATE TRIGGER IF NOT EXISTS changed AFTER UPDATE ON clips BEGIN UPDATE words SET title=new.title, note=new.note WHERE rowid=new.id; END'
  ].join(';\n'));
  const upsert = db.prepare('INSERT INTO clips(title,url,quote,note) VALUES (?,?,?,?) ON CONFLICT(url,quote) DO UPDATE SET title=excluded.title, note=excluded.note');
  const recent = db.prepare('SELECT * FROM clips ORDER BY id DESC LIMIT 50');
  const search = db.prepare('SELECT rowid AS id,* FROM words WHERE words MATCH ? ORDER BY bm25(words,2,4,3,1),rowid DESC LIMIT 50');
  const total = db.prepare('SELECT count(*) AS n FROM clips');

  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'none'; connect-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
    function json(code, data) {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    }
    const host = '127.0.0.1:' + server.address().port;
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host))
      return json(403, { error: 'Open Recall at its local address.' });
    try {
      const url = new URL(req.url, 'http://' + host);
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(page);
      }
      if (req.method === 'GET' && url.pathname === '/api/clips') {
        const q = (url.searchParams.get('q') || '').slice(0,200);
        const terms = q.match(/[\p{L}\p{M}\p{N}]+/gu) || [];
        const match = terms.map(t => '"' + t + '"*').join(' AND ');
        const clips = match ? search.all(match) : recent.all();
        return json(200, { total: total.get().n, clips });
      }
      if (req.method === 'POST' && url.pathname === '/api/import') {
        if (req.headers['content-type']?.split(';')[0] !== 'application/json')
          return json(415, { error: 'Expected JSON.' });
        const chunks = [];
        let size = 0;
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          size += chunk.length;
          if (size > maxBytes) {
            req.resume();
            return json(413, { error: 'Import less than 1 MB at a time.' });
          }
          chunks.push(chunk);
        }
        let rows;
        try {
          rows = parseExport(JSON.parse(Buffer.concat(chunks).toString('utf8')).markdown);
        } catch {
          return json(400, { error: 'Paste a Markdown export from Web Highlighter & Recall.' });
        }
        const before = total.get().n;
        db.exec('BEGIN IMMEDIATE');
        try {
          for (const row of rows) upsert.run(row.title, row.url, row.quote, row.note);
          db.exec('COMMIT');
        } catch (e) {
          db.exec('ROLLBACK');
          throw e;
        }
        return json(200, { added: total.get().n - before, processed: rows.length });
      }
      json(404, { error: 'Unknown route.' });
    } catch {
      json(500, { error: 'Could not process this request.' });
    }
  });
  server.on('close', () => db.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createArchive('recall.sqlite');
  server.listen(Number(process.env.PORT || 4310), '127.0.0.1', () => {
    console.log('Open http://127.0.0.1:' + server.address().port);
  });
}
