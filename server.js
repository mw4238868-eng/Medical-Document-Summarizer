// Web dashboard + database + AI proxy. Run with: node server.js   then open http://localhost:4000
// The Gemini key lives ONLY here (GEMINI_API_KEY in .env.local). It is never put inside the mobile app.
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

// ---------- Settings (.env.local) ----------
for (const file of ['.env.local', '.env']) {
  try {
    fs.readFileSync(path.join(__dirname, file), 'utf8').split(/\r?\n/).forEach((line) => {
      const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    });
  } catch {}
}
const GEMINI_KEY = process.env.GEMINI_API_KEY || '';
// Pinned model versions (change them in .env.local, not in the code). First = fast, second = fallback.
const MODELS = (process.env.GEMINI_MODELS || 'gemini-2.5-flash-lite,gemini-2.5-flash').split(',').map((m) => m.trim()).filter(Boolean);
const TOKEN = process.env.EXPO_PUBLIC_APP_TOKEN || process.env.APP_TOKEN || '';
const PORT = Number(process.env.PORT) || 4000;
const MAX_BODY = 25e6;

// localhost and private network addresses only (a phone opening the app through your Wi-Fi is allowed).
const ORIGIN_OK = /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/;

// ---------- Database ----------
const db = new DatabaseSync(path.join(__dirname, 'documents.db'));
db.exec(`CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  original TEXT,
  pdf TEXT,
  summary TEXT NOT NULL,
  created TEXT NOT NULL
)`);
try {
  db.exec('ALTER TABLE documents ADD COLUMN notes TEXT'); // doctor's note (older databases do not have it yet)
} catch {}

// The "pdf" column holds: raw base64 (PDF), "image:<base64>" (one photo) or "images:<json array>" (many photos).
// Both the app and the dashboard get a ready-made `source` so neither has to guess.
function sourceOf(row) {
  if (row.original) return { text: row.original };
  const p = row.pdf || '';
  if (p.startsWith('images:')) {
    try {
      const pages = JSON.parse(p.slice(7));
      return { mime: 'image/jpeg', data: pages[0], pages };
    } catch {
      return { text: '' };
    }
  }
  if (p.startsWith('image:')) return { mime: 'image/jpeg', data: p.slice(6) };
  if (p) return { mime: 'application/pdf', data: p };
  return { text: '' };
}

// ---------- Helpers ----------
function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

// Reads the whole body. If it is too big we still read (and drop) it, so we can answer with a clear 413.
function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) tooBig = true;
      else chunks.push(chunk);
    });
    req.on('end', () => resolve({ tooBig, text: tooBig ? '' : Buffer.concat(chunks).toString('utf8') }));
    req.on('error', () => resolve({ tooBig, text: '' }));
  });
}

function sameToken(given) {
  const a = Buffer.from(String(given || ''));
  const b = Buffer.from(TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const isLocal = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

// ---------- Server ----------
const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && !ORIGIN_OK.test(origin)) return send(res, 403, { error: 'Not allowed' });
  if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-app-token');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  const url = req.url.split('?')[0];
  const id = Number((url.match(/^\/api\/docs\/(\d+)/) || [])[1]);

  // The dashboard page is only served to the computer that runs the server.
  if (req.method === 'GET' && url === '/') {
    if (!isLocal(req)) return send(res, 403, 'Open the dashboard on the computer that runs the server.', 'text/plain; charset=utf-8');
    return send(res, 200, page(), 'text/html; charset=utf-8');
  }

  if (!url.startsWith('/api/')) return send(res, 404, { error: 'Not found' });
  if (TOKEN && !sameToken(req.headers['x-app-token'])) return send(res, 401, { error: 'Wrong or missing app token' });

  try {
    // AI proxy: the app sends the request here, the server adds the secret key.
    if (req.method === 'POST' && url === '/api/ai') {
      if (!GEMINI_KEY) return send(res, 500, { error: { message: 'GEMINI_API_KEY is missing in .env.local on the server.' } });
      const { tooBig, text } = await readBody(req);
      if (tooBig) return send(res, 413, { error: { message: 'The file is too large (limit 25 MB).' } });
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        return send(res, 400, { error: { message: 'Bad request' } });
      }
      const model = MODELS[Number(body.tier) || 0] || MODELS[0];
      try {
        const reply = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_KEY },
          body: JSON.stringify(body.payload),
          signal: AbortSignal.timeout(60000),
        });
        res.writeHead(reply.status, { 'Content-Type': 'application/json' });
        return res.end(await reply.text());
      } catch {
        return send(res, 502, { error: { message: 'The server cannot reach Gemini. Check the internet connection.' } });
      }
    }

    if (req.method === 'GET' && url === '/api/docs') {
      return send(res, 200, db.prepare('SELECT id, name, created FROM documents ORDER BY id DESC').all());
    }

    if (req.method === 'GET' && id) {
      const row = db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
      if (!row) return send(res, 404, { error: 'Not found' });
      return send(res, 200, { id: row.id, name: row.name, created: row.created, notes: row.notes || '', summary: JSON.parse(row.summary), source: sourceOf(row) });
    }

    if (req.method === 'DELETE' && id) {
      db.prepare('DELETE FROM documents WHERE id = ?').run(id);
      return send(res, 200, { ok: true });
    }

    if (req.method === 'PATCH' && id) {
      const { tooBig, text } = await readBody(req, 1e6);
      if (tooBig) return send(res, 413, { error: 'Note is too long' });
      const { notes } = JSON.parse(text);
      db.prepare('UPDATE documents SET notes = ? WHERE id = ?').run(String(notes || '').slice(0, 5000), id);
      return send(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url === '/api/docs') {
      const { tooBig, text } = await readBody(req);
      if (tooBig) return send(res, 413, { error: 'The file is too large to save (limit 25 MB).' });
      const doc = JSON.parse(text);
      if (!doc.name || !Array.isArray(doc.summary)) return send(res, 400, { error: 'Missing data' });
      db.prepare('INSERT INTO documents (name, original, pdf, summary, created) VALUES (?, ?, ?, ?, ?)').run(
        String(doc.name),
        doc.original || null,
        doc.pdf || null,
        JSON.stringify(doc.summary),
        new Date().toISOString()
      );
      return send(res, 201, { ok: true });
    }
  } catch (e) {
    return send(res, 400, { error: e.message });
  }

  send(res, 404, { error: 'Not found' });
});

// ---------- Dashboard page ----------
function page() {
  const token = JSON.stringify(TOKEN).replace(/</g, '\\u003c');
  return PAGE.replace('__TOKEN__', token);
}

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Documents Dashboard</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, sans-serif; background: #eef4fa; color: #1b1b1f; }
  header { display: flex; justify-content: space-between; align-items: center; padding: 16px 24px; background: #0b6fae; color: #fff; }
  h1 { font-size: 20px; margin: 0; } h2 { font-size: 16px; margin: 0 0 12px; color: #0b3d63; } h3 { font-size: 15px; margin: 12px 0 6px; color: #0b6fae; }
  .badge { font-size: 12px; color: #0b6fae; background: #e3f0ff; border-radius: 10px; padding: 4px 10px; font-weight: 700; }
  main { display: grid; grid-template-columns: 280px 1fr 1fr; gap: 16px; padding: 16px; align-items: start; }
  section { background: #fff; border-radius: 14px; padding: 14px; box-shadow: 0 4px 12px rgba(11,61,99,.08); }
  ul { margin: 0; padding-left: 18px; line-height: 1.5; }
  .item { border: 1px solid #d5deea; border-radius: 10px; padding: 10px; margin-bottom: 8px; word-break: break-word; }
  .item.active { border-color: #0b6fae; background: #eef5ff; }
  small { display: block; color: #666; margin: 4px 0 8px; }
  button { border: 1px solid #0b6fae; background: #fff; color: #0b6fae; border-radius: 8px; padding: 5px 14px; margin-right: 6px; cursor: pointer; }
  button:hover { background: #e3f0ff; }
  input, select, textarea { width: 100%; padding: 8px; border: 1px solid #d5deea; border-radius: 8px; margin-bottom: 10px; font-family: inherit; }
  textarea { min-height: 90px; }
  #original { white-space: pre-wrap; line-height: 1.6; } iframe { width: 100%; height: 70vh; border: 0; } #original img { width: 100%; margin-bottom: 8px; border-radius: 8px; }
  #stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; padding: 16px 16px 0; }
  .stat { background: #fff; border-radius: 14px; padding: 12px; box-shadow: 0 4px 12px rgba(11,61,99,.08); } .stat strong { display: block; font-size: 24px; color: #0b6fae; } .stat span { font-size: 13px; color: #666; }
  .chartbox { background: #fff; border-radius: 14px; padding: 14px; box-shadow: 0 4px 12px rgba(11,61,99,.08); margin: 16px 16px 0; }
  .bars { display: flex; align-items: flex-end; gap: 10px; height: 120px; } .col { flex: 1; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; height: 100%; text-align: center; }
  .col span { font-size: 12px; color: #666; } .bar { width: 100%; background: #0b6fae; border-radius: 6px 6px 0 0; min-height: 2px; } .col small { margin: 4px 0 0; }
  .msg { color: #b00020; font-size: 13px; } .ok { color: #12a150; font-size: 13px; }
  @media (max-width: 900px) { main { grid-template-columns: 1fr; } }
</style></head><body>
<header><h1>Medical Document Summarizer - Dashboard</h1><span class="badge">SAMPLE DATA</span></header>
<div id="stats"></div>
<div id="chart"></div>
<main>
  <section><h2>Documents</h2><input id="search" placeholder="Search by name"><select id="type"><option value="all">All types</option><option value="text">Pasted text</option><option value="file">Files and photos</option></select><button id="export">Export CSV</button><div id="list"></div></section>
  <section><h2>Original document</h2><div id="original">Select a document.</div></section>
  <section><h2>Summary</h2><div id="summary"></div><div id="notes"></div></section>
</main>
<script>
  const TOKEN = __TOKEN__;
  let docs = [], selected = null, blobUrl = null;
  const $ = (id) => document.getElementById(id);
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };

  async function api(p, o) {
    o = o || {};
    o.headers = Object.assign({ 'Content-Type': 'application/json', 'x-app-token': TOKEN }, o.headers || {});
    const r = await fetch('/api' + p, o);
    if (!r.ok) throw new Error('Request failed (' + r.status + ')');
    return r.json();
  }

  async function load() {
    try { docs = await api('/docs'); } catch (e) { $('list').textContent = e.message; return; }
    draw();
  }

  function draw() {
    const today = new Date().toDateString();
    const counts = [['All documents', docs.length], ['Added today', docs.filter((d) => new Date(d.created).toDateString() === today).length],
      ['Pasted text', docs.filter((d) => d.name === 'Pasted text').length], ['Files and photos', docs.filter((d) => d.name !== 'Pasted text').length]];
    $('stats').replaceChildren(...counts.map(([label, n]) => { const box = el('div', '', 'stat'); box.append(el('strong', String(n)), el('span', label)); return box; }));
    const days = [...Array(7)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() - (6 - i)); return d; });
    const perDay = days.map((d) => docs.filter((x) => new Date(x.created).toDateString() === d.toDateString()).length);
    const top = Math.max(1, ...perDay);
    const chart = el('div', '', 'chartbox'), bars = el('div', '', 'bars');
    chart.append(el('h2', 'Documents in the last 7 days'));
    days.forEach((d, i) => { const col = el('div', '', 'col'), bar = el('div', '', 'bar'); bar.style.height = (perDay[i] / top) * 100 + '%'; col.append(el('span', String(perDay[i])), bar, el('small', d.toLocaleDateString(undefined, { weekday: 'short' }))); bars.append(col); });
    chart.append(bars);
    $('chart').replaceChildren(chart);
    const word = $('search').value.toLowerCase();
    const type = $('type').value;
    const shown = docs.filter((d) => d.name.toLowerCase().includes(word) && (type === 'all' || (type === 'text') === (d.name === 'Pasted text')));
    $('list').replaceChildren(...shown.map((d) => {
      const item = el('div', '', 'item' + (d.id === selected ? ' active' : ''));
      const view = el('button', 'View'), remove = el('button', 'Delete');
      view.onclick = () => openDoc(d.id);
      remove.onclick = async () => {
        if (!confirm('Delete this document?')) return;
        await api('/docs/' + d.id, { method: 'DELETE' });
        if (selected === d.id) { selected = null; $('original').textContent = 'Select a document.'; $('summary').replaceChildren(); $('notes').replaceChildren(); }
        load();
      };
      item.append(el('strong', d.name), el('small', new Date(d.created).toLocaleString()), view, remove);
      return item;
    }));
    if (!shown.length) $('list').textContent = 'No documents yet.';
  }

  function blobOf(b64) {
    const bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  }

  function showOriginal(src) {
    if (blobUrl) { URL.revokeObjectURL(blobUrl); blobUrl = null; }
    const box = $('original');
    box.replaceChildren();
    if (src.text !== undefined) { box.textContent = src.text || 'No original text saved.'; return; }
    if (src.mime === 'image/jpeg') {
      (src.pages || [src.data]).forEach((p) => { const img = document.createElement('img'); img.src = 'data:image/jpeg;base64,' + p; box.append(img); });
      return;
    }
    blobUrl = blobOf(src.data);
    const frame = document.createElement('iframe');
    frame.src = blobUrl;
    box.append(frame);
  }

  function showSummary(d) {
    const box = $('summary');
    box.replaceChildren();
    d.summary.forEach((s) => {
      box.append(el('h3', s.title));
      const ul = el('ul');
      s.items.forEach((t) => ul.append(el('li', t)));
      box.append(ul);
    });
    const notes = $('notes'), area = el('textarea'), save = el('button', 'Save note'), status = el('span', '', 'ok');
    area.value = d.notes || '';
    area.placeholder = 'Write a note for the patient (it appears in the mobile app).';
    save.onclick = async () => {
      try { await api('/docs/' + d.id, { method: 'PATCH', body: JSON.stringify({ notes: area.value }) }); status.className = 'ok'; status.textContent = 'Saved'; }
      catch (e) { status.className = 'msg'; status.textContent = e.message; }
    };
    notes.replaceChildren(el('h3', "Doctor's note"), area, save, status);
  }

  async function openDoc(id) {
    selected = id;
    draw();
    try {
      const d = await api('/docs/' + id);
      showOriginal(d.source);
      showSummary(d);
    } catch (e) { $('original').textContent = e.message; }
  }

  $('search').oninput = draw;
  $('type').onchange = draw;
  $('export').onclick = () => {
    const q = (v) => '"' + String(v).replace(/"/g, '""') + '"';
    const csv = ['id,name,created'].concat(docs.map((d) => [d.id, q(d.name), q(d.created)].join(','))).join(String.fromCharCode(10));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'documents.csv';
    a.click();
  };
  load();
</script></body></html>`;

server.listen(PORT, () => {
  console.log(`Dashboard: http://localhost:${PORT}`);
  if (!GEMINI_KEY) console.log('WARNING: GEMINI_API_KEY is missing in .env.local. The AI will not work.');
  if (!TOKEN) console.log('WARNING: EXPO_PUBLIC_APP_TOKEN is not set. Anyone on your network can use the API.');
  console.log('Models:', MODELS.join(', '));
});
