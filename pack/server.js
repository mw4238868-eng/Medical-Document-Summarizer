// Web dashboard + database + AI proxy. Run with: node server.js   then open http://localhost:4000
const http = require('http');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

// Settings (Gemini key, model names, app token) are read from .env.local, so the key is never inside the app.
try { process.loadEnvFile(path.join(__dirname, '.env.local')); } catch {}
const GEMINI_KEY = process.env.GEMINI_API_KEY;
const MODELS = [process.env.GEMINI_MODEL_0, process.env.GEMINI_MODEL_1];
const APP_TOKEN = process.env.APP_TOKEN || process.env.EXPO_PUBLIC_APP_TOKEN || '';

const db = new DatabaseSync(path.join(__dirname, 'documents.db'));
db.exec(`CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  original TEXT,
  pdf TEXT,
  summary TEXT NOT NULL,
  created TEXT NOT NULL
)`);

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

const server = http.createServer((req, res) => {
  // Only the mobile app running on this computer may call the API from another address.
  const origin = req.headers.origin;
  if (origin && origin !== 'http://localhost:8081' && origin !== 'http://localhost:4000') {
    return send(res, 403, { error: 'Not allowed' });
  }
  if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-app-token');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE');
  if (req.method === 'OPTIONS') return res.end();

  const url = req.url.split('?')[0];
  const id = Number((url.match(/^\/api\/docs\/(\d+)/) || [])[1]);

  if (req.method === 'GET' && url === '/') return send(res, 200, PAGE, 'text/html; charset=utf-8');

  if (req.method === 'GET' && url === '/api/docs') {
    return send(res, 200, db.prepare('SELECT id, name, created FROM documents ORDER BY id DESC').all());
  }

  if (req.method === 'GET' && id) {
    const row = db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
    if (!row) return send(res, 404, { error: 'Not found' });
    return send(res, 200, { ...row, summary: JSON.parse(row.summary) });
  }

  if (req.method === 'DELETE' && id) {
    db.prepare('DELETE FROM documents WHERE id = ?').run(id);
    return send(res, 200, { ok: true });
  }

  // AI proxy: the app sends { tier, payload }; the server adds the key and calls Gemini.
  if (req.method === 'POST' && url === '/api/ai') {
    if (APP_TOKEN && req.headers['x-app-token'] !== APP_TOKEN) return send(res, 401, { error: 'Wrong app token' });
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 25e6) return req.destroy();
      chunks.push(chunk);
    });
    req.on('end', async () => {
      try {
        const { tier, payload } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const model = MODELS[tier];
        if (!GEMINI_KEY || !model) {
          return send(res, 500, { error: 'Set GEMINI_API_KEY, GEMINI_MODEL_0 and GEMINI_MODEL_1 in .env.local' });
        }
        const upstream = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_KEY },
          body: JSON.stringify(payload),
        });
        send(res, upstream.status, await upstream.json());
      } catch (e) {
        send(res, 502, { error: e.message });
      }
    });
    return;
  }

  if (req.method === 'POST' && url === '/api/docs') {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 25e6) return req.destroy();
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const doc = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!doc.name || !Array.isArray(doc.summary)) throw new Error('Missing data');
        db.prepare('INSERT INTO documents (name, original, pdf, summary, created) VALUES (?, ?, ?, ?, ?)')
          .run(String(doc.name), doc.original || null, doc.pdf || null, JSON.stringify(doc.summary), new Date().toISOString());
        send(res, 201, { ok: true });
      } catch (e) {
        send(res, 400, { error: e.message });
      }
    });
    return;
  }

  send(res, 404, { error: 'Not found' });
});

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Documents Dashboard</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, sans-serif; background: #f7f9fd; color: #1b1b1f; }
  header { display: flex; justify-content: space-between; align-items: center; padding: 14px 20px; background: #fff; border-bottom: 1px solid #ccd; }
  h1 { font-size: 20px; margin: 0; } h2 { font-size: 16px; margin: 0 0 12px; } h3 { font-size: 15px; margin: 0 0 6px; color: #05568a; }
  .badge { font-size: 12px; color: #05568a; background: #cfe4ff; border-radius: 10px; padding: 4px 10px; }
  main { display: grid; grid-template-columns: 280px 1fr 1fr; gap: 16px; padding: 16px; align-items: start; }
  section, .card { background: #fff; border: 1px solid #ccd; border-radius: 10px; padding: 14px; }
  .card { margin-bottom: 10px; } ul { margin: 0; padding-left: 18px; line-height: 1.5; }
  .item { border: 1px solid #ccd; border-radius: 8px; padding: 10px; margin-bottom: 8px; word-break: break-word; }
  .item.active { border-color: #05568a; background: #eef5ff; }
  small { display: block; color: #666; margin: 4px 0 8px; }
  button { border: 1px solid #05568a; background: #fff; color: #05568a; border-radius: 6px; padding: 5px 14px; margin-right: 6px; cursor: pointer; }
  input { width: 100%; padding: 8px; border: 1px solid #ccd; border-radius: 6px; margin-bottom: 10px; }
  #original { white-space: pre-wrap; line-height: 1.6; } iframe { width: 100%; height: 70vh; border: 0; }
  #stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; padding: 16px 16px 0; }
  .stat { background: #fff; border: 1px solid #ccd; border-radius: 10px; padding: 12px; } .stat strong { display: block; font-size: 24px; color: #05568a; } .stat span { font-size: 13px; color: #666; }
  @media (max-width: 900px) { main { grid-template-columns: 1fr; } }
</style></head><body>
<header><h1>Medical Document Summarizer - Dashboard</h1><span class="badge">SAMPLE DATA</span></header>
<div id="stats"></div>
<main>
  <section><h2>Documents</h2><input id="search" placeholder="Search by name"><div id="list"></div></section>
  <section><h2>Original document</h2><div id="original">Select a document.</div></section>
  <section><h2>Summary</h2><div id="summary"></div></section>
</main>
<script>
  let docs = [], selected = null, pdfUrl = null;
  const $ = (id) => document.getElementById(id);
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };

  async function load() {
    docs = await (await fetch('/api/docs')).json();
    draw();
  }

  function draw() {
    const today = new Date().toDateString();
    const counts = [['All documents', docs.length], ['Added today', docs.filter((d) => new Date(d.created).toDateString() === today).length],
      ['Pasted text', docs.filter((d) => d.name === 'Pasted text').length], ['Files and photos', docs.filter((d) => d.name !== 'Pasted text').length]];
    $('stats').replaceChildren(...counts.map(([label, n]) => { const box = el('div', '', 'stat'); box.append(el('strong', String(n)), el('span', label)); return box; }));
    const word = $('search').value.toLowerCase();
    const shown = docs.filter((d) => d.name.toLowerCase().includes(word));
    $('list').replaceChildren(...shown.map((d) => {
      const item = el('div', '', 'item' + (d.id === selected ? ' active' : ''));
      const view = el('button', 'View'), remove = el('button', 'Delete');
      view.onclick = () => open(d.id);
      remove.onclick = async () => {
        if (!confirm('Delete this document?')) return;
        await fetch('/api/docs/' + d.id, { method: 'DELETE' });
        if (selected === d.id) { selected = null; $('original').textContent = 'Select a document.'; $('summary').replaceChildren(); }
        load();
      };
      item.append(el('strong', d.name), el('small', new Date(d.created).toLocaleString()), view, remove);
      return item;
    }));
    if (!shown.length) $('list').textContent = 'No documents yet.';
  }

  async function open(id) {
    const doc = await (await fetch('/api/docs/' + id)).json();
    selected = id;
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    pdfUrl = null;
    if (doc.pdf && doc.pdf.startsWith('image:')) {
      const img = el('img'); img.src = 'data:image/jpeg;base64,' + doc.pdf.slice(6); img.style.width = '100%';
      $('original').replaceChildren(img);
    } else if (doc.pdf) {
      const bytes = Uint8Array.from(atob(doc.pdf), (c) => c.charCodeAt(0));
      pdfUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      const frame = el('iframe'); frame.src = pdfUrl;
      $('original').replaceChildren(frame);
    } else {
      $('original').textContent = doc.original;
    }
    $('summary').replaceChildren(...doc.summary.filter((s) => s.items.length).map((s) => {
      const card = el('div', '', 'card'), ul = el('ul');
      ul.append(...s.items.map((i) => el('li', i)));
      card.append(el('h3', s.title), ul);
      return card;
    }));
    draw();
  }

  $('search').oninput = draw;
  load();
  setInterval(load, 5000);
</script>
</body></html>`;

// Listens on the local network so the phone can reach it. Use sample data only.
server.listen(4000, () => console.log('Dashboard ready: http://localhost:4000 (phone access on)'));
