# WL2: one real, approved Proceed brief on one real federal grant

For the Phase 4 session. It builds one strategy brief through the app's own paid jobs, gets it approved as Proceed, and then the writer drafts on it. The owner approved the spend in that session. This document was written with no paid call and no model call: code reading, one `--plan` print, and free public reads of Grants.gov only.

Code read at branch `claude/grant-intelligence-8d6ac1`, HEAD `b91952c62`. Line numbers are from that HEAD.

---

## 1. Model calls and the hard cap

### 1.1 What each step costs

Every research and brief step runs on one model at one price. `AI_MODELS.grant_extract`, `grant_support`, `grant_infer` and `grant_brief` are all `claude-opus-5-5` (`src/lib/ai/step.ts:48-51`), priced at 400 microcents per input token and 2,000 per output token (`src/lib/ai/prices.ts:13`). The worst case of one call counts every character of the system prompt and input as a token, plus every max output token (`src/lib/grants/research/reserve.ts:11-12`). Output limits are extract 8,000, support 1,500, infer 12,000 and brief 12,000 (`step.ts:263`). The SDK never retries by itself (`step.ts:219`, `:238`, `maxRetries: 0`).

| Step | Job | Model call? | Calls | Evidence |
|---|---|---|---|---|
| Grants.gov sync and detail | `sync_grants_gov`, `fetch_detail` | No | 0 | `jobs/sync-grants-gov.ts`, `jobs/fetch-detail.ts` (HTTP only) |
| Register and fetch official documents | `fetch_official_document` | No | 0 | `actions/grant-research.ts:58` ("Neither makes a model call"); `jobs/fetch-official-document.ts` |
| Award records | `sync_awards` | No | 0 | `actions/grant-research.ts:58` |
| extract_section, step "extract" | `extract_section` | Yes | 1 per section | `jobs/extract-section.ts:473-503`, `:507-512` |
| Support check (verification) | `extract_section`, step "support" | Yes, only for a section with decision-gating items | 0 or 1 per section | `extract-section.ts:515-523`, `:530-537` |
| infer_profile | `infer_profile` | Yes, final or refresh only. A batch's assembly makes no call | 1 per grant | header `infer-profile.ts:22-28`; `:395`, `:413` |
| Eligibility check, assessments, re-check | `recheck`, `runAssessment` | No | 0 | `jobs/recheck.ts`; `assess/run.ts` has no model call (`runAiStructured` is called only in the files listed under "Grep" below) |
| build_brief | `build_brief` | Yes | Exactly 4 (calls 0 to 3, one job each) | `jobs/build-brief.ts:48-49`, `:144`, `:183-189` |
| Customer document facts (optional) | `extract_document` | Yes, one per uploaded document read | 0 if no document is uploaded for reading | `jobs/extract-document.ts:137` |

Grep: `runAiStructured` under `src/lib/grants` is called only in `jobs/extract-document.ts`, `jobs/extract-section.ts`, `jobs/infer-profile.ts` and `jobs/build-brief.ts` (`research/quote-rule.ts` only mentions it in a comment).

### 1.2 Retries that can add calls

- A job runs at most 1 + `JOB_MAX_ATTEMPTS` = 6 times (`jobs/backoff.ts:4`; `worker.ts:66`).
- A retryable failure (no answer, 408, 409, 429, 5xx: `step.ts:93-95`) re-queues the job. A refusal or a bad answer (`AI_REFUSED`, `AI_BAD_OUTPUT`, including a cut-off at max tokens, `step.ts:249-250`) is billed and never retried without a person.
- A billed call with no answer (a timeout) is retried at most twice, so it is billed at most 3 times per section step, per infer, and per brief call: `BLIND_MAX = 3` (`extract-section.ts:40`, `:500`; `infer-profile.ts:50`, `:436`; `build-brief.ts:38`, `:161`). For a customer document it is 2 (`extract-document.ts:38`).
- 429 and 5xx answers and connections that never opened cost nothing, but they use up the 6 tries.
- A call already stored makes no second call: an extract or support answer found in the cache (`extract-section.ts:507`), a brief call already in the drafts (`build-brief.ts:115`).
- Before each call the monthly AI limit is checked with that call's worst case. Over the limit, no call is made (`extract-section.ts:479-483`; `build-brief.ts:124-140`). The research batch (6 sections, `extract-section.ts:38`) and the four brief calls are also each reserved once against the limit before anything is queued (`extract-section.ts` queueExtractBatch, reserve at line 184 of the section shown; `build-brief.ts:125`).

### 1.3 Call count and cap formula

N = the number of sections the app splits the grant's documents into (top-level headings, windows of 30,000 characters for a section over 60,000: `research/split.ts:6-8`). G ≤ N = the sections whose extract answer holds decision-gating items.

- **Calls on a clean run:** N + G + 1 + 4 ≤ **2N + 5**.
- **Billed calls, hard cap (every call timing out twice before it answers):** 3 × (2N + 5) = **6N + 15**.
- **Requests, hard cap (unbilled 429, 5xx or never-opened included):** 6 × (2N + 5) = **12N + 30**.
- **Money, one clean pass, worst case per call:** N × (extract_max + support_max) + infer_max(N) + Σ brief_max(call 0..3).
- **Money, hard cap:** 3 × that.

Per-call worst cases, worked with the code's own sizes (system prompt lengths E 10,083, S 1,529, I 2,926, B 4,703 characters, read from the prompt modules):

| Call | Worst case | How |
|---|---|---|
| extract, section at 60,000 characters (the split's maximum) | 44.3 cents | `extract-section.ts:261-263` sizing |
| support, before its claims are known | 40.4 cents | `extract-section.ts:264-268`: section text + `EXTRACT_ANSWER_CHARS` (32,000, `:43`) |
| extract + support, a 30,000-character window | 60.7 cents | the same, at the real window size |
| infer, N sections | (N × 60 + 15) × 640 characters of statements | `infer-profile.ts:298-306` (analysisCall). N = 6: 121.2 cents. N = 7: 136.6 cents |
| brief, 4 calls | an estimate, since its input is the grant's own research. This document bounds each call's input at the infer bound + 20,000 characters of facts and findings + the earlier calls' claims at their most (`build-brief.ts:39-41`, `:56-59`: 25 claims a section at 700 characters) | N = 6: 129.9 + 150.9 + 171.9 + 185.9 = 638.5 cents. N = 7: 700.0 cents |

The app works out the real brief reserve itself at call 0, before any spend (`build-brief.ts:125`). It is lower than this bound for any real brief.

**For the recommended grant (section 4), N = 6** (5 windows of the 46-page notice + 1 for the Grants.gov page; one more if the app's PDF reader splits differently, so the numbers for N = 7 are given too):

| | N = 6 | N = 7 |
|---|---|---|
| Calls, clean run (2N + 5) | 17 | 19 |
| Billed calls, hard cap (6N + 15) | 51 | 57 |
| Requests, hard cap (12N + 30) | 102 | 114 |
| Money, one clean pass at 60,000-character sections | $12.68 | $14.29 |
| Money, one clean pass at the real 30,000-character windows | $11.24 | $12.61 |
| **Money, hard cap (every call billed 3 times)** | **$38.03** | **$42.88** |

The stop in the app is the client account's monthly AI limit ("AI spending cap" on the client's Settings → Connections page, `messaging_settings.ai_monthly_cap_cents`, $20.00 by default: `supabase/migrations/20261014232947_ai_usage.sql:29`). Set it to this month's use + $15 to allow one clean pass and stop before most retries, or to use + $45 to allow the full hard cap. Every call checks it first, so it is the hard money stop.

Spend not counted in the table:
- **Customer documents.** Each uploaded document that is read costs one `grant_facts` call at high effort with 20,000 output tokens (`extract-document.ts:121-137`; `GRANT_FACTS_MAX_TOKENS`, `step.ts:261`). Skip it: enter the customer's facts by hand and confirm them (section 2, step 3).
- **Funder-chain documents.** The funder's reviewed documents are read for the research too and paid for (`fetch-official-document.ts:6-7`). The 41 seeded items wait for licence review (`docs/grants/knowledge-seed.md`), so none is read unless the platform owner approved one for EPA. Check the Knowledge page first.
- **The "Research this funder?" dialog figure.** Owners see a bigger number there: it counts each unread document at the 1,500,000-character limit, 25 sections each (`extract-section.ts:323-327`, `progress.ts:65-71`). That figure is a ceiling for display. The real spend is per batch, as above.
- **Fallback model.** `ask` allows a server-side fallback (`step.ts:236`). A fallback model is billed at its own price, recorded as served. The monthly limit still stops the next call.

### 1.4 The L4 plan (`--plan` makes no call)

`scripts/grants-eval-live.ts:93-99`: with `--plan` the script prints the plan and returns 0 before the guard, the key check and any request. `loadSets` only reads files (`grants-eval-live-plan.ts:41-48`).

Command run (with the model key and `GRANT_EVAL_LIVE` removed from the environment):

```
npx tsx --require ./scripts/server-only-preload.cjs scripts/grants-eval-live.ts --run L4 --plan
L4: 7 calls
  grant_extract: 3
  grant_support: 3
  grant_infer: 1
Worst-case estimate: $2.28 (228 cents). No request was made.
```

(The bare `npx tsx scripts/grants-eval-live.ts` form needs the `server-only` preload, as the usage line at `grants-eval-live.ts:1-2` says.)

- **What L4 covers.** It takes the largest recorded NOFO of the E3 and E4 eval sets by characters and runs extract and support on each of its 3 sections, then one infer (`grants-eval-live-plan.ts:167-173`). It runs no brief call.
- **Where it runs.** On the eval fixtures in `tests/grants/evals/v1`, not on a grant in the database. A paid run writes JSON files under `tests/grants/evals/v1/recorded/live-<date>/` (`grants-eval-live.ts:114-131`) and touches no database row. It leaves no brief and nothing in any customer workspace.
- **It cannot run paid today.** Only L1 has a runner (`grants-eval-live.ts:106-109`). L1 is 125 calls, $30.28 worst case.
- **It is a different path.** L4 does not build WL2's brief. WL2 goes through the app's jobs (section 2).

---

## 2. The steps in the app

Signed in as an owner of the client account, who can also do the staff steps. The client must be on the funding pack with the grant desk on (`customers/new/page.tsx`). Paths are under `/clients/<clientId>/grants`.

### 2.0 Environment before starting (names only)

Set:
- `ANTHROPIC_API_KEY`: the real model key (`step.ts:219`).
- `WORKER_SECRET`: the bearer secret for `POST /api/grants/worker` (`src/app/api/grants/worker/route.ts:16-18`).
- pg_cron Vault secret `grants_worker_url` (`docs/grants/setup.md` step 4), so `grants-worker` calls the worker every minute. Otherwise call the route by hand with `Authorization: Bearer <WORKER_SECRET>`.
- Optional: `SIMPLER_GRANTS_API_KEY`. Without it the keyless Grants.gov API is used (`connectors/grants-gov.ts:7-9`).
- The AI spending cap (above).

Must be **unset**. Each one is a test override, and any one set marks the data simulated, so the brief becomes test data and Proceed is refused (`connectors/test-override.ts`; `extract-section.ts:178-185`; `sources.ts` originFor): `ANTHROPIC_BASE_URL`, `GRANTS_GOV_BASE_URL`, `SIMPLER_GRANTS_BASE_URL`, `GRANT_DOCS_BASE_URL`, `USASPENDING_BASE_URL`, `NIH_REPORTER_BASE_URL`, `NSF_AWARDS_BASE_URL`, `SAM_BASE_URL`, `CA_GRANTS_BASE_URL`.

`GRANT_EVAL_LIVE` and `--budget` belong to the eval script only. The app's jobs never read them. The app's guard is the monthly AI limit.

On the Sources page, the platform owner must have chosen "Terms allow this use" for the official documents source and for USAspending (`setup.md` step 9; `grant_source_usable`, `actions/grant-research.ts:82`).

### 2.1 What trips `test_data`, and how to avoid it

`packetBlock` returns `test_data` first (`src/lib/grants/guide/steps.ts:36-37`). The packet reads `testData` from `record.data_origin !== "live" || built.test_data` (`src/lib/grants/data.ts:1496`). The SQL that sets the brief's `test_data`: `v_grant.data_origin <> 'live' or v_prof.data_origin <> 'live'` (`supabase/migrations/20261115005200_grants_final_fixes.sql:163-167`, `grant_brief_request`). A live grant with test research is refused outright with GR051 (`:142-144`).

- **The grant** is live only when the Grants.gov sync ran with no base-URL override (originFor). Never use a seeded record: their ids start `fixture-` and their titles `TEST DATA: ` (`scripts/seed-grants-fixtures.ts:7`, `:40`).
- **The research profile** is live only when every document version it read is live (fetched with no `GRANT_DOCS_BASE_URL`, model with no `ANTHROPIC_BASE_URL`) and no award record in its patterns is non-live (`infer-profile.ts:343-349`). The seed puts fixture awards under Assistance Listing **47.084** (`seed-grants-fixtures.ts:82`, `:121-124`). Pick a grant on another listing. The recommended one is 66.818.
- **The customer workspace** has no test flag. `grant_workspaces` and `companies` carry none, so a made-up customer is fine. Do not name it "(test)" or "Synthetic", so nobody takes it for the e2e fixtures.
- **Proceed needs more than live data.** Approval as Proceed needs `test_data` false, the application's decision `eligible`, and the latest check holding the grant's current content hash (`20261115005200_grants_final_fixes.sql:273-276`, GR036). The cap allows Proceed only if: the decision is Eligible; the grant is not closed; Research Confidence is not low, insufficient or test_data; and no more than a quarter of the model's claims were dropped (`research/check-brief.ts:293-301`). Confidence is "insufficient" when the grant is **unverified**, meaning not synced within 72 hours (`status.ts:22`, `:72-89`; `assess/confidence.ts:36`). It is "low" when the requirement review or the research is not approved (`confidence.ts:37`). So the sync must be under 72 hours old at the check and at the build, and both reviews must be approved.

### 2.2 The steps, in order

| # | Screen | What to do (UI words) | Notes |
|---|---|---|---|
| 1 | Grants → Customers → **Add customer** (`/customers/new`) | Choose a new company. Fill **Company name (required)**, **First name (required)**, **Last name (required)**. Press **Add customer** | Made-up nonprofit, for example "Millbrook River Revitalization Alliance". The recommended grant accepts 501(c)(3) nonprofits |
| 2 | Customer page → **Complete the profile** (onboarding) | Enter the eligibility facts: **Type of organization** = nonprofit 501(c)(3), **State**, desired amount ≤ $500,000, and the other `ELIGIBILITY_KEYS` (`facts.ts:103`) | Typed by hand: no document upload, so no `grant_facts` call |
| 3 | Customer → **Evidence** | Confirm each fact (**Confirm in Evidence**), with a note | "A fact counts only after someone checks it" (`guide/words.ts:9`) |
| 4 | Add the grant | The daily sync queues page 1 at 07:00 UTC (`grants-sync-daily`). To run it now, queue what cron queues: `select private.grant_job_enqueue('sync_grants_gov','{"page":1}',null,'sync_grants_gov:'||current_date,now())` (`20261114001800_grants_sync_cron.sql:223`) and let the worker run. The attachments come only with the full record: if the grant shows no documents, queue `fetch_detail` for its row: `select private.grant_job_enqueue('fetch_detail', jsonb_build_object('opportunity_id', <row id>), null, 'fetch_detail:'||<row id>, now())` | **Grant Finder** → **Find grants**: search the opportunity number and open the grant page. Its status must read Open, not Unverified or Test data |
| 5 | Grant page | **Check eligibility for** (choose the customer) → **Check eligibility** | Opens the application. The decision may read Needs verification until the rules are approved (step 9) |
| 6 | Grant → **Funder research** | **Research this funder** → dialog "Research this funder?" → **Start research** | This registers the documents (`fetch_official_document {opportunity_id}`: the Grants.gov page and each attachment) and queues the award sync. Status line: "Research started" |
| 7 | (worker) | Let the worker run until no job of the client waits. The extract and support jobs run in batches of 6, then the final infer | The final infer waits for the award sync (`awards_pending`) and for unread sections (`infer-profile.ts:322-324`). Watch **Research status** |
| 8 | Funder research → **Review and approval** | Read each item against its quote. Tick "Each source listed is the funder's own official document…" → **Save review** (any member). Then **Approve research** (owner or admin) | Approval drafts the rules and **queues a re-check** of the application (see section 3) |
| 9 | Grant → Requirements (**Review the rules**) | For each source in **Sources to read** choose **Read in full**, resolve each sentence → **Save the review**. Owner: in **Your decisions**, **Approve** or **Reject the rule** for each drafted rule, then **Approve the review** | Without an approved requirement review, Confidence is "low" and Proceed is not offered. Do not reject a rule the customer meets |
| 10 | Application page | **Check eligibility again** until the decision reads **Eligible**. Wait until no "Being recalculated" shows (`assessments-row.tsx:30`) | Missing facts show here. Fix them in steps 2 and 3, confirm, check again |
| 11 | Application → **Strategy** | **Start strategy research** → "Start strategy research?" → **Start** | Stage: Strategy in progress |
| 12 | Strategy | **Build the strategy brief** → "Build the strategy brief?" → **Build the brief**. On current code, "Being recalculated. Try again in a minute." means a re-check is still queued: wait one worker minute and press again. Then let the worker run the 4 brief jobs | The paid brief. Status reads "Ready. Check each statement and its sources" |
| 13 | Strategy → **Client confirmations and review** | Forms **Client confirmation of the objectives** and **Client confirmation of the budget**: **Who confirmed it**, **Their role**, **How it was confirmed (required)** → **Record it**. Settle each missing item (fix it, or accept it with a note). **Grant professional's review**: record it, or waive it point by point (owner or admin) → **Record it** | These are guide steps 8 and 9 (`steps.ts:75-76`), not packet blocks, but they should be done before deciding |
| 14 | Strategy | **Submit for approval** | Stage: strategy approval |
| 15 | Strategy → form **Approve the brief** | Choose **Proceed**, write a **Note** (no promise, no odds: GR044), press **Approve** | If Proceed is not offered, the page says why ("the most this brief allows is …") |
| 16 | Application | The guide's writing step reads **Ready for writing**. `getWriterPacket` returns a packet, not a block | If the agency ticked services that the grant's expense types cover, a disclosure reviewed by a **second person** is needed (GR038, `20261115004700_grants_services.sql:199`). With no services ticked on the Sources page, this block does not apply |

**Time windows.** Do steps 10 to 15 within 72 hours of a sync, or the grant turns Unverified. Avoid the daily jobs during the brief build: 06:00 to 09:30 UTC (`grants-expire-daily` 06:00, `grants-sync-daily` 07:00, `grants-recheck-retry` 07:00, `grants-recheck-daily` and `grants-research-daily` 08:00, `grants-ca-portal-daily` 09:30). A sync that changes the record's content hash also breaks GR036's hash check at approval.

---

## 3. Code-version risk on Phase 4's branch

Phase 4 has Phase 3 only through Task 51 (`d2e9d0e03`, "Phase 3 ledger, Task 51 complete"). The later code commits on this branch:

| Commit | What | Matters for the paid run? |
|---|---|---|
| `45070c3ab`, `24144bbd9` | the eval live script and its money guard | No (eval only; `grants-eval-live-plan.ts` is Phase 4's gate 4G import) |
| **`c40ad98dd`** + migration `20261115005200_grants_final_fixes.sql` | FR-1: paid work kept on a re-check (final-review I-1 a, b, c), AI rule staleness, who is told, true guide words | **Yes, required** |
| **`8a4416711`** + migration `20261115005210_grants_final_fixes_2.sql` | FR-1 fix round 1: no rebuild loop (a reuse loop c40ad98dd brought in, `fr1-re-review.md:23`), approvals lost mid-build kept as stale, Withdraw on any Decline, packet types | **Yes, required** (it fixes breakage from c40ad98dd) |
| `37614a4c5` + migration `20261115005300_grants_security_fixes.sql` | FR-2 security: build inputs moved out of reach (`grant_brief_build_inputs`, read by `build-brief.ts:67`), robots for scheduled fetches, facts prompt escape | Recommended (HEAD's build-brief reads the table it creates) |
| `39e0fafca` + migration `20261115005310_grants_security_fixes_2.sql` | FR-2 fix round 1: robots on each redirect hop, bounded host waits | Recommended (fetcher) |

**The I-1 risk on old code** (`final-review.md:35-39`). At `d2e9d0e03`, every brief job reads the inputs again and fails the brief with `inputs_changed` when their hash differs. The hash holds the eligibility check's id. Old `build-brief.ts:9`, `:76-77`, `:99-104`; old `cache-key.ts:17`: `eligibility_check_id`. Every re-check writes a new check row. **Approve research** queues a re-check of each open application, and so do **Approve the review**, confirming a fact, the daily syncs and the daily re-check retry. So:
- a re-check before call 0 ends the brief at no cost;
- a re-check between calls 1 and 3 throws the paid calls away (up to about $4.70 of the $6.39 brief bound at N = 6);
- a fact rejected or expired during the last call makes the save fail with 23514 after all four paid calls.

What fixes it, all in `c40ad98dd`:
- (a) the brief key holds the check's content, not its id (`research/brief.ts:363` checkDigest);
- (b) `grant_brief_request` refuses with GR058 "Being recalculated. Try again in a minute." while `recheck:application:<id>` or `:next` is queued or running (`20261115005200_grants_final_fixes.sql:145-150`);
- (c) calls 1 to 3 and the save build from the inputs call 0 stored, and a change marks the brief stale instead of failing it (`build-brief.ts:81-84`, `:192-207`).

**Required on Phase 4's branch before the paid run:** `c40ad98dd` and `8a4416711`, with migrations `20261115005200` and `20261115005210` applied to the database the run uses. Recommended: also `37614a4c5` and `39e0fafca` (migrations `20261115005300`, `20261115005310`). Simplest: merge this branch through HEAD `b91952c62`. Every commit after `39e0fafca` is docs only. Then regenerate or keep `database.types.ts` as those commits leave it.

**If the run must use old code** (not advised), the manual steps that narrow the risk:
1. After **Approve research** (step 8), **Approve the review** (step 9) and any fact change, wait until the application shows no "Being recalculated". Equivalently, wait until no `grant_jobs` row with `dedupe_key` `recheck:application:<id>` or `recheck:application:<id>:next` is `queued` or `running`. Only then press **Build the brief**.
2. Press **Build the brief** outside 06:00 to 09:30 UTC, and touch no fact, rule, review, research or services setting until the status reads Ready. The four jobs take about 4 worker minutes, up to about 16 if each call runs to its 240-second limit.
3. Make sure no confirmed fact the brief cites expires during the build.

These steps narrow the risk but do not remove it: a re-check queued by something else during the build still discards the paid calls on old code.

---

## 4. The grant to use

Searched with the public Grants.gov API (`api.grants.gov/v1/api/search2`, posted, 790 hits on 2026-11-23) and read in full with `fetchOpportunity`. Each attachment URL is the one the app builds (`connectors/grants-gov-legacy.ts:25`: `https://apply07.grants.gov/grantsws/rest/opportunity/att/download/<id>`). All on `.gov` hosts, which the fetcher allows (`knowledge/fetch.ts:67`). PDFs are read through the parse worker (`fetch-official-document.ts:152`). Each one answered 200 `application/pdf` with no redirect. Section counts come from running the app's own `normalizeText` and `split` (`research/split.ts`) over `pdftotext` output. The app's own PDF reader can differ by one section.

| | **1. Recommended** | 2 | 3 |
|---|---|---|---|
| Opportunity | **EPA-OLEM-OBLR-26-02**, FY27 Guidelines for Brownfield Assessment Grants (Community-wide Assessment Grants), Grants.gov id 364198 | EPA-OAR-OTAQ-26-01, 2026 Diesel Emissions Reduction Act (DERA) National Program, id 363936 | TAT-FY27, USDA RUS Technical Assistance and Training Grant Program, id 364019 |
| Assistance Listing | 66.818 | 66.039 | 10.761 |
| Closes | 2027-01-21, 11:59 pm ET | 2027-01-22, 11:59 pm ET | 2026-12-31 |
| Rubric | Section 5.B "Narrative Criteria Responses and Review Criteria": "a total of 155 possible points", each sub-criterion weighted (for example 1.b 10 points, 3.e Cost Estimates 15 points, 4.e 15 points) | Section 5.B "Review Criteria", points per criterion (Project Summary and Approach 20, Outputs and Outcomes 30, and so on) | Scoring table, points per item (Needs Assessment up to 20, Work plan up to 40, Matching Funds 15, and so on) |
| Main document | 1 attachment: "FY27 BF Assessment NOFO_CommunityWide_Final_v1.pdf", 46 pages, `…/att/download/355515`, 200 `application/pdf` (918 KB) | 1 attachment, 54 pages, `…/att/download/355088`, 200 `application/pdf` (1.48 MB) | 2 attachments (NOFO 17 pages `…/355148`, plus an Application Guide) and a linked rd.usda.gov page, a host that answered 403 before (`knowledge-seed.md` Check 11) |
| Other sources the app registers | the Grants.gov page `grants.gov/search-results-detail/364198` (200 `text/html`) and no linked page | the Grants.gov page, no linked page | the Grants.gov page, the guide, and a likely 403 on the rd.usda.gov page |
| Estimated sections N | **6** (5 windows of 133,000 characters + 1) | 7 (6 + 1) | 3 to 4, plus a failed fetch notice |
| Who may apply | local governments, states, tribes (not in Alaska), redevelopment agencies, and 501(c)(3) nonprofits | regional, state, local or tribal agencies and port authorities with jurisdiction over transportation or air quality, and some nonprofits | 501(c)(3) nonprofits |

**Pick: EPA-OLEM-OBLR-26-02.** It has one notice and no linked page, so nothing fails a fetch and nothing extra is read. It has the clearest weighted rubric (155 points). The deadline leaves a month for writing. Its listing is not the fixture listing 47.084. A made-up 501(c)(3) nonprofit fits its applicant list. Hard cap: $38.03 (N = 6) or $42.88 (N = 7). The fallback is DERA, which has the same shape and one more section.

---

## What this document did not do

- Ran no worker, app or test, set no live flag, read no `.env.local`, and made no model or paid call.
- The section counts come from `pdftotext`, not the app's own PDF reader. The Grants.gov page's HTML text was not measured. Its section count of 1 is an estimate, and it may be 0 (`no_text`).
- The brief cost is an upper estimate, since the real input is only known after the research. The app's call-0 reserve is the exact figure.
- To read the three notices, their PDFs were saved by the web fetch tool into this session's tool-results folder and converted to text in the scratchpad. A temporary calculation script was copied into `scripts/` for one run and deleted at once. No other file was changed.
