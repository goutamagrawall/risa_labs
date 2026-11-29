// Sponsor Growth Center API — Supabase Edge Function "api".
// Routes: GET /api/state · POST /api/mutate · POST /api/chat · GET /api/health
// Source data (CampusFest 2025) is static JSON served with the frontend; app changes live in Postgres.
import { mergeData } from './lib/engine.js';
import { applyAction } from './lib/mutations.js';
import { chat, env } from './lib/agent.js';
import { loadState, saveState, storeInfo } from './lib/store.js';

const DATA_URL = env('SOURCE_DATA_URL') || 'https://goutamagrawall.github.io/risa_labs/data/base.json';
const FALLBACK_URL = 'https://raw.githubusercontent.com/goutamagrawall/risa_labs/main/public/data/base.json';
let BASE: any = null;
async function base() {
  if (BASE) return BASE;
  for (const u of [DATA_URL, FALLBACK_URL]) {
    try { const r = await fetch(u); if (r.ok) { BASE = await r.json(); return BASE; } } catch { /* try next */ }
  }
  throw new Error('Could not load source data from ' + DATA_URL);
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
const json = (obj: unknown, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const aiOn = () => !!(env('GEMINI_API_KEY') || env('GOOGLE_API_KEY'));

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const route = new URL(req.url).pathname.split('/').filter(Boolean).pop();
  try {
    if (route === 'health') return json({ ok: true, store: storeInfo(), ai_configured: aiOn(), model: env('GEMINI_MODEL') || 'auto', data_url: DATA_URL });
    if (route === 'state' && req.method === 'GET') { const s = await loadState(); return json({ overlay: s.overlay, version: s.version, store: storeInfo(), ai_configured: aiOn(), server_time: new Date().toISOString() }); }
    if (req.method !== 'POST') return json({ error: 'Not found' }, 404);
    const body = await req.json().catch(() => ({}));
    if (JSON.stringify(body).length > 200000) return json({ error: 'Request too large' }, 413);
    if (route === 'mutate') {
      const b = await base();
      for (let attempt = 0; attempt < 3; attempt++) {
        const s = await loadState();
        const out = applyAction(b, s.overlay, body.action, body.payload || {}, body.as_of);
        if (await saveState(out.overlay, s.version)) return json({ ok: true, summary: out.summary, overlay: out.overlay });
      }
      return json({ ok: false, error: 'Concurrent edits, please retry' }, 409);
    }
    if (route === 'chat') {
      const messages = Array.isArray(body.messages) ? body.messages : [];
      if (!messages.length) return json({ error: 'messages required' }, 400);
      const s = await loadState();
      return json(await chat({ tables: mergeData(await base(), s.overlay), messages, asOf: body.as_of }));
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    const err = e as { status?: number; message?: string };
    return json({ ok: false, error: err.message, reply: err.status ? undefined : 'Server error: ' + err.message }, err.status || 500);
  }
});
