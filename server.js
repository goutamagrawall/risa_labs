// Local development server (no dependencies): serves /public and emulates the Supabase Edge Function API
// with the same shared code, persisting changes to .data/overlay.json.   npm run dev  ->  http://localhost:3000
import http from 'http'; import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
import { emptyOverlay, mergeData } from './supabase/functions/api/lib/engine.js';
import { applyAction } from './supabase/functions/api/lib/mutations.js';
import { chat } from './supabase/functions/api/lib/agent.js';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
try { for (const l of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split('\n')) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, ''); } } catch {}
const PUB = path.join(__dirname, 'public'); const FILE = path.join(__dirname, '.data', 'overlay.json');
const base = JSON.parse(fs.readFileSync(path.join(PUB, 'data', 'base.json'), 'utf8'));
const load = () => (fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : emptyOverlay());
const save = (o) => { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(o)); };
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const send = (res, s, o) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
const body = async (req) => { const c = []; for await (const x of req) c.push(x); try { return JSON.parse(Buffer.concat(c).toString() || '{}'); } catch { return {}; } };
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); const ai = !!process.env.GEMINI_API_KEY;
  try {
    if (u.pathname === '/api/state') return send(res, 200, { overlay: load(), store: { mode: 'local-file', durable: true }, ai_configured: ai });
    if (u.pathname === '/api/health') return send(res, 200, { ok: true, store: { mode: 'local-file' }, ai_configured: ai });
    if (u.pathname === '/api/mutate') { const b = await body(req); const out = applyAction(base, load(), b.action, b.payload || {}, b.as_of); save(out.overlay); return send(res, 200, { ok: true, summary: out.summary, overlay: out.overlay }); }
    if (u.pathname === '/api/chat') { const b = await body(req); return send(res, 200, await chat({ tables: mergeData(base, load()), messages: b.messages || [], asOf: b.as_of })); }
  } catch (e) { return send(res, e.status || 500, { ok: false, error: e.message }); }
  const f = path.join(PUB, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname));
  if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end('not found'); }
  res.setHeader('Content-Type', types[path.extname(f)] || 'application/octet-stream'); fs.createReadStream(f).pipe(res);
}).listen(process.env.PORT || 3000, () => console.log('Sponsor Growth Center on http://localhost:' + (process.env.PORT || 3000)));
