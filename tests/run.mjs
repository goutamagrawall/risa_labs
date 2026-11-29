// Offline tests: engine invariants, mutations, chatbot tool layer, agent loop with a scripted fake LLM.
import assert from 'assert';
import base from '../public/data/base.json' with { type: 'json' };
import { mergeData, snapshot, emptyOverlay } from '../supabase/functions/api/lib/engine.js';
import { applyAction } from '../supabase/functions/api/lib/mutations.js';
import { chat, runTool, TOOL_DECLS } from '../supabase/functions/api/lib/agent.js';
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

// 1. source invariants
const T0 = mergeData(base, null); const s0 = snapshot(T0, '2025-04-20');
ok(s0.kpis.confirmed_partnerships === 24, 'confirmed partnerships = 24');
ok(s0.kpis.confirmed_cash_inr === 2000000 && s0.kpis.confirmed_in_kind_inr === 240000, 'cash 20L, in-kind 2.4L');
ok(s0.kpis.qualified_brands === 60, 'qualified brands 60');
ok(s0.goals.confirmed_partnerships_goal === 28 && snapshot(T0, '2025-03-14').goals.confirmed_partnerships_goal === 20, 'target versioning by date');
ok(s0.interactions.length === 950 && s0.opportunity_history.length === 228 && s0.qualification_history.length === 433, 'dedupe of import retries');
ok(snapshot(T0, '2025-03-10').opportunities.find((o) => o.opportunity_id === 'O006').stage === 'partner_confirmed' && s0.opportunities.find((o) => o.opportunity_id === 'O006').stage === 'withdrawn', 'no look-ahead: O006 confirmed on 10 Mar, withdrawn later');
ok(s0.funnels.filter((f) => ['SC01', 'SC03', 'SC06'].includes(f.campaign_id)).every((f) => f.won_deals === 0), 'cold channels 0 wins');

// 2. mutations change analytics
let ov = emptyOverlay();
let r = applyAction(base, ov, 'update_opportunity', { opportunity_id: 'O048', stage: 'partner_confirmed', confirmed_value_inr: 90000 }, '2025-04-05'); ov = r.overlay;
let s1 = snapshot(mergeData(base, ov), '2025-04-20');
ok(s1.kpis.confirmed_partnerships === 25 && s1.kpis.confirmed_cash_inr === 2090000, 'stage change updates KPIs');
ok(snapshot(mergeData(base, ov), '2025-04-04').opportunities.find((o) => o.opportunity_id === 'O048').stage !== 'partner_confirmed', 'change stamped on as-of date, invisible before it');
r = applyAction(base, ov, 'update_campaign', { campaign_id: 'SC01', status: 'paused', budget_inr: 50000, spend_inr: 42000 }, '2025-04-20'); ov = r.overlay;
ok(snapshot(mergeData(base, ov), '2025-04-20').funnels.find((f) => f.campaign_id === 'SC01').status === 'paused', 'campaign edit');
r = applyAction(base, ov, 'create_task', { title: 'Open deals for qualified brands', owner_name: 'Riya Kapoor', due_date: '2025-04-22', priority: 'high' }, '2025-04-20'); ov = r.overlay;
ok(mergeData(base, ov).tasks.length === 1, 'task created');
r = applyAction(base, ov, 'update_task', { task_id: ov.tasks[0].task_id, status: 'done' }, '2025-04-20'); ov = r.overlay;
ok(ov.tasks[0].status === 'done', 'task updated');
r = applyAction(base, ov, 'create_brand', { brand_name: 'Zenith Mumbai Foods', industry: 'Food and beverage', owner_name: 'Nisha Rao', contact_name: 'A. Test' }, '2025-04-20'); ov = r.overlay;
r = applyAction(base, ov, 'update_qualification', { brand_name: 'Zenith Mumbai Foods', status: 'qualified', campaign_id: 'SC05' }, '2025-04-20'); ov = r.overlay;
r = applyAction(base, ov, 'create_opportunity', { brand_name: 'Zenith Mumbai Foods', campaign_id: 'SC05', proposed_value_inr: 120000 }, '2025-04-20'); ov = r.overlay;
let s2 = snapshot(mergeData(base, ov), '2025-04-20');
ok(s2.kpis.qualified_brands === 61 && s2.funnels.find((f) => f.campaign_id === 'SC05').opportunities === 10, 'new brand → qualified → opportunity flows into funnel');
r = applyAction(base, ov, 'set_targets', { confirmed_partnerships_goal: 35 }, '2025-04-20'); ov = r.overlay;
ok(snapshot(mergeData(base, ov), '2025-04-20').goals.confirmed_partnerships_goal === 35, 'targets version');
assert.throws(() => applyAction(base, ov, 'update_opportunity', { opportunity_id: 'O048', stage: 'won' }, '2025-04-20'), /stage must be/); n++;
assert.throws(() => applyAction(base, ov, 'update_settings', { collection_rate: 1.5 }, '2025-04-20')); n++;
r = applyAction(base, ov, 'reset', {}, '2025-04-20');
ok(snapshot(mergeData(base, r.overlay), '2025-04-20').kpis.confirmed_partnerships === 24, 'reset restores source');

// 3. tool layer
const ctx = { tables: T0, defaultAsOf: '2025-04-20', cache: {}, pending: [] };
const q = runTool('query_data', { table: 'opportunities', filters: [{ field: 'stage', op: 'eq', value: 'partner_confirmed' }, { field: 'support_type', value: 'cash' }], metrics: ['count', 'sum:confirmed_value_inr', 'avg:confirmed_value_inr'] }, ctx);
ok(q.rows[0].count === 20 && q.rows[0]['sum:confirmed_value_inr'] === 2000000, 'query cash deals');
const q2 = runTool('query_data', { table: 'opportunities', filters: [{ field: 'proposed_value_inr', op: 'gte', value: '100000' }, { field: 'is_open', value: 'true' }], fields: ['brand_name', 'proposed_value_inr'] }, ctx);
ok(q2.matched_rows === 1, 'numeric+boolean filter coercion (only Cedar Pantry 110k open >=1L)');
const q3 = runTool('query_data', { table: 'brands', filters: [{ field: 'industry', op: 'in', value: 'Media, Mobility' }], metrics: ['count'] }, ctx);
ok(q3.rows[0].count === 71, 'in filter');
ok(runTool('get_campaign_performance', { campaign: 'creator' }, ctx).campaigns[0].won_deals === 9, 'fuzzy campaign');
ok(runTool('get_campaign_performance', { campaign: 'tiktok' }, ctx).error, 'unknown campaign → error lists options');
ok(runTool('compare_dates', { from_date: '2025-03-01', to_date: '2025-04-01' }, ctx).kpis.confirmed_partnerships.change === 13, 'compare dates');
ok(runTool('calculate', { expression: '28-24' }, ctx).result === 4, 'calc');
ok(runTool('get_forecast', { as_of: '2025-03-15', collection_rate: 0.9 }, ctx).collection_rate_used === 0.9, 'forecast what-if');
runTool('propose_task', { title: 'X', owner_name: 'Riya Kapoor', rationale: 'y' }, ctx);
ok(ctx.pending.length === 1 && ctx.pending[0].action === 'create_task', 'propose only (no write)');
ok(TOOL_DECLS.every((d) => d.name && d.description), 'tool declarations');

// 4. agent loop with a scripted fake LLM (verifies function-calling plumbing + confirmation flow)
const script = [
  (b) => ({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'get_campaign_performance', args: {} } }] } }] }),
  (b) => { const fr = b.contents.at(-1).parts[0].functionResponse; assert.ok(fr.response.result.campaigns.length === 6); return { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'propose_task', args: { title: 'Pause Brand Discovery Email', owner_name: 'Kabir Shah', rationale: '0 wins' } } }] } }] }; },
  (b) => ({ candidates: [{ content: { role: 'model', parts: [{ text: 'Cold email: 0 of 11 opportunities won. I proposed a task — confirm it in the card.' }] } }] }),
];
let i = 0; const out = await chat({ tables: T0, messages: [{ role: 'user', content: 'Which campaign should we stop?' }], asOf: '2025-04-20', llm: async (b) => script[i++](b) });
ok(out.reply.includes('0 of 11') && out.tool_trace.length === 2 && out.pending_actions.length === 1, 'agent loop + pending action');
const nokey = await chat({ tables: T0, messages: [{ role: 'user', content: 'hi' }] });
ok(nokey.error === 'no_key', 'no key → honest message');
console.log(`All ${n} checks passed.`);
// browser copy of the engine must be identical to the server copy
import fs from 'fs';
assert.strictEqual(fs.readFileSync('public/lib/engine.js', 'utf8'), fs.readFileSync('supabase/functions/api/lib/engine.js', 'utf8'), 'public/lib/engine.js out of sync: run npm run sync');
console.log('Engine copies in sync.');
