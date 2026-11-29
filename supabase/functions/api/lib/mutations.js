// All writes go through here: validated, appended as new full-state versions (never edits source rows),
// stamped on the as-of date the user is operating on, and logged.
import { mergeData, snapshot, STAGES, QUAL_STATES, endOfDayIST, istDate } from './engine.js';

const EVENTS = ['outreach_sent', 'delivered', 'replied', 'meeting_booked', 'meeting_held', 'opt_out', 'introduction_received', 'web_inbound'];
const OUTCOMES = { outreach_sent: ['sent'], delivered: ['delivered'], replied: ['positive', 'neutral', 'not_interested', 'wrong_contact'], meeting_booked: ['scheduled'], meeting_held: ['attended'], opt_out: ['do_not_contact'], introduction_received: ['introduced'], web_inbound: ['interest_submitted'] };
const CHANNELS = ['email', 'linkedin', 'introduction', 'web_inbound', 'creator', 'event', 'other'];
export const ACTIONS = ['update_opportunity', 'create_opportunity', 'update_qualification', 'log_interaction', 'create_brand', 'update_campaign', 'create_campaign', 'set_targets', 'update_settings', 'create_task', 'update_task', 'delete_task', 'reset'];

class Bad extends Error { constructor(m) { super(m); this.status = 400; } }
const need = (c, m) => { if (!c) throw new Bad(m); };
const num = (v, name, min = 0) => { if (v === undefined || v === null || v === '') return undefined; const n = Number(v); need(!isNaN(n) && n >= min, `${name} must be a number >= ${min}`); return n; };
const nextId = (rows, prefix, field) => { const n = rows.map((r) => parseInt(String(r[field] || '').replace(/\D/g, ''), 10)).filter((x) => !isNaN(x)); return `${prefix}${String((n.length ? Math.max(...n) : 0) + 1).padStart(4, '0')}`; };

export function applyAction(base, overlay, action, payload = {}, asOf) {
  need(ACTIONS.includes(action), `Unknown action ${action}`);
  const ov = JSON.parse(JSON.stringify(overlay));
  ov.rows ||= {}; ov.campaign_edits ||= {}; ov.tasks ||= []; ov.settings ||= {}; ov.log ||= [];
  const T = mergeData(base, ov);
  const s = snapshot(T, asOf);
  const seq = (ov.log.length % 3000);
  // stamp inside the selected day, after every source row of that day, monotonically increasing
  const stamp = new Date(endOfDayIST(s.as_of) - 60000 * 30 + seq * 500);
  const stampIso = stamp.toISOString().replace('Z', '+00:00');
  const add = (table, row) => { (ov.rows[table] ||= []).push(row); };
  const allRows = (table) => T[table];
  const p = payload; let summary = '';

  switch (action) {
    case 'update_opportunity': {
      const o = s.opportunities.find((x) => x.opportunity_id === p.opportunity_id || x.opportunity_name.toLowerCase() === String(p.opportunity_name || '').toLowerCase() || x.brand_name.toLowerCase() === String(p.brand_name || '').toLowerCase());
      need(o, `Opportunity not found (as of ${s.as_of})`);
      const stage = p.stage || o.stage; need(STAGES.includes(stage), `stage must be one of ${STAGES.join(', ')}`);
      const proposed = num(p.proposed_value_inr, 'proposed_value_inr') ?? o.proposed_value_inr;
      let confirmed = num(p.confirmed_value_inr, 'confirmed_value_inr');
      if (stage === 'partner_confirmed') confirmed = confirmed ?? (o.confirmed_value_inr || proposed); else confirmed = 0;
      const last = s.opportunity_history.filter((r) => r.opportunity_id === o.opportunity_id).pop() || {};
      add('opportunity_history', { opportunity_name: o.opportunity_name, brand_name: o.brand_name, stage, proposed_value_inr: proposed, confirmed_value_inr: confirmed, owner_name: p.owner_name || o.owner_name, effective_at: stampIso, history_id: nextId(allRows('opportunity_history'), 'OHA', 'history_id'), opportunity_id: o.opportunity_id, brand_id: o.brand_id, owner_id: last.owner_id || null, note: p.note || null });
      summary = `${o.brand_name}: ${o.stage} → ${stage}${proposed !== o.proposed_value_inr ? `, value ₹${proposed.toLocaleString('en-IN')}` : ''}${p.owner_name && p.owner_name !== o.owner_name ? `, owner ${p.owner_name}` : ''}`;
      break;
    }
    case 'create_opportunity': {
      const b = s.brands.find((x) => x.brand_id === p.brand_id || x.brand_name.toLowerCase() === String(p.brand_name || '').toLowerCase());
      need(b, 'Brand not found'); const c = s.campaigns.find((x) => x.sponsor_campaign_id === p.campaign_id || x.campaign_name === p.campaign_name);
      need(c, 'Campaign not found'); const v = num(p.proposed_value_inr, 'proposed_value_inr') ?? 0;
      const st = p.support_type || 'cash'; need(['cash', 'in_kind'].includes(st), 'support_type must be cash or in_kind');
      const contact = s.contacts.find((x) => x.brand_id === b.brand_id && (!p.contact_id || x.contact_id === p.contact_id));
      const id = nextId(allRows('opportunities'), 'OA', 'opportunity_id');
      const name = p.opportunity_name || `${b.brand_name} festival partnership`;
      add('opportunities', { opportunity_name: name, brand_name: b.brand_name, primary_contact_name: contact?.contact_name || null, originating_campaign_name: c.campaign_name, support_type: st, created_at: stampIso, opportunity_id: id, brand_id: b.brand_id, primary_contact_id: contact?.contact_id || null, sponsor_campaign_id: c.sponsor_campaign_id });
      add('opportunity_history', { opportunity_name: name, brand_name: b.brand_name, stage: p.stage || 'prospecting', proposed_value_inr: v, confirmed_value_inr: 0, owner_name: p.owner_name || c.owner_name, effective_at: stampIso, history_id: nextId(allRows('opportunity_history'), 'OHA', 'history_id'), opportunity_id: id, brand_id: b.brand_id, owner_id: null });
      summary = `New opportunity ${name} (${c.campaign_name}, ₹${v.toLocaleString('en-IN')})`;
      break;
    }
    case 'update_qualification': {
      const b = s.brands.find((x) => x.brand_id === p.brand_id || x.brand_name.toLowerCase() === String(p.brand_name || '').toLowerCase());
      need(b, 'Brand not found'); need(QUAL_STATES.includes(p.status), `status must be one of ${QUAL_STATES.join(', ')}`);
      const prev = s.qualification_history.filter((r) => r.brand_id === b.brand_id).pop() || {};
      const c = s.campaigns.find((x) => x.sponsor_campaign_id === (p.campaign_id || prev.sponsor_campaign_id));
      add('qualification_history', { brand_name: b.brand_name, qualification_status: p.status, reason: p.reason || 'Updated in Growth Center.', source_campaign_name: c?.campaign_name || prev.source_campaign_name || null, effective_at: stampIso, history_id: nextId(allRows('qualification_history'), 'BQA', 'history_id'), brand_id: b.brand_id, sponsor_campaign_id: c?.sponsor_campaign_id || prev.sponsor_campaign_id || null });
      summary = `${b.brand_name}: qualification ${b.qualification} → ${p.status}`;
      break;
    }
    case 'log_interaction': {
      const b = s.brands.find((x) => x.brand_id === p.brand_id || x.brand_name.toLowerCase() === String(p.brand_name || '').toLowerCase());
      need(b, 'Brand not found'); need(EVENTS.includes(p.event_type), `event_type must be one of ${EVENTS.join(', ')}`);
      const outcome = p.outcome || OUTCOMES[p.event_type][0]; need(OUTCOMES[p.event_type].includes(outcome), `outcome for ${p.event_type} must be one of ${OUTCOMES[p.event_type].join(', ')}`);
      const c = s.campaigns.find((x) => x.sponsor_campaign_id === p.campaign_id || x.campaign_name === p.campaign_name); need(c, 'Campaign not found');
      const contact = s.contacts.find((x) => x.contact_id === p.contact_id) || s.contacts.find((x) => x.brand_id === b.brand_id);
      const iid = nextId(allRows('interactions'), 'SIA', 'interaction_id');
      const roots = ['outreach_sent', 'introduction_received', 'web_inbound'];
      add('interactions', { brand_name: b.brand_name, contact_name: contact?.contact_name || null, campaign_name: c.campaign_name, channel: c.channel, event_type: p.event_type, outcome, summary: p.summary || 'Logged in Growth Center.', occurred_at: stampIso, interaction_id: iid, attempt_id: p.attempt_id || (roots.includes(p.event_type) ? `SAA${iid.slice(3)}` : null), origin_interaction_id: null, brand_id: b.brand_id, contact_id: contact?.contact_id || null, sponsor_campaign_id: c.sponsor_campaign_id, owner_id: null });
      summary = `Logged ${p.event_type} (${outcome}) for ${b.brand_name} via ${c.campaign_name}`;
      break;
    }
    case 'create_brand': {
      need(p.brand_name, 'brand_name required');
      need(!s.brands.find((x) => x.brand_name.toLowerCase() === p.brand_name.toLowerCase()), 'Brand already exists');
      const id = nextId(allRows('brands'), 'AA', 'brand_id');
      add('brands', { brand_name: p.brand_name, industry: p.industry || 'Other', owner_name: p.owner_name || null, created_at: stampIso, brand_id: id, owner_id: null });
      add('qualification_history', { brand_name: p.brand_name, qualification_status: 'unreviewed', reason: 'Brand added to sponsorship research; fit has not been assessed.', source_campaign_name: null, effective_at: stampIso, history_id: nextId(allRows('qualification_history'), 'BQA', 'history_id'), brand_id: id, sponsor_campaign_id: p.campaign_id || null });
      if (p.contact_name) add('contacts', { contact_name: p.contact_name, job_title: p.job_title || 'Partnerships Manager', brand_name: p.brand_name, created_at: stampIso, contact_id: nextId(allRows('contacts'), 'SCA', 'contact_id'), brand_id: id });
      summary = `New brand ${p.brand_name} (${p.industry || 'Other'})`;
      break;
    }
    case 'update_campaign': {
      const c = s.campaigns.find((x) => x.sponsor_campaign_id === p.campaign_id || x.campaign_name.toLowerCase() === String(p.campaign_name || '').toLowerCase());
      need(c, 'Campaign not found');
      const e = { ...(ov.campaign_edits[c.sponsor_campaign_id] || {}) };
      for (const f of ['budget_inr', 'spend_inr']) if (p[f] !== undefined) e[f] = num(p[f], f) ?? null;
      if (p.status !== undefined) { need(['active', 'paused', 'stopped', 'planned', 'scaling'].includes(p.status), 'status must be active, scaling, paused, stopped or planned'); e.status = p.status; }
      for (const f of ['owner_name', 'notes', 'planned_end_at', 'objective']) if (p[f] !== undefined) e[f] = p[f];
      ov.campaign_edits[c.sponsor_campaign_id] = e;
      summary = `${c.campaign_name}: ${Object.entries(e).map(([k, v]) => `${k}=${v}`).join(', ')}`;
      break;
    }
    case 'create_campaign': {
      need(p.campaign_name, 'campaign_name required'); need(!p.channel || CHANNELS.includes(p.channel), `channel must be one of ${CHANNELS.join(', ')}`);
      const id = `SC${String(Math.max(...allRows('campaigns').map((c) => parseInt(c.sponsor_campaign_id.slice(2), 10))) + 1).padStart(2, '0')}`;
      add('campaigns', { campaign_name: p.campaign_name, channel: p.channel || 'other', objective: p.objective || '', audience: p.audience || '', owner_name: p.owner_name || null, planned_start_at: p.planned_start_at || stampIso, planned_end_at: p.planned_end_at || null, created_at: stampIso, sponsor_campaign_id: id, owner_id: null });
      ov.campaign_edits[id] = { budget_inr: num(p.budget_inr, 'budget_inr') ?? null, status: p.status || 'active' };
      summary = `New campaign ${p.campaign_name} (${id})`;
      break;
    }
    case 'set_targets': {
      const cur = s.goals;
      add('targets', { effective_at: stampIso, qualified_brands_goal: num(p.qualified_brands_goal, 'qualified_brands_goal') ?? cur.qualified_brands_goal, confirmed_partnerships_goal: num(p.confirmed_partnerships_goal, 'confirmed_partnerships_goal') ?? cur.confirmed_partnerships_goal, target_version: p.target_version || `App revision ${istDate(Date.now())} #${(ov.rows.targets || []).length + 1}` });
      summary = `Targets: qualified ${p.qualified_brands_goal ?? cur.qualified_brands_goal}, partnerships ${p.confirmed_partnerships_goal ?? cur.confirmed_partnerships_goal}`;
      break;
    }
    case 'update_settings': {
      if (p.collection_rate !== undefined) { const v = num(p.collection_rate, 'collection_rate'); need(v <= 1, 'collection_rate is a fraction 0–1'); ov.settings.collection_rate = v; }
      if (p.cash_goal_inr !== undefined) ov.settings.cash_goal_inr = num(p.cash_goal_inr, 'cash_goal_inr');
      if (p.stale_days !== undefined) ov.settings.stale_days = num(p.stale_days, 'stale_days', 1);
      if (p.lead_sla_hours !== undefined) ov.settings.lead_sla_hours = num(p.lead_sla_hours, 'lead_sla_hours', 1);
      if (p.plan !== undefined) {
        need(p.plan && p.plan.cases && p.plan.cases.base && Array.isArray(p.plan.cases.base.streams), 'plan must contain cases.base.streams');
        for (const c of Object.values(p.plan.cases)) { need(c.collect >= 0 && c.collect <= 1, 'collect must be 0–1'); for (const st of c.streams) for (const f of ['pool', 'qual', 'opp', 'win', 'deal']) need(Number(st[f]) >= 0, `${st.id}.${f} must be >= 0`); }
        ov.settings.plan = p.plan;
      }
      summary = p.plan !== undefined ? 'Plan 2027 assumptions saved' : `Settings: ${JSON.stringify({ ...ov.settings, plan: undefined })}`;
      break;
    }
    case 'create_task': {
      need(p.title && String(p.title).trim(), 'title required');
      const id = nextId(ov.tasks, 'T-', 'task_id');
      const task = { task_id: id, title: String(p.title).slice(0, 200), owner_name: p.owner_name || 'Unassigned', due_date: p.due_date || null, status: p.status || 'todo', priority: p.priority || 'medium', campaign_id: p.campaign_id || null, linked: p.linked || null, source: p.source || 'manual', notes: p.notes || '', created_at: new Date().toISOString(), as_of_context: s.as_of };
      need(['todo', 'in_progress', 'blocked', 'done'].includes(task.status), 'status must be todo, in_progress, blocked or done');
      need(['high', 'medium', 'low'].includes(task.priority), 'priority must be high, medium or low');
      ov.tasks.push(task); summary = `Task ${id}: ${task.title} → ${task.owner_name}${task.due_date ? `, due ${task.due_date}` : ''}`;
      break;
    }
    case 'update_task': {
      const task = ov.tasks.find((x) => x.task_id === p.task_id && !x.deleted); need(task, 'Task not found');
      for (const f of ['title', 'owner_name', 'due_date', 'status', 'priority', 'notes', 'campaign_id']) if (p[f] !== undefined) task[f] = p[f];
      need(['todo', 'in_progress', 'blocked', 'done'].includes(task.status), 'bad status');
      task.updated_at = new Date().toISOString(); summary = `Task ${task.task_id} updated (${task.status})`;
      break;
    }
    case 'delete_task': {
      const task = ov.tasks.find((x) => x.task_id === p.task_id && !x.deleted); need(task, 'Task not found');
      task.deleted = true; summary = `Task ${task.task_id} deleted`;
      break;
    }
    case 'reset': {
      const fresh = { version: 1, rows: {}, campaign_edits: {}, tasks: [], settings: {}, log: [{ at: new Date().toISOString(), as_of: s.as_of, action: 'reset', summary: 'All app changes cleared; source data restored.', by: p.by || 'user' }] };
      return { overlay: fresh, summary: 'Reset to original source data' };
    }
  }
  ov.log.push({ at: new Date().toISOString(), as_of: s.as_of, action, summary, by: p.by || 'user' });
  if (ov.log.length > 500) ov.log = ov.log.slice(-500);
  return { overlay: ov, summary };
}
