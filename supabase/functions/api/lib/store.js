// Persistence of app changes (the "overlay") in Supabase Postgres table public.app_state, via PostgREST.
// Called only from the Edge Function with the project's secret key (never exposed to the browser).
// Optimistic concurrency: each write must match the version it read, otherwise it retries.
import { emptyOverlay } from './engine.js';
const env = (k) => (globalThis.Deno?.env?.get?.(k)) ?? (globalThis.process?.env?.[k]);
const ROW = 'main';

function auth() {
  const url = env('SUPABASE_URL');
  let key = null;
  try { key = JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}').default || null; } catch { /* ignore */ }
  if (key) return { url, headers: { apikey: key } };
  const legacy = env('SUPABASE_SERVICE_ROLE_KEY');
  return { url, headers: { apikey: legacy, Authorization: `Bearer ${legacy}` } };
}

export function storeInfo() { return { mode: 'supabase-postgres', durable: true, table: 'public.app_state' }; }

export async function loadState() {
  const { url, headers } = auth();
  const r = await fetch(`${url}/rest/v1/app_state?id=eq.${ROW}&select=overlay,version`, { headers });
  if (!r.ok) throw new Error(`load state ${r.status}: ${await r.text()}`);
  const rows = await r.json();
  if (rows.length) return { overlay: rows[0].overlay || emptyOverlay(), version: rows[0].version };
  return { overlay: emptyOverlay(), version: 0 };
}

export async function saveState(overlay, version) {
  const { url, headers } = auth();
  overlay.saved_at = new Date().toISOString();
  const h = { ...headers, 'Content-Type': 'application/json', Prefer: 'return=representation' };
  if (version === 0) {
    const r = await fetch(`${url}/rest/v1/app_state`, { method: 'POST', headers: { ...h, Prefer: 'return=representation,resolution=ignore-duplicates' }, body: JSON.stringify({ id: ROW, overlay, version: 1 }) });
    if (!r.ok) throw new Error(`insert state ${r.status}: ${await r.text()}`);
    return (await r.json()).length === 1;
  }
  const r = await fetch(`${url}/rest/v1/app_state?id=eq.${ROW}&version=eq.${version}`, { method: 'PATCH', headers: h, body: JSON.stringify({ overlay, version: version + 1, updated_at: new Date().toISOString() }) });
  if (!r.ok) throw new Error(`update state ${r.status}: ${await r.text()}`);
  return (await r.json()).length === 1; // false = someone else wrote first
}
