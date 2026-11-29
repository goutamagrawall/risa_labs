// AI Growth Analyst & Copilot. The LLM never sees raw tables up front: it must call tools that run the
// same engine as the dashboard, on the current saved data, at a chosen as-of date. Writes are only
// *proposed*; the user confirms them in the UI, which then calls /api/mutate.
import { snapshot, runQuery, calculate, QUERYABLE, DATA_LIMITS, insights as _ins } from './engine.js';
import { ACTIONS } from './mutations.js';

export const env = (k) => (globalThis.Deno?.env?.get?.(k)) ?? (globalThis.process?.env?.[k]);
const MODELS = [env('GEMINI_MODEL'), 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'].filter(Boolean);
const MAX_STEPS = 8;

const L = (n) => (n == null ? null : `₹${(n / 1e5).toFixed(2)}L`);

export const TOOL_DECLS = [
  { name: 'get_overview', description: 'Headline KPIs vs targets, brand-level funnel, cash projection summary and the titles of current diagnostic alerts, at an as-of date. Call this first for broad questions.', parameters: { type: 'object', properties: { as_of: { type: 'string', description: 'YYYY-MM-DD (IST end of day). Omit for the dashboard as-of date.' } } } },
  { name: 'get_campaign_performance', description: 'Full funnel per acquisition campaign: touches, contacts, brands, replies by outcome, meetings, qualified brands, opportunities, won/lost/withdrawn, confirmed cash and in-kind, open pipeline, win rates, bottleneck step, budget/spend if entered.', parameters: { type: 'object', properties: { campaign: { type: 'string', description: 'Campaign name or id (partial match ok). Omit for all campaigns.' }, as_of: { type: 'string' } } } },
  { name: 'query_data', description: 'Flexible filter/group/aggregate over the current data for questions the other tools do not cover. Tables and fields: ' + Object.entries(QUERYABLE).map(([k, v]) => `${k}: ${v}`).join(' || '), parameters: { type: 'object', properties: {
    table: { type: 'string', enum: Object.keys(QUERYABLE) },
    filters: { type: 'array', items: { type: 'object', properties: { field: { type: 'string' }, op: { type: 'string', enum: ['eq', 'ne', 'in', 'contains', 'gt', 'gte', 'lt', 'lte', 'is_null', 'not_null'] }, value: { type: 'string', description: 'Value; for op=in use comma-separated values' } }, required: ['field'] } },
    group_by: { type: 'array', items: { type: 'string' } },
    metrics: { type: 'array', items: { type: 'string' }, description: 'count | count_distinct:field | sum:field | avg:field | min:field | max:field | median:field' },
    fields: { type: 'array', items: { type: 'string' }, description: 'Columns to return when not aggregating' },
    sort_by: { type: 'string' }, sort_dir: { type: 'string', enum: ['asc', 'desc'] }, limit: { type: 'integer' }, as_of: { type: 'string' } }, required: ['table'] } },
  { name: 'get_forecast', description: 'Projected partnerships and cash before the festival: confirmed so far + probability-weighted open pipeline, collection-rate assumption, stage win rates, days to festival, and the open deals ranked by expected value (with P(win), stale days, whether they can still close in time). Optional what-if collection_rate.', parameters: { type: 'object', properties: { as_of: { type: 'string' }, collection_rate: { type: 'number', description: 'What-if fraction 0-1' } } } },
  { name: 'get_recommendations', description: 'Rule-based diagnosis with evidence: campaigns to scale/stop, qualified brands without deals, stale deals, deals that cannot close in time, qualification-gate problems, positive replies without meetings, target gap, owner load. Each item has a suggested task.', parameters: { type: 'object', properties: { as_of: { type: 'string' } } } },
  { name: 'compare_dates', description: 'Compare KPIs and per-campaign metrics between two as-of dates to explain what changed and trends.', parameters: { type: 'object', properties: { from_date: { type: 'string' }, to_date: { type: 'string' } }, required: ['from_date', 'to_date'] } },
  { name: 'calculate', description: 'Exact arithmetic. Use for every derived number (ratios, gaps, growth, what-ifs). Supports + - * / ^ % ( ).', parameters: { type: 'object', properties: { expression: { type: 'string' } }, required: ['expression'] } },
  { name: 'get_data_dictionary', description: 'What the data contains, its known limits (what it cannot answer), the event dates, targets history, and the app assumptions (collection rate, cash goal, stale threshold).' },
  { name: 'propose_task', description: 'Propose ONE trackable task for the management tool. It is NOT created until the user clicks Confirm. Use after a recommendation the user wants to act on.', parameters: { type: 'object', properties: { title: { type: 'string' }, owner_name: { type: 'string' }, due_date: { type: 'string', description: 'YYYY-MM-DD' }, priority: { type: 'string', enum: ['high', 'medium', 'low'] }, campaign_id: { type: 'string' }, rationale: { type: 'string', description: 'Evidence behind the task' } }, required: ['title', 'owner_name', 'rationale'] } },
  { name: 'propose_change', description: 'Propose a data change (campaign status/budget, opportunity stage/value/owner, brand qualification, targets, settings, task update). NOT applied until the user confirms. action must be one of: update_campaign, update_opportunity, update_qualification, set_targets, update_settings, update_task.', parameters: { type: 'object', properties: { action: { type: 'string', enum: ['update_campaign', 'update_opportunity', 'update_qualification', 'set_targets', 'update_settings', 'update_task'] }, payload_json: { type: 'string', description: 'JSON object of fields, e.g. {"campaign_id":"SC01","status":"paused"} or {"opportunity_id":"O048","stage":"lost"}' }, summary: { type: 'string', description: 'One line describing the change for the user' } }, required: ['action', 'payload_json', 'summary'] } },
];

function systemPrompt(snap, tables) {
  const team = [...new Set(snap.campaigns.map((c) => c.owner_name).concat(snap.opportunities.map((o) => o.owner_name)))].filter(Boolean).join(', ');
  return `You are the embedded Growth Analyst & Copilot inside the "Sponsor Growth Center" for a college festival sponsorship team.
Context: event "${snap.event.event_name}" (${snap.event.event_starts_at.slice(0, 10)} to ${snap.event.event_ends_at.slice(0, 10)}, IST). Source records cover ${snap.event.history_start.slice(0, 10)}–${snap.event.history_end.slice(0, 10)}. The dashboard as-of date is ${snap.as_of}. Team members: ${team}. Campaigns: ${snap.campaigns.map((c) => `${c.sponsor_campaign_id} ${c.campaign_name} (${c.channel}, owner ${c.owner_name}, status ${c.status})`).join('; ')}.
Goal of the team: maximise sponsorship CASH COLLECTED before the festival.

RULES
1. Ground every number in a tool result from THIS conversation turn or an earlier one. Never use generic knowledge or invent figures. If you have not called a tool for a number, call one.
2. Use the calculate tool for any arithmetic you report (ratios, gaps, percentages, what-ifs).
3. Distinguish EVIDENCE (from data) from ASSUMPTION (e.g. collection rate, cash goal, P(win) model) explicitly. Confirmed value is reported partnership value, not bank receipt; there is no payment data.
4. If the data cannot answer (e.g. cost per deal without spend, why a deal was lost, causal impact of activations, anything after the as-of date), say so plainly, say what data would be needed, and offer the closest answer the data does support. Do not guess.
5. Populations differ: touches/attempts ≠ contacts ≠ brands ≠ qualified brands ≠ opportunities ≠ confirmed partnerships. Name the population you are counting.
6. Respect the as-of date: questions about "now" use ${snap.as_of}. For "what did we know on <date>" pass as_of. Never use information after an as-of date to judge that date.
7. Recommendations: say what to scale, change or stop, with the evidence and a measurable threshold. When the user wants to act, use propose_task or propose_change; tell them to confirm in the card. Never claim something was created or changed unless the user confirmed.
8. Follow-ups refer to earlier turns; keep context. If a question is ambiguous (which campaign? which metric?), state the interpretation you used, or ask one short question.
9. Style: concise and decision-oriented. Lead with the answer in 1–2 sentences, then key numbers (₹ in lakh, 2 decimals, e.g. ₹7.85L), then "Evidence:" and if relevant "Assumptions/limits:". Use short bullet lists; no long preambles. Mention the as-of date used.`;
}

function pick(snapCache, tables, asOf) {
  const k = asOf || '_';
  if (!snapCache[k]) snapCache[k] = snapshot(tables, asOf || undefined);
  return snapCache[k];
}

function findCampaign(snap, q) {
  if (!q) return null; const s = String(q).toLowerCase();
  return snap.funnels.filter((f) => f.campaign_id.toLowerCase() === s || f.campaign_name.toLowerCase().includes(s) || f.channel.toLowerCase() === s);
}

export function runTool(name, args, ctx) {
  const { tables, defaultAsOf, cache } = ctx;
  const asOf = args.as_of || defaultAsOf;
  const snap = () => pick(cache, tables, asOf);
  switch (name) {
    case 'get_overview': {
      const s = snap(); const p = s.projection;
      return { as_of: s.as_of, days_to_festival: p.days_to_festival, goals: s.goals, kpis: s.kpis, brand_funnel: s.funnel,
        projection: { confirmed_partnerships: p.confirmed_partnerships, confirmed_cash: L(p.confirmed_cash_inr), confirmed_in_kind: L(p.confirmed_in_kind_inr), projected_partnerships: p.projected_partnerships, projected_confirmed_cash: L(p.projected_confirmed_cash_inr), projected_cash_collected: L(p.projected_cash_collected_inr), collection_rate_assumption: p.collection_rate_assumption, cash_collected_actual: 'not in data' },
        alerts: s.insights.map((i) => `${i.kind.toUpperCase()}: ${i.title}`), task_count: s.tasks.length, open_tasks: s.tasks.filter((x) => x.status !== 'done').length };
    }
    case 'get_campaign_performance': {
      const s = snap(); const list = args.campaign ? findCampaign(s, args.campaign) : s.funnels;
      if (!list || !list.length) return { error: `No campaign matches "${args.campaign}". Campaigns: ${s.funnels.map((f) => f.campaign_name).join(', ')}` };
      return { as_of: s.as_of, note: 'touches = root outreach/introduction/inbound events; attribution = originating campaign. budget/spend are null unless entered in the app (not in source).', campaigns: list.map(({ qualification_mix, ...f }) => ({ ...f, qualification_mix })) };
    }
    case 'query_data': {
      const s = snap();
      const filters = (args.filters || []).map((f) => ({ ...f, value: f.op === 'in' && typeof f.value === 'string' ? f.value.split(',').map((x) => x.trim()) : (f.value !== undefined && f.value !== '' && !isNaN(Number(f.value)) && !/^\d{4}-/.test(f.value) && !['true', 'false'].includes(f.value) ? Number(f.value) : f.value === 'true' ? true : f.value === 'false' ? false : f.value) }));
      return runQuery(s, { ...args, filters });
    }
    case 'get_forecast': {
      const s = snap(); const p = s.projection; const cr = args.collection_rate ?? p.collection_rate_assumption;
      return { as_of: s.as_of, method: p.method, days_to_festival: p.days_to_festival, goals: { partnerships: s.goals.confirmed_partnerships_goal, cash_goal_assumption: L(s.goals.cash_goal_inr) },
        confirmed_partnerships: p.confirmed_partnerships, confirmed_cash: L(p.confirmed_cash_inr), confirmed_in_kind: L(p.confirmed_in_kind_inr), expected_additional_partnerships: p.expected_additional_partnerships, expected_additional_cash: L(p.expected_additional_cash_inr),
        projected_partnerships: p.projected_partnerships, projected_confirmed_cash: L(p.projected_confirmed_cash_inr), collection_rate_used: cr, projected_cash_collected: L(Math.round(p.projected_confirmed_cash_inr * cr)),
        stage_win_rates: p.stage_win_rates, median_days_to_confirm_from_stage: p.median_days_to_confirm_from_stage,
        open_deals_by_expected_value: p.open_opps.slice(0, 15).map((o) => ({ opportunity_id: o.opportunity_id, brand: o.brand_name, campaign: o.campaign_name, stage: o.stage, owner: o.owner_name, proposed: o.proposed_value_inr, p_win: o.p_win, expected: o.expected_value_inr, days_in_stage: o.days_in_stage, can_close_before_event: o.can_close_before_event })), open_deals_total: p.open_opps.length,
        backtest_note: 'Model backtest on source data: projected 18.3 partnerships on 2025-03-01 and 26.2 on 2025-03-15 vs 24 actual.', cash_collected_note: p.cash_collected_note };
    }
    case 'get_recommendations': { const s = snap(); return { as_of: s.as_of, recommendations: s.insights.map(({ brands, ...i }) => ({ ...i, brands: brands ? brands.slice(0, 20) : undefined })) }; }
    case 'compare_dates': {
      const a = pick(cache, tables, args.from_date), b = pick(cache, tables, args.to_date);
      const d = {}; for (const k of Object.keys(b.kpis)) if (typeof b.kpis[k] === 'number') d[k] = { from: a.kpis[k], to: b.kpis[k], change: b.kpis[k] - (a.kpis[k] || 0) };
      return { from: a.as_of, to: b.as_of, kpis: d, campaigns: b.funnels.map((f) => { const g = a.funnels.find((x) => x.campaign_id === f.campaign_id) || {}; return { campaign: f.campaign_name, touches: [g.touches || 0, f.touches], qualified: [g.qualified_brands || 0, f.qualified_brands], opps: [g.opportunities || 0, f.opportunities], won: [g.won_deals || 0, f.won_deals], confirmed_inr: [g.confirmed_value_inr || 0, f.confirmed_value_inr] }; }), targets: { from: a.goals.target_version, to: b.goals.target_version } };
    }
    case 'calculate': return calculate(args.expression);
    case 'get_data_dictionary': { const s = snap(); return { tables: QUERYABLE, data_limits: DATA_LIMITS, event: s.event, targets_history: s.targets_history, assumptions: s.settings, source_rules: 'Exact duplicate rows (import retries) removed; latest history version <= as-of per entity; no look-ahead.' }; }
    case 'propose_task': {
      const s = snap();
      const t = { title: args.title, owner_name: args.owner_name, due_date: args.due_date || null, priority: args.priority || 'medium', campaign_id: args.campaign_id || null, source: 'ai_copilot', notes: args.rationale || '' };
      const pa = { id: `pa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, action: 'create_task', payload: t, summary: `Create task: ${t.title} → ${t.owner_name}${t.due_date ? ` (due ${t.due_date})` : ''}` };
      ctx.pending.push(pa); return { status: 'awaiting_user_confirmation', pending_action: pa, as_of: s.as_of };
    }
    case 'propose_change': {
      if (!ACTIONS.includes(args.action)) return { error: 'action not allowed' };
      let payload; try { payload = JSON.parse(args.payload_json || '{}'); } catch { return { error: 'payload_json is not valid JSON' }; }
      const pa = { id: `pa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, action: args.action, payload: { ...payload, by: 'ai_copilot' }, summary: args.summary };
      ctx.pending.push(pa); return { status: 'awaiting_user_confirmation', pending_action: pa };
    }
    default: return { error: `unknown tool ${name}` };
  }
}

async function callGemini(model, body, key) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body) });
  const txt = await r.text();
  if (!r.ok) { const e = new Error(`Gemini ${model} ${r.status}: ${txt.slice(0, 300)}`); e.status = r.status; throw e; }
  return JSON.parse(txt);
}

// llm: optional injectable function (for tests) with signature (body) => response JSON
export async function chat({ tables, messages, asOf, llm }) {
  const key = env('GEMINI_API_KEY') || env('GOOGLE_API_KEY');
  if (!llm && !key) return { reply: 'The AI copilot is not configured: set the GEMINI_API_KEY secret on the Supabase Edge Function (free key from Google AI Studio). All dashboard features work without it.', tool_trace: [], pending_actions: [], error: 'no_key' };
  const cache = {}; const base = pick(cache, tables, asOf);
  const ctx = { tables, defaultAsOf: base.as_of, cache, pending: [] };
  const contents = [];
  for (const m of messages.slice(-20)) { // merge consecutive same-role turns (e.g. confirmation notes)
    const role = m.role === 'assistant' ? 'model' : 'user'; const text = String(m.content || '').slice(0, 6000);
    if (contents.length && contents[contents.length - 1].role === role) contents[contents.length - 1].parts[0].text += '\n\n' + text;
    else contents.push({ role, parts: [{ text }] });
  }
  while (contents.length && contents[0].role !== 'user') contents.shift();
  const body = { systemInstruction: { parts: [{ text: systemPrompt(base, tables) }] }, contents, tools: [{ functionDeclarations: TOOL_DECLS }], generationConfig: { temperature: 0.2 } };
  const trace = []; let modelUsed = null; let candidates = [...MODELS];
  for (let step = 0; step < MAX_STEPS; step++) {
    let res;
    if (llm) res = await llm(body);
    else {
      let lastErr;
      for (const m of candidates) {
        try { res = await callGemini(m, body, key); modelUsed = m; candidates = [m]; break; }
        catch (e) { lastErr = e; if (![404, 429, 400, 503, 500].includes(e.status)) break; }
      }
      if (!res) return { reply: `The AI service returned an error (${lastErr?.message?.slice(0, 160)}). Please retry in a minute; dashboard numbers are unaffected.`, tool_trace: trace, pending_actions: ctx.pending, error: 'llm_error' };
    }
    const cand = res.candidates && res.candidates[0];
    const content = cand && cand.content; const parts = (content && content.parts) || [];
    const calls = parts.filter((p) => p.functionCall);
    if (!calls.length) {
      const text = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('').trim();
      return { reply: text || '(No answer was produced. Try rephrasing.)', tool_trace: trace, pending_actions: ctx.pending, model: modelUsed, as_of: base.as_of };
    }
    contents.push(content); // keep model turn verbatim (preserves thought signatures)
    const responses = [];
    for (const p of calls) {
      const { name, args = {} } = p.functionCall; let out;
      try { out = runTool(name, args, ctx); } catch (e) { out = { error: e.message }; }
      const js = JSON.stringify(out); const trimmed = js.length > 24000 ? { truncated: true, preview: js.slice(0, 24000) } : out;
      trace.push({ tool: name, args, ok: !out.error, summary: out.error ? out.error : summarize(name, out) });
      responses.push({ functionResponse: { name, response: { result: trimmed } } });
    }
    contents.push({ role: 'user', parts: responses });
  }
  return { reply: 'I needed more steps than allowed to answer that. Please narrow the question (e.g. one campaign or one metric).', tool_trace: trace, pending_actions: ctx.pending, model: modelUsed };
}

function summarize(name, out) {
  if (name === 'query_data') return `${out.table}: ${out.matched_rows} rows matched (as of ${out.as_of})`;
  if (name === 'calculate') return `${out.expression} = ${out.result}`;
  if (name === 'get_campaign_performance') return `${out.campaigns?.length} campaign(s) as of ${out.as_of}`;
  if (name.startsWith('propose')) return 'awaiting your confirmation';
  if (out.as_of) return `as of ${out.as_of}`;
  return 'ok';
}
