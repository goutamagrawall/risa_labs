// Sponsor Growth Center — analytics engine.
// One module, used by the browser dashboard AND the server-side AI copilot,
// so the chatbot can never quote a number the dashboard would not show.
// Rules implemented from the dataset "Read me":
//  - identical source rows with the same stable ID are import retries -> deduplicated
//  - histories are full-state versions -> latest version <= as-of cut-off per entity
//  - a selected date means end of that day in Asia/Kolkata; nothing after it may leak in
//  - attempts, contacts, brands, qualified brands and confirmed partnerships are different populations
//  - confirmed value is reported value, NOT bank receipt; cash collected is modelled, never asserted

export const STAGES = ['prospecting', 'contacted', 'proposal_sent', 'negotiating', 'partner_confirmed', 'lost', 'withdrawn'];
export const OPEN_STAGES = ['prospecting', 'contacted', 'proposal_sent', 'negotiating'];
export const CLOSED_STAGES = ['partner_confirmed', 'lost', 'withdrawn'];
export const QUAL_STATES = ['unreviewed', 'engaged', 'qualified', 'unqualified', 'dormant'];
const ROOT_EVENTS = ['outreach_sent', 'introduction_received', 'web_inbound'];
const DAY = 86400000;

export const DEFAULT_SETTINGS = {
  collection_rate: 0.85,          // ASSUMPTION: share of confirmed cash collected before the festival
  cash_goal_inr: 3715552,         // ASSUMPTION: plan cash goal (base case of the 2027 model); source has no cash goal
  stale_days: 7,                  // open opportunity with no stage change for this many days = stale
  lead_sla_hours: 48,             // qualified brand should have an opportunity within this window
  prior_strength: 3,              // Bayesian shrinkage strength for campaign win rates
};

// ---------- time helpers ----------
export const t = (s) => (s ? Date.parse(s) : NaN);
export function endOfDayIST(dateStr) {
  // dateStr 'YYYY-MM-DD' -> epoch ms of 23:59:59.999 IST that day
  return Date.parse(`${dateStr}T23:59:59.999+05:30`);
}
export function istDate(ms) {
  const d = new Date(ms + 5.5 * 3600000);
  return d.toISOString().slice(0, 10);
}
export const days = (a, b) => (b - a) / DAY;
const round = (x, n = 1) => (x == null || isNaN(x) ? null : Math.round(x * 10 ** n) / 10 ** n);
const pct = (a, b) => (b ? round((100 * a) / b, 1) : null);
const sum = (arr, f) => arr.reduce((s, r) => s + (f(r) || 0), 0);
const uniq = (arr) => [...new Set(arr.filter((v) => v != null))];
const groupBy = (arr, f) => arr.reduce((m, r) => { const k = f(r); (m[k] ||= []).push(r); return m; }, {});
const idKey = { interactions: 'interaction_id', qualification_history: 'history_id', opportunity_history: 'history_id', opportunities: 'opportunity_id', brands: 'brand_id', contacts: 'contact_id', campaigns: 'sponsor_campaign_id', targets: 'target_version', activations: 'activation_id' };

// ---------- merge source + persisted changes ----------
export function emptyOverlay() {
  return { version: 1, rows: {}, campaign_edits: {}, tasks: [], settings: {}, log: [] };
}

export function mergeData(base, overlay) {
  const ov = overlay || emptyOverlay();
  const tables = {};
  for (const k of Object.keys(idKey)) {
    tables[k] = [...(base[k] || []).map((r) => ({ ...r, _src: 'source' })), ...((ov.rows && ov.rows[k]) || []).map((r) => ({ ...r, _src: 'app' }))];
  }
  // campaign edits are field-level overrides (budget, status, owner, notes, planned dates)
  tables.campaigns = tables.campaigns.map((c) => ({ budget_inr: null, spend_inr: null, status: 'active', notes: '', ...c, ...((ov.campaign_edits || {})[c.sponsor_campaign_id] || {}) }));
  tables.event = base.event;
  tables.tasks = (ov.tasks || []).filter((x) => !x.deleted);
  tables.settings = { ...DEFAULT_SETTINGS, ...(ov.settings || {}) };
  tables.log = ov.log || [];
  tables.field_guide = base.field_guide || [];
  return tables;
}

// ---------- data quality + dedupe ----------
function dedupe(rows, key) {
  const seen = new Map(); const out = []; let exact = 0; const conflicts = [];
  for (const r of rows) {
    const id = r[key];
    if (id == null) { out.push(r); continue; }
    if (!seen.has(id)) { seen.set(id, r); out.push(r); continue; }
    const a = JSON.stringify({ ...seen.get(id), _src: 0 }), b = JSON.stringify({ ...r, _src: 0 });
    if (a === b) exact++; else conflicts.push(id);
  }
  return { rows: out, exact, conflicts };
}

export function qualityReport(tables) {
  const rep = [];
  for (const [k, key] of Object.entries(idKey)) {
    if (k === 'targets') continue;
    const d = dedupe(tables[k], key);
    rep.push({ table: k, rows: tables[k].length, unique: d.rows.length, exact_duplicates_removed: d.exact, same_id_different_payload: d.conflicts.length });
  }
  return rep;
}

// ---------- build an as-of snapshot ----------
export function snapshot(tables, asOfDate) {
  const ev = tables.event[0];
  const asOfStr = asOfDate || istDate(t(ev.history_end));
  const cut = endOfDayIST(asOfStr);
  const S = tables.settings;
  const D = {};
  for (const [k, key] of Object.entries(idKey)) D[k] = dedupe(tables[k], key).rows;

  const alive = (r, f = 'created_at') => !r[f] || t(r[f]) <= cut;
  const brands = D.brands.filter((r) => alive(r));
  const contacts = D.contacts.filter((r) => alive(r));
  const campaigns = D.campaigns.filter((r) => alive(r));
  const interactions = D.interactions.filter((r) => t(r.occurred_at) <= cut);
  const qh = D.qualification_history.filter((r) => t(r.effective_at) <= cut).sort((a, b) => t(a.effective_at) - t(b.effective_at));
  const oh = D.opportunity_history.filter((r) => t(r.effective_at) <= cut).sort((a, b) => t(a.effective_at) - t(b.effective_at));
  const opps = D.opportunities.filter((r) => alive(r));
  const activations = D.activations.filter((r) => t(r.linked_at) <= cut);
  const targets = D.targets.filter((r) => t(r.effective_at) <= cut).sort((a, b) => t(a.effective_at) - t(b.effective_at));
  const target = targets[targets.length - 1] || null;

  const brandById = Object.fromEntries(brands.map((b) => [b.brand_id, b]));
  const campById = Object.fromEntries(campaigns.map((c) => [c.sponsor_campaign_id, c]));
  const contactById = Object.fromEntries(contacts.map((c) => [c.contact_id, c]));

  // latest qualification per brand
  const qualLatest = {};
  for (const r of qh) qualLatest[r.brand_id] = r;

  // opportunity state
  const ohBy = groupBy(oh, (r) => r.opportunity_id);
  const oppState = opps.map((o) => {
    const h = ohBy[o.opportunity_id] || [];
    const last = h[h.length - 1];
    const firstAt = {}; for (const r of h) if (!(r.stage in firstAt)) firstAt[r.stage] = r.effective_at;
    const stage = last ? last.stage : 'prospecting';
    const lastChange = last ? t(last.effective_at) : t(o.created_at);
    const q = qualLatest[o.brand_id];
    const qAtCreate = [...qh].filter((r) => r.brand_id === o.brand_id && t(r.effective_at) <= t(o.created_at)).pop();
    return {
      opportunity_id: o.opportunity_id, opportunity_name: o.opportunity_name, brand_id: o.brand_id, brand_name: o.brand_name,
      industry: brandById[o.brand_id]?.industry || null,
      campaign_id: o.sponsor_campaign_id, campaign_name: o.originating_campaign_name, channel: campById[o.sponsor_campaign_id]?.channel || null,
      support_type: o.support_type, primary_contact: o.primary_contact_name,
      primary_contact_title: contactById[o.primary_contact_id]?.job_title || null,
      owner_name: last?.owner_name || null, stage, is_open: OPEN_STAGES.includes(stage),
      proposed_value_inr: last?.proposed_value_inr ?? 0, confirmed_value_inr: stage === 'partner_confirmed' ? (last?.confirmed_value_inr ?? 0) : 0,
      created_at: o.created_at, last_stage_change_at: last?.effective_at || o.created_at,
      days_in_stage: round(days(lastChange, cut), 1), age_days: round(days(t(o.created_at), cut), 1),
      ever_confirmed: h.some((r) => r.stage === 'partner_confirmed'), stage_path: h.map((r) => r.stage),
      first_reached: firstAt, brand_qualification_now: q?.qualification_status || 'none',
      brand_qualification_at_creation: qAtCreate?.qualification_status || 'none',
      value_changed: uniq(h.map((r) => r.proposed_value_inr)).length > 1,
    };
  });

  // ---- empirical stage -> win probabilities and cycle times (only data <= cut) ----
  const closed = oppState.filter((o) => CLOSED_STAGES.includes(o.stage));
  // Survivorship fix: wins close fast while losses linger open. An open deal stuck >= 2x stale_days
  // is counted as 'resolved, not won' when estimating win rates, so early-period rates are not inflated.
  const isDeadOpen = (o) => o.is_open && o.days_in_stage >= 2 * S.stale_days;
  for (const o of oppState) o.resolved = CLOSED_STAGES.includes(o.stage) || isDeadOpen(o);
  const resolved = oppState.filter((o) => o.resolved);
  const stageWin = {};
  for (const s of OPEN_STAGES) {
    const reached = resolved.filter((o) => s in o.first_reached);
    const w = reached.filter((o) => o.stage === 'partner_confirmed').length;
    stageWin[s] = { reached_and_resolved: reached.length, won: w, p: reached.length >= 5 ? w / reached.length : null };
  }
  const fallbackP = { prospecting: 0.3, contacted: 0.4, proposal_sent: 0.5, negotiating: 0.65 };
  const won = oppState.filter((o) => o.ever_confirmed);
  const toConfirm = {};
  for (const s of OPEN_STAGES) {
    const ds = won.filter((o) => o.first_reached[s]).map((o) => days(t(o.first_reached[s]), t(o.first_reached.partner_confirmed)));
    ds.sort((a, b) => a - b);
    toConfirm[s] = ds.length ? round(ds[Math.floor(ds.length / 2)], 1) : { prospecting: 10, contacted: 7.5, proposal_sent: 4.5, negotiating: 2 }[s];
  }

  // ---- per-campaign funnels ----
  const intBy = groupBy(interactions, (r) => r.sponsor_campaign_id);
  const qualByCamp = groupBy(Object.values(qualLatest), (r) => r.sponsor_campaign_id);
  const oppByCamp = groupBy(oppState, (o) => o.campaign_id);
  const allClosedWinRate = resolved.length ? resolved.filter((o) => o.stage === 'partner_confirmed').length / resolved.length : 0.4;
  const funnels = campaigns.map((c) => {
    const id = c.sponsor_campaign_id; const I = intBy[id] || []; const roots = I.filter((r) => ROOT_EVENTS.includes(r.event_type));
    const replies = I.filter((r) => r.event_type === 'replied');
    const outcome = (o) => replies.filter((r) => r.outcome === o).length;
    const Q = qualByCamp[id] || []; const O = oppByCamp[id] || [];
    const cl = O.filter((o) => CLOSED_STAGES.includes(o.stage)); const w = O.filter((o) => o.stage === 'partner_confirmed');
    const rs = O.filter((o) => o.resolved);
    const k = S.prior_strength; const shrunk = (w.length + k * allClosedWinRate) / (rs.length + k);
    const f = {
      campaign_id: id, campaign_name: c.campaign_name, channel: c.channel, owner_name: c.owner_name, status: c.status,
      budget_inr: c.budget_inr, spend_inr: c.spend_inr,
      touches: roots.length, attempts: uniq(I.map((r) => r.attempt_id)).length,
      contacts_touched: uniq(roots.map((r) => r.contact_id)).length, brands_touched: uniq(roots.map((r) => r.brand_id)).length,
      delivered: I.filter((r) => r.event_type === 'delivered').length,
      replies: replies.length, positive_replies: outcome('positive'), neutral_replies: outcome('neutral'), not_interested: outcome('not_interested'), wrong_contact: outcome('wrong_contact'),
      positive_brands: uniq(replies.filter((r) => r.outcome === 'positive').map((r) => r.brand_id)).length,
      meetings_booked: I.filter((r) => r.event_type === 'meeting_booked').length,
      meetings_held: I.filter((r) => r.event_type === 'meeting_held').length,
      meeting_brands: uniq(I.filter((r) => r.event_type === 'meeting_held').map((r) => r.brand_id)).length,
      opt_outs: I.filter((r) => r.event_type === 'opt_out').length,
      qualified_brands: Q.filter((r) => r.qualification_status === 'qualified').length,
      qualification_mix: Object.fromEntries(QUAL_STATES.map((s) => [s, Q.filter((r) => r.qualification_status === s).length])),
      opportunities: O.length, open_opps: O.filter((o) => o.is_open).length, closed_opps: cl.length, stale_open_opps: O.filter(isDeadOpen).length, resolved_opps: rs.length,
      won_deals: w.length, lost_deals: O.filter((o) => o.stage === 'lost').length, withdrawn_deals: O.filter((o) => o.stage === 'withdrawn').length,
      confirmed_value_inr: sum(w, (o) => o.confirmed_value_inr), confirmed_cash_inr: sum(w.filter((o) => o.support_type === 'cash'), (o) => o.confirmed_value_inr),
      confirmed_in_kind_inr: sum(w.filter((o) => o.support_type === 'in_kind'), (o) => o.confirmed_value_inr),
      open_pipeline_inr: sum(O.filter((o) => o.is_open), (o) => o.proposed_value_inr),
      win_rate_closed_pct: pct(w.length, cl.length), win_rate_shrunk: round(shrunk, 3),
      avg_deal_inr: w.length ? Math.round(sum(w, (o) => o.confirmed_value_inr) / w.length) : null,
    };
    f.reply_rate_pct = pct(f.replies, f.touches);
    f.positive_rate_pct = pct(f.positive_replies, f.touches);
    f.qualified_per_brand_pct = pct(f.qualified_brands, f.brands_touched);
    f.qualified_to_opp_pct = pct(O.filter((o) => qualLatest[o.brand_id]?.qualification_status === 'qualified').length, f.qualified_brands);
    f.cost_per_won_deal_inr = f.spend_inr && f.won_deals ? Math.round(f.spend_inr / f.won_deals) : null;
    // largest relative drop = bottleneck
    const steps = [['touches', f.touches], ['positive replies', f.positive_replies], ['meetings held', f.meetings_held], ['qualified brands', f.qualified_brands], ['opportunities', f.opportunities], ['won deals', f.won_deals]];
    let worst = null;
    for (let i = 1; i < steps.length; i++) {
      const [a, va] = steps[i - 1], [b, vb] = steps[i];
      if (va > 0) { const conv = vb / va; if (!worst || conv < worst.conversion) worst = { from: a, to: b, conversion: round(conv, 2) }; }
    }
    f.bottleneck = worst;
    return f;
  });

  // ---- projection ----
  const campWin = Object.fromEntries(funnels.map((f) => [f.campaign_id, f]));
  const eventStart = t(ev.event_starts_at);
  const proj = oppState.filter((o) => o.is_open).map((o) => {
    const ps = stageWin[o.stage]?.p ?? fallbackP[o.stage];
    const f = campWin[o.campaign_id];
    // blend stage probability with the campaign's shrunk win rate (geometric mean keeps both signals)
    const pc = f ? f.win_rate_shrunk : allClosedWinRate;
    let p = Math.sqrt(ps * pc);
    if (o.days_in_stage >= S.stale_days) p *= 0.5; // stale deals are discounted
    const needDays = toConfirm[o.stage] || 5;
    const daysLeft = days(cut, eventStart);
    const in_time = daysLeft >= needDays;
    if (!in_time) p = 0;
    return { ...o, p_win: round(p, 3), days_needed_to_confirm: needDays, can_close_before_event: in_time, expected_value_inr: Math.round(p * o.proposed_value_inr) };
  });
  const confirmed = oppState.filter((o) => o.stage === 'partner_confirmed');
  const confirmedCash = sum(confirmed.filter((o) => o.support_type === 'cash'), (o) => o.confirmed_value_inr);
  const confirmedKind = sum(confirmed.filter((o) => o.support_type === 'in_kind'), (o) => o.confirmed_value_inr);
  const expCash = sum(proj.filter((o) => o.support_type === 'cash'), (o) => o.expected_value_inr);
  const expDeals = sum(proj, (o) => o.p_win);
  const projection = {
    method: 'Open opportunity value x P(win). P(win) = sqrt(stage win rate x campaign win rate shrunk toward overall), both from deals resolved <= as-of (closed, or open and stuck >= 2x stale days). Halved if the deal is stale; 0 if median days-to-confirm from its stage exceeds days left before the festival.',
    confirmed_partnerships: confirmed.length, confirmed_cash_inr: confirmedCash, confirmed_in_kind_inr: confirmedKind,
    expected_additional_partnerships: round(expDeals, 1), expected_additional_cash_inr: expCash,
    projected_partnerships: round(confirmed.length + expDeals, 1), projected_confirmed_cash_inr: confirmedCash + expCash,
    collection_rate_assumption: S.collection_rate,
    projected_cash_collected_inr: Math.round((confirmedCash + expCash) * S.collection_rate),
    cash_collected_actual_inr: null, cash_collected_note: 'Not in source data: there are no payment/invoice records. Collected cash is modelled as confirmed cash x collection-rate assumption.',
    stage_win_rates: stageWin, median_days_to_confirm_from_stage: toConfirm, open_opps: proj.sort((a, b) => b.expected_value_inr - a.expected_value_inr),
    days_to_festival: round(days(cut, eventStart), 1),
  };

  // ---- brand-level overall funnel (distinct populations) ----
  const contactedBrands = uniq(interactions.filter((r) => ROOT_EVENTS.includes(r.event_type)).map((r) => r.brand_id));
  const respondedBrands = uniq(interactions.filter((r) => ['replied', 'introduction_received', 'web_inbound'].includes(r.event_type)).map((r) => r.brand_id));
  const positiveBrands = uniq(interactions.filter((r) => (r.event_type === 'replied' && r.outcome === 'positive') || r.event_type === 'web_inbound' || r.event_type === 'introduction_received').map((r) => r.brand_id));
  const meetingBrands = uniq(interactions.filter((r) => r.event_type === 'meeting_held').map((r) => r.brand_id));
  const qualifiedBrands = Object.values(qualLatest).filter((r) => r.qualification_status === 'qualified').map((r) => r.brand_id);
  const oppBrands = uniq(oppState.map((o) => o.brand_id));
  const wonBrands = uniq(confirmed.map((o) => o.brand_id));
  const funnel = [
    { step: 'Brands researched', value: brands.length },
    { step: 'Brands contacted / sourced', value: contactedBrands.length },
    { step: 'Brands responded', value: respondedBrands.length },
    { step: 'Brands with positive signal', value: positiveBrands.length },
    { step: 'Brands with discovery meeting', value: meetingBrands.length },
    { step: 'Brands qualified (latest status)', value: qualifiedBrands.length },
    { step: 'Brands with an opportunity', value: oppBrands.length },
    { step: 'Brands confirmed', value: wonBrands.length },
  ];

  // ---- weekly trend ----
  const start = t(ev.history_start); const weeks = [];
  for (let w = start; w <= cut; w += 7 * DAY) {
    const we = Math.min(w + 7 * DAY - 1, cut);
    const inW = (x) => x >= w && x <= we;
    const ql = {}; for (const r of qh) if (t(r.effective_at) <= we) ql[r.brand_id] = r.qualification_status;
    const ol = {}; for (const r of oh) if (t(r.effective_at) <= we) ol[r.opportunity_id] = r;
    const conf = Object.values(ol).filter((r) => r.stage === 'partner_confirmed');
    weeks.push({
      week_start: istDate(w), touches: interactions.filter((r) => ROOT_EVENTS.includes(r.event_type) && inW(t(r.occurred_at))).length,
      positive_replies: interactions.filter((r) => r.event_type === 'replied' && r.outcome === 'positive' && inW(t(r.occurred_at))).length,
      meetings_held: interactions.filter((r) => r.event_type === 'meeting_held' && inW(t(r.occurred_at))).length,
      new_opportunities: opps.filter((o) => inW(t(o.created_at))).length,
      new_confirmations: oh.filter((r) => r.stage === 'partner_confirmed' && inW(t(r.effective_at))).length,
      qualified_brands_cum: Object.values(ql).filter((s) => s === 'qualified').length,
      confirmed_partnerships_cum: conf.length, confirmed_value_cum_inr: sum(conf, (r) => r.confirmed_value_inr),
    });
  }

  // ---- owners ----
  const owners = Object.entries(groupBy(oppState, (o) => o.owner_name || 'unassigned')).map(([owner, O]) => ({
    owner_name: owner, opportunities: O.length, open: O.filter((o) => o.is_open).length, won: O.filter((o) => o.stage === 'partner_confirmed').length,
    confirmed_value_inr: sum(O, (o) => o.confirmed_value_inr), brands_owned: brands.filter((b) => b.owner_name === owner).length,
  }));
  for (const b of uniq(brands.map((x) => x.owner_name))) if (!owners.find((o) => o.owner_name === b)) owners.push({ owner_name: b, opportunities: 0, open: 0, won: 0, confirmed_value_inr: 0, brands_owned: brands.filter((x) => x.owner_name === b).length });

  // ---- brand table (latest state) ----
  const intByBrand = groupBy(interactions, (r) => r.brand_id);
  const brandRows = brands.map((b) => {
    const q = qualLatest[b.brand_id]; const O = oppState.filter((o) => o.brand_id === b.brand_id); const I = intByBrand[b.brand_id] || [];
    const lastI = I.reduce((m, r) => (t(r.occurred_at) > m ? t(r.occurred_at) : m), 0);
    return {
      brand_id: b.brand_id, brand_name: b.brand_name, industry: b.industry, owner_name: b.owner_name,
      qualification: q?.qualification_status || 'none', qualification_reason: q?.reason || null, qualification_source: q?.source_campaign_name || null,
      qualified_at: q?.qualification_status === 'qualified' ? q.effective_at : null,
      opportunities: O.length, open_opportunities: O.filter((o) => o.is_open).length, confirmed: O.some((o) => o.stage === 'partner_confirmed'),
      confirmed_value_inr: sum(O, (o) => o.confirmed_value_inr), interactions: I.length,
      positive_reply: I.some((r) => r.event_type === 'replied' && r.outcome === 'positive'), opted_out_contacts: I.filter((r) => r.event_type === 'opt_out').length,
      last_interaction_at: lastI ? new Date(lastI).toISOString() : null, campaigns: uniq(I.map((r) => r.campaign_name)),
    };
  });

  const goals = {
    target_version: target?.target_version || null, effective_at: target?.effective_at || null,
    qualified_brands_goal: target?.qualified_brands_goal ?? null, confirmed_partnerships_goal: target?.confirmed_partnerships_goal ?? null,
    cash_goal_inr: S.cash_goal_inr, cash_goal_note: 'Cash goal is a plan assumption (2027 base case); the source targets only define qualified brands and confirmed partnerships.',
  };
  const kpis = {
    qualified_brands: qualifiedBrands.length, qualified_vs_goal_pct: pct(qualifiedBrands.length, goals.qualified_brands_goal),
    confirmed_partnerships: confirmed.length, partnerships_vs_goal_pct: pct(confirmed.length, goals.confirmed_partnerships_goal),
    confirmed_cash_inr: confirmedCash, confirmed_in_kind_inr: confirmedKind,
    projected_partnerships: projection.projected_partnerships, projected_cash_collected_inr: projection.projected_cash_collected_inr,
    open_pipeline_inr: sum(oppState.filter((o) => o.is_open), (o) => o.proposed_value_inr), open_opps: oppState.filter((o) => o.is_open).length,
    win_rate_closed_pct: pct(confirmed.length, closed.length), touches: sum(funnels, (f) => f.touches),
  };

  const snap = { as_of: asOfStr, cut_ms: cut, event: ev, settings: S, goals, targets_history: targets, kpis, funnel, funnels, projection, weeks, owners,
    opportunities: oppState, brands: brandRows, contacts, campaigns, interactions, qualification_history: qh, opportunity_history: oh, activations,
    tasks: tables.tasks, log: tables.log };
  snap.insights = insights(snap);
  return snap;
}

// ---------- rule-based diagnosis -> recommendations (thresholds mirror Slide 3) ----------
export function insights(s) {
  const out = []; const S = s.settings; const asOf = s.as_of;
  const due = (d) => istDate(s.cut_ms + d * DAY);
  for (const f of s.funnels) {
    if (f.resolved_opps >= 3 && f.won_deals === 0) out.push({ id: `stop-${f.campaign_id}`, kind: 'stop', severity: 'high', campaign_id: f.campaign_id,
      title: `Stop or redesign ${f.campaign_name}`, evidence: `${f.opportunities} opportunities, ${f.closed_opps} closed + ${f.stale_open_opps} stuck 14+ days, 0 won (₹${(f.open_pipeline_inr / 1e5).toFixed(1)}L still open). ${f.touches} touches used.`,
      action: 'Pause new outreach; move owner time to warm channels; keep only signal-qualified accounts.', task: { title: `Pause new outreach on ${f.campaign_name}; reassign owner hours`, owner_name: f.owner_name, due_date: due(2), priority: 'high', campaign_id: f.campaign_id } });
    else if (f.opportunities >= 5 && f.closed_opps >= 3 && f.win_rate_closed_pct >= 60) out.push({ id: `scale-${f.campaign_id}`, kind: 'scale', severity: 'medium', campaign_id: f.campaign_id,
      title: `Scale ${f.campaign_name}`, evidence: `${f.won_deals}/${f.closed_opps} closed opportunities won (${f.win_rate_closed_pct}%), ₹${(f.confirmed_value_inr / 1e5).toFixed(1)}L confirmed.`,
      action: 'Increase sourcing volume for this channel (more introducers/creators/form traffic) while win rate stays >= 60%.', task: { title: `Source 5 more brands via ${f.campaign_name} this week`, owner_name: f.owner_name, due_date: due(7), priority: 'medium', campaign_id: f.campaign_id } });
  }
  const leak = s.brands.filter((b) => b.qualification === 'qualified' && b.opportunities === 0 && b.qualified_at && (s.cut_ms - t(b.qualified_at)) / 3600000 > S.lead_sla_hours);
  if (leak.length) out.push({ id: 'leak-qualified-no-opp', kind: 'fix', severity: 'high', title: `${leak.length} qualified brands have no opportunity`,
    evidence: `Qualified for more than ${S.lead_sla_hours}h without a deal record: ${leak.slice(0, 6).map((b) => b.brand_name).join(', ')}${leak.length > 6 ? '…' : ''}. Sources: ${Object.entries(groupBy(leak, (b) => b.qualification_source)).map(([k, v]) => `${k} ${v.length}`).join(', ')}.`,
    action: 'Open an opportunity with a proposal within 48h of qualification; assign a closer.', brands: leak.map((b) => b.brand_name), task: { title: `Open opportunities for ${leak.length} qualified brands with no deal`, owner_name: 'Riya Kapoor', due_date: due(2), priority: 'high' } });
  const stale = s.projection.open_opps.filter((o) => o.days_in_stage >= S.stale_days);
  if (stale.length) out.push({ id: 'stale-opps', kind: 'change', severity: 'medium', title: `${stale.length} open opportunities stale for ${S.stale_days}+ days`,
    evidence: `₹${(sum(stale, (o) => o.proposed_value_inr) / 1e5).toFixed(1)}L proposed value; oldest: ${stale.sort((a, b) => b.days_in_stage - a.days_in_stage).slice(0, 3).map((o) => `${o.brand_name} (${o.stage}, ${o.days_in_stage}d)`).join(', ')}.`,
    action: 'Force a decision: next step with a date, or close as lost to clean the forecast.', task: { title: `Decision call on ${stale.length} stale opportunities (advance or close)`, owner_name: 'Meera Iyer', due_date: due(3), priority: 'medium' } });
  const late = s.projection.open_opps.filter((o) => !o.can_close_before_event);
  if (late.length && s.projection.days_to_festival > -2) out.push({ id: 'late-opps', kind: 'change', severity: 'medium', title: `${late.length} open opportunities cannot confirm before the festival`,
    evidence: `Median time to confirm from their stage exceeds the ${Math.max(0, s.projection.days_to_festival)} days left.`, action: 'Stop investing closer time; convert to in-kind or next-edition renewal conversations.', task: null });
  const ungated = s.opportunities.filter((o) => !['qualified'].includes(o.brand_qualification_at_creation));
  if (ungated.length) {
    const w = ungated.filter((o) => o.stage === 'partner_confirmed').length; const g = s.opportunities.filter((o) => o.brand_qualification_at_creation === 'qualified');
    const gw = g.filter((o) => o.stage === 'partner_confirmed').length;
    out.push({ id: 'qual-gate', kind: 'fix', severity: 'medium', title: `${ungated.length} opportunities were opened before the brand was qualified`,
      evidence: `Won ${w}/${ungated.length} vs ${gw}/${g.length} when the brand was qualified at creation.`, action: 'Add a qualification gate: no opportunity until fit is confirmed in a discovery call.', task: { title: 'Add qualification gate to opportunity creation (fit confirmed in discovery)', owner_name: 'Kabir Shah', due_date: due(5), priority: 'medium' } });
  }
  const pos = s.interactions.filter((r) => r.event_type === 'replied' && r.outcome === 'positive');
  const mtg = new Set(s.interactions.filter((r) => r.event_type === 'meeting_booked').map((r) => r.brand_id));
  const noMtg = uniq(pos.filter((r) => !mtg.has(r.brand_id) && (s.cut_ms - t(r.occurred_at)) / DAY > 5).map((r) => r.brand_name));
  if (noMtg.length) out.push({ id: 'positive-no-meeting', kind: 'fix', severity: 'low', title: `${noMtg.length} brands replied positively but have no meeting booked`,
    evidence: `Positive reply older than 5 days, no meeting_booked: ${noMtg.slice(0, 5).join(', ')}${noMtg.length > 5 ? '…' : ''}.`, action: 'Book discovery calls within 5 days of a positive reply.', task: { title: `Book discovery calls with ${noMtg.length} positive-reply brands`, owner_name: 'Kabir Shah', due_date: due(3), priority: 'low' } });
  const g = s.goals;
  if (g.confirmed_partnerships_goal != null) {
    const gap = g.confirmed_partnerships_goal - s.projection.projected_partnerships;
    if (gap > 0) out.push({ id: 'target-gap', kind: 'change', severity: 'high', title: `Projected ${s.projection.projected_partnerships} vs goal ${g.confirmed_partnerships_goal} partnerships`,
      evidence: `Gap of ${round(gap, 1)} deals at current conversion (${g.target_version}).`, action: 'Shift sourcing to channels with >= 60% win rate and recover qualified leads without deals.', task: null });
  }
  const top = s.owners.filter((o) => o.brands_owned > 0).sort((a, b) => b.brands_owned - a.brands_owned)[0];
  if (top && top.brands_owned >= 0.5 * s.brands.length && top.opportunities === 0) out.push({ id: 'owner-load', kind: 'change', severity: 'medium', title: `${top.owner_name} owns ${top.brands_owned} brands but no opportunities`,
    evidence: `${pct(top.brands_owned, s.brands.length)}% of researched brands sit with one owner whose campaigns produced 0 confirmed deals.`, action: 'Hand qualified brands to closers within 48h; redeploy prospecting time to inbound qualification.', task: { title: `Re-balance ${top.owner_name}'s brand book; hand qualified brands to closers`, owner_name: top.owner_name, due_date: due(2), priority: 'medium' } });
  return out;
}

// ---------- generic query engine (used by the copilot for unfamiliar questions) ----------
export const QUERYABLE = {
  opportunities: 'Latest state per opportunity (deduped, as-of). Fields: opportunity_id, opportunity_name, brand_name, industry, campaign_name, channel, support_type, owner_name, stage, is_open, proposed_value_inr, confirmed_value_inr, created_at, last_stage_change_at, days_in_stage, age_days, ever_confirmed, brand_qualification_now, brand_qualification_at_creation, primary_contact_title',
  brands: 'Latest state per brand. Fields: brand_id, brand_name, industry, owner_name, qualification, qualification_reason, qualification_source, qualified_at, opportunities, open_opportunities, confirmed, confirmed_value_inr, interactions, positive_reply, opted_out_contacts, last_interaction_at',
  interactions: 'Outreach event log (deduped, as-of). Fields: brand_name, contact_name, campaign_name, channel, event_type, outcome, occurred_at, attempt_id, contact_id, brand_id, owner_id. event_type in outreach_sent, delivered, replied, meeting_booked, meeting_held, opt_out, introduction_received, web_inbound',
  campaigns: 'Per-campaign funnel metrics (computed). Fields: campaign_name, channel, owner_name, status, budget_inr, spend_inr, touches, contacts_touched, brands_touched, replies, positive_replies, meetings_held, qualified_brands, opportunities, open_opps, won_deals, lost_deals, withdrawn_deals, confirmed_value_inr, confirmed_cash_inr, open_pipeline_inr, win_rate_closed_pct, reply_rate_pct, positive_rate_pct, avg_deal_inr',
  contacts: 'Sponsor contacts. Fields: contact_id, contact_name, job_title, brand_name, brand_id, created_at',
  qualification_history: 'All qualification versions <= as-of. Fields: brand_name, qualification_status, reason, source_campaign_name, effective_at',
  opportunity_history: 'All opportunity stage versions <= as-of. Fields: opportunity_name, brand_name, stage, proposed_value_inr, confirmed_value_inr, owner_name, effective_at',
  tasks: 'Execution tasks in the management tool. Fields: task_id, title, owner_name, due_date, status, priority, campaign_id, source, created_at, notes',
  owners: 'Per team member. Fields: owner_name, opportunities, open, won, confirmed_value_inr, brands_owned',
  weeks: 'Weekly trend. Fields: week_start, touches, positive_replies, meetings_held, new_opportunities, new_confirmations, qualified_brands_cum, confirmed_partnerships_cum, confirmed_value_cum_inr',
  activations: 'Sponsor-to-attendee-campaign associations (not causal). Fields: brand_name, opportunity_name, attendee_campaign_name, linked_at',
};

export function runQuery(s, q) {
  const table = q.table;
  let rows = table === 'campaigns' ? s.funnels : s[table];
  if (!rows) return { error: `Unknown table ${table}. Available: ${Object.keys(QUERYABLE).join(', ')}` };
  const known = rows.length ? Object.keys(rows[0]) : [];
  const unknown = [];
  const val = (r, f) => r[f];
  for (const flt of q.filters || []) {
    const { field, op = 'eq', value } = flt;
    if (rows.length && !known.includes(field)) { unknown.push(field); continue; }
    const cmp = (x) => {
      const v = val(x, field);
      const asNum = (z) => (typeof z === 'string' && /^\d{4}-\d{2}-\d{2}/.test(z) ? Date.parse(z.length === 10 ? z + 'T00:00:00+05:30' : z) : z);
      switch (op) {
        case 'eq': return String(v).toLowerCase() === String(value).toLowerCase();
        case 'ne': return String(v).toLowerCase() !== String(value).toLowerCase();
        case 'in': return (Array.isArray(value) ? value : [value]).map((z) => String(z).toLowerCase()).includes(String(v).toLowerCase());
        case 'contains': return String(v ?? '').toLowerCase().includes(String(value).toLowerCase());
        case 'gt': return asNum(v) > asNum(value); case 'gte': return asNum(v) >= asNum(value);
        case 'lt': return asNum(v) < asNum(value); case 'lte': return asNum(v) <= asNum(value);
        case 'is_null': return v == null; case 'not_null': return v != null;
        default: return true;
      }
    };
    rows = rows.filter(cmp);
  }
  const metrics = q.metrics && q.metrics.length ? q.metrics : null;
  const agg = (R, m) => {
    const [fn, f] = m.split(':');
    const nums = f ? R.map((r) => Number(r[f])).filter((x) => !isNaN(x)) : [];
    switch (fn) {
      case 'count': return R.length;
      case 'count_distinct': return uniq(R.map((r) => r[f])).length;
      case 'sum': return sum(nums, (x) => x);
      case 'avg': return nums.length ? round(sum(nums, (x) => x) / nums.length, 2) : null;
      case 'min': return nums.length ? Math.min(...nums) : null;
      case 'max': return nums.length ? Math.max(...nums) : null;
      case 'median': { const a = [...nums].sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : null; }
      default: return `unknown metric ${m}`;
    }
  };
  let result;
  if (q.group_by && q.group_by.length) {
    const g = groupBy(rows, (r) => q.group_by.map((f) => r[f]).join(' | '));
    result = Object.entries(g).map(([k, R]) => {
      const o = {}; q.group_by.forEach((f, i) => (o[f] = k.split(' | ')[i]));
      for (const m of metrics || ['count']) o[m] = agg(R, m);
      return o;
    });
  } else if (metrics) {
    result = [Object.fromEntries(metrics.map((m) => [m, agg(rows, m)]))];
  } else {
    result = rows.map((r) => (q.fields && q.fields.length ? Object.fromEntries(q.fields.map((f) => [f, r[f]])) : r));
  }
  if (q.sort_by) { const d = q.sort_dir === 'asc' ? 1 : -1; result.sort((a, b) => (a[q.sort_by] > b[q.sort_by] ? d : a[q.sort_by] < b[q.sort_by] ? -d : 0)); }
  const limit = Math.min(q.limit || 25, 60);
  const strip = (r) => Object.fromEntries(Object.entries(r).filter(([k, v]) => !k.startsWith('_') && (v === null || typeof v !== 'object' || (Array.isArray(v) && v.length < 6))));
  return { as_of: s.as_of, table, matched_rows: rows.length, returned: Math.min(result.length, limit), truncated: result.length > limit, unknown_fields_ignored: unknown, rows: result.slice(0, limit).map(strip) };
}

// ---------- safe arithmetic (no eval) ----------
export function calculate(expr) {
  const tokens = String(expr).replace(/,/g, '').match(/\d+\.?\d*(e[+-]?\d+)?|[()+\-*/^%]/gi);
  if (!tokens || tokens.join('') !== String(expr).replace(/[\s,]/g, '')) return { error: 'Only numbers and + - * / ^ % ( ) are allowed' };
  let i = 0;
  const peek = () => tokens[i]; const next = () => tokens[i++];
  const primary = () => {
    const tk = next();
    if (tk === '(') { const v = addsub(); if (next() !== ')') throw new Error('missing )'); return v; }
    if (tk === '-') return -primary();
    if (tk === '+') return primary();
    const v = parseFloat(tk); if (isNaN(v)) throw new Error('bad token ' + tk);
    if (peek() === '%') { next(); return v / 100; }
    return v;
  };
  const power = () => { let v = primary(); while (peek() === '^') { next(); v = v ** primary(); } return v; };
  const muldiv = () => { let v = power(); while (peek() === '*' || peek() === '/') { const o = next(); const r = power(); v = o === '*' ? v * r : v / r; } return v; };
  const addsub = () => { let v = muldiv(); while (peek() === '+' || peek() === '-') { const o = next(); const r = muldiv(); v = o === '+' ? v + r : v - r; } return v; };
  try { const v = addsub(); if (i !== tokens.length) throw new Error('unexpected ' + peek()); return { expression: expr, result: Math.round(v * 1e6) / 1e6 }; }
  catch (e) { return { error: e.message }; }
}

export const DATA_LIMITS = [
  'No payment, invoice or bank-receipt records: cash collected cannot be measured, only modelled (confirmed cash x collection-rate assumption).',
  'No spend or cost data for sponsor campaigns unless a user enters budget/spend in the app: cost per deal / ROI cannot be computed from source.',
  'Sponsor activations link sponsors to attendee campaigns but do not establish causal uplift in attendance.',
  'Campaign attribution is observational (originating campaign at opportunity creation); a brand touched by several channels keeps its original source.',
  'Planned campaign dates are plans, not evidence that activity happened.',
  'No data on sponsor deliverables, satisfaction, or renewal intent for a next edition; no data on why deals were lost beyond the stage.',
  'All brands, people and outreach are synthetic (fictional CampusFest 2025).',
];
