import { mergeData, snapshot, qualityReport, DATA_LIMITS, STAGES, OPEN_STAGES, QUAL_STATES, istDate, t } from './lib/engine.js';
import { DEFAULT_PLAN, computePlan } from './lib/plan.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n) => (n == null || isNaN(n) ? '—' : Math.abs(n) >= 1e5 ? `₹${(n / 1e5).toFixed(2)}L` : `₹${Math.round(n).toLocaleString('en-IN')}`);
const num = (n, d = 0) => (n == null || isNaN(n) ? '—' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d }));
const pc = (n) => (n == null ? '—' : `${num(n, 1)}%`);
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

const S = { base: null, overlay: null, tables: null, snap: null, asOf: null, tab: 'overview', store: null, ai: false,
  f: { stage: 'open', camp: '', owner: '', stale: false, q: '', qual: '', hasOpp: '', industry: '' },
  chat: { messages: lsGet('sgc_chat', []), busy: false }, charts: {}, planCase: 'base' };

// ---------------- data ----------------
const CFG = window.SGC_CONFIG || { apiBase: '/api', dataUrl: './data/base.json' };
const api = (path, opts = {}) => fetch(`${CFG.apiBase}/${path}`, { ...opts, headers: { 'Content-Type': 'application/json', ...(CFG.publishableKey ? { apikey: CFG.publishableKey } : {}), ...(opts.headers || {}) } });
async function load() {
  const [b, st] = await Promise.all([fetch(CFG.dataUrl).then((r) => r.json()), api('state').then((r) => r.json())]);
  if (st.error) throw new Error(st.error);
  S.base = b; S.overlay = st.overlay; S.store = st.store; S.ai = st.ai_configured;
  S.tables = mergeData(S.base, S.overlay);
  S.asOf = S.asOf || defaultAsOf();
  refresh();
}
function latestDataDate() {
  const ev = S.base.event[0]; let m = t(ev.history_end);
  for (const rows of Object.values(S.overlay.rows || {})) for (const r of rows) for (const f of ['effective_at', 'occurred_at', 'created_at']) if (r[f] && t(r[f]) > m) m = t(r[f]);
  return istDate(m);
}
function defaultAsOf() { return latestDataDate(); }
function refresh() {
  S.tables = mergeData(S.base, S.overlay);
  S.snap = snapshot(S.tables, S.asOf);
  const ev = S.snap.event;
  $('#eventLine').textContent = `${ev.event_name} · Synthetic dataset`;
  const a = $('#asOf'); a.min = ev.history_start.slice(0, 10); a.max = latestDataDate(); a.value = S.asOf;
  const b = $('#storeBadge');
  b.textContent = S.store.mode === 'supabase-postgres' ? 'Saved to Supabase' : S.store.durable ? 'Saved locally' : 'Not persistent';
  b.className = 'badge ' + (S.store.durable ? 'ok' : 'warn');
  b.title = `Festival ${ev.event_starts_at.slice(0, 10)} to ${ev.event_ends_at.slice(0, 10)}. Source data ${ev.history_start.slice(0, 10)} to ${ev.history_end.slice(0, 10)}.`;
  $('#main').setAttribute('aria-busy', 'false');
  render();
  if ($('#chat').open) $('#chatSub').textContent = 'Using dashboard data as of ' + S.asOf;
}
async function mutate(action, payload, quiet) {
  let d;
  try {
    const result = await api('mutate', { method: 'POST', body: JSON.stringify({ action, payload, as_of: S.asOf }) });
    d = await result.json();
    if (!d.ok) throw new Error(d.error || 'Could not save changes.');
  } catch (error) {
    const feedback = document.querySelector('dialog[open] .dialog-feedback');
    if (feedback) feedback.textContent = error.message;
    else toast(error.message, true);
    return null;
  }
  S.overlay = d.overlay;
  if (action === 'reset') S.asOf = null, S.asOf = defaultAsOf();
  refresh(); if (!quiet) toast('Saved · ' + d.summary);
  return d;
}
function toast(m, err) { const el = $('#toast'); el.textContent = m; el.className = 'toast' + (err ? ' err' : ''); clearTimeout(toast._t); toast._t = setTimeout(() => (el.className = 'toast hidden'), 3800); }

// ---------------- render ----------------
const VIEWS = { overview, campaigns, pipeline, brands, tasks, plan, data };
function render() {
  Object.values(S.charts).forEach((c) => c.destroy()); S.charts = {};
  const main = $('#main');
  const focused = document.activeElement;
  const focusKey = main.contains(focused) && ['f', 'plan', 'act'].find((key) => focused.dataset[key]);
  const expanded = [...main.querySelectorAll('details[data-disclosure][open]')].map((panel) => panel.dataset.disclosure);
  document.querySelectorAll('#tabs button').forEach((button) => {
    const active = button.dataset.tab === S.tab;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  main.innerHTML = VIEWS[S.tab]();
  prepareContent(main);
  expanded.forEach((id) => {
    const panel = main.querySelector(`[data-disclosure="${id}"]`);
    if (panel) panel.open = true;
  });
  if (focusKey) {
    const matching = [...main.querySelectorAll(`[data-${focusKey}]`)].find((control) =>
      control.dataset[focusKey] === focused.dataset[focusKey] && control.dataset.id === focused.dataset.id && control.dataset.i === focused.dataset.i);
    matching?.focus({ preventScroll: true });
  }
  if (S.tab === 'overview') drawOverviewCharts();
}

function kpi(label, value, sub, ratio, tag) {
  const progress = Number.isFinite(ratio) ? `<div class="bar" aria-hidden="true"><i style="width:${Math.min(100, Math.max(0, ratio))}%"></i></div>` : '';
  return `<div class="card kpi"><div class="l">${label}</div><div class="v">${value}</div>${progress}<div class="s">${sub}</div>${tag || ''}</div>`;
}
const SRC = '<span class="tag src">Source</span>', ASM = '<span class="tag assume">Estimate</span>', CALC = '<span class="tag calc">Calculated</span>';

function overview() {
  const s = S.snap, k = s.kpis, g = s.goals, p = s.projection;
  const maxF = s.funnel[0].value || 1;
  const featured = s.insights.slice(0, 3);
  const remaining = s.insights.slice(3);
  return `
  <div class="row space"><div><h1>Sponsorship overview</h1><p class="lede"><b>${esc(g.target_version || 'No target')}</b> · ${p.days_to_festival >= 0 ? `${num(p.days_to_festival)} days to festival` : 'Festival ended'}</p></div>
  <div class="row"><button class="btn ghost" data-act="ask" data-q="Give me a 5-line status brief: where we stand vs target, biggest risk, and the top 2 actions.">Brief me</button></div></div>
  <div class="grid g6 metric-grid">
    ${kpi('Confirmed partnerships', `${k.confirmed_partnerships} / ${g.confirmed_partnerships_goal ?? '—'}`, `${num(p.projected_partnerships, 1)} projected by festival`, k.partnerships_vs_goal_pct, SRC)}
    ${kpi('Confirmed cash', inr(k.confirmed_cash_inr), `Goal ${inr(g.cash_goal_inr)} · ${inr(k.confirmed_in_kind_inr)} in-kind tracked separately`, (100 * k.confirmed_cash_inr) / g.cash_goal_inr, SRC)}
    ${kpi('Qualified brands', `${k.qualified_brands} / ${g.qualified_brands_goal ?? '—'}`, 'Based on latest qualification', k.qualified_vs_goal_pct, SRC)}
    ${kpi('Projected cash collected', inr(k.projected_cash_collected_inr), `Assumes ${Math.round(s.settings.collection_rate * 100)}% collection. Actual payments unavailable.`, null, ASM)}
    ${kpi('Open pipeline', inr(k.open_pipeline_inr), `${k.open_opps} open opportunities at proposed value`, null, SRC)}
    ${kpi('Closed-deal win rate', pc(k.win_rate_closed_pct), `${k.touches} outreach touches`, null, CALC)}
  </div>
  <div class="grid g2 overview-grid analysis-grid">
    <section class="card"><div class="card-h"><h2>Partnerships vs target</h2></div><div class="chartbox"><canvas id="cTrend" role="img" aria-label="Weekly sponsorship trend. See weekly figures below for the values."></canvas></div>
      <div class="note">The chart uses the target in effect each week.</div>
      <details class="disclosure" data-disclosure="weekly"><summary>View weekly figures</summary><table><thead><tr><th>Week of</th><th class="n">Confirmed</th><th class="n">Target</th><th class="n">Qualified</th><th class="n">Touches</th></tr></thead><tbody>
        ${s.weeks.map((w) => `<tr><td>${w.week_start}</td><td class="n">${w.confirmed_partnerships_cum}</td><td class="n">${weeklyGoal(s, w.week_start) ?? '—'}</td><td class="n">${w.qualified_brands_cum}</td><td class="n">${w.touches}</td></tr>`).join('')}
      </tbody></table></details></section>
    <section class="card"><div class="card-h"><h2>Brand funnel</h2></div>
      <div class="funnel">${s.funnel.map((f) => `<div class="step"><div class="lab">${esc(f.step)}</div><div class="barw" aria-hidden="true"><i style="width:${(100 * f.value) / maxF}%"></i></div><div class="val">${f.value}</div></div>`).join('')}</div>
      <div class="note">Each stage counts distinct brands.</div></section>
  </div>
  <div class="grid g2 overview-grid">
    <section class="card"><div class="card-h"><h2>Recommended actions</h2><span class="muted small">${s.insights.length} signals</span></div>
      ${featured.map(alertHtml).join('') || '<p class="muted">No signals for this date.</p>'}
      ${remaining.length ? `<details class="disclosure" data-disclosure="signals"><summary>Show ${remaining.length} more signals</summary>${remaining.map(alertHtml).join('')}</details>` : ''}</section>
    <section class="card"><div class="card-h"><h2>Campaign scoreboard</h2><button type="button" data-tab-go="campaigns" class="text-button small">Open campaigns</button></div>${campaignTable(true)}
      <details class="disclosure" data-disclosure="forecast"><summary>Forecast method</summary><p class="small">${esc(p.method)}</p><p class="small"><b>2025 backtest.</b> 18.3 projected partnerships on 1 March and 26.2 on 15 March. The festival closed with 24.</p></details>
    </section>
  </div>`;
}
function alertHtml(i) {
  return `<div class="alert ${i.severity}"><div class="row space"><div class="t"><span class="pill ${i.kind}">${i.kind.toUpperCase()}</span> ${esc(i.title)}</div></div>
  <div class="e">${esc(i.evidence)}</div><div class="small"><b>Action:</b> ${esc(i.action)}</div>
  <div class="row" style="margin-top:6px">${i.task ? `<button class="btn teal small" data-act="task-from-insight" data-id="${i.id}">+ Create task</button>` : ''}
  <button class="btn ghost small" data-act="ask" data-q="${esc(`Explain the alert "${i.title}" with the underlying numbers, and what you would do first.`)}">✦ Ask why</button></div></div>`;
}
function weeklyGoal(snap, date) {
  return snap.targets_history.filter((row) => t(row.effective_at) <= Date.parse(date + 'T23:59:59+05:30')).at(-1)?.confirmed_partnerships_goal ?? null;
}
function drawOverviewCharts() {
  if (!window.Chart) return; const s = S.snap; const el = document.getElementById('cTrend'); if (!el) return;
  S.charts.trend = new Chart(el, { data: { labels: s.weeks.map((w) => w.week_start.slice(5)), datasets: [
    { type: 'line', label: 'Partnerships', data: s.weeks.map((w) => w.confirmed_partnerships_cum), borderColor: '#1d3291', backgroundColor: '#1d3291', tension: 0.2, yAxisID: 'y' },
    { type: 'line', label: 'Goal', data: s.weeks.map((w) => weeklyGoal(s, w.week_start)), borderColor: '#9a4716', borderDash: [5, 4], pointRadius: 0, stepped: true, yAxisID: 'y' },
    { type: 'line', label: 'Qualified brands', data: s.weeks.map((w) => w.qualified_brands_cum), borderColor: '#18765e', backgroundColor: '#18765e', tension: 0.2, yAxisID: 'y' },
    { type: 'bar', label: 'Weekly touches', data: s.weeks.map((w) => w.touches), backgroundColor: 'rgba(119,139,179,.24)', yAxisID: 'y2' },
  ] }, options: { responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { labels: { color: '#3b4860', boxWidth: 10, font: { size: 12 } } } }, scales: { x: { ticks: { maxTicksLimit: 8, maxRotation: 0 } }, y: { beginAtZero: true, title: { display: true, text: 'count' } }, y2: { position: 'right', beginAtZero: true, grid: { display: false }, title: { display: true, text: 'touches' } } } } });
}

function recFor(f) { const i = S.snap.insights.find((x) => x.campaign_id === f.campaign_id); return i ? `<span class="pill ${i.kind}">${i.kind.toUpperCase()}</span>` : '<span class="muted small">hold</span>'; }
function campaignTable(compact, detailed = false) {
  const F = S.snap.funnels;
  const cols = compact
    ? ['Campaign', 'Touches', 'Qualified', 'Opps', 'Won', 'Win %', 'Confirmed', 'Call']
    : !detailed ? ['Campaign', 'Owner', 'Status', 'Won', 'Win rate', 'Confirmed', 'Decision', 'Actions']
    : ['Campaign', 'Channel', 'Owner', 'Status', 'Touches', 'Brands', 'Positive', 'Meetings', 'Qualified', 'Opps', 'Won', 'Lost/WD', 'Win %', 'Confirmed', 'Open pipe', 'Budget', 'Spend', '₹/deal', 'Bottleneck', 'Call', ''];
  const campaignName = (f) => `<button type="button" class="text-button" data-act="camp" data-id="${f.campaign_id}">${esc(f.campaign_name)}</button>`;
  const edit = (f) => `<button type="button" class="btn ghost small" data-act="edit-camp" data-id="${f.campaign_id}" aria-label="Edit ${esc(f.campaign_name)}">Edit</button>`;
  const row = (f) => compact
    ? `<tr class="click" data-act="camp" data-id="${f.campaign_id}"><td>${campaignName(f)}</td><td class="n">${f.touches}</td><td class="n">${f.qualified_brands}</td><td class="n">${f.opportunities}</td><td class="n">${f.won_deals}</td><td class="n">${pc(f.win_rate_closed_pct)}</td><td class="n">${inr(f.confirmed_value_inr)}</td><td>${recFor(f)}</td></tr>`
    : !detailed
    ? `<tr class="click" data-act="camp" data-id="${f.campaign_id}"><td>${campaignName(f)}</td><td>${esc(f.owner_name)}</td><td><span class="pill ${f.status}">${humanize(f.status)}</span></td><td class="n">${f.won_deals}</td><td class="n">${pc(f.win_rate_closed_pct)}</td><td class="n b">${inr(f.confirmed_value_inr)}</td><td>${recFor(f)}</td><td>${edit(f)}</td></tr>`
    : `<tr class="click" data-act="camp" data-id="${f.campaign_id}"><td>${campaignName(f)}<div class="muted small">${f.campaign_id}</div></td><td>${esc(f.channel)}</td><td>${esc(f.owner_name)}</td><td><span class="pill ${f.status}">${f.status}</span></td>
      <td class="n">${f.touches}</td><td class="n">${f.brands_touched}</td><td class="n">${f.positive_replies}</td><td class="n">${f.meetings_held}</td><td class="n">${f.qualified_brands}</td><td class="n">${f.opportunities}</td><td class="n b">${f.won_deals}</td><td class="n">${f.lost_deals + f.withdrawn_deals}</td>
      <td class="n">${pc(f.win_rate_closed_pct)}</td><td class="n b">${inr(f.confirmed_value_inr)}</td><td class="n">${inr(f.open_pipeline_inr)}</td><td class="n">${f.budget_inr != null ? inr(f.budget_inr) : '<span class="muted">n/a</span>'}</td><td class="n">${f.spend_inr != null ? inr(f.spend_inr) : '<span class="muted">n/a</span>'}</td><td class="n">${f.cost_per_won_deal_inr ? inr(f.cost_per_won_deal_inr) : '—'}</td>
      <td class="small">${f.bottleneck ? `${esc(f.bottleneck.from)} → ${esc(f.bottleneck.to)} (${Math.round(f.bottleneck.conversion * 100)}%)` : '—'}</td><td>${recFor(f)}</td><td>${edit(f)}</td></tr>`;
  const tot = F.reduce((a, f) => ({ touches: a.touches + f.touches, q: a.q + f.qualified_brands, o: a.o + f.opportunities, w: a.w + f.won_deals, v: a.v + f.confirmed_value_inr }), { touches: 0, q: 0, o: 0, w: 0, v: 0 });
  const numeric = compact ? [1, 2, 3, 4, 5, 6] : detailed ? [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17] : [3, 4, 5];
  const layout = detailed ? 'campaign-full' : `campaign-summary${compact ? ' compact' : ''}`;
  return `<div class="scroll ${layout}" data-scroll-label="${detailed ? 'Full campaign metrics' : 'Campaign performance'}"><table><thead><tr>${cols.map((c, i) => `<th scope="col" class="${numeric.includes(i) ? 'n' : ''}">${c || 'Actions'}</th>`).join('')}</tr></thead><tbody>${F.map(row).join('')}
  ${compact ? `<tr><td class="b">Total</td><td class="n b">${tot.touches}</td><td class="n b">${tot.q}</td><td class="n b">${tot.o}</td><td class="n b">${tot.w}</td><td></td><td class="n b">${inr(tot.v)}</td><td></td></tr>` : ''}</tbody></table></div>`;
}
function campaigns() {
  return `<div class="row space"><div><h1>Campaigns</h1><p class="lede">Compare acquisition campaigns and open a campaign to see its funnel and opportunities.</p></div>
  <div class="row"><button class="btn primary" data-act="new-camp">+ New campaign</button><button class="btn ghost" data-act="ask" data-q="Rank our campaigns: which should we scale, change or stop, with the evidence and a threshold for each?">✦ Rank campaigns</button></div></div>
  <section class="card"><div class="card-h"><h2>Campaign performance</h2></div>${campaignTable(false)}
  <details class="disclosure" data-disclosure="campaign-metrics"><summary>View full campaign metrics</summary>
    <p class="note">Scroll the table for funnel, pipeline and spend metrics. Wins are attributed to the campaign recorded when the opportunity was created.</p>
    ${campaignTable(false, true)}
    <p class="note">Win rate is wins divided by closed deals. Bottleneck is the funnel step with the lowest conversion. Cost per win requires spend.</p>
  </details></section>`;
}
function campDetail(id) {
  const f = S.snap.funnels.find((x) => x.campaign_id === id); const c = S.snap.campaigns.find((x) => x.sponsor_campaign_id === id);
  const steps = [['Touches (outreach / intro / inbound events)', f.touches], ['Contacts touched', f.contacts_touched], ['Brands touched', f.brands_touched], ['Replies', f.replies], ['Positive replies', f.positive_replies], ['Meetings held', f.meetings_held], ['Qualified brands (latest)', f.qualified_brands], ['Opportunities', f.opportunities], ['Won', f.won_deals]];
  const mx = Math.max(...steps.map((x) => x[1]), 1);
  const opps = S.snap.opportunities.filter((o) => o.campaign_id === id);
  modal(`<h2>${esc(f.campaign_name)} <span class="pill ${f.status}">${f.status}</span></h2><div class="muted small">${esc(c.objective)} · audience: ${esc(c.audience)} · owner ${esc(f.owner_name)}</div>
  <div class="funnel" style="margin-top:10px">${steps.map(([l, v]) => `<div class="step"><div class="lab">${l}</div><div class="barw"><i style="width:${(100 * v) / mx}%"></i></div><div class="val">${v}</div></div>`).join('')}</div>
  <p class="small">Replies: ${f.positive_replies} positive · ${f.neutral_replies} neutral · ${f.not_interested} not interested · ${f.wrong_contact} wrong contact · ${f.opt_outs} opt-outs. Qualification mix: ${Object.entries(f.qualification_mix).map(([k, v]) => `${k} ${v}`).join(', ')}.</p>
  <p class="small"><b>Value:</b> ${inr(f.confirmed_cash_inr)} cash + ${inr(f.confirmed_in_kind_inr)} in-kind confirmed; ${inr(f.open_pipeline_inr)} open. Avg deal ${inr(f.avg_deal_inr)}.</p>
  <table><thead><tr><th>Opportunity</th><th>Stage</th><th class="n">Value</th><th class="n">Days in stage</th></tr></thead><tbody>${opps.map((o) => `<tr><td>${esc(o.brand_name)}</td><td><span class="pill ${o.stage}">${o.stage}</span></td><td class="n">${inr(o.stage === 'partner_confirmed' ? o.confirmed_value_inr : o.proposed_value_inr)}</td><td class="n">${o.is_open ? num(o.days_in_stage, 0) : '—'}</td></tr>`).join('')}</tbody></table>
  <div class="row" style="margin-top:10px"><button class="btn primary" data-act="edit-camp" data-id="${id}">Edit campaign</button><button class="btn ghost" data-act="ask" data-q="${esc(`Diagnose ${f.campaign_name}: where does it leak, what is driving it, and what should we do?`)}">✦ Diagnose with copilot</button><button class="btn ghost" data-act="close">Close</button></div>`);
}
function editCamp(id) {
  const c = id ? S.snap.campaigns.find((x) => x.sponsor_campaign_id === id) : null;
  const owners = teamNames();
  modal(`<h2>${c ? 'Edit ' + esc(c.campaign_name) : 'New campaign'}</h2><div class="form" id="fm">
  ${c ? '' : `<label>Name</label><input name="campaign_name" required /><label>Channel</label><select name="channel">${['email', 'linkedin', 'introduction', 'web_inbound', 'creator', 'event', 'other'].map((x) => `<option>${x}</option>`).join('')}</select><label>Objective</label><input name="objective" /><label>Audience</label><input name="audience" />`}
  <label>Status</label><select name="status">${['active', 'scaling', 'paused', 'stopped', 'planned'].map((x) => `<option ${c && c.status === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
  <label>Owner</label><select name="owner_name">${owners.map((x) => `<option ${c && c.owner_name === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
  <label>Budget (₹)</label><input name="budget_inr" type="number" min="0" value="${c?.budget_inr ?? ''}" placeholder="not in source" />
  ${c ? `<label>Spend to date (₹)</label><input name="spend_inr" type="number" min="0" value="${c?.spend_inr ?? ''}" placeholder="not in source" /><label>Notes</label><textarea name="notes">${esc(c?.notes || '')}</textarea>` : ''}
  </div><div class="row"><button class="btn primary" data-act="save-camp" data-id="${id || ''}">Save</button><button class="btn ghost" data-act="close">Cancel</button></div>`);
}

function pipeline() {
  const s = S.snap; const P = Object.fromEntries(s.projection.open_opps.map((o) => [o.opportunity_id, o]));
  let rows = s.opportunities.map((o) => ({ ...o, ...(P[o.opportunity_id] || {}) }));
  const f = S.f;
  if (f.stage === 'open') rows = rows.filter((o) => o.is_open); else if (f.stage) rows = rows.filter((o) => o.stage === f.stage);
  if (f.camp) rows = rows.filter((o) => o.campaign_id === f.camp);
  if (f.owner) rows = rows.filter((o) => o.owner_name === f.owner);
  if (f.stale) rows = rows.filter((o) => o.is_open && o.days_in_stage >= s.settings.stale_days);
  rows.sort((a, b) => (b.expected_value_inr || 0) - (a.expected_value_inr || 0) || b.proposed_value_inr - a.proposed_value_inr);
  const byStage = STAGES.map((st) => ({ st, n: s.opportunities.filter((o) => o.stage === st).length, v: s.opportunities.filter((o) => o.stage === st).reduce((a, o) => a + (st === 'partner_confirmed' ? o.confirmed_value_inr : o.proposed_value_inr), 0) }));
  return `<div class="row space"><div><h1>Pipeline</h1><p class="lede">Review open deals and edit stages as of the selected date.</p></div>
  <div class="row"><button class="btn primary" data-act="new-opp">+ New opportunity</button><button class="btn ghost" data-act="ask" data-q="Which open deals should closers focus on this week and which should we close out? Use expected value and staleness.">✦ Prioritise deals</button></div></div>
  <div class="grid stage-grid">${byStage.map((b) => `<div class="card kpi" style="padding:10px"><div class="l">${humanize(b.st)}</div><div class="v" style="font-size:20px">${b.n}</div><div class="s">${inr(b.v)}</div></div>`).join('')}</div>
  <div class="card" style="margin-top:12px"><div class="row" style="margin-bottom:8px">
    <select data-f="stage"><option value="open" ${f.stage === 'open' ? 'selected' : ''}>Open stages</option><option value="" ${f.stage === '' ? 'selected' : ''}>All stages</option>${STAGES.map((x) => `<option ${f.stage === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
    <select data-f="camp"><option value="">All campaigns</option>${s.campaigns.map((c) => `<option value="${c.sponsor_campaign_id}" ${f.camp === c.sponsor_campaign_id ? 'selected' : ''}>${esc(c.campaign_name)}</option>`).join('')}</select>
    <select data-f="owner"><option value="">All owners</option>${teamNames().map((x) => `<option ${f.owner === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
    <label class="small"><input type="checkbox" data-f="stale" ${f.stale ? 'checked' : ''}/> Stale only (≥${s.settings.stale_days}d)</label><span class="muted small">${rows.length} shown</span></div>
  <div class="scroll wide-table" data-scroll-label="Pipeline opportunities"><table><thead><tr><th>Brand / opportunity</th><th>Campaign</th><th>Owner</th><th>Stage</th><th class="n">Value</th><th class="n">Days in stage</th><th class="n">P(win)</th><th class="n">Expected</th><th>Brand qual. at creation</th><th></th></tr></thead><tbody>
  ${rows.map((o) => `<tr class="${o.is_open && o.days_in_stage >= s.settings.stale_days ? 'hl' : ''}"><td><b>${esc(o.brand_name)}</b><div class="muted small">${esc(o.opportunity_name)} · ${o.support_type}</div></td><td class="small">${esc(o.campaign_name)}</td><td class="small">${esc(o.owner_name)}</td>
  <td><select class="inline" data-act="stage" data-id="${o.opportunity_id}">${STAGES.map((x) => `<option ${o.stage === x ? 'selected' : ''}>${x}</option>`).join('')}</select></td>
  <td class="n">${inr(o.stage === 'partner_confirmed' ? o.confirmed_value_inr : o.proposed_value_inr)}</td><td class="n">${o.is_open ? num(o.days_in_stage, 0) : '—'}${o.is_open && o.days_in_stage >= s.settings.stale_days ? ' <span class="pill paused stale-marker">Stale</span>' : ''}</td><td class="n">${o.p_win != null ? Math.round(o.p_win * 100) + '%' : '—'}${o.is_open && o.can_close_before_event === false ? ' <span class="pill stop" title="Cannot confirm before festival">late</span>' : ''}</td><td class="n">${o.expected_value_inr != null ? inr(o.expected_value_inr) : '—'}</td>
  <td><span class="pill ${o.brand_qualification_at_creation}">${o.brand_qualification_at_creation}</span></td><td><button class="btn ghost small" data-act="edit-opp" data-id="${o.opportunity_id}" aria-label="Edit ${esc(o.opportunity_name)}">Edit</button></td></tr>`).join('') || '<tr><td colspan="10" class="empty">No opportunities match these filters.</td></tr>'}
  </tbody></table></div><div class="note">Stale means no stage change for ${s.settings.stale_days}+ days. P(win) and Expected are model estimates.</div></div>`;
}
function editOpp(id) {
  const o = S.snap.opportunities.find((x) => x.opportunity_id === id);
  modal(`<h2>${esc(o.opportunity_name)}</h2><div class="muted small">${esc(o.campaign_name)} · created ${o.created_at.slice(0, 10)} · path: ${o.stage_path.join(' → ')}</div><div class="form" id="fm">
  <label>Stage</label><select name="stage">${STAGES.map((x) => `<option ${o.stage === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
  <label>Proposed value (₹)</label><input name="proposed_value_inr" type="number" min="0" value="${o.proposed_value_inr}" />
  <label>Confirmed value (₹)</label><input name="confirmed_value_inr" type="number" min="0" value="${o.confirmed_value_inr || ''}" placeholder="only when partner_confirmed" />
  <label>Owner</label><select name="owner_name">${teamNames().map((x) => `<option ${o.owner_name === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
  <label>Note</label><input name="note" placeholder="optional" /></div>
  <div class="row"><button class="btn primary" data-act="save-opp" data-id="${id}">Save (dated ${S.snap.as_of})</button><button class="btn ghost" data-act="close">Cancel</button></div>`);
}
function newOpp(brandId) {
  const s = S.snap;
  modal(`<h2>New opportunity</h2><div class="form" id="fm">
  <label>Brand</label><select name="brand_id">${s.brands.slice().sort((a, b) => a.brand_name.localeCompare(b.brand_name)).map((b) => `<option value="${b.brand_id}" ${b.brand_id === brandId ? 'selected' : ''}>${esc(b.brand_name)} (${b.qualification})</option>`).join('')}</select>
  <label>Campaign (source)</label><select name="campaign_id">${s.campaigns.map((c) => `<option value="${c.sponsor_campaign_id}">${esc(c.campaign_name)}</option>`).join('')}</select>
  <label>Support type</label><select name="support_type"><option>cash</option><option>in_kind</option></select>
  <label>Proposed value (₹)</label><input name="proposed_value_inr" type="number" min="0" value="90000" />
  <label>Owner</label><select name="owner_name">${teamNames().map((x) => `<option>${esc(x)}</option>`).join('')}</select></div>
  <div class="row"><button class="btn primary" data-act="save-new-opp">Create</button><button class="btn ghost" data-act="close">Cancel</button></div>`);
}

function brands() {
  const s = S.snap; const f = S.f; let rows = s.brands;
  if (f.q) rows = rows.filter((b) => b.brand_name.toLowerCase().includes(f.q.toLowerCase()));
  if (f.qual) rows = rows.filter((b) => b.qualification === f.qual);
  if (f.hasOpp === 'none') rows = rows.filter((b) => b.opportunities === 0); else if (f.hasOpp === 'some') rows = rows.filter((b) => b.opportunities > 0);
  if (f.industry) rows = rows.filter((b) => b.industry === f.industry);
  const leak = s.brands.filter((b) => b.qualification === 'qualified' && b.opportunities === 0).length;
  const counts = QUAL_STATES.map((q) => [q, s.brands.filter((b) => b.qualification === q).length]);
  return `<div class="row space"><div><h1>Brands</h1><p class="lede">Review qualification, log outreach, or open a deal. ${leak ? `<button class="text-button" data-act="leak">${leak} qualified brands without a deal</button>` : ''}</p></div>
  <div class="row"><button class="btn primary" data-act="new-brand">+ New brand</button><button class="btn ghost" data-act="ask" data-q="Which brands should we prioritise next and why? Consider qualification, source channel and whether they already have a deal.">✦ Prioritise brands</button></div></div>
  <div class="grid brand-grid">${counts.map(([q, n]) => `<div class="card kpi" style="padding:10px"><div class="l">${humanize(q)}</div><div class="v" style="font-size:20px">${n}</div></div>`).join('')}</div>
  <div class="card" style="margin-top:12px"><div class="row" style="margin-bottom:8px"><input type="search" placeholder="Search by brand name" data-f="q" value="${esc(f.q)}" />
  <select data-f="qual"><option value="">All statuses</option>${QUAL_STATES.map((q) => `<option ${f.qual === q ? 'selected' : ''}>${q}</option>`).join('')}</select>
  <select data-f="hasOpp"><option value="">Any deal</option><option value="none" ${f.hasOpp === 'none' ? 'selected' : ''}>No opportunity</option><option value="some" ${f.hasOpp === 'some' ? 'selected' : ''}>Has opportunity</option></select>
  <select data-f="industry"><option value="">All industries</option>${[...new Set(s.brands.map((b) => b.industry))].sort().map((x) => `<option ${f.industry === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select><span class="muted small">${rows.length} shown</span></div>
  <div class="scroll wide-table" data-scroll-label="Brands"><table><thead><tr><th>Brand</th><th>Industry</th><th>Owner</th><th>Qualification</th><th>Source</th><th class="n">Opps</th><th class="n">Confirmed</th><th>Last touch</th><th></th></tr></thead><tbody>
  ${rows.map((b) => `<tr><td><b>${esc(b.brand_name)}</b></td><td class="small">${esc(b.industry)}</td><td class="small">${esc(b.owner_name)}</td><td><span class="pill ${b.qualification}" title="${esc(b.qualification_reason)}">${b.qualification}</span></td><td class="small">${esc(b.qualification_source || '—')}</td><td class="n">${b.opportunities}</td><td class="n">${b.confirmed ? inr(b.confirmed_value_inr) : '—'}</td><td class="small">${b.last_interaction_at ? istDate(Date.parse(b.last_interaction_at)) : '—'}</td>
  <td class="row"><button class="btn ghost small" data-act="qualify" data-id="${b.brand_id}">Qualify</button><button class="btn ghost small" data-act="log" data-id="${b.brand_id}">Log touch</button>${b.opportunities === 0 ? `<button class="btn teal small" data-act="new-opp" data-id="${b.brand_id}">+ Deal</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="9" class="empty">No brands match these filters.</td></tr>'}
  </tbody></table></div></div>`;
}
function qualifyModal(id) {
  const b = S.snap.brands.find((x) => x.brand_id === id);
  modal(`<h2>Qualification: ${esc(b.brand_name)}</h2><div class="muted small">Current: ${b.qualification} — ${esc(b.qualification_reason || '')}</div><div class="form" id="fm">
  <label>New status</label><select name="status">${QUAL_STATES.map((q) => `<option ${b.qualification === q ? 'selected' : ''}>${q}</option>`).join('')}</select><label>Reason</label><input name="reason" placeholder="e.g. Fit confirmed in discovery call" /></div>
  <div class="row"><button class="btn primary" data-act="save-qual" data-id="${id}">Save</button><button class="btn ghost" data-act="close">Cancel</button></div>`);
}
function logModal(id) {
  const b = S.snap.brands.find((x) => x.brand_id === id);
  const ev = ['outreach_sent', 'delivered', 'replied', 'meeting_booked', 'meeting_held', 'opt_out', 'introduction_received', 'web_inbound'];
  modal(`<h2>Log interaction: ${esc(b.brand_name)}</h2><div class="form" id="fm">
  <label>Campaign</label><select name="campaign_id">${S.snap.campaigns.map((c) => `<option value="${c.sponsor_campaign_id}">${esc(c.campaign_name)}</option>`).join('')}</select>
  <label>Contact</label><select name="contact_id">${S.snap.contacts.filter((c) => c.brand_id === id).map((c) => `<option value="${c.contact_id}">${esc(c.contact_name)} · ${esc(c.job_title)}</option>`).join('')}</select>
  <label>Event</label><select name="event_type">${ev.map((x) => `<option>${x}</option>`).join('')}</select>
  <label>Outcome</label><select name="outcome"><option value="">(default for event)</option>${['positive', 'neutral', 'not_interested', 'wrong_contact'].map((x) => `<option>${x}</option>`).join('')}</select>
  <label>Summary</label><input name="summary" /></div>
  <div class="row"><button class="btn primary" data-act="save-log" data-id="${id}">Save</button><button class="btn ghost" data-act="close">Cancel</button></div>`);
}
function newBrand() {
  modal(`<h2>New brand</h2><div class="form" id="fm"><label>Brand name</label><input name="brand_name" /><label>Industry</label><select name="industry">${['Food and beverage', 'Consumer products', 'Mobility', 'Education', 'Media', 'Personal care', 'Other'].map((x) => `<option>${x}</option>`).join('')}</select>
  <label>Owner</label><select name="owner_name">${teamNames().map((x) => `<option>${esc(x)}</option>`).join('')}</select><label>Contact name</label><input name="contact_name" placeholder="optional" /></div>
  <div class="row"><button class="btn primary" data-act="save-brand">Create</button><button class="btn ghost" data-act="close">Cancel</button></div>`);
}

function tasks() {
  const s = S.snap; const cols = [['todo', 'To do'], ['in_progress', 'In progress'], ['blocked', 'Blocked'], ['done', 'Done']];
  const card = (x) => { const overdue = x.status !== 'done' && x.due_date && x.due_date < s.as_of; const c = s.campaigns.find((k) => k.sponsor_campaign_id === x.campaign_id);
    return `<div class="task ${overdue ? 'overdue' : ''}"><div class="tt">${esc(x.title)}</div><div class="row small"><span class="pill ${x.priority}">${x.priority}</span><span>${esc(x.owner_name)}</span><span class="${overdue ? 'b' : 'muted'}" style="color:${overdue ? 'var(--magenta)' : ''}">${x.due_date ? 'due ' + x.due_date : 'no due date'}${overdue ? ' · overdue' : ''}</span></div>
    ${c ? `<div class="muted small">${esc(c.campaign_name)}</div>` : ''}${x.notes ? `<div class="small" style="margin-top:4px">${esc(x.notes)}</div>` : ''}<div class="muted small">${x.task_id} · ${x.source === 'ai_copilot' ? '✦ from copilot' : x.source === 'insight' ? 'from diagnosis' : 'manual'}</div>
    <div class="row" style="margin-top:6px"><select class="inline" data-act="task-status" data-id="${x.task_id}">${cols.map(([k, l]) => `<option value="${k}" ${x.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select><button class="btn ghost small" data-act="edit-task" data-id="${x.task_id}">Edit</button><button class="btn ghost small" data-act="del-task" data-id="${x.task_id}">Delete</button></div></div>`; };
  const open = s.tasks.filter((x) => x.status !== 'done'); const overdue = open.filter((x) => x.due_date && x.due_date < s.as_of);
  return `<div class="row space"><div><h1>Tasks</h1><p class="lede">${open.length} open · ${overdue.length} overdue as of ${s.as_of}</p></div>
  <div class="row"><button class="btn primary" data-act="new-task">+ New task</button><button class="btn ghost" data-act="ask" data-q="Review our open tasks against the current diagnosis: what is missing, what is overdue, and what should be re-prioritised?">✦ Review tasks</button></div></div>
  ${s.tasks.length ? '' : '<section class="card empty"><h2>No tasks yet</h2><p class="lede">Create a task or start from a recommended action.</p><button class="text-button" data-tab-go="overview">View recommended actions</button></section>'}
  <div class="kanban">${cols.map(([k, l]) => `<div class="col"><h3>${l} (${s.tasks.filter((x) => x.status === k).length})</h3>${s.tasks.filter((x) => x.status === k).map(card).join('') || '<div class="muted small">No tasks</div>'}</div>`).join('')}</div>`;
}
function taskModal(id, preset) {
  const x = id ? S.snap.tasks.find((k) => k.task_id === id) : preset || {};
  modal(`<h2>${id ? 'Edit task ' + id : 'New task'}</h2><div class="form" id="fm">
  <label>Title</label><input name="title" value="${esc(x.title || '')}" />
  <label>Owner</label><select name="owner_name">${teamNames().map((n) => `<option ${x.owner_name === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
  <label>Due date</label><input type="date" name="due_date" value="${x.due_date || ''}" />
  <label>Priority</label><select name="priority">${['high', 'medium', 'low'].map((p) => `<option ${x.priority === p ? 'selected' : ''}>${p}</option>`).join('')}</select>
  <label>Campaign</label><select name="campaign_id"><option value="">—</option>${S.snap.campaigns.map((c) => `<option value="${c.sponsor_campaign_id}" ${x.campaign_id === c.sponsor_campaign_id ? 'selected' : ''}>${esc(c.campaign_name)}</option>`).join('')}</select>
  <label>Notes</label><textarea name="notes">${esc(x.notes || '')}</textarea></div>
  <div class="row"><button class="btn primary" data-act="save-task" data-id="${id || ''}" data-source="${esc(x.source || 'manual')}">Save</button><button class="btn ghost" data-act="close">Cancel</button></div>`);
}

// ---------- Plan 2027 ----------
function planObj() { return JSON.parse(JSON.stringify(S._planDraft || S.snap.settings.plan || DEFAULT_PLAN)); }
function sourcedRates() {
  const s = snapshot(S.tables, istDate(t(S.base.event[0].history_end)));
  const F = Object.fromEntries(s.funnels.map((f) => [f.campaign_id, f]));
  const rate = (ids) => { const fs = ids.map((i) => F[i]).filter(Boolean); const b = fs.reduce((a, f) => a + f.brands_touched, 0), q = fs.reduce((a, f) => a + f.qualified_brands, 0), o = fs.reduce((a, f) => a + f.opportunities, 0), w = fs.reduce((a, f) => a + f.won_deals, 0), cl = fs.reduce((a, f) => a + f.closed_opps, 0), cash = fs.reduce((a, f) => a + f.confirmed_cash_inr, 0);
    const cashDeals = s.opportunities.filter((x) => ids.includes(x.campaign_id) && x.stage === 'partner_confirmed' && x.support_type === 'cash').length;
    return { pool: b, qual: b ? q / b : null, opp: q ? Math.min(1, o / q) : null, win: cl ? w / cl : null, deal: cashDeals ? cash / cashDeals : null }; };
  const sponsors = new Set(s.opportunities.filter((o) => o.stage === 'partner_confirmed' && o.support_type === 'cash').map((o) => o.brand_id)).size;
  const leak = s.brands.filter((b) => b.qualification === 'qualified' && b.opportunities === 0).length;
  return { renew: { pool: sponsors }, recover: { pool: leak }, warm: rate(['SC02']), creator: rate(['SC05']), inbound: rate(['SC04']), cold: rate(['SC01', 'SC03', 'SC06']), anchor: {} };
}
function plan() {
  const P = planObj(); const R = computePlan(P); const src = sourcedRates(); const k = S.planCase; const C = P.cases[k]; const tot = R[k].total;
  const pctIn = (v) => Math.round(v * 100);
  const srcCell = (st, f) => { const v = src[st.id]?.[f]; if (v == null) return ''; return `<div class="muted small">2025: ${f === 'deal' ? inr(v) : f === 'pool' ? num(v) : pctIn(v) + '%'}</div>`; };
  return `<div class="row space"><div><h1>Plan 2027 · Mumbai</h1><p class="lede">Compare cash and team capacity scenarios. The 2025 figures show the historical baseline.</p></div>
  <div class="row"><button class="btn ${k === 'base' ? 'primary' : 'ghost'}" data-act="plancase" data-id="base">Base</button><button class="btn ${k === 'stretch' ? 'primary' : 'ghost'}" data-act="plancase" data-id="stretch">Stretch</button></div></div>
  <div class="grid g6">
    ${kpi('Cash collected', inr(tot.collected), `${k} case · ${pctIn(C.collect)}% collection`, null, CALC)}
    ${kpi('Confirmed cash', inr(tot.confirmed), `${num(tot.deals, 1)} deals`, null, CALC)}
    ${kpi('Opportunities needed', num(tot.opps, 1), `capacity ${tot.capacity_opps} (${P.closers} closers × ${P.opps_per_closer})`, (100 * tot.opps) / tot.capacity_opps, CALC)}
    ${kpi('Closers needed', num(tot.closers_needed, 1), tot.capacity_ok ? 'within current team' : '<b style="color:var(--magenta)">over capacity: add a closer</b>', null, CALC)}
    ${kpi('vs 2025 confirmed cash', '×' + num(tot.collected / 2000000, 2), '2025: ₹20.00L confirmed (not collected)', null, SRC)}
    ${kpi('Brands to source', num(tot.pool), `${num(tot.qualified, 1)} expected qualified`, null, CALC)}
  </div>
  <div class="card" style="margin-top:12px"><div class="card-h"><h2>Streams (${k})</h2><div class="row small">Collection rate <input class="planinp" data-plan="collect" type="number" step="0.01" min="0" max="1" value="${C.collect}" /> Closers <input class="planinp" data-plan="closers" type="number" min="1" value="${P.closers}" /> Opps/closer <input class="planinp" data-plan="opc" type="number" min="1" value="${P.opps_per_closer}" /></div></div>
  <div class="scroll wide-table" data-scroll-label="Plan streams"><table><thead><tr><th>Stream</th><th class="n">Brands in</th><th class="n">Qualified %</th><th class="n">→ Opp %</th><th class="n">Win %</th><th class="n">Avg cash deal</th><th class="n">Opps</th><th class="n">Deals</th><th class="n">Collected</th><th>Basis</th></tr></thead><tbody>
  ${R[k].rows.map((r, i) => `<tr><td><b>${esc(r.name)}</b></td>
    <td class="n"><input class="planinp" data-plan="pool" data-i="${i}" type="number" min="0" value="${r.pool}" />${srcCell(r, 'pool')}</td>
    <td class="n"><input class="planinp" data-plan="qual" data-i="${i}" type="number" min="0" max="100" value="${pctIn(r.qual)}" />${srcCell(r, 'qual')}</td>
    <td class="n"><input class="planinp" data-plan="opp" data-i="${i}" type="number" min="0" max="100" value="${pctIn(r.opp)}" />${srcCell(r, 'opp')}</td>
    <td class="n"><input class="planinp" data-plan="win" data-i="${i}" type="number" min="0" max="100" value="${pctIn(r.win)}" />${srcCell(r, 'win')}</td>
    <td class="n"><input class="planinp" style="width:90px" data-plan="deal" data-i="${i}" type="number" min="0" step="5000" value="${r.deal}" />${srcCell(r, 'deal')}</td>
    <td class="n">${num(r.opps, 1)}</td><td class="n">${num(r.deals, 1)}</td><td class="n b">${inr(r.collected)}</td><td class="small muted" style="max-width:320px">${esc(P.notes[r.id] || '')}</td></tr>`).join('')}
  <tr><td class="b">Total</td><td class="n b">${num(tot.pool)}</td><td></td><td></td><td></td><td></td><td class="n b">${num(tot.opps, 1)}</td><td class="n b">${num(tot.deals, 1)}</td><td class="n b">${inr(tot.collected)}</td><td></td></tr></tbody></table></div>
  <div class="row" style="margin-top:10px"><button class="btn primary" data-act="plan-save">Save assumptions</button><button class="btn teal" data-act="plan-goal">Use ${k} cash (${inr(tot.collected)}) as dashboard cash goal</button><button class="btn ghost" data-act="plan-reset">Restore defaults</button>
  <button class="btn ghost" data-act="ask" data-q="Stress-test the Plan 2027 base case: which assumption is weakest given the 2025 data, and what early signal would tell us it is wrong?">✦ Stress-test plan</button></div>
  <div class="note">Collected = pool × qualified% × opp% × win% × avg cash deal × collection rate. In-kind is excluded from the cash target. The cold stream is 0 in base by design: 33 cold opportunities in 2025 produced no lasting win.</div></div>`;
}

function data() {
  const s = S.snap; const q = qualityReport(S.tables);
  return `<h1>Data &amp; log</h1><p class="lede">Inspect data quality, update assumptions, or export records.</p>
  <p class="note">Festival: ${s.event.event_starts_at.slice(0, 10)} to ${s.event.event_ends_at.slice(0, 10)} · Source dates: ${s.event.history_start.slice(0, 10)} to ${s.event.history_end.slice(0, 10)}</p>
  <div class="grid g2"><div class="card"><div class="card-h"><h2>Data quality</h2>${CALC}</div><table><thead><tr><th>Table</th><th class="n">Rows</th><th class="n">Unique IDs</th><th class="n">Retries removed</th><th class="n">ID conflicts</th></tr></thead><tbody>${q.map((r) => `<tr><td>${r.table}</td><td class="n">${r.rows}</td><td class="n">${r.unique}</td><td class="n">${r.exact_duplicates_removed}</td><td class="n">${r.same_id_different_payload}</td></tr>`).join('')}</tbody></table>
    <ul class="small"><li>Histories are full-state versions: the latest version on or before the as-of date is used per brand/opportunity (never summed).</li><li>As-of = end of day IST; no record after it is used (no look-ahead).</li><li>Confirmed value ≠ cash received. Partner activations are associations, not causal uplift.</li><li>Attempts, contacts, brands, qualified brands and partnerships are counted as separate populations.</li></ul></div>
  <div class="card"><div class="card-h"><h2>What the data cannot answer</h2></div><ul class="small">${DATA_LIMITS.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
    <h2 style="margin-top:12px">Assumptions in use ${ASM}</h2><div class="form" id="fs">
    <label>Collection rate</label><input name="collection_rate" type="number" step="0.01" min="0" max="1" value="${s.settings.collection_rate}" />
    <label>Cash goal (₹)</label><input name="cash_goal_inr" type="number" min="0" value="${s.settings.cash_goal_inr}" />
    <label>Stale after (days)</label><input name="stale_days" type="number" min="1" value="${s.settings.stale_days}" />
    <label>Lead SLA (hours)</label><input name="lead_sla_hours" type="number" min="1" value="${s.settings.lead_sla_hours}" /></div>
    <div class="row"><button class="btn primary" data-act="save-settings">Save assumptions</button></div></div></div>
  <div class="grid g2" style="margin-top:14px"><div class="card"><div class="card-h"><h2>Targets history</h2></div><table><thead><tr><th>Version</th><th>Effective</th><th class="n">Qualified brands</th><th class="n">Partnerships</th></tr></thead><tbody>${s.targets_history.map((x) => `<tr><td>${esc(x.target_version)}</td><td>${x.effective_at.slice(0, 10)}</td><td class="n">${x.qualified_brands_goal}</td><td class="n">${x.confirmed_partnerships_goal}</td></tr>`).join('')}</tbody></table>
    <div class="row" style="margin-top:8px"><input type="number" id="tgQ" aria-label="Qualified brands goal" placeholder="qualified goal" style="width:130px" /><input type="number" id="tgP" aria-label="Partnership goal" placeholder="partnership goal" style="width:140px" /><button class="btn ghost small" data-act="save-targets">Add target version (dated ${s.as_of})</button></div>
    <h2 style="margin-top:14px">Export</h2><div class="row"><button class="btn ghost small" data-act="csv" data-id="opportunities">Opportunities CSV</button><button class="btn ghost small" data-act="csv" data-id="brands">Brands CSV</button><button class="btn ghost small" data-act="csv" data-id="funnels">Campaign funnel CSV</button><button class="btn ghost small" data-act="csv" data-id="tasks">Tasks CSV</button></div></div>
  <div class="card"><div class="card-h"><h2>Change log (${s.log.length})</h2><button class="btn danger small" data-act="reset">Reset to original data</button></div><div class="scroll" style="max-height:340px"><table><thead><tr><th>Saved at</th><th>Dated</th><th>Action</th><th>Change</th><th>By</th></tr></thead><tbody>${s.log.slice().reverse().map((l) => `<tr><td class="small">${l.at.slice(0, 16).replace('T', ' ')}</td><td class="small">${l.as_of}</td><td class="small">${l.action}</td><td class="small">${esc(l.summary)}</td><td class="small">${esc(l.by)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No changes yet — the app shows the original source data.</td></tr>'}</tbody></table></div>
  <div class="note">Storage: ${S.store.mode}${S.store.durable ? '' : ' — changes will not survive a server restart; connect the Supabase backend (see README).'}</div></div></div>`;
}

// ---------------- helpers ----------------
function teamNames() { const s = S.snap; return [...new Set([...s.campaigns.map((c) => c.owner_name), ...s.opportunities.map((o) => o.owner_name), ...s.brands.map((b) => b.owner_name)].filter(Boolean))].sort(); }
const humanize = (value) => value.replaceAll('_', ' ').replace(/^./, (letter) => letter.toUpperCase());

function prepareContent(root) {
  root.querySelectorAll('table').forEach((table) => {
    if (!table.parentElement.classList.contains('scroll')) {
      const wrapper = document.createElement('div');
      wrapper.className = 'scroll';
      table.before(wrapper);
      wrapper.append(table);
    }
    const wrapper = table.parentElement;
    const section = wrapper.closest('section, .card, .modal-card');
    wrapper.tabIndex = 0;
    wrapper.setAttribute('role', 'region');
    wrapper.setAttribute('aria-label', wrapper.dataset.scrollLabel || section?.querySelector('h2')?.textContent || 'Data table');
    if (wrapper.matches('.wide-table, .campaign-summary, .campaign-full')) {
      const hint = document.createElement('p');
      hint.className = 'table-hint';
      hint.textContent = 'Swipe or scroll to see more columns.';
      wrapper.before(hint);
    }
    table.querySelectorAll('thead th').forEach((heading) => {
      heading.scope = 'col';
      if (!heading.textContent.trim()) heading.textContent = 'Actions';
    });
  });
  root.querySelectorAll('.form label:not([for])').forEach((label) => {
    const control = label.nextElementSibling;
    if (!control?.matches('input, select, textarea')) return;
    control.id ||= `${label.parentElement.id}-${control.name}`;
    label.htmlFor = control.id;
  });
  const filterNames = { stage: 'Stage', camp: 'Campaign', owner: 'Owner', q: 'Search brands', qual: 'Qualification', hasOpp: 'Opportunity status', industry: 'Industry' };
  root.querySelectorAll('[data-f]:not([type="checkbox"])').forEach((control) => control.setAttribute('aria-label', filterNames[control.dataset.f]));
  const planNames = { collect: 'Collection rate', closers: 'Closers', opc: 'Opportunities per closer', pool: 'Brands in', qual: 'Qualified percent', opp: 'Opportunity percent', win: 'Win percent', deal: 'Average cash deal' };
  root.querySelectorAll('[data-plan]').forEach((control) => {
    const stream = control.closest('tr')?.cells[0]?.textContent;
    control.setAttribute('aria-label', stream ? `${stream}: ${planNames[control.dataset.plan]}` : planNames[control.dataset.plan]);
  });
  root.querySelectorAll('select[data-act="stage"], select[data-act="task-status"]').forEach((control) => {
    const record = control.closest('tr')?.cells[0]?.querySelector('b') ?? control.closest('.task')?.querySelector('.tt');
    control.setAttribute('aria-label', `${control.dataset.act === 'stage' ? 'Stage' : 'Status'}: ${record?.textContent ?? ''}`);
  });
  root.querySelectorAll('select option:not([value])').forEach((option) => {
    if (!option.textContent.includes('_')) return;
    option.value = option.textContent;
    option.textContent = humanize(option.value);
  });
  root.querySelectorAll('.pill').forEach((pill) => {
    if (pill.textContent.includes('_')) pill.textContent = humanize(pill.textContent);
  });
}
function modal(html) {
  const dialog = $('#modal');
  const card = $('#modalCard');
  card.innerHTML = html;
  const title = card.querySelector('h2');
  title.id = 'dialogTitle';
  title.tabIndex = -1;
  const feedback = document.createElement('p');
  feedback.id = 'modalFeedback';
  feedback.className = 'dialog-feedback';
  feedback.setAttribute('role', 'alert');
  card.append(feedback);
  prepareContent(card);
  if (!dialog.open) dialog.showModal();
  title.focus();
}
function closeModal() { if ($('#modal').open) $('#modal').close(); }
function formVals(sel = '#fm') { const o = {}; document.querySelectorAll(`${sel} [name]`).forEach((el) => { if (el.value !== '') o[el.name] = el.type === 'number' ? Number(el.value) : el.value; }); return o; }
function csv(rows) { if (!rows.length) return ''; const ks = Object.keys(rows[0]).filter((k) => typeof rows[0][k] !== 'object' || rows[0][k] === null); return [ks.join(','), ...rows.map((r) => ks.map((k) => `"${String(r[k] ?? '').replace(/"/g, '""')}"`).join(','))].join('\n'); }
function download(name, text) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = name; a.click(); }

// ---------------- events ----------------
document.addEventListener('click', async (e) => {
  const tab = e.target.closest('[data-tab]'); if (tab && tab.closest('#tabs')) { S.tab = tab.dataset.tab; render(); return; }
  const go = e.target.closest('[data-tab-go]');
  if (go) { S.tab = go.dataset.tabGo; render(); $('#main').focus(); return; }
  const el = e.target.closest('[data-act]'); if (!el || el.tagName === 'SELECT') return;
  const id = el.dataset.id; const s = S.snap;
  switch (el.dataset.act) {
    case 'close': closeModal(); break;
    case 'ask': closeModal(); sendChat(el.dataset.q); break;
    case 'camp': campDetail(id); break;
    case 'edit-camp': case 'new-camp': editCamp(id); break;
    case 'save-camp': { const v = formVals(); const r = id ? await mutate('update_campaign', { campaign_id: id, ...v, budget_inr: v.budget_inr ?? null, spend_inr: v.spend_inr ?? null }) : await mutate('create_campaign', v); if (r) closeModal(); break; }
    case 'task-from-insight': { const i = s.insights.find((x) => x.id === id); taskModal(null, { ...i.task, notes: `${i.title}. Evidence: ${i.evidence}`, source: 'insight' }); break; }
    case 'new-task': taskModal(); break;
    case 'edit-task': taskModal(id); break;
    case 'save-task': { const v = formVals(); const r = id ? await mutate('update_task', { task_id: id, ...v, campaign_id: v.campaign_id || null }) : await mutate('create_task', { ...v, source: el.dataset.source || 'manual' }); if (r) closeModal(); break; }
    case 'del-task': if (confirm('Delete this task?')) await mutate('delete_task', { task_id: id }); break;
    case 'edit-opp': editOpp(id); break;
    case 'save-opp': { const v = formVals(); const r = await mutate('update_opportunity', { opportunity_id: id, ...v }); if (r) closeModal(); break; }
    case 'new-opp': newOpp(id); break;
    case 'save-new-opp': { const r = await mutate('create_opportunity', formVals()); if (r) closeModal(); break; }
    case 'qualify': qualifyModal(id); break;
    case 'save-qual': { const r = await mutate('update_qualification', { brand_id: id, ...formVals() }); if (r) closeModal(); break; }
    case 'log': logModal(id); break;
    case 'save-log': { const r = await mutate('log_interaction', { brand_id: id, ...formVals() }); if (r) closeModal(); break; }
    case 'new-brand': newBrand(); break;
    case 'save-brand': { const r = await mutate('create_brand', formVals()); if (r) closeModal(); break; }
    case 'leak': S.f.qual = 'qualified'; S.f.hasOpp = 'none'; render(); $('[data-f="qual"]').focus(); break;
    case 'plancase': S.planCase = id; render(); break;
    case 'plan-save': { const P = planObj(); S._planDraft = null; await mutate('update_settings', { plan: P }); break; }
    case 'plan-goal': { const P = planObj(); const R = computePlan(P); S._planDraft = null; await mutate('update_settings', { cash_goal_inr: Math.round(R[S.planCase].total.collected), plan: P }); break; }
    case 'plan-reset': S._planDraft = null; await mutate('update_settings', { plan: DEFAULT_PLAN }); break;
    case 'save-settings': await mutate('update_settings', formVals('#fs')); break;
    case 'save-targets': { const q = $('#tgQ').value, p = $('#tgP').value; if (!q && !p) return toast('Enter at least one goal', true); await mutate('set_targets', { ...(q ? { qualified_brands_goal: Number(q) } : {}), ...(p ? { confirmed_partnerships_goal: Number(p) } : {}) }); break; }
    case 'reset': if (confirm('Clear ALL saved changes (edits, tasks, settings) and restore the original source data?')) await mutate('reset', {}); break;
    case 'csv': { const m = { opportunities: s.opportunities, brands: s.brands, funnels: s.funnels, tasks: s.tasks }; download(`${id}_${s.as_of}.csv`, csv(m[id])); break; }
    case 'confirm-pa': await confirmPending(id); break;
    case 'dismiss-pa': dismissPending(id); break;
  }
});
document.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.dataset.f !== undefined) { S.f[el.dataset.f] = el.type === 'checkbox' ? el.checked : el.value; render(); return; }
  if (el.dataset.act === 'stage') { await mutate('update_opportunity', { opportunity_id: el.dataset.id, stage: el.value }); return; }
  if (el.dataset.act === 'task-status') { await mutate('update_task', { task_id: el.dataset.id, status: el.value }); return; }
  if (el.dataset.plan) {
    const P = planObj(); const C = P.cases[S.planCase]; const v = Number(el.value); const i = Number(el.dataset.i);
    if (el.dataset.plan === 'collect') C.collect = v; else if (el.dataset.plan === 'closers') P.closers = v; else if (el.dataset.plan === 'opc') P.opps_per_closer = v;
    else C.streams[i][el.dataset.plan] = ['qual', 'opp', 'win'].includes(el.dataset.plan) ? v / 100 : v;
    S._planDraft = P; render();
    toast('Draft updated — click "Save assumptions" to persist');
  }
});
document.addEventListener('input', (e) => { if (e.target.dataset.f === 'q') { S.f.q = e.target.value; clearTimeout(S._qt); S._qt = setTimeout(() => { render(); const i = document.querySelector('[data-f="q"]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); } });
$('#asOf').addEventListener('change', (e) => { if (e.target.value) { S.asOf = e.target.value; refresh(); } });
$('#asOfEnd').addEventListener('click', () => { S.asOf = latestDataDate(); refresh(); });
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

// ---------------- copilot ----------------
const CHIPS = ['How are we tracking vs target?', 'Which campaign should we stop, and why?', 'Where is the biggest bottleneck in the funnel?', 'What is our cost per won deal?', 'Projected cash if collection is only 70%?', 'What did we know on 15 March?', 'Create a task for the biggest leak'];
function setupChatResize() {
  const chatPanel = $('#chat');
  const chatResize = $('#chatResize');
  if (!chatResize) return;
  const chatWidthKey = 'sgc_chat_width';
  const defaultChatWidth = 500;
  const minChatWidth = 360;
  const maxChatWidth = () => Math.max(minChatWidth, Math.min(1000, window.innerWidth - 96));
  let preferredChatWidth = lsGet(chatWidthKey, defaultChatWidth);
  if (!Number.isFinite(preferredChatWidth)) preferredChatWidth = defaultChatWidth;
  let drag = null;

  function renderChatWidth(requestedWidth = preferredChatWidth) {
    const max = maxChatWidth();
    const width = Math.round(Math.max(minChatWidth, Math.min(max, requestedWidth)));
    chatPanel.style.setProperty('--chat-width', width + 'px');
    chatResize.setAttribute('aria-valuemin', minChatWidth);
    chatResize.setAttribute('aria-valuemax', max);
    chatResize.setAttribute('aria-valuenow', width);
    chatResize.setAttribute('aria-valuetext', width + ' pixels');
    return width;
  }

  function saveChatWidth(width) {
    preferredChatWidth = renderChatWidth(width);
    lsSet(chatWidthKey, preferredChatWidth);
  }

  chatResize.addEventListener('pointerdown', (event) => {
    if (drag || !event.isPrimary || event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, width: chatPanel.getBoundingClientRect().width };
    chatResize.setPointerCapture(event.pointerId);
    chatResize.classList.add('is-dragging');
  });

  chatResize.addEventListener('pointermove', (event) => {
    if (drag?.id !== event.pointerId) return;
    renderChatWidth(drag.width + drag.x - event.clientX);
  });

  chatResize.addEventListener('pointerup', (event) => {
    if (drag?.id !== event.pointerId) return;
    if (drag.x !== event.clientX) saveChatWidth(drag.width + drag.x - event.clientX);
  });

  chatResize.addEventListener('lostpointercapture', (event) => {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    chatResize.classList.remove('is-dragging');
    renderChatWidth();
  });

  chatResize.addEventListener('keydown', (event) => {
    const width = Number(chatResize.getAttribute('aria-valuenow'));
    const step = event.shiftKey ? 80 : 20;
    const target = { ArrowLeft: width + step, ArrowRight: width - step, Home: minChatWidth, End: maxChatWidth() }[event.key];
    if (typeof target !== 'number') return;
    event.preventDefault();
    if (target !== width) saveChatWidth(target);
  });

  chatResize.addEventListener('dblclick', () => {
    preferredChatWidth = defaultChatWidth;
    lsSet(chatWidthKey, preferredChatWidth);
    renderChatWidth();
  });
  window.addEventListener('resize', () => renderChatWidth());
  renderChatWidth();
}
setupChatResize();

function openChat() {
  renderChat();
  if (!$('#chat').open) {
    $('#chat').showModal();
    $('#chatBody').scrollTop = $('#chatBody').scrollHeight;
  }
}
$('#toggleChat').addEventListener('click', openChat);
$('#chatClose').addEventListener('click', () => $('#chat').close());
$('#chatClear').addEventListener('click', () => {
  S.chat.messages = [];
  lsSet('sgc_chat', []);
  renderChat();
  $('#chatText').focus();
});
$('#chatForm').addEventListener('submit', (e) => { e.preventDefault(); const v = $('#chatText').value.trim(); if (v) { $('#chatText').value = ''; sendChat(v); } });
$('#chatText').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#chatForm').requestSubmit(); } });
$('#chatChips').innerHTML = CHIPS.map((question) => `<button class="chip" type="button">${esc(question)}</button>`).join('');
$('#chatChips').addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (!chip) return;
  $('#chatPrompts').open = false;
  $('#chatText').focus();
  sendChat(chip.textContent);
});

function md(src) {
  const lines = esc(src).split('\n'); let html = ''; let inList = null; let tbl = [];
  const inline = (s) => s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/(^|[^*])\*([^*]+)\*/g, '$1<i>$2</i>');
  const flushT = () => { if (!tbl.length) return; const rows = tbl.filter((r) => !/^\|?\s*:?-{2,}/.test(r)); html += '<table>' + rows.map((r, i) => '<tr>' + r.replace(/^\||\|$/g, '').split('|').map((c) => `<${i ? 'td' : 'th'}>${inline(c.trim())}</${i ? 'td' : 'th'}>`).join('') + '</tr>').join('') + '</table>'; tbl = []; };
  const closeL = () => { if (inList) { html += `</${inList}>`; inList = null; } };
  for (const l of lines) {
    if (/^\s*\|.*\|\s*$/.test(l)) { closeL(); tbl.push(l.trim()); continue; } else flushT();
    let m;
    if ((m = l.match(/^\s*[-*•]\s+(.*)/))) { if (inList !== 'ul') { closeL(); html += '<ul>'; inList = 'ul'; } html += `<li>${inline(m[1])}</li>`; }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (inList !== 'ol') { closeL(); html += '<ol>'; inList = 'ol'; } html += `<li>${inline(m[1])}</li>`; }
    else if ((m = l.match(/^#{1,4}\s+(.*)/))) { closeL(); html += `<p><b>${inline(m[1])}</b></p>`; }
    else if (l.trim() === '') closeL();
    else { closeL(); html += `<p>${inline(l)}</p>`; }
  }
  flushT(); closeL(); return html;
}
function renderChat() {
  $('#chatSub').textContent = S.ai ? `Using dashboard data as of ${S.asOf}` : 'Gemini is not configured for this environment';
  const body = $('#chatBody');
  if (!S.chat.messages.length) body.innerHTML = `<div class="msg bot"><div class="bubble"><p><b>Hi, I'm the growth analyst for this campaign.</b></p><p>Ask about goals, campaign performance, or the pipeline. You can review the data used and confirm any proposed changes.</p></div></div>`;
  else body.innerHTML = S.chat.messages.map((m) => m.role === 'user' ? (m.note ? `<div class="muted small" style="margin:-4px 0 10px;text-align:right">✓ ${esc(m.content.replace(/^\[System note\]\s*/, ''))}</div>` : `<div class="msg user"><div class="bubble">${esc(m.content)}</div></div>`)
    : `<div class="msg bot"><div class="bubble">${md(m.content)}</div>${(m.trace || []).length ? `<details class="trace"><summary>Data used: ${m.trace.length} tool call${m.trace.length > 1 ? 's' : ''}${m.as_of ? ` · as of ${m.as_of}` : ''}</summary>${m.trace.map((x) => `<div>• <b>${x.tool}</b> ${esc(JSON.stringify(x.args)).slice(0, 160)} → ${esc(x.summary)}</div>`).join('')}</details>` : ''}
      ${(m.pending || []).map((pa) => `<div class="pending"><div><b>Proposed:</b> ${esc(pa.summary)}</div><div class="muted small">${esc(pa.action)} ${esc(JSON.stringify(pa.payload)).slice(0, 220)}</div><div class="row" style="margin-top:6px">${pa.state === 'done' ? '<span class="pill done">confirmed &amp; saved</span>' : pa.state === 'dismissed' ? '<span class="pill stopped">dismissed</span>' : `<button class="btn teal small" data-act="confirm-pa" data-id="${pa.id}">Confirm</button><button class="btn ghost small" data-act="dismiss-pa" data-id="${pa.id}">Dismiss</button>`}</div></div>`).join('')}</div>`).join('');
  if (S.chat.busy) body.innerHTML += '<div class="typing">Analysing live data…</div>';
  prepareContent(body);
  $('#chatClear').disabled = S.chat.busy;
  $('#chatForm button[type="submit"]').disabled = S.chat.busy;
  body.scrollTop = body.scrollHeight;
}
async function sendChat(text) {
  if (S.chat.busy) return; openChat();
  S.chat.messages.push({ role: 'user', content: text }); S.chat.busy = true; renderChat();
  try {
    const msgs = S.chat.messages.map((m) => ({ role: m.role, content: m.content }));
    const r = await api('chat', { method: 'POST', body: JSON.stringify({ messages: msgs, as_of: S.asOf }), signal: AbortSignal.timeout(155000) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok && !d.reply && typeof d.error !== 'string') throw new Error(`Copilot service returned HTTP ${r.status}. Please try again.`);
    if (!d.reply && typeof d.error !== 'string') throw new Error('Copilot returned an empty response. Please try again.');
    S.chat.messages.push({ role: 'assistant', content: d.reply || d.error || 'No answer', trace: d.tool_trace || [], pending: d.pending_actions || [], as_of: d.as_of });
  } catch (err) {
    const message = err.name === 'TimeoutError' ? 'Copilot took too long to answer. Try a shorter question.' : err.message;
    S.chat.messages.push({ role: 'assistant', content: message });
  } finally {
    S.chat.busy = false;
    lsSet('sgc_chat', S.chat.messages.slice(-40));
    renderChat();
  }
}
function findPA(id) { for (const m of S.chat.messages) for (const pa of m.pending || []) if (pa.id === id) return pa; return null; }
async function confirmPending(id) {
  const pa = findPA(id); if (!pa || pa.state) return;
  const r = await mutate(pa.action, pa.payload);
  if (r) { pa.state = 'done'; S.chat.messages.push({ role: 'user', note: true, content: `[System note] User confirmed and the app saved: ${r.summary}` }); lsSet('sgc_chat', S.chat.messages); renderChat(); }
}
function dismissPending(id) { const pa = findPA(id); if (pa) { pa.state = 'dismissed'; S.chat.messages.push({ role: 'user', note: true, content: `[System note] User dismissed the proposal: ${pa.summary}` }); lsSet('sgc_chat', S.chat.messages); renderChat(); } }

load().catch((error) => {
  const main = $('#main');
  main.setAttribute('aria-busy', 'false');
  main.innerHTML = `<div class="card" role="alert">Could not load the dashboard. ${esc(error.message)}</div>`;
});
