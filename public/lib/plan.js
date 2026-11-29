// CampusFest 2027 (Mumbai) sponsorship cash plan — the model behind Slide 1.
// Each stream: pool of brands entering -> qualified -> opportunity -> won -> avg cash deal -> collected.
// 'src' documents where each default comes from (S = sourced from 2025 data, A = assumption).
export const DEFAULT_PLAN = {
  closers: 4, opps_per_closer: 19, // S: 58 opportunities / 3 closers in 2025 ≈ 19 each; A: Kabir moves to closing
  cases: {
    base: { collect: 0.85, streams: [
      { id: 'renew', name: "Renew 2025's cash sponsors", pool: 20, qual: 1.0, opp: 0.70, win: 0.70, deal: 110000 },
      { id: 'recover', name: 'Recover qualified brands that never got a deal', pool: 18, qual: 1.0, opp: 0.60, win: 0.40, deal: 90000 },
      { id: 'warm', name: 'Alumni + sponsor-referral warm intros', pool: 14, qual: 0.90, opp: 0.95, win: 0.75, deal: 105000 },
      { id: 'creator', name: 'Creator & community referrals', pool: 22, qual: 0.75, opp: 0.85, win: 0.80, deal: 90000 },
      { id: 'inbound', name: 'Promoted partner form + Mumbai media kit', pool: 20, qual: 0.70, opp: 0.85, win: 0.80, deal: 100000 },
      { id: 'cold', name: 'Signal-based outbound (test only)', pool: 40, qual: 0.15, opp: 0.80, win: 0.0, deal: 60000 },
      { id: 'anchor', name: 'Mumbai anchor / title partner', pool: 0, qual: 1.0, opp: 1.0, win: 0.0, deal: 0 },
    ] },
    stretch: { collect: 0.92, streams: [
      { id: 'renew', name: "Renew 2025's cash sponsors", pool: 20, qual: 1.0, opp: 0.80, win: 0.80, deal: 120000 },
      { id: 'recover', name: 'Recover qualified brands that never got a deal', pool: 18, qual: 1.0, opp: 0.75, win: 0.50, deal: 90000 },
      { id: 'warm', name: 'Alumni + sponsor-referral warm intros', pool: 18, qual: 0.90, opp: 0.95, win: 0.85, deal: 110000 },
      { id: 'creator', name: 'Creator & community referrals', pool: 26, qual: 0.79, opp: 0.90, win: 0.85, deal: 95000 },
      { id: 'inbound', name: 'Promoted partner form + Mumbai media kit', pool: 26, qual: 0.76, opp: 0.90, win: 0.85, deal: 100000 },
      { id: 'cold', name: 'Signal-based outbound (test only)', pool: 40, qual: 0.20, opp: 0.80, win: 0.25, deal: 60000 },
      { id: 'anchor', name: 'Mumbai anchor / title partner', pool: 6, qual: 0.50, opp: 1.0, win: 0.34, deal: 800000 },
    ] },
  },
  notes: {
    renew: 'S: 20 brands confirmed cash in 2025 (+4 in-kind, not counted). A: 70% re-pitched × 70% close ≈ 49% renew in base; price +10% via tiered packages.',
    recover: 'S: 18 brands ended 2025 qualified with no opportunity (12 from warm/inbound channels). A: 60% get a proposal, 40% close.',
    warm: 'S: 2025 warm intros 8 brands → 9 opps → 8 won (89%), avg cash ₹1.07L. A: 14 intros from alumni + sponsors; win haircut to 75%.',
    creator: 'S: 2025 creator referrals 19 brands → 15 qualified (79%) → 9 opps → 9 won. A: 85% qualified→opp with a 48h rule (was 60%).',
    inbound: 'S: 2025 form 17 brands → 13 qualified (76%) → 7 opps → 7 won, avg cash ₹1.06L. A: Mumbai media kit + promotion → 20 inbound brands.',
    cold: 'S: 2025 cold email/LinkedIn/revival 33 opps → 0 lasting wins. A: base counts ₹0 until a 2-week test proves ≥1 win per 10 qualified.',
    anchor: 'A: one Mumbai title partner (₹8L) is a stretch-only bet; dropped if no 3 senior conversations by week 4.',
  },
};

export function computePlan(plan) {
  const out = {};
  for (const [k, c] of Object.entries(plan.cases)) {
    const rows = c.streams.map((s) => {
      const qualified = s.pool * s.qual, opps = qualified * s.opp, deals = opps * s.win, confirmed = deals * s.deal;
      return { ...s, qualified, opps, deals, confirmed, collected: confirmed * c.collect };
    });
    const tot = rows.reduce((a, r) => ({ pool: a.pool + r.pool, qualified: a.qualified + r.qualified, opps: a.opps + r.opps, deals: a.deals + r.deals, confirmed: a.confirmed + r.confirmed, collected: a.collected + r.collected }), { pool: 0, qualified: 0, opps: 0, deals: 0, confirmed: 0, collected: 0 });
    tot.capacity_opps = plan.closers * plan.opps_per_closer;
    tot.capacity_ok = tot.opps <= tot.capacity_opps;
    tot.closers_needed = tot.opps / plan.opps_per_closer;
    tot.collect = c.collect;
    out[k] = { rows, total: tot };
  }
  return out;
}
