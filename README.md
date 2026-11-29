# Sponsor Growth Center: RISA Growth APM Assignment (Challenge B: Sponsorship Growth)

**Goutam Agrawal** � B.Tech, Pharmaceutical Engineering & Technology, IIT (BHU) Varanasi � goutam.agrawal.phe23@itbhu.ac.in

**Live app:** https://goutamagrawall.github.io/risa_labs/ � **API:** `https://ernrozntxszvujjxexic.supabase.co/functions/v1/api/health`

**Goal:** maximise sponsorship **cash collected before the festival**.
**Festival:** CampusFest 2027 in **Mumbai**. The provided CampusFest 2025 data is treated as last year's edition.

| Deliverable | Where |
|---|---|
| 3-slide strategy PDF | `Goutam_Agrawal_RISA_Growth_APM_Sponsorship.pdf` |
| Working product | https://goutamagrawall.github.io/risa_labs/ (frontend on GitHub Pages, backend on Supabase). It includes the analytics dashboard, campaign and task management, an embedded AI copilot, and the Plan 2027 model |
| README | this file |

---

## 1. What the 2025 data says

All figures below come from the provided Sponsor Dataset after deduplication, using the latest version of each record as of 20 Apr 2025. The app recomputes every one of them live.

| Channel | Touches | Brands | Qualified | Opportunities | Won | Cash confirmed |
|---|---|---|---|---|---|---|
| Warm partner introductions | 9 | 8 | 8 | 9 | 8 (89%) | ?6.40L |
| Creator network referrals | 21 | 19 | 15 | 9 | 9 (100%) | ?7.25L |
| Partner interest form | 18 | 17 | 13 | 7 | 7 (100%) | ?6.35L |
| Cold email + LinkedIn + revival | 322 | 148 | 24 | 33 | **0** | ?0 |
| **Total** | 370 | 180 | 60 | 58 | 24 | **?20.00L** cash + ?2.40L in-kind |

Key findings:

1. **Cold outreach used 87% of touches and won nothing.** LinkedIn's one win (Cobalt Learning, ?80k) was confirmed on 25 Feb and withdrawn on 20 Mar.
2. **Leak: 18 brands ended *qualified* with no opportunity.** 12 of them came from the warm or inbound channels, which won 89-100% of their deals.
3. **16 of 58 opportunities were opened before the brand was qualified.** The 15 cold-channel ones all failed. Of the 42 opened after qualification, 23 won.
4. **Owner imbalance:** Kabir Shah owns 126 of the 180 brands and runs the cold and form campaigns, but owns 0 opportunities.
5. **Confirmed ? collected.** The data has no payment records, and 1 of 25 confirmed deals was withdrawn. Cash collected is therefore modelled, never asserted.
6. **The deadline is real.** Median time to confirm is 10 days from prospecting, 8 from contacted, 5 from proposal and 2 from negotiating. The last confirmation came 10 days before the festival. 26 opportunities were still open, and stale, at the festival.
7. The revised target (15 Mar) raised confirmed partnerships from 20 to 28. The team reached 24, so 4 short.

### Data-handling rules implemented (from the dataset Read me)
- Exact duplicate rows with the same stable ID are import retries and are removed. That's 3 interactions, 1 qualification history row and 2 opportunity history rows. Duplicate IDs whose content differs are reported as conflicts; there are none.
- Histories are full-state versions. For each entity, the app uses the latest version on or before the selected date, and never sums histories.
- A selected date means the **end of that day in IST**, and nothing after it is used (no look-ahead). The test suite checks this with O006, which shows as confirmed on 10 Mar and as withdrawn later.
- Touches, contacts, brands, qualified brands, opportunities and partnerships are counted as separate populations.
- Targets are versioned: the 2025 launch plan (20 partnerships) applies until 15 Mar, and the revised plan (28) after that.
- Partner activations are shown as associations only. They don't establish causal uplift.

---

## 2. Target model (Slide 1)

Cash collected per stream is calculated as:

`brands in � qualified % � opportunity % � win % � average cash deal � collection rate`

| Stream | Brands in | Qualified |  Opp | Win | Avg cash | Base deals | **Base cash** | Stretch cash |
|---|---|---|---|---|---|---|---|---|
| Renew 2025's 20 cash sponsors | 20 | 100% | 70% | 70% | ?1.10L | 9.8 | **?9.16L** | ?14.13L |
| Recover 18 qualified-no-deal brands | 18 | 100% | 60% | 40% | ?0.90L | 4.3 | **?3.30L** | ?5.59L |
| Alumni + sponsor warm intros | 14 | 90% | 95% | 75% | ?1.05L | 9.0 | **?8.01L** | ?13.24L |
| Creator & community referrals | 22 | 75% | 85% | 80% | ?0.90L | 11.2 | **?8.58L** | ?13.73L |
| Promoted form + Mumbai media kit | 20 | 70% | 85% | 80% | ?1.00L | 9.5 | **?8.09L** | ?13.91L |
| Signal-based outbound (test) | 40 | 15% | 80% | **0%** | ?0.60L | 0 | **?0** | ?0.88L |
| Mumbai title partner | 0 | - | - | - | - | 0 | **?0** | ?7.51L |
| **Total** (collection 85% base / 92% stretch) | 134 | | | | | **43.8** | **?37.16L** | **?68.99L** |

**Worked example (renewals, base case):** 20 � 1.00 � 0.70 � 0.70 = 9.8 deals. 9.8 � ?1,10,000 = ?10.78L confirmed. � 0.85 = **?9.16L collected**.

**Where each number comes from.** The Plan 2027 tab shows the 2025 value next to every input.
- **Sourced from the data:** 20 cash sponsor brands. 18 stranded qualified brands. Qualified rates of 100% (warm), 79% (creators) and 76% (form). Qualified-to-opportunity rates of 60% (creators) and 54% (form). Win rates of 89-100% on warm channels and 0% on cold. Average cash deal of ?1.00L overall (?0.91-1.07L by channel). Median confirmation cycles. 58 opportunities run by 3 closers.
- **Assumptions:** Win rates are cut 10-25 points below 2025 to allow for scale. The 48h rule lifts qualified-to-opportunity to 85%. Renewal is 70% re-pitched � 70% closed ~ 49%. Prices rise 10% on renewals through tiers. Collection is 85% in base and 92% in stretch. Cold earns ?0 in base. The title partner is stretch only.
- **Capacity check:** base needs 67.5 opportunities. Capacity is 4 closers � 19 (the 2025 pace) = 76, so it fits. Stretch needs 90.6 opportunities, or 4.8 closers, so add one closer.
- **Sensitivity (base ?37.2L):** collection at 75% gives ?32.8L. All win rates 10 points lower gives ?31.9L. The downside (win rates 15 points lower, renewal pitch 50%, collection 80%) gives **?25.6L**, still above 2025's ?20.0L confirmed, which was never shown as collected.

**Why Mumbai:** India HQs of the major agency networks and many FMCG, BFSI and media brand teams are in Mumbai, so in-person pitches and warm intros are faster ([exchange4media](https://www.exchange4media.com/advertising-news/where-did-creativity-go-how-indian-advertising-became-a-two-city-industry-158106.html), [adspyder](https://adspyder.io/blog/advertising-agencies-in-mumbai/)). Mumbai college fests already draw large sponsor rosters; Mood Indigo at IIT Bombay has had 50+ corporate sponsors ([DNA India](https://www.dnaindia.com/mumbai/report-corporates-get-into-the-mood-i-1141506)). *Assumption:* an April festival lets us sell in January to March, when brands spend unused budget before the 31 March year-end.

---

## 3. Prioritisation framework (Slide 2)

**Score = base cash (?L) � confidence � effort (closer-weeks).** Closer time is the binding constraint. Total cash spend is about ?1.38L, roughly 3.7% of base cash.

| Rank | Bet | Base cash | Confidence | Effort | Score |
|---|---|---|---|---|---|
| 1 | Renew early + tiered packages | ?9.16L | 0.8 | 3 | 2.4 |
| 2 | Close the qualified-to-deal leak (48h rule + 18 stranded brands) | ?3.30L | 0.7 | 1.5 | 1.5 |
| 3 | Warm-intro engine (alumni, sponsors, faculty) | ?8.01L | 0.7 | 3 | 1.9 |
| 4 | Scale creator referrals (5% of collected cash) | ?8.58L | 0.6 | 3 | 1.7 |
| 5 | Inbound: Mumbai media kit + promoted form | ?8.09L | 0.5 | 2.5 | 1.6 |

The leak fix ranks #2 despite its lower score for two reasons. It costs nothing, and the other bets depend on it: without the 48h rule, the warm channels leak the same way they did in 2025.

The same scoring applied to the ideas we didn't pick:
- **Title partner:** 0.6. Gated and stretch only.
- **Signal-based cold outbound:** 0.1. A 2-week test only.
- **Mass cold email or LinkedIn:** 0. Rejected.
- **In-kind deals as a target:** 0 cash. Rejected.

Confidence and effort are judgement calls and are labelled as such.

**Overlap and dependencies:** each brand has one owner and is attributed at first touch, so a brand introduced by both an alumnus and a creator counts once. Bets 1-3 share closers, so the leak fix runs first, while renewal pitches are still out.

## 4. Experiment thresholds (Slide 3)

Each bet has a critical variable, an early signal, and scale / change / stop thresholds. Each rule needs a minimum sample before it fires (=3 resolved deals or =5 closed). "Resolved" means closed, or open and stuck for 14+ days, so slow losses can't flatter a channel.

The app implements these rules as diagnosis cards:

| Rule | Condition |
|---|---|
| STOP campaign | =3 resolved deals, 0 won |
| SCALE campaign | =5 opportunities, =3 closed, win =60% |
| FIX leak | brand qualified for more than 48h with no opportunity |
| CHANGE | open deal with no stage change for =7 days |
| Too late | median days to confirm from current stage > days left before the festival |
| FIX gate | opportunities opened before the brand was qualified |
| FIX follow-up | positive reply with no meeting booked within 5 days |
| CHANGE | projected partnerships below the target in force |
| CHANGE | owner overload |

**Backtest on 2025 data:** the stop rule flags cold email and revival on **22 Feb 2025**, 7 weeks before the festival. 145 cold touches were sent after 1 Mar. The forecast projected 18.3 partnerships on 1 Mar and 26.2 on 15 Mar, against 24 actual.

---

## 5. The product

### What each tab does
| Tab | Purpose |
|---|---|
| **01 Overview** | KPIs vs the target version in force, modelled cash collected, a weekly trend against the goal line, the brand-level funnel, diagnosis cards (each with *Create task* and *Ask why*), and the forecast method. |
| **02 Campaigns** | Full funnel for each campaign: touches  contacts  brands  replies by outcome  meetings  qualified  opportunities  won/lost/withdrawn  ?. Also win rate, bottleneck step and the scale/stop call. You can edit status, owner, budget and spend (budget and spend aren't in the source), and create campaigns. |
| **03 Pipeline** | Latest stage of every opportunity, with inline stage changes, value and owner edits, staleness, P(win), expected value and a too-late flag. You can create opportunities. |
| **04 Brands** | Qualification status, source and deals for each brand, with a one-click "qualified, no deal" leak filter. You can qualify brands, log interactions, create deals and create brands. |
| **05 Tasks** | Kanban board (to do / in progress / blocked / done) with owner, due date, priority, campaign, overdue flag, and source (manual, diagnosis or copilot). |
| **06 Plan 2027** | The Slide 1 model. Every input is editable, shown next to its live 2025 value. Includes a capacity check, base/stretch toggle, saving, and *Use as dashboard cash goal*. |
| **07 Data & log** | Data-quality report, what the data can't answer, editable assumptions (collection rate, cash goal, stale days, lead SLA), target versions, CSV exports, a full change log and *Reset to original data*. |

**The as-of date picker** re-runs every number at any date, with no look-ahead. You can replay the 2025 campaign, for example to see what was known on 15 March.

**Writes** are validated and appended as new full-state versions, dated on the as-of date being viewed. Source rows are never edited, so every change is auditable and reversible with *Reset*. Changes persist in a database and immediately update every metric. The tests cover this: moving O048 to confirmed changes partnerships from 24 to 25 and cash from ?20.0L to ?20.9L.

### AI Growth Analyst & Copilot
- **Grounded through tools, not a prompt dump.** The model (Gemini via Google AI Studio) must call tools that run **the same engine as the dashboard** on the **current saved data**:
  - `get_overview`, `get_campaign_performance`, `get_forecast` (with a what-if collection rate), `get_recommendations`, `compare_dates`
  - `query_data`, a general filter/group/aggregate tool over opportunities, brands, interactions, campaigns, contacts, histories, tasks, owners and weeks, for questions nobody anticipated
  - `calculate`, for exact arithmetic without eval
  - `get_data_dictionary`, which covers data limits and assumptions
- **Acting on answers:** `propose_task` and `propose_change` only draft an action. The UI shows a card with **Confirm / Dismiss**. Only Confirm writes, through the same validated mutation API, and the confirmation is fed back into the conversation so follow-ups know about it.
- **Honest about uncertainty:**
  - The system prompt requires every number to come from a tool result, and evidence to be kept separate from assumptions.
  - Data limits are a tool, so the model can cite them, for example: "no spend data, so cost per deal can't be computed".
  - Every reply shows *Data used: N tool calls � as of date*.
- **Follow-ups:** the conversation history is sent with each request, and the selected as-of date gives the model its time frame.
- **Not hard-coded:** there are no canned answers. If no API key is set, the copilot says so instead of pretending.

### Architecture
```
GitHub Pages (static frontend)                     Supabase (backend)
public/                                            supabase/functions/api/   Edge Function "api" (Deno)
  index.html, app.js, styles.css                     index.ts   GET /state � POST /mutate � POST /chat � GET /health
  config.js         API base URL                    lib/engine.js     ONE analytics engine (also copied to public/lib)
  lib/engine.js    same engine, runs in browser      lib/mutations.js  validated, versioned writes (13 actions)
  lib/plan.js      2027 cash model (Slide 1)         lib/agent.js      Gemini function calling over engine tools
  data/base.json   the provided Sponsor Dataset      lib/store.js      Postgres via PostgREST + secret key
  vendor/chart.umd.min.js (Chart.js, MIT)          supabase/migrations/  table public.app_state (RLS on)
.github/workflows/pages.yml  runs tests, publishes /public on every push
server.js  local dev server emulating the API � tests/  29 offline checks + engine-copy check
```
- **Source data is immutable** and served as static JSON next to the frontend. The Edge Function loads the same file.
- **Every change** (edits, tasks, settings, plan) is one versioned JSON overlay in `public.app_state`. Writes use optimistic concurrency, retrying if another write landed first.
- **Security:** RLS is enabled on `public.app_state` with no policies, and `anon`/`authenticated` have no grants. Only the Edge Function, using the project's secret key (never shipped to the browser), can read or write it. The frontend calls the function, which validates every action.
- The browser and the copilot import the same `engine.js`, so the chatbot can't quote a number the dashboard wouldn't show. `npm test` fails if the two copies drift.

### Forecast method
- **Projected partnerships and cash** = confirmed + S(proposed value � P(win)) over open deals.
- **P(win)** = V(stage win rate � campaign win rate shrunk toward the overall rate), with k = 3.
- Both rates are measured on deals *resolved* on or before the as-of date. Resolved means closed, or open and stuck for at least 14 days.
- P(win) is halved for stale deals, and set to 0 if the median days-to-confirm from the deal's current stage is longer than the days left before the festival.
- **Projected cash collected** = projected confirmed cash � collection rate. The collection rate is an assumption, defaulting to 85%.

---

## 6. Setup

### Run locally
```bash
node -v          # 22+
npm run dev      # http://localhost:3000   (zero dependencies; emulates the Supabase API, saves to .data/overlay.json)
npm test         # 29 offline checks + engine-copy check
```
Optional: create a `.env` file containing `GEMINI_API_KEY=...` to use the copilot locally.

### Deployment (as used for the live app)
1. **Database:** apply `supabase/migrations/20261129170000_app_state.sql`. This creates `public.app_state` with RLS on.
2. **Edge Function:** `supabase functions deploy api --project-ref <ref>`. `supabase/config.toml` sets `verify_jwt = false` because the demo is public, with no sign-in.
3. **AI key:** in the Supabase dashboard go to **Edge Functions  Secrets** and add `GEMINI_API_KEY`, a free key from Google AI Studio. Optionally add `GEMINI_MODEL`. By default the app tries `gemini-3.8-flash`, then `gemini-3.6-flash`, then `gemini-3.5-flash-lite`, then `gemini-2.5-flash`.
4. **Frontend:** push to `main`. Under **Settings  Pages  Source**, choose **GitHub Actions**. The workflow runs the tests and publishes `public/`. If you use a different backend, change `apiBase` in `public/config.js`.
5. **Check:** `./functions/v1/api/health` should show `"store":{"mode":"supabase-postgres"}` and `"ai_configured":true`.

### Testing guide for reviewers
- **Change the data and watch it update.** Pipeline  set any open deal to `partner_confirmed`; Overview KPIs, the funnel, the forecast and the copilot answers update. Campaigns  *Edit*  enter budget and spend, and ?/deal appears.
- **One complete copilot workflow:**
  1. Ask *"Which campaign should we stop, and why?"*
  2. Follow up with *"What would that free up?"*
  3. Then *"Create a task for it"*. **Confirm** the card, and the task appears on the Tasks board.
  4. Then ask *"What is our cost per won deal?"*. It explains that spend isn't in the data.
- **Time travel:** set *As of* to 2025-03-15 and ask *"How are we tracking vs target?"*. It uses the launchrevised target in force on that date and makes no use of later information.
- **Reset:** Data & log  *Reset to original data*.

---

## 7. Tools used
| Tool | Use |
|---|---|
| Node.js 22 / Deno (no npm dependencies at runtime) | local dev server / Supabase Edge runtime |
| Chart.js 4.4.1 (MIT, vendored in `public/vendor`) | trend chart |
| Google Gemini API, free tier via Google AI Studio | copilot function calling |
| GitHub Pages + GitHub Actions | frontend hosting, CI (tests before every deploy) |
| Supabase (free plan): Postgres + Edge Functions | backend API, AI copilot runtime, persistence |
| Python + pandas | data audit and export of the provided workbook |
| Playwright (Chromium) | UI testing, slide rendering to PDF |
| Claude (Anthropic) | AI assistant used to help analyse, write the code, deck and README. Every number was recomputed by code from the dataset and verified by tests |

Reused: Chart.js, unmodified. Everything else was written for this assignment.

## 8. Known limitations
- **Cash collected can't be measured.** The source has no payments, so it's modelled from confirmed cash � an assumed collection rate.
- **No spend data:** ?/deal and ROI appear only once budget or spend is entered in the app. The plan budgets are assumptions.
- **2027 figures are a model, not results.** Confidence and effort scores are judgement calls. Renewal rates, tier pricing and the title partner have no 2025 precedent.
- **Small samples:** channel win rates rest on 7-12 opportunities each, so the model haircuts them and the rules wait for minimum samples.
- **Attribution is observational** (originating campaign), not causal. Activations don't prove uplift.
- **No user accounts:** this is a single shared workspace with a public link. Anyone with the link can edit, and *Reset* restores the data.
- **Copilot:** answers depend on the LLM's tool choice. It is constrained to tools and told to state uncertainty, but it can still misread a question. The tool trace makes that visible. Free-tier rate limits may slow replies, and the app falls back across models.
- **Synthetic dataset:** all brands and people are fictional ("Beardo" is a case label).
