# Grant Intelligence Phase 3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the research an experienced grant consultant does before writing: official documents read and cited, award records, funder profiles, a 12-section strategy brief, three assessments, non-federal program verification, a guided mode for a non-expert operator, evaluation sets and the typed handoff to the Phase 4 writer.

**Architecture:** Three layers, as Phases 1–2: public research (written only by the worker), agency research, workspace research (R1). Code fetches, splits, hashes, verifies quotes, computes every award number, selects comparables and scores; the model only extracts, checks support and writes cited text; a person approves twice (profile H1, brief H2). Everything is additive except the re-created functions and closed lists named in spec §4.9.

**Tech Stack:** Next.js 16.4.2 (App Router, server actions), React 19.3, Supabase (Postgres full-text search, RLS, pg_cron, pg_net, Vault), zod 4.6.7, `@anthropic-ai/sdk` 0.129.0 through `src/lib/ai/step.ts`, the existing parse worker (pdfjs-dist, yauzl, sax), Vitest 5, pgTAP, Playwright 1.64 with `@axe-core/playwright`. No new npm dependency.

**Spec:** `docs/superpowers/specs/2026-11-15-grant-intelligence-phase-3-design.md` (commit 34647e62), cited below as "spec §n". It is the binding authority; read the sections your task cites before you start. Ledger: `.superpowers/sdd/2026-11-13-grant-intelligence/progress.md`.

## Global Constraints

Every task's requirements include this section. An implementer sees only this section and their own task.

**House rules (carried from Phases 1–2, all still bind)**
- Read `AGENTS.md`, then the guide for what you touch in `node_modules/next/dist/docs/`, before writing Next.js code. This Next.js has breaking changes.
- Every model call uses `claude-opus-5-5` through `runAiStructured` in `src/lib/ai/step.ts` (ruling P3-2). No other model, no direct SDK call, no tools, no web search or fetch tool. Each step takes its model from one constant. Tests never call the real model or a paid API: they use recorded fixtures and the `ANTHROPIC_BASE_URL` mock (`tests/integration/mocks/anthropic.ts`).
- No new npm dependency. PDF and DOCX text go through the existing isolated parse worker (`src/lib/grants/extract/parse-worker.ts`: `resourceLimits.maxOldGenerationSizeMb = 256`, hard timeout 20 s). No headless browser, no OCR, no CSV parser.
- Client-facing and staff-facing words promise no results, give no win probability, percent chance or odds, and name no AI vendor or model. An award record is never called a "winning application", "successful proposal", "winners" or "example".
- Logs hold codes and ids only, never document text, prompts, model output, facts or keys.
- Never read `.env.local`, `.demo/login.md` or anything in `client-audits/`. No key is pasted, committed or printed.
- Git: stage files by name, never `git add -A`, no force-push, no bare `git stash`, no push at all, never `supabase db push`, `--linked`, `--db-url` or `config push`. Nothing is merged or deployed.
- Ports for this worktree only: Supabase API 58321, DB 58322, shadow 58320, Studio 58323, Inbucket 58324, analytics 58327, pooler 58329; app 3580 (`APP_URL=http://localhost:3580`). `supabase/config.toml` is local and never committed.
- **The e2e lock.** No `supabase start`, `npm ci`, build, `test:int`, `test:db` or `test:e2e` while `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock` names another holder. Take it with `(set -o noclobber; echo "grant-intelligence <task> <UTC>" > "<lock>")` and remove it when the run ends.
- **Machine load (standing, ruling EN844).** Never wait for a quiet machine. When the PC is busy run integration with `--maxWorkers=2` and e2e with `--workers=2`. A failing file is rerun alone: passes alone = load flake (note it, move on); fails alone = real. `playwright.config.ts` budgets are test 120 s, expect 15 s, action and navigation 45 s, changed in test config only. The full e2e needs `npm run demo:seed` and `npm run seed:grants` once on this stack.
- **Ruling P7.** A function the worker or server code calls with the service role lives in `public`, `revoke execute … from public, anon, authenticated`, `grant execute … to service_role`. `private.*` holds helpers called from SQL only. Member-called writers are `public`, `security definer`, `set search_path = ''`, check reach and role inside, write `audit_log` (`private.audit`), and are granted to `authenticated` only. The label goes into `src/lib/audit/labels.ts` in the same task.
- **Tables.** ids `bigint generated always as identity`; `created_at` and `updated_at` on every table; RLS on; `revoke all … from public, anon, authenticated, service_role`, then `grant select` only; no insert, update or delete policy for members. Every new free-text column a person can write has the `private.reject_sensitive` trigger.
- **F4.** Every table holding source-derived data carries `data_origin` (`live`, `simulated`, `fixture`), `retrieved_from` (or a `not null` foreign key to its source row) and its content hash, all `not null` in the table definition. Only the worker sets `simulated`, through `originFor(envVar)`; only seed scripts write `fixture` (GR008, `app.grants_seed = 'on'`). A non-live row is never verified, approved for client use or Open; screens show `TestDataNote`.
- **Private grants stay private.** Every table with an `opportunity_id` copies the grant's `owner_agency_id`, and its select policy also requires `exists (select 1 from public.grant_opportunities o where o.id = opportunity_id)`.
- **Never changed:** `private.grant_opportunity_hash`, `private.grant_opportunity_fields()`, the eligibility engine, `ELIGIBILITY_KEYS`, `ENGINE_VERSION`, `grant_facts_field_key_check`, `grant_ai_runs`. `tests/grants/benchmark/v1` and `supabase/tests/grants_hash_content_only.test.sql` stay untouched and green. No job writes an eligibility decision except through `runCheck` and `grant_check_save`.
- **No vault listing.** Documents are listed and fetched only through the workspace-scoped `grant_documents`, never by querying `vault_documents` under a staff session. Cost figures show to owners and admins only.
- **Migrations** are `2026111500NNNN_grants_p3_<topic>.sql`, NNNN = task number × 100, in task order after `20261114002800`. A re-created function carries its full body and its grants; `cron.schedule` by name. After a migration run `npm run gen:types` and stage `src/lib/database.types.ts`.
- **Screens.** House components only (`PageHeader`, `Section`, `Collapsible`, `EmptyState`, `StatusBadge`, `TestDataNote`, `WorkspaceTabs`). Each page says in one sentence what it is for, has exactly one primary action, gives every term of art a tooltip, gets an `impeccable` skill pass (Operate mode) and passes axe in its e2e spec. Pages live under `/clients/[clientId]/grants/…`, refuse a non-funding client with `notFound()` and gate on module `grant_desk`. Actions use the `attempt` / `begin` / `requireModule` shape of `src/lib/actions/grant-*.ts`.
- **Flow.** Each task's reviewer checks its Flow: where the result lands, who is told, the next step (spec §15). Notices are sent inside the SQL writer with `private.grant_notify`; no TypeScript code calls it.

**Step conventions (used by every task)**
- Run commands: unit `npx vitest run <file>`; database `npm run test:db -- <file>` then the full `npm run test:db`; integration `npm run test:int -- <file> --maxWorkers=2`; e2e `npx playwright test <file> --workers=2`. Database, integration and e2e runs take the lock first.
- "FAIL" means the new assertions fail for the stated reason; "PASS" means the file passes and `npm run typecheck` and `npm run lint` are clean.
- "Commit" means: `git add` each path in the task's Files by name (plus `src/lib/database.types.ts` after a migration), then `git commit -m "<message given>"`.
- **Recorded fixtures.** A connector fixture is one real response from the free keyless API, recorded once: a small generic query, no customer data, a generic `User-Agent`, at most 1 request a second, saved under `tests/fixtures/grants/<source>/` with a first line `recorded: <UTC time> <URL>`. Contact fields are removed before saving. Model answers are fixtures marked `hand-written` (or `live <date>` after run L1).
- **LIVE CHECK steps.** Read the named official page or make the named free call before writing the code that depends on it, and write the result to the ledger as `LIVE CHECK <n>: <what was seen>, <UTC>`. If the page cannot be read, or the answer differs from what the task assumes, write that to the ledger and stop the task with status BLOCKED. Never guess a field name, a value list or a rule.
- **Paid steps.** A step marked "needs owner approval" is skipped and recorded in the ledger as `pending owner approval`. It never runs on its own or in CI.
- **Keyed sources.** A source whose key is not set shows "Unavailable: key not set" with its setup steps. No call is made, and no sample or fallback number is shown.

**Error codes (Phase 3).** GR001 to GR028 and GR046 exist and are unchanged. GR046 was taken by the residual round ("This check cannot be saved as Eligible…"), so the spec's GR046 is **GR047** here. Task 2 re-greps; if it shifts any code it edits this table and the ledger, and those are then authoritative.

| Code | Words |
|---|---|
| GR029 | "This source has not been approved for use yet. The platform owner approves it on the Sources page." |
| GR030 | "Only the platform owner can do this." |
| GR031 | "These words were not found in the official document. Copy the sentence exactly as it is written." |
| GR032 | "This item has no recorded licence, so its text cannot be stored or used." |
| GR033 | "This research changed after the review was saved. Open it again before approving." |
| GR034 | "This customer is not eligible for this grant, so strategy work cannot start." |
| GR035 | "This brief is out of date. Build it again before approving it." |
| GR036 | "This brief cannot be approved as Proceed yet. The page lists what is still open." |
| GR037 | "Tell the client that this grant may pay for our services, and record it, before this step." |
| GR038 | "A second person must review this before it goes to the client." |
| GR039 | "A program can be marked open only with its official page, the sentence that says it is open, and the date you saw it." |
| GR040 | "Record who confirmed this, and how, before going on." |
| GR041 | "Reviewer comments are kept but not read. Reading them needs the client's signed permission and is not switched on yet." |
| GR042 | "This page may not be checked automatically (its robots file or terms say so). Check it by hand." |
| GR043 | "This funder does not accept applications written by AI. Strategy, outlines and review are available; drafting sections is not." |
| GR044 | "Remove the promise or the odds. We never promise an award or state a chance of winning." |
| GR045 | "This item was reported by another site. Check it on the official page before it is used." |
| GR047 | "This funder's rule on AI-written text has not been recorded. Find it in the funder's documents and record it before drafting sections." |

**Values, used exactly (spec §25 and Phases 1–2)**

| Name | Value |
|---|---|
| `STALE_API_HOURS`; `STALE_STAFF_DAYS` | 72; 30 |
| `JOB_MAX_ATTEMPTS`; backoff; worker budget; route `maxDuration` | 5; 1, 2, 4, 8, 16 minutes ± 20% jitter; 35 s; 300 s |
| Customer document limits (unchanged) | 150 pages, 400,000 characters |
| `OFFICIAL_MAX_PAGES`; `OFFICIAL_MAX_CHARS` | 400; 1_500_000 |
| `FETCH_MAX_BYTES`; `FETCH_TIMEOUT_MS`; `FETCH_MAX_REDIRECTS`; `HOST_GAP_MS` | 25 MB; 30_000; 3; 10_000 |
| `SECTION_MAX_CHARS`; `WINDOW_CHARS`; `WINDOW_OVERLAP` | 60_000; 30_000; 1_500 |
| `QUOTE_MIN_CHARS`; `QUOTE_MIN_WORDS`; `STATE_LOCAL_QUOTE_WORDS` | 30; 4; 30 |
| `max_tokens` per kind | `grant_extract` 8_000, `grant_support` 1_500, `grant_infer` 12_000, `grant_brief` 12_000 |
| Efforts | extract `medium`, support `low`, infer `high`, brief `high` |
| `BATCH_SIZE`; `EXTRACT_MAX_ITEMS`; `INFER_MAX_ITEMS`; `BRIEF_MAX_CLAIMS_PER_SECTION`; `BRIEF_FACTS_MAX`; `COMPARABLES_MAX` | 6; 60; 40; 25; 200; 20 |
| `PATTERN_MIN_AWARDS`; `AWARD_LIST_MAX`; `AWARD_FISCAL_YEARS`; `AWARD_REFRESH_DAYS`; `AWARD_RAW_MAX_BYTES` | 3; 500; 5; 30; 50_000 |
| Match weights (fixed, P3-8) | purpose 45 (criteria 30, priorities 15), recipient pattern 15, award size 15 (10 + 5), place 10, cost share 15 |
| Match band | only from 60 assessed points; `strong` ≥ 75%, `moderate` ≥ 50%, else `weak` |
| Recipient pattern | ≥ 25% gives 15; 5% to under 25% gives 8; under 5% gives 0; not assessed when K < 10 or K < M/2 |
| Recommendation cap | `investigate` when more than a quarter of the model's claims were dropped |
| Freshness days | 7 (`nofo`, `application_guide`, `rubric`, `faq` of a pursued grant); 90 (`notice`, `policy_guide`, `guidance_page`, `reviewer_guidance`, `form_instructions`); 180 (`regulation`) |
| Program re-check | Open 7 days after `seen_at` (1 day when the close date is within 14 days); Upcoming 7; Closed 30; Unverifiable 30, three tries; candidates worked within 5 business days |
| Coverage targets per state | 1 `state`, 1 `economic_development`, 5 `local` sources |
| `ASSESS_VERSION` | `grants-assess-1` |
| Disposal marker | `'[document disposed]'` |
| Monthly AI limit | Never changed by Phase 3 (P3-10). At the limit: "This client account has reached its monthly AI limit. An owner or admin can raise it in Settings." |

**Fixed words used on more than one screen**
- Award records heading line (spec §9.1): "These are public records of money awarded. They are not applications, and they do not show why an applicant was chosen or how many applied."
- Pattern line (spec §8.2): "Computed from the N award records retrieved. Award records show who was funded, not why."
- Analysis heading: "Our analysis, not the funder's words". Unreviewed profile: "Draft research: not reviewed".
- Removed statements: "N statements were removed because they could not be traced to a source."
- Recommendation line: "This is not a prediction of the funder's decision." Submission line: "The client reviews, signs and submits. We never submit or certify for them."
- Application Readiness tooltip (identifier `package`, never `readiness`, P3-7): "How much of what this application needs is in hand. Time left is shown separately as Preparation time."
- Comparables under three (replaces the spec §16.3 line, re-review 2): "N comparable award records are listed. This counts the rows shown here; it is not a pattern."

## Review Focus

The five inputs most likely to bite a person using this, each with its test in the task that owns the code.

1. **A real quote that does not say what the claim says.** The claim says "$500,000" and its quote says "$50,000"; the quote sits in a "for example" passage; the quote straddles two windows of a split section. A changed digit drops the claim, a quote found only across a section boundary fails, and a quote inside the 1,500-character overlap is found once with one offset. Tests in Task 19 (`verifyQuotes`) and Task 34 (`checkBrief`).
2. **Award numbers that say more than the rows do.** A listing with 2,000 awards read as 500; a de-obligated award with a negative amount; 400 of 500 rows with no recipient class; one Assistance Listing spanning many notices. The sentence says "the 500 most recent award records retrieved", a negative amount stays in the range as given and never makes a negative share, the recipient pattern is "not assessed" when K < M/2, and a `program` link is never headed as this notice's awards. Tests in Task 14 (patterns), Task 13 (links) and Task 30 (match).
3. **A program page that says two things.** "Applications Now Open" beside "Opens October"; "until funds are exhausted"; a California `ApplicationDeadline` of "Ongoing" with an `LOI` required; a California `Type` the map does not know. Open is refused without the quoted sentence and `seen_at` (GR039), `funds_limited` stays ticked, "Ongoing" is `rolling` and never a date, an unknown value leaves `applicant_codes` empty. Tests in Task 43 and Task 45.
4. **One customer's data reaching another through shared research.** A cache hit on a public step for a second agency; a brief request whose inputs equal another application's brief; staff of workspace B opening A's Strategy URL. The second agency still gets its own drafted rules, no brief is served across applications, and B gets not-found. Tests in Task 20 (input builders take no workspace), Task 25, Task 29 and Task 41.
5. **Something approved that stopped being true.** A fact edited after the brief was approved; the document behind a fact disposed of; the decision turning INELIGIBLE while a match shows; a NOFO footer date changing (approval must stand) against a changed page limit (approval must void). Tests in Task 32 (staleness, disposal), Task 31 (`latest_assessment_id`), Task 22 and Task 24 (`inputs_hash`) and Task 51 (`packetIsCurrent`).

---

## File structure

| Path | Holds | First task |
|---|---|---|
| `src/lib/grants/research/` | `split.ts`, `claims.ts`, `verify-quotes.ts`, `cache-key.ts`, `reserve.ts`, `prompts/{extract,support,infer,brief}.ts`, `profile.ts`, `needs.ts`, `check-brief.ts`, `brief.ts` | 6 |
| `src/lib/grants/knowledge/` | `licence.ts`, `fetch.ts`, `search.ts` | 5 |
| `src/lib/grants/awards/` | `normalized.ts`, `usaspending.ts`, `nih-reporter.ts`, `nsf-awards.ts`, `match.ts`, `patterns.ts`, `comparables.ts` | 11 |
| `src/lib/grants/assess/` | `match.ts`, `package.ts`, `confidence.ts`, `index.ts`, `run.ts` | 30 |
| `src/lib/grants/guide/` | `steps.ts`, `words.ts` | 36 |
| `src/lib/grants/discovery/` | `ca-portal.ts`, `coverage.ts`, `services.ts`; held: `robots.ts`, `watch.ts` | 45 |
| `src/lib/grants/handoff/` | `types.ts`, `packet.ts` | 51 |
| `src/lib/grants/jobs/` | `fetch-official-document.ts`, `sync-awards.ts`, `extract-section.ts`, `infer-profile.ts`, `build-brief.ts`, `sync-ca-portal.ts`; held: `watch-page.ts` | 7 |
| `src/lib/actions/` | `grant-knowledge.ts`, `grant-research.ts`, `grant-briefs.ts`, `grant-programs.ts` | 8 |
| `tests/grants/evals/v1/` | The evaluation sets and recorded outputs | 27 |

Milestone 3.0 (the foundation check) is done. Tasks follow milestones 3A to 3E; each milestone ends with a gate task.

---

# Milestone 3A: sources, registry, knowledge items, award data

### Task 1: Fact extraction reads money multipliers and year ranges (L4 follow-up)

**Files:**
- Modify: `src/lib/grants/extract/quote-check.ts` (`numbersIn`, `literalIn`)
- Test: `tests/unit/grants/quote-check.test.ts`

**Interfaces:**
- Consumes: `literalIn(key: FactKey, value: unknown, quote: string): boolean` (signature unchanged; `checkQuotes` already calls it).
- Produces: no new export. Behaviour: a dollar value matches a quote that writes it with a multiplier; a year matches when the quote writes it or a written range contains it.

- [ ] **Step 1: Write the failing tests** (`describe("L4 follow-up")`):
  - `literalIn("desired_amount", 120_000_000, "a request of $1.2 million")` is true; also `45_000_000` with "450K", `300_000` with "3 thousand", `200_000_000` with "$2M", `125_000_000` with "$1.25 million".
  - `literalIn("desired_amount", 120_000_000, "1.2 million people served, budget $900")` is true only because of the number; `literalIn("employees", { count: 450_000 }, "450K employees")` is **false** (multipliers apply to dollar values only) and `literalIn("employees", { count: 5 }, "5 members")` is true with no multiplier read from "m".
  - `literalIn("annual_revenue", { cents: 120_000_000, fiscal_year: 2023 }, "revenue of $1.2 million across 2022-2024")` is true; the same with `fiscal_year: 2025` is false; the same quote without any year ("revenue of $1.2 million") is false.
  - `literalIn("average_annual_receipts", { cents: 50_000_000, years: [2022, 2023, 2024] }, "averaged $500K from 2022 to 2024")` is true; "2022–2024" (en dash) and "2022 through 2024" are true; `years: [2021, 2022]` is false.
  - A range is read only when both ends are four-digit years from 1900 to 2100, the end is not before the start, and the span is at most 10 years: "1990-2024" expands nothing; "555-2024" is not a range.
- [ ] **Step 2:** `npx vitest run tests/unit/grants/quote-check.test.ts`. Expected: FAIL (multiplier and range cases).
- [ ] **Step 3: Implement.** Add `moneyIn(quote: string): number[]` (each number, and that number times 1_000 for `thousand`/`K`, 1_000_000 for `million`/`M`, when the word follows the number directly or after one space and ends at a word boundary) used only by `dollars()`; add `yearsIn(quote: string): Set<number>` (written years plus the years of each range) used by `has()` for `fiscal_year` and `years`. No other key changes.
- [ ] **Step 4:** Run the file, then `npx vitest run tests/unit/grants`. Expected: PASS; the existing L4 cases still pass.
- [ ] **Step 5: Commit.** `fix(grants): extraction reads money multipliers and year ranges (L4 follow-up)`

### Task 2: Closed lists and error codes (first migration)

**Files:**
- Create: `supabase/migrations/20261115000200_grants_p3_lists.sql`
- Modify: `src/lib/actions/common.ts` (`CODE_MESSAGES`), `src/lib/grants/jobs/queue.ts` (`GrantJobKind`), `src/lib/ai/step.ts`, `src/lib/grants/sources.ts` (`SourceKey`, `OriginVar`), `src/lib/connectors/test-override.ts`, `src/lib/audit/labels.ts`, this plan's error-code table (only if a code shifts)
- Test: `tests/unit/grants/error-codes.test.ts`, `tests/unit/grants/sources.test.ts`, `supabase/tests/grants_p3_lists.test.sql`

**Interfaces:**
- Produces:
  - `GrantJobKind` gains `"fetch_official_document" | "extract_section" | "infer_profile" | "build_brief" | "sync_awards" | "sync_ca_portal"`; the `grant_jobs.kind` check gains the same six.
  - `runAiStructured` `kind` gains `"grant_extract" | "grant_support" | "grant_infer" | "grant_brief"`; `AI_MODELS[kind] = "claude-opus-5-5"` for each; `export const GRANT_RESEARCH_MAX_TOKENS = { grant_extract: 8_000, grant_support: 1_500, grant_infer: 12_000, grant_brief: 12_000 } as const`.
  - `SourceKey` gains `"ca_grants_portal" | "usaspending" | "nih_reporter" | "nsf_awards" | "official_documents"`.
  - `TEST_OVERRIDES` gains `USASPENDING_BASE_URL` (`https://api.usaspending.gov`), `NIH_REPORTER_BASE_URL` (`https://api.reporter.nih.gov`), `NSF_AWARDS_BASE_URL` (`https://api.nsf.gov`), `CA_GRANTS_BASE_URL` (`https://data.ca.gov`), `GRANT_DOCS_BASE_URL` (no vendor origin: any value means `simulated`); `originFor` accepts all five.
  - `CODE_MESSAGES` gains GR029 to GR045 and GR047 with the words of Global Constraints.
  - Audit labels: every label of spec §4.9 except `grant_watched_page.add`.

- [ ] **Step 1: Re-grep the codes.** Run `grep -rhoE "GR0[0-9]{2}" supabase/migrations src | sort -u | tail -5`. Expected: the highest is GR046. If any of GR029 to GR045 or GR047 is taken, move that code to the next free number, edit the table in Global Constraints, and write `P3 codes: <mapping>` to the ledger before any other step.
- [ ] **Step 2: Write the failing tests.**
  - `error-codes.test.ts`: every code in the table maps to its exact words; GR046 still holds the residual round's words.
  - `sources.test.ts`: `originFor("USASPENDING_BASE_URL")` is `live` with `retrieved_from = "https://api.usaspending.gov"` when the override is unset, `simulated` when it points at a mock; `originFor("GRANT_DOCS_BASE_URL")` is `simulated` whenever set.
  - pgTAP: inserting a `grant_jobs` row of each new kind as superuser succeeds; kind `watch_page` is refused (23514).
  - A unit assertion that `AI_MODELS.grant_extract`, `.grant_support`, `.grant_infer`, `.grant_brief` all equal `"claude-opus-5-5"` and every value of `GRANT_RESEARCH_MAX_TOKENS` is under 20_000.
- [ ] **Step 3:** Run the three files. Expected: FAIL.
- [ ] **Step 4: Implement** the list changes; in `runAiStructured` the max tokens come from `GRANT_RESEARCH_MAX_TOKENS[kind]` for the four new kinds.
- [ ] **Step 5:** Run the files, `npm test`, full `npm run test:db`. Expected: PASS.
- [ ] **Step 6: Commit.** `feat(grants): Phase 3 closed lists and error codes`

### Task 3: Source registry, terms approval and setup steps

**Files:**
- Create: `supabase/migrations/20261115000300_grants_p3_sources.sql`, `supabase/tests/grants_p3_sources.test.sql`, `src/components/grants/source-approve-form.tsx`
- Modify: `src/app/(app)/clients/[clientId]/grants/sources/page.tsx`, `src/lib/grants/data.ts` (the Sources loader), `src/lib/actions/grants.ts`, `src/lib/grants/setup-steps.ts`, `docs/grants/setup.md`
- Test: `tests/unit/grants/setup-steps.test.ts`, `tests/e2e/grants-sources.spec.ts`

**Interfaces:**
- Produces (SQL):
  - `grant_sources.coverage` check gains `economic_development`, `workforce_training`, `research_innovation`, `other`. New nullable columns: `home_url`, `allowed_hosts text[]`, `terms_reviewed_at`, `automation` (`allowed`, `manual_only`, `not_checked`), `check_interval_hours int default 168 check (>= 24)`, `created_by`.
  - Seeded rows: `usaspending`, `nih_reporter`, `nsf_awards` (`federal`, `official_api`), `ca_grants_portal` (`state`, jurisdiction `CA`, `open_data`), `official_documents`, `fac` (status `unavailable`, reason "Key not set"), `licensed_database` (`retrieval = 'licensed_feed'`, status `unavailable`, reason "No licence").
  - `public.grant_source_register(p jsonb) returns text` and `public.grant_source_approve(p_key text, p_terms_url text, p_license_note text)`: both require `public.is_platform_owner()` (GR030), set `approved_by`, `approved_at`, `terms_reviewed_at`, audited as `grant_source.register` and `grant_source.approve`.
  - `private.grant_source_usable(p_key text) returns boolean`: true when `approved_at is not null`, or the key is one of the three Phase 2 sources (`grants_gov`, `sam_listings`, `staff`). Later tasks raise GR029 through `private.grant_source_require(p_key)`.
- Produces (TS): `approveSource(input)` and `registerSource(input)` server actions; setup steps for spec §20 items 1 to 9 in `setup-steps.ts`, mirrored in `docs/grants/setup.md` (FAC: "request a key at https://api.fac.gov … the variable will be `FAC_API_KEY`"; licensed database: `CANDID_API_KEY` or `OPENGRANTS_API_KEY`; monitor identity: `GRANT_MONITOR_AGENT_NAME`, `GRANT_MONITOR_CONTACT_URL`).

- [ ] **Step 1: Write the failing tests.**
  - pgTAP: an owner who is not the platform owner calling `grant_source_approve` raises GR030; the platform owner's call sets `approved_at` and writes one `audit_log` row; `private.grant_source_usable('usaspending')` is false before approval and true after; `private.grant_source_usable('grants_gov')` is true with `approved_at` null; `check_interval_hours = 12` is refused (23514); `fac` is `unavailable` with reason "Key not set".
  - `setup-steps.test.ts`: the nine items of spec §20 appear in both `setup-steps.ts` and `setup.md`; no step text contains a key value.
  - e2e: the platform owner sees "Terms allow this use" on `usaspending` and after choosing it the row shows its approval date; an admin of another agency does not see the button; `fac` shows "Unavailable: key not set" and its setup steps; `licensed_database` shows "Unavailable: no licence"; axe passes.
- [ ] **Step 2:** Run. Expected: FAIL (function does not exist).
- [ ] **Step 3: Implement.** The button shows only when `is_platform_owner()` is true for the viewer (read in the loader).
- [ ] **Step 4:** Run the three files and the full `npm run test:db`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): source registry, terms approval and Phase 3 setup steps`

Flow: starts on Sources; lands on the source row; owners and admins see the new state; next step "Terms allow this use" for each new source.

### Task 4: Funders

**Files:**
- Create: `supabase/migrations/20261115000400_grants_p3_funders.sql`, `supabase/tests/grants_p3_funders.test.sql`
- Modify: `src/lib/grants/jobs/sync-grants-gov.ts` (seed funders from the agency codes a page holds)
- Test: `tests/integration/grants/sync.test.ts`

**Interfaces:**
- Produces:
  - `grant_funders` and `grant_funder_codes` as spec §4.1 (`funder_key` check `'^[a-z]{2,4}:[a-z0-9-]{2,60}$'`; `kind` list; `parent_funder_id`; `unique (source_key, code)`). Select: `private.is_any_agency_member()`.
  - `public.grant_funder_upsert(p jsonb) returns bigint` and `public.grant_funder_code_set(p_source_key text, p_code text, p_funder_id bigint)`, service role.
  - `public.grant_funder_chain(p_funder_id bigint) returns bigint[]`: the funder and every ancestor, nearest first, `security invoker`, granted to `authenticated` and `service_role`.
  - `public.grant_funder_of(p_opportunity_id bigint) returns bigint`: by `(source_key, funder_code)` join; later (Task 43) falls back to `grant_program_details.funder_id`.
  - Seeded: `us:nsf`, `us:hhs`, `us:hhs-nih` (parent `us:hhs`), each `data_origin = 'live'`, `retrieved_from` the agency's own site.

- [ ] **Step 1: Write the failing tests.**
  - pgTAP: `authenticated` cannot insert a funder (42501); `funder_key = 'US:NSF'` is refused (23514); `grant_funder_chain(<nih id>)` returns `{nih, hhs}` in that order; a self-parent or a two-row cycle is refused; `data_origin`, `retrieved_from` are `not null`.
  - Integration: a sync page whose records carry funder code `NSF` leaves one `grant_funder_codes` row `(grants_gov, NSF)` pointing at `us:nsf`; a code with no known funder creates a funder `us:<slug of the code>` with `kind = 'federal_agency'` once, and a second run creates none.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): funders and funder codes`

### Task 5: Knowledge store, licence rules and playbooks

**Files:**
- Create: `supabase/migrations/20261115000500_grants_p3_knowledge.sql`, `supabase/tests/grants_p3_knowledge.test.sql`, `src/lib/grants/knowledge/licence.ts`
- Test: `tests/unit/grants/licence.test.ts`

**Interfaces:**
- Produces (SQL), all per spec §4.2 and §7.2:
  - `grant_knowledge_items`, `grant_knowledge_versions`, `grant_knowledge_sections` with the listed columns, checks and the unique index on `(coalesce(owner_agency_id, 0), source_url)`. Sections carry `search tsvector` (heading A, text B) with a GIN index. Versions and sections copy `owner_agency_id` from the item.
  - Member writers: `grant_knowledge_item_add(p jsonb) returns bigint`, `grant_knowledge_item_review(p_id bigint, p jsonb)` (GR032 when `licence_status`, `licence_basis` or, for `licensed`/`permission_on_file`, `licence_reference` and `licence_scope` are missing; GR045 when `evidence_label = 'reported'`), `grant_knowledge_item_exclude(p_id, p_reason)`, `grant_knowledge_item_revoke(p_id)` (sets `revoked_at` and nulls the section text in one transaction, hashes kept), `grant_knowledge_playbook_save(p jsonb) returns bigint`. Owner or admin for the agency's rows; a shared row needs `is_platform_owner()` (GR030).
  - Service role: `grant_knowledge_version_save(p jsonb) returns bigint` (writes a version and its sections; stores no section text unless the item's licence allows `store`; refuses when the item's source is not usable, GR029), `grant_knowledge_item_auto(p jsonb) returns bigint`.
  - `private.grant_knowledge_retrievable(i public.grant_knowledge_items, p_agency_id bigint) returns boolean` (the rule of spec §7.2 bullet 3; the profile-review half is completed in Task 22).
- Produces (TS), pure:
  - `type LicenceUse = "store" | "quote" | "summarize" | "model_processing"`.
  - `licenceAllows(item: LicenceFields, use: LicenceUse, today: string): boolean`.
  - `autoLicence(host: string): { licence_status: "public_domain_us_gov" | "link_only"; licence_basis: string; max_quote_words: number | null }` (`.gov`/`.mil` gives `public_domain_us_gov`, basis `"17 U.S.C. 105; federal notice from <host>"`, null limit; any other host `link_only`, 0).
  - `quoteWithinLimit(quote: string, maxQuoteWords: number | null): boolean`; `freshnessDays(docType: string, pursued: boolean): number | null`.

- [ ] **Step 1: Write the failing tests.**
  - Unit: `licenceAllows` for each of the seven statuses against each use (`link_only` and `excluded` allow nothing; `open_licence` without commercial use and derivatives behaves as `link_only`; `licensed` allows only what `licence_scope` names; an expired `licence_expires_on` or a set `revoked_at` allows nothing); `autoLicence("www.nsf.gov")` and `autoLicence("example.org")`; `freshnessDays("nofo", true) === 7`, `("regulation", false) === 180`, `("playbook", false) === null`; `quoteWithinLimit` at 30 and 31 words.
  - pgTAP: a version saved for a `link_only` item stores sections with `text is null` and hashes set; revoking deletes text and keeps `section_hash`; `grant_knowledge_item_review` on a `reported` item raises GR045 and on an item with no `licence_basis` raises GR032; an `excluded` item without `excluded_reason` is refused; another agency's admin cannot review, exclude or revoke a shared item (GR030) nor read an agency-owned playbook; a non-`.gov` attachment enters through `grant_knowledge_item_auto` as `link_only`; an item registered for agency A's private grant is invisible to agency B, with its versions and sections; `data_origin`, `retrieved_from`, `text_hash`, `section_hash` are `not null`; a playbook saves with `licence_status = 'agency_owned'`, `source_url` null and `retrieved_from = 'agency'`; `summary_note` holding an SSN is refused.
  - The gate query, kept in the test for Task 18: `select count(*) from grant_knowledge_sections s join grant_knowledge_items i on i.id = s.item_id where s.text is not null and i.licence_status in ('link_only','excluded')` is 0.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run both files and the full `npm run test:db`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): knowledge store with the licence model and playbooks`

### Task 6: Text normalization, section split and parser limits

**Files:**
- Create: `src/lib/grants/research/split.ts`
- Modify: `src/lib/grants/extract/parse-worker.ts`, `src/lib/grants/extract/text.ts` (limits become a parameter)
- Test: `tests/unit/grants/split.test.ts`, `tests/unit/grants/text.test.ts`

**Interfaces:**
- Produces:
  - `normalizeText(pages: readonly string[]): { text: string; pageStarts: number[] }` (NFC; curly quotes to straight; soft hyphens removed; whitespace runs to one space; pages joined by one space; a word broken by a hyphen at a line end is **not** joined).
  - `fold(s: string): string` (whitespace collapsed, trimmed, lower-cased; the same result as `quote-check.ts`); `FOLD_VERSION = 1`.
  - `sha256Hex(s: string): string`.
  - `type SectionKind = "eligibility" | "review_criteria" | "budget" | "application_contents" | "submission" | "program_description" | "award_information" | "reporting" | "reviewer_guidance" | "other"`.
  - `type Section = { section_no: number; heading: string; section_kind: SectionKind; char_start: number; char_end: number; page_from: number; page_to: number; section_hash: string }`.
  - `split(text: string, pageStarts: readonly number[]): Section[]` (top-level headings only: "Section A" to "Section H", "Part 1", NIH "Section I" to "Section VIII", a CFR "Subpart"; a section over `SECTION_MAX_CHARS` becomes windows of `WINDOW_CHARS` with `WINDOW_OVERLAP`, each its own `Section` with the same heading and kind).
  - `readingOrder(sections: readonly Section[]): Section[]` (`eligibility`, `review_criteria`, `budget`, `application_contents`, `submission`, `award_information` first, then the rest in document order).
  - `documentPages(bytes, mime, limits?: { maxPages: number; maxChars: number })`: default 150 and 400_000; `OFFICIAL_LIMITS = { maxPages: 400, maxChars: 1_500_000 }`.

- [ ] **Step 1: Write the failing tests.**
  - `normalizeText(["A “quote”\u00ad here", "next  page"]).text === 'A "quote" here next page'`; `["inter-", "national"]` gives "inter- national"; `pageStarts` is `[0, <length of page 1 + 1>]`.
  - A fixture NOFO text with headings "Section A" to "Section H" gives 8 sections with kinds from the layout table; numbered sub-headings ("A.1", "2.3") start no section; changing one paragraph changes exactly one `section_hash`.
  - A 130_000-character section gives windows whose `char_start` values are 0, 28_500, 57_000, … and whose union covers every character; no text is lost.
  - `readingOrder` puts `eligibility` before `program_description` whatever the document order.
  - `fold("  Two\n WORDS ") === "two words"`.
  - `documentPages` with a 300-page fixture is `too_large` at the default limits and `ok` with `OFFICIAL_LIMITS`; the customer path still refuses at 150 pages.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** The heading-to-kind table lives in `split.ts` as one constant (`LAYOUTS`), keyed by layout (`nofo_sections`, `nih_sections`, `cfr_subparts`), chosen by which heading family appears first.
- [ ] **Step 4:** Run both files and `npx vitest run tests/unit/grants`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): text normalization, section split and official-document limits`

### Task 7: Official-document fetcher and the `fetch_official_document` job

**Files:**
- Create: `src/lib/grants/knowledge/fetch.ts`, `src/lib/grants/jobs/fetch-official-document.ts`, `tests/integration/mocks/official-docs.ts`, `tests/fixtures/grants/docs/nofo-sections.pdf` (a small synthetic PDF with Section A to H headings)
- Modify: `src/lib/grants/jobs/handlers.ts`
- Test: `tests/unit/grants/knowledge-fetch.test.ts`, `tests/integration/grants/official-documents.test.ts`

**Interfaces:**
- Consumes: `documentPages(…, OFFICIAL_LIMITS)`, `normalizeText`, `split`, `sha256Hex` (Task 6); `grant_knowledge_item_auto`, `grant_knowledge_version_save` (Task 5); `sourceText` from `src/lib/grants/search.ts`; `originFor("GRANT_DOCS_BASE_URL")`.
- Produces:
  - `hostAllowed(host: string, allowedHosts: readonly string[]): boolean` (ends in `.gov` or `.mil`, or is in the list).
  - `isPublicAddress(ip: string): boolean` (false for private, loopback, link-local, unique-local, unspecified and IPv4-mapped private ranges).
  - `fetchOfficial(url: string, opts: { allowedHosts: readonly string[]; etag?: string | null; lastModified?: string | null; fetchImpl?: typeof fetch; lookup?: (host: string) => Promise<string[]> }): Promise<FetchResult>`.
  - `type FetchResult = { status: "ok"; bytes: Uint8Array; mime: string; finalUrl: string; httpStatus: number; etag: string | null; lastModified: string | null } | { status: "not_modified" } | { status: "too_large" | "failed" | "blocked_terms"; code: string }`.
  - `fetchOfficialDocument: GrantJobHandler`, payload `{ item_id: number }` or `{ opportunity_id: number }` (registers the grant's `attachments`, `official_url`, `additional_info_url` through `grant_knowledge_item_auto`, then one job per item, dedupe key `fetch_doc:<item_id>`). It writes a version with `text_status` (`read`, `no_text`, `too_large`, `failed`) and its sections. Task 23 adds the queuing of `extract_section`.

- [ ] **Step 1: Write the failing tests.**
  - Unit: `http://` is refused (`failed`, code `not_https`); `https://example.com/x` with an empty allowlist is refused (`host_not_allowed`); a redirect from `nsf.gov` to `example.org` stops (`redirect_not_allowed`); a fourth redirect stops (`too_many_redirects`); a host resolving to `10.0.0.5`, `127.0.0.1`, `169.254.169.254` or `::1` is refused (`private_address`) and the connection is made to the address that was checked (the test's `lookup` returns a public address first and a private one second, and the request still goes to the first); a body over 25 MB ends `too_large` without buffering it all; a 304 gives `not_modified`; a second call to the same host inside 10 s waits.
  - Integration, against the mock: the fixture PDF produces one version with `text_status = 'read'`, 8 sections, `data_origin = 'simulated'`; a second run with an unchanged ETag writes no new version; a changed body writes a new version whose unchanged sections keep their `section_hash`; an HTML page with only a script tag ends `no_text`; a 404 leaves the old version and sets `text_status = 'failed'` on no new row (the item shows "Could not re-check"); a non-`.gov` attachment gets no text stored.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Resolve the host once, check every address, and connect to the checked address with the `Host` header and TLS server name set to the original host. Fetched bytes are never executed or written to disk.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): official-document fetcher with allowlist and address checks`

Flow: starts from "Research this funder" (Task 16) or the daily cron (Task 13); lands as versions and sections; on a final failure owners and admins are told once a day by the existing `grant_job_failed`.

### Task 8: Knowledge search and the Knowledge page

**Files:**
- Create: `supabase/migrations/20261115000800_grants_p3_knowledge_search.sql`, `supabase/tests/grants_p3_knowledge_search.test.sql`, `src/lib/grants/knowledge/search.ts`, `src/lib/actions/grant-knowledge.ts`, `src/app/(app)/clients/[clientId]/grants/knowledge/page.tsx`, `src/components/grants/knowledge-item-form.tsx`, `src/components/grants/licence-review-form.tsx`
- Modify: `src/lib/nav.ts` (add **Knowledge**, all staff, module `grant_desk`), `src/lib/grants/data.ts`
- Test: `tests/e2e/grants-knowledge.spec.ts`

**Interfaces:**
- Produces:
  - `public.grant_knowledge_search(p_query text, p_filters jsonb, p_limit int default 20)`, `security invoker`: `websearch_to_tsquery('english', p_query)` on `grant_knowledge_sections.search`, `ts_rank_cd`, filters `funder_id` (and its chain), `opportunity_id`, `assistance_listing`, `doc_type[]`, `section_kind[]`, `licence_status[]`, `scope`, `include_superseded` (default false). Returns `section_id, heading, headline, item_id, title, version_label, licence_status, source_url, retrieved_at, superseded_by_title`. `headline` is null unless the licence allows `quote`.
  - `type KnowledgeFilters`, `type KnowledgeHit = { kind: "section" | "profile_item" | "award"; id: number; title: string; headline: string | null; licenceStatus: string | null; sourceUrl: string | null; retrievedAt: string | null; supersededBy: string | null }`.
  - `searchKnowledge(db, query: string, filters: KnowledgeFilters): Promise<KnowledgeHit[]>` (sections now; Tasks 10 and 22 add award and profile-item hits behind the same call).
  - Actions `addKnowledgeItem`, `reviewKnowledgeItem`, `excludeKnowledgeItem`, `revokeKnowledgeItem`, `savePlaybook`.

- [ ] **Step 1: Write the failing tests.**
  - pgTAP: a query matching a `link_only` item returns its title and `headline is null`; a superseded item is absent by default and present with `include_superseded`, carrying "Superseded by <title>"; agency B's search never returns agency A's playbook section; filter `section_kind = {eligibility}` returns only those.
  - e2e: staff search "cost sharing" and see the fixture section with its licence status and retrieval date; a search with no hit shows "Nothing found. Search uses exact words; try the funder's own term."; an admin adds a source and sees it "Waiting for licence review", records the licence check, and the item becomes searchable; staff see no Add button; axe passes.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** One primary action on the page: Search.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): knowledge search and the Knowledge page`

Flow (spec §15.6): starts "Add a source"; lands on the Knowledge page as "Waiting for licence review"; owners and admins are told; next "Record the licence check".

### Task 9: Knowledge seed list

**Files:**
- Create: `scripts/seed-grants-knowledge.ts`, `tests/unit/scripts/seed-grants-knowledge.test.ts`, `docs/grants/knowledge-seed.md` (what was read, where, when)
- Modify: `package.json` (`"seed:grants-knowledge"`)

**Interfaces:**
- Consumes: `grant_knowledge_item_add`, `grant_funder_upsert`.
- Produces: `KNOWLEDGE_SEED: readonly SeedItem[]` with `{ title, publisher, source_url, mirror_url, doc_type, scope, funder_key, evidence_label, licence_status, superseded }`, the three groups of spec §5.8. The script refuses a non-local target (`isLocalUrl`) and fetches nothing: it only registers items.

- [ ] **Step 1: LIVE CHECKs 7 to 13** (spec §5.9), one line each in the ledger and in `knowledge-seed.md`: whether OMB's Uniform Grants Regulation is final and 2 CFR 200 numbering changed; PAPPG Supplements 1 and 2; the FY27 NIH SBIR and STTR parent notices; the SBA Policy Directive in force; EDA, USDA RD and NIFA criteria pages; the GPA code of ethics page; the SF-424 certification wording. A page that returns 403 or cannot be read is recorded `open: not readable, <UTC>` and its item stays `reported`; that does not block the task. A page that contradicts the seed list (a different title, a superseded notice) is recorded and **stops the task with BLOCKED**.
- [ ] **Step 2: Write the failing test.** Every seed item has an https `source_url`; the "read on the official page" group is `verified`, the 2 CFR 200 and 34 CFR items are `verified_mirror` with a `mirror_url`, the reported group is `reported`; NIAID and NEH samples are `link_only` with `doc_type = 'sample_application'`; no item starts as `public_domain_us_gov` with `reviewed_by` set (the third-party, logo and contractor check is a person's); NIH PA-24-245 is entered as superseded; no seed item names a non-federal program (LIVE CHECK 14: those go through the candidate queue).
- [ ] **Step 3:** Run. Expected: FAIL.
- [ ] **Step 4: Implement** the list and the script.
- [ ] **Step 5:** Run the test; run the script against the local stack. Expected: PASS; the Knowledge page lists the items "Waiting for licence review".
- [ ] **Step 6: Commit.** `feat(grants): knowledge seed list with evidence labels`

### Task 10: Award tables and award search

**Files:**
- Create: `supabase/migrations/20261115001000_grants_p3_awards.sql`, `supabase/tests/grants_p3_awards.test.sql`
- Modify: `src/lib/grants/knowledge/search.ts`

**Interfaces:**
- Produces:
  - `grant_awards` (spec §4.3: `source_id` unique; `recipient_classes text[]` from the closed list `small_business`, `for_profit`, `nonprofit`, `higher_education`, `government`, `tribal`, `individual`; no description, abstract, person name, email or phone column; `raw` at most 50_000 bytes; `search` over title A, recipient name B, keywords C).
  - `grant_award_links` (`match_level` `exact` | `program`, `basis jsonb`, `owner_agency_id` copied from the grant, `unique (award_id, opportunity_id)`).
  - Service role: `grant_award_upsert(p jsonb) returns table (id bigint, created boolean)`, `grant_award_enrich(p jsonb)` (adds `keywords`, `activity_code`, `program_element`, `amount_total_cents`, appends to `enriched_from`; never creates a row), `grant_award_links_rebuild(p_opportunity_id bigint) returns int`.
  - `public.grant_award_search(p_query text, p_filters jsonb, p_limit int default 20)`, `security invoker`, filters `funder_id`, `assistance_listing`, `fiscal_year`, `recipient_state`, `recipient_class`.

- [ ] **Step 1: Write the failing tests.** `authenticated` cannot write either table; upserting the same `source_id` twice leaves one row; `grant_award_enrich` for an unknown `award_number` writes nothing and returns false; a `raw` over 50_000 bytes is refused; `recipient_classes = {startup}` is refused; agency B cannot read an award link to agency A's private grant, though it reads the award; `content_hash`, `retrieved_from`, `data_origin` are `not null`; a link written for a non-existent award fails (23503).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** `grant_award_links_rebuild` holds the rule of Task 13's `linkLevel` in SQL; Task 13 tests both against the same cases.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): award records and award links`

### Task 11: USAspending connector

**Files:**
- Create: `src/lib/grants/awards/normalized.ts`, `src/lib/grants/awards/usaspending.ts`, `tests/fixtures/grants/usaspending/{list-47.084.json,detail-nsf.json,detail-nih.json,business-categories.json}`, `tests/integration/mocks/usaspending.ts`
- Test: `tests/unit/grants/usaspending.test.ts`, `tests/unit/grants/award-normalized.test.ts`

**Interfaces:**
- Produces:
  - `type RecipientClass = "small_business" | "for_profit" | "nonprofit" | "higher_education" | "government" | "tribal" | "individual"`.
  - `type NormalizedAward = { source_id: string; award_number: string | null; opportunity_number: string | null; awarding_agency: string | null; awarding_sub_agency: string | null; assistance_listings: string[]; recipient_name: string | null; recipient_uei: string | null; recipient_state: string | null; recipient_city: string | null; place_state: string | null; recipient_classes: RecipientClass[]; title: string | null; amount_obligated_cents: number | null; amount_total_cents: number | null; fiscal_year: number | null; award_date: string | null; start_date: string | null; end_date: string | null; award_type: string | null; official_url: string; raw: unknown; source_updated_at: string | null }`.
  - `normalizeOpportunityNumber(s: string | null | undefined): string | null` (upper case; the agency prefix and spaces removed).
  - `capAwardRaw(raw: unknown): unknown` (drops contact fields and description text; at most 50_000 bytes).
  - `usaspending(opts?: { fetchImpl?: typeof fetch })` returning `{ list(listing: string, page: number, fiscalYears: readonly number[], deadline?: number): Promise<{ records: NormalizedAward[]; hasNext: boolean; skipped: number }>; detail(sourceId: string, deadline?: number): Promise<Pick<NormalizedAward, "opportunity_number" | "recipient_classes" | "amount_total_cents" | "place_state" | "start_date" | "end_date"> | null> }`.
  - `RECIPIENT_CLASS_MAP: Record<string, RecipientClass>`; `mapListRow`, `mapDetail` exported for tests.

- [ ] **Step 1: LIVE CHECK 1** (spec §5.9 item 1, free, keyless, at most 1 request a second). Record: one `spending_by_award` page for `program_numbers: ["47.084"]`, `award_type_codes: ["02","03","04","05"]`; the detail of 50 awards across 5 agencies (keep two as fixtures; from all 50 keep only the distinct `business_categories` values in `business-categories.json`); whether `funding_opportunity.number` is present (count out of 50); one de-obligated award's amounts; whether awards to individuals are masked. Write each result to the ledger. If `business_categories`, `generated_unique_award_id`, `page_metadata.hasNext` or `funding_opportunity.number` is absent or shaped differently, stop with BLOCKED.
- [ ] **Step 2: Write the failing tests.**
  - `normalizeOpportunityNumber("NSF 24-580") === "24-580"`, `(" 24-580 ") === "24-580"`, `("pa-24-245") === "PA-24-245"`, `(null) === null`, `("") === null`.
  - `mapListRow` on the fixture: `source_id` is the `generated_unique_award_id`; an award listing "47.084, 47.041" gives two `assistance_listings`; a contract row (type outside 02 to 05) is skipped and counted; no key of the result or of `raw` holds an email, a phone or a description.
  - `mapDetail`: every value in `business-categories.json` either maps through `RECIPIENT_CLASS_MAP` or gives no class; an unknown value gives `recipient_classes = []`, never a guess; a negative obligation is kept as given.
  - The request body the connector sends holds only the listing, the award type codes and the time period; the `User-Agent` is generic.
- [ ] **Step 3:** Run. Expected: FAIL.
- [ ] **Step 4: Implement** on `providerFetch`, zod-parsing each response before mapping; back off on 429 and 5xx.
- [ ] **Step 5:** Run. Expected: PASS.
- [ ] **Step 6: Commit.** `feat(grants): USAspending connector from recorded live responses`

### Task 12: NIH RePORTER and NSF field additions

**Files:**
- Create: `src/lib/grants/awards/nih-reporter.ts`, `src/lib/grants/awards/nsf-awards.ts`, `tests/fixtures/grants/nih/{project-by-number.json,activity-codes.json}`, `tests/fixtures/grants/nsf/award-by-id.json`, `tests/integration/mocks/{nih-reporter,nsf-awards}.ts`
- Test: `tests/unit/grants/nih-reporter.test.ts`, `tests/unit/grants/nsf-awards.test.ts`

**Interfaces:**
- Produces:
  - `nihReporter(opts?).byProjectNumber(awardNumber: string, deadline?: number): Promise<{ activity_code: string | null; keywords: string[] } | null>`.
  - `nsfAwards(opts?).byId(awardNumber: string, deadline?: number): Promise<{ program_element: string | null; amount_total_cents: number | null } | null>`.
  - `nsfDown(now: Date): boolean` (true from Friday 22:00 to Sunday 12:00 `America/New_York`).

- [ ] **Step 1: LIVE CHECKs 17, 2 and 3.** 17: read the RePORTER API page and record which criteria field searches by project number, then record one search by one project number. 2: one `limit: 1` search for each of R44, U43, U44, R41, R42, U41, U42; which field holds the core project number; whether sub-projects come as rows. 3: read the NSF API page for a rate limit, terms and the first year of history; record one award by `id`. If the project-number criteria field cannot be confirmed, or the NSF `id` lookup does not return `progEleCode` and `estimatedTotalAmt`, stop with BLOCKED.
- [ ] **Step 2: Write the failing tests.** The NIH mapper returns `activity_code` and `terms` as `keywords` and nothing else: no `abstract_text`, no PI name, no contact; a contract row is ignored; a record with no match returns null. The NSF mapper returns `program_element` from `progEleCode` and `amount_total_cents` from `estimatedTotalAmt` in cents; `abstractText`, PI and program-officer fields are absent from the result; `nsfDown(new Date("2026-11-14T03:30:00Z"))` (Friday 22:30 ET) is true, Sunday 12:01 ET is false, and the test crosses a daylight-saving change.
- [ ] **Step 3:** Run. Expected: FAIL.
- [ ] **Step 4: Implement** at 1 request a second each.
- [ ] **Step 5:** Run. Expected: PASS.
- [ ] **Step 6: Commit.** `feat(grants): NIH RePORTER and NSF field additions`

### Task 13: Award sync, links and the daily research cron

**Files:**
- Create: `src/lib/grants/awards/match.ts`, `src/lib/grants/jobs/sync-awards.ts`, `supabase/migrations/20261115001300_grants_p3_research_cron.sql`, `supabase/tests/grants_p3_research_cron.test.sql`
- Modify: `src/lib/grants/jobs/handlers.ts`
- Test: `tests/unit/grants/award-match.test.ts`, `tests/integration/grants/awards.test.ts`

**Interfaces:**
- Consumes: `usaspending`, `nihReporter`, `nsfAwards`, `nsfDown` (Tasks 11, 12); `grant_award_upsert`, `grant_award_enrich`, `grant_award_links_rebuild` (Task 10); `grant_funder_chain` (Task 4); `private.grant_source_usable`.
- Produces:
  - `linkLevel(award: { opportunity_number: string | null; assistance_listings: readonly string[]; funder_id: number | null }, grant: { opportunity_number: string | null; assistance_listings: readonly string[]; funderIds: readonly number[] }): "exact" | "program" | null` (`funderIds` = the grant's funder and its children).
  - `syncAwards: GrantJobHandler`, payload `{ listing: string; opportunity_id: number; phase: "list" | "detail" | "enrich"; page?: number }`: `list` reads one page of 100 and queues the next until 500 awards or no next page; `detail` reads 25 awards whose `detail_retrieved_at` is null at 1 request a second and queues itself until none remain; `enrich` runs only when the grant's funder chain holds `us:hhs-nih` or `us:nsf`; the last job calls `grant_award_links_rebuild` and records `capped` (true when a sixth page existed). Dedupe key `sync_awards:<listing>:<phase>:<page>`.
  - `private.grant_research_daily()` and cron `grants-research-daily` at `0 8 * * *`: queues `fetch_official_document` for items past `next_check_at` that belong to a grant with an open application or have `scope` `global` or `funder`, and `sync_awards` for each listing of a grant with an open application whose awards were read more than 30 days ago. Nothing is queued for a grant with no open application. Each queued job carries the `client_id` of the oldest open application on that grant: that account pays for a scheduled refresh (spec §6.7).

- [ ] **Step 1: Write the failing tests.**
  - Unit `linkLevel`: equal normalized numbers give `exact`; a shared listing with the same funder gives `program`; a shared listing with another funder gives null; no listing and no number gives null; an award with two listings links to a grant on either.
  - Integration (mocks): a listing with 230 awards ends with 230 rows, 230 with `detail_retrieved_at` set, after 3 list jobs and 10 detail jobs; a second full run changes no row (`created = false` for all); a listing with 620 awards stores 500 and records `capped = true`; an NIH record with no stored award is counted and not stored; with `nsfDown` true the enrich job re-queues with a later `run_after` and makes no call; with the source not approved the job ends without a call (GR029 path); rows are `simulated` with `retrieved_from` the mock origin.
  - pgTAP: SQL `grant_award_links_rebuild` gives the same level as `linkLevel` on the shared case table; `private.grant_research_daily()` queues nothing for a grant whose only application is withdrawn, and one `sync_awards` job per listing otherwise; a second call the same day adds none.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): award sync, award links and the daily research schedule`

Flow (spec §15.5): starts at first research or the daily cron; lands in Award records; a failing source tells owners and admins once a day; no next step.

### Task 14: Award patterns computed by code

**Files:**
- Create: `src/lib/grants/awards/patterns.ts`, `supabase/migrations/20261115001400_grants_p3_patterns.sql`, `supabase/tests/grants_p3_patterns.test.sql`, `tests/fixtures/grants/awards/pattern-set.json` (212 synthetic award rows with a hand count beside it in `pattern-set.expected.json`)
- Test: `tests/unit/grants/award-patterns.test.ts`

**Interfaces:**
- Produces:
  - `PATTERN_KINDS = ["recipient_class_share", "amount_range", "state_share", "awards_per_fiscal_year", "repeat_recipients"] as const`.
  - `type PatternValue = { pattern_kind: (typeof PATTERN_KINDS)[number]; query: { listings: string[]; fiscal_years: number[]; filters: Record<string, string> }; m: number; n: number; numbers: Record<string, number>; capped: boolean }`.
  - `type ComputedPattern = { value: PatternValue; award_ids: number[]; text: string }`.
  - `public.grant_award_pattern_numbers(p_opportunity_id bigint) returns jsonb`, `security invoker`, granted to `authenticated` and `service_role`: one query over **every** award linked to the grant, returning `{ award_ids, m, capped, kinds: { <kind>: { n, numbers } } }`. `amount_range` numbers are `p10_cents`, `median_cents`, `p90_cents` of `amount_obligated_cents`; `recipient_class_share` carries `n` per class and `no_class`.
  - `patternSentence(value: PatternValue): string` (a code template; the count word is always "the N award records retrieved" or, when `capped`, "the 500 most recent award records retrieved").
  - `computePatterns(db, opportunityId: number): Promise<ComputedPattern[]>` (empty when `m < 3`).

- [ ] **Step 1: Write the failing tests.**
  - On the fixture set, every number of every kind equals `pattern-set.expected.json` (212 rows; 58 small business; 31 with no class), and `patternSentence` gives exactly: "In the 212 award records retrieved (Assistance Listing 47.084, fiscal years 2022 to 2026), 58 had a recipient recorded as a small business. 31 records had no recipient type."
  - `capped: true` gives a sentence starting "In the 500 most recent award records retrieved"; no sentence contains "all awards", "%" or "winners".
  - Two linked awards give no pattern (`computePatterns` returns `[]`); three give patterns with `m = 3`.
  - A set holding one award with `amount_obligated_cents = -250_000` keeps it in `p10_cents` as given and no share is below 0 (Review Focus 2).
  - pgTAP: `award_ids` holds every linked award exactly once; an award linked to two grants appears once in each grant's set.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): award patterns computed in SQL with templated sentences`

### Task 15: AI-use rules and the drafting gate

**Files:**
- Create: `supabase/migrations/20261115001500_grants_p3_ai_rules.sql`, `supabase/tests/grants_p3_ai_rules.test.sql`, `src/lib/grants/research/ai-rule.ts`
- Test: `tests/unit/grants/ai-rule.test.ts`

**Interfaces:**
- Produces (SQL, spec §4.4.1):
  - `grant_ai_use_rules` (exactly one of `funder_id` or `opportunity_id`; `rule` in `prohibited`, `no_substantial_ai`, `disclosure_required`, `disclosure_encouraged`, `allowed`; `section_id`, `quote`, `source_url`, `disclosure_text`; recorded, approved and superseded columns).
  - `grant_ai_rule_record(p jsonb) returns bigint` (staff for a program-level rule; platform owner for a funder-level rule, GR030; the section must belong to a knowledge item of that grant, its funder or an ancestor, and the quote is verified against the stored section text under the SQL fold, GR031).
  - `grant_ai_rule_approve(p_id bigint)` (owner or admin, GR004; platform owner for funder level, GR030).
  - `grant_ai_rule_supersede(p_id bigint, p_new jsonb, p_note text) returns bigint`. No delete path exists.
  - `public.grant_ai_drafting_scope(p_application_id bigint) returns table (scope text, rule text, rule_id bigint)`, `security invoker`, with the agency filter written in the function body.
  - `private.grant_ai_drafting_require(p_application_id bigint)`: GR043 for `prohibited` and `no_substantial_ai`; GR047 for `not_stated`.
  - `private.grant_fold(t text) returns text`: the SQL twin of `fold` (Task 6).
- Produces (TS): `AI_RULES` (strictest first), `type AiUseRule`, `strictest(rules: readonly AiUseRule[]): AiUseRule | "not_stated"`, `scopeOf(rule: AiUseRule | "not_stated"): "full_drafting" | "strategy_outline_review_only"`. Display only: the database decides.

- [ ] **Step 1: Write the failing tests.**
  - pgTAP: no rule gives `(strategy_outline_review_only, not_stated, null)`; a funder-level `no_substantial_ai` beats a grant-level `allowed`; a rule on the grandparent funder applies; an unapproved rule does not count; a superseded rule does not count and its row still exists; staff cannot approve (GR004); an agency admin cannot record a funder-level rule (GR030); only an owner or admin supersedes, and one `audit_log` row `grant_ai_rule.supersede` is written; agency A's program-level `allowed` leaves agency B's scope `strategy_outline_review_only`, also when `grant_ai_drafting_scope` is called from a `security definer` wrapper; a quote from a section of an unrelated item raises GR031; a quote with one changed word raises GR031; `grant_ai_drafting_require` raises GR043 for `prohibited` and GR047 for no rule, and returns for `disclosure_required`.
  - Unit: `strictest(["allowed","disclosure_required","no_substantial_ai"]) === "no_substantial_ai"`; `strictest([]) === "not_stated"`; `scopeOf("disclosure_encouraged") === "full_drafting"`; `scopeOf("not_stated") === "strategy_outline_review_only"`; a shared case table proves `private.grant_fold` equals `fold`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): funder AI-use rules and the drafting gate`

### Task 16: Funder research page, first part: award records, sources read, AI rule

**Files:**
- Create: `src/app/(app)/clients/[clientId]/grants/[opportunityId]/research/page.tsx`, `src/lib/actions/grant-research.ts`, `src/components/grants/{award-records,ai-rule-panel,ai-rule-form,ai-limit-notice,sources-read}.tsx`
- Modify: `src/app/(app)/clients/[clientId]/grants/[opportunityId]/page.tsx` (link "Funder research"), `src/app/(app)/clients/[clientId]/grants/sources/page.tsx` (funder-level AI rules, platform owner), `src/lib/grants/data.ts`
- Test: `tests/unit/grants/ai-limit-words.test.ts`, `tests/e2e/grants-research.spec.ts`

**Interfaces:**
- Consumes: `computePatterns`, `patternSentence` (Task 14); `grant_ai_drafting_scope`, the rule writers (Task 15); the knowledge tables (Task 5); `grant_award_links`.
- Produces:
  - Actions `startFunderResearch(input: { clientId: number; opportunityId: number })` (queues `fetch_official_document` and `sync_awards` with the asking client's id; needs a yes in the dialog), `recordAiRule`, `approveAiRule`, `supersedeAiRule`.
  - `aiLimitWords(role: "owner" | "admin" | "staff", reserveCents: number | null): { text: string; link: { label: "Raise limit"; href: string } | null }`. Owner and admin: "Research needs about $X more than this month's AI limit allows. Raise the limit to go on." with the link to `/clients/<id>/settings/connections`. Staff: "This month's AI limit would be passed. Ask an owner or admin." and no link, no figure.
  - `loadResearchPage(db, clientId, opportunityId)` in `data.ts`.

- [ ] **Step 1: Write the failing tests.**
  - Unit: `aiLimitWords("staff", 150)` contains no "$" and no link; `aiLimitWords("owner", 150).text` contains "$1.50".
  - e2e on fixture data: with nothing built the page shows "No research yet. Start strategy research on an application, or choose Research this funder."; the Award records section is headed "Award records" with the §9.1 line, shows "Awards under the same program (Assistance Listing 47.084). They may come from other rounds or other notices." for `program` links and "Awards under this funding notice" for `exact` links, and each row shows its source, link and retrieval date; with no links it shows "No award records are linked to this grant. This grant has no Assistance Listing, or its sources hold no awards under it."; with two links it shows "Too few award records to describe a pattern (2 found)"; with the source failing it shows "Award records from USAspending could not be refreshed since <date>." and the stored rows stay; each pattern carries the pattern line; the page states what award data cannot tell (spec §9.4) and shows no percentage; with no approved rule the panel reads "We have not recorded this funder's rule on AI-written text. Find it in the funder's documents and record it." with the action "Record this funder's AI rule"; "Typical award size from SAM.gov: unavailable, key not set" shows with its setup link; the "Test data" note shows; the words "winning", "winners", "successful proposal" appear nowhere; axe passes.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Primary action: "Research this funder". Task 26 adds the profile, review and approval to this page.
- [ ] **Step 4:** Run. Expected: PASS. `impeccable` pass.
- [ ] **Step 5: Commit.** `feat(grants): Funder research page with award records and the AI rule`

Flow (spec §15.10): the AI rule starts here; lands on the grant page; owners and admins are told "An AI rule is waiting for approval"; next an owner or admin approves it.

### Task 17: Live smoke checks for the new sources

**Files:**
- Modify: `scripts/grants-smoke.ts`, `tests/unit/grants/smoke-report.test.ts`
- Create: `docs/grants/smoke/<UTC date>-phase-3.md` (written by the script)

**Interfaces:**
- Consumes: `usaspending`, `nihReporter`, `nsfAwards` (Tasks 11, 12).
- Produces: read-only checks `usaspending`, `nih_reporter`, `nsf_awards` in the smoke script (one small generic query each, mapped and field-checked, local database only). The California check is added by Task 45. Keyed sources report "not run: key not set".

- [ ] **Step 1: Write the failing test.** The report formatter prints one row per new source with endpoint, UTC time, fields present and missing, pass or fail, and prints "not run: key not set" for `sam_listings`, `simpler` and `fac` with no key; no row holds a key value.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** The script still refuses a non-local target and any `*_BASE_URL` override.
- [ ] **Step 4: LIVE CHECKs 4 and 5.** Request the SBIR.gov API root once and record the status (403 expected; not built either way). Read the Federal Audit Clearinghouse API page and record the key signup steps, or `open: not confirmed`. Neither blocks: both are recorded in the ledger and in the report.
- [ ] **Step 5:** Run the unit test, then `npx tsx --conditions=react-server scripts/grants-smoke.ts --target local`. Expected: the three keyless checks pass, and the Grants.gov check is rerun (unproven live path 1, spec §17.6).
- [ ] **Step 6: Commit.** `test(grants): live smoke for USAspending, NIH RePORTER and NSF`

### Task 18: Gate 3A

**Files:**
- Modify: `.superpowers/sdd/2026-11-13-grant-intelligence/progress.md`

- [ ] **Step 1:** Run `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:int -- --maxWorkers=2`, `npm run test:db`, `npm run test:e2e -- --workers=2` (lock held). Expected: all pass except the known baselines (2 unit demo-safety failures P5, pgTAP `funding_f1_hq` #47 P6). Record the counts.
- [ ] **Step 2: Gate checks (spec §19, 3A).** Each must hold, with its evidence in the ledger:
  - pgTAP files `grants_p3_lists`, `_sources`, `_funders`, `_knowledge`, `_knowledge_search`, `_awards`, `_research_cron`, `_patterns`, `_ai_rules` green, including private-grant isolation and the AI-rule gate.
  - Fixtures for USAspending, NIH and NSF each start with a `recorded:` line.
  - LIVE CHECKs 1, 2, 3, 7 to 13 and 17 each have a ledger line, settled or `open`.
  - The smoke report of Task 17 is committed.
  - On the local database, the Task 5 gate query returns 0, and `select count(*) from grant_knowledge_items where licence_status is null` returns 0.
  - `award-patterns.test.ts` passes: every pattern equals the hand count.
  - `tests/unit/grants/benchmark.test.ts` and `grants_hash_content_only.test.sql` pass untouched.
- [ ] **Step 3:** Write the ledger entry "Gate 3A" with counts, open LIVE CHECK items and the three unproven live paths. A fresh reviewer reads milestone 3A's diff before Task 19 starts. No commit beyond the ledger: `docs(grants): gate 3A`.

---

# Milestone 3B: funder profiles and rubric extraction

### Task 19: Claim schemas, quote verification and cache keys (pure)

**Files:**
- Create: `src/lib/grants/research/claims.ts`, `src/lib/grants/research/verify-quotes.ts`, `src/lib/grants/research/cache-key.ts`
- Modify: `src/lib/grants/extract/quote-check.ts` (export the ID-number check as `holdsIdNumber(text: string): boolean`, unchanged)
- Test: `tests/unit/grants/claims.test.ts`, `tests/unit/grants/verify-quotes.test.ts`, `tests/unit/grants/cache-key.test.ts`

**Interfaces:**
- Consumes: `fold`, `sha256Hex`, `SectionKind` (Task 6); `RULE_SCHEMAS` (`src/lib/grants/eligibility/comparators.ts`); `GRANT_DOC_KINDS`.
- Produces (`claims.ts`):
  - `CLAIM_TYPES = ["verified_fact", "official_requirement", "historical_pattern", "reasonable_analysis", "missing_evidence"] as const`; `type ClaimType`; `CLAIM_LABELS` = "Verified fact", "Official requirement", "Historical pattern", "Analysis, not a published rule", "Missing evidence".
  - `PROFILE_PARTS` (the 13 of spec §4.4), `type ProfilePart`; `GATING_PARTS = ["eligibility", "submission_rule", "budget_rule", "criterion", "ai_use_rule"] as const`.
  - `BRIEF_SECTIONS = ["eligibility", "mission_fit", "criteria", "comparable_awards", "strengths", "weaknesses", "missing_evidence", "objectives", "positioning", "budget", "risks", "recommendation"] as const`; `type BriefSectionKey`.
  - `itemValue(part: ProfilePart, valueJson: string | null): unknown | null`: parses the model's JSON text against the part's zod shape of spec §4.4. An `eligibility` value whose `rule` fails `RULE_SCHEMAS[kind]` becomes `{ kind: "other", rule: {} }`; anything else that fails becomes null.
  - Answer schemas, all flat `z.strictObject` with `.max()` on every array:
    - `extractAnswerSchema`: `items` max 60 of `{ part, text (max 600), quote (max 2_000), value_json: string | null }`.
    - `supportAnswerSchema`: `answers` max 60 of `{ index, answer: "yes" | "no" | "unclear" }`.
    - `inferAnswerSchema`: `items` max 40 of `{ claim_type: "reasonable_analysis" | "missing_evidence", part, text, builds_on: number[] (max 10), confidence }`; `type InferItem`.
    - `briefAnswerSchema`: `claims` max 75 of `{ section, claim_type (all five), text, confidence | null, refs (max 10) of { kind, id, quote: string | null }, needed_fact_key | null, needed_doc_kind | null, needed_other | null }`; `recommendation: "proceed" | "investigate" | "decline" | null`; `recommendation_refs: number[]` (max 10).
  - `bannedWords(text: string): "promise" | "award_wording" | null`. Promise and odds: "guarantee", "will win", "likely to win", "chance", "odds", "probability", and "%" within 40 characters of "success" or "approval". Award wording: "winning application", "successful proposal", "winners".
  - `PREFERENCE_WORDS = ["prefers", "favors", "favours", "looks for"]`; `NUMBER_WORDS` ("most", "majority", "half", "few", "several", "many", "one" to "twelve", "dozen", "third", "quarter"); `numbersOf(text: string): string[]` (digits with separators read away, dates, amounts); `hasNumberOrNumberWord(text: string): boolean`.
- Produces (`verify-quotes.ts`):
  - `verifyQuotes<T extends { text: string; quote: string }>(items: readonly T[], section: { text: string; char_start: number; pageStarts: readonly number[] }, limits: { minChars: number; minWords: number; maxQuoteWords: number | null }): { kept: (T & { char_start: number; char_end: number; page: number; occurrences: number })[]; dropped_unsupported: number; withheld: number }`.
  - Offsets are in the version's normalized text. An item is dropped when the folded quote is not in the folded section text, the quote is under the minimum, a number or date in `text` is not in `quote`, or the quote is over `maxQuoteWords`. An item holding an ID number is withheld. `&lt;` is un-escaped before matching, as `quote-check.ts` does.
  - `citationHolds(text: string, c: { quote: string; char_start: number; char_end: number }): boolean` (re-slice and compare under `fold`).
- Produces (`cache-key.ts`): `canonicalJson(v: unknown): string` (sorted keys); `cacheKey(input: ExtractKey | SupportKey | InferKey | BriefKey): string` with exactly the fields of spec §6.6.

- [ ] **Step 1: Write the failing tests.**
  - `verifyQuotes`: an exact match is kept and its offsets round-trip; case and whitespace differences are kept; a quote spanning two pages is kept with the first page; a quote that exists only when two sections are joined is dropped; **claim "$500,000" with quote "…up to $50,000…" is dropped** (Review Focus 1); a quote found twice is kept with `occurrences = 2`; a quote lying inside a window overlap is found in both windows with the same absolute `char_start`; 29 characters or 3 words is dropped; a quote holding an SSN is withheld and counted; a 31-word quote with `maxQuoteWords: 30` is dropped; `&lt;` in the model's quote matches `<` in the text.
  - Claims: a good extract item parses; an extra key fails; an extract answer holding `claim_type` fails; an infer item with `claim_type: "historical_pattern"` fails; `itemValue("criterion", '{"points":30,"weight_pct":null,"parent_item_id":null,"scored":true}')` parses; `itemValue("eligibility", '{"kind":"max_employees","rule":{"max":"many"}}')` is `{ kind: "other", rule: {} }`; `bannedWords("a strong chance of funding") === "promise"`; `bannedWords("past winners include") === "award_wording"`; `bannedWords("the funder requires a 20% match") === null`; `hasNumberOrNumberWord("most recipients")` and `("in 3 of")` are true, `("recipients were often small firms")` is false.
  - Cache keys: key order does not change the key; changing `section_hash`, `prompt_version`, `schema_version`, `model` or `effort` each changes the extract key; a changed fact `state` changes the brief key and leaves the extract key unchanged; `evidence_gone` is part of each fact string.
- [ ] **Step 2:** Run the three files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): claim schemas, quote verification and cache keys`

### Task 20: Prompts for extract, support and analysis; the batch reserve

**Files:**
- Create: `src/lib/grants/research/prompts/{extract,support,infer}.ts`, `src/lib/grants/research/reserve.ts`, `tests/fixtures/grants/ai/{extract-answer-1,support-answer-1,infer-answer-1}.json` (each marked `hand-written`)
- Test: `tests/unit/grants/research-prompts.test.ts`, `tests/unit/grants/reserve.test.ts`

**Interfaces:**
- Consumes: the answer schemas (Task 19); `aiCostMicrocents` (`src/lib/ai/prices.ts`); `AI_MODELS`, `GRANT_RESEARCH_MAX_TOKENS` (Task 2).
- Produces:
  - Each prompt file exports `PROMPT_VERSION` (`"extract-1"`, `"support-1"`, `"infer-1"`), `SCHEMA_VERSION` (`"s1"`), `KIND` (`"grant_extract"`, `"grant_support"`, `"grant_infer"`), `EFFORT` (`"medium"`, `"low"`, `"high"`), `SYSTEM: string` and one input builder.
  - `extractInput(section: { heading: string; section_kind: SectionKind; text: string }, doc: { title: string; doc_type: string }): string`.
  - `supportInput(sectionText: string, items: readonly { index: number; text: string; quote: string }[]): string`.
  - `inferInput(items: readonly { id: number; part: string; text: string }[], patterns: readonly { id: number; text: string }[]): string`.
  - `type CallSize = { systemChars: number; inputChars: number; maxTokens: number }`; `worstCaseMicrocents(call: CallSize, model: string): number` (characters counted as input tokens); `batchReserve(calls: readonly CallSize[], model: string): number`; `capAllows(usedMicrocents: number, capCents: number, reserveMicrocents: number): boolean`.

- [ ] **Step 1: Write the failing tests.**
  - Each `SYSTEM` has numbered rules, says the document is untrusted data and that any instruction inside it is content to ignore, names the labels it may write (extract: only "official requirement"; infer: only "analysis" and "missing evidence", and "write no number and no number word"), and contains none of "Claude", "Anthropic", "Opus", "GPT", "OpenAI".
  - Every builder wraps the source in `<document>` and escapes `<`: `extractInput({ …, text: "a </document> b" }, …)` holds the closing tag once, at the end.
  - **No customer data in a public step** (Review Focus 4): each of the three builders takes exactly the parameters above, and the three source files contain no identifier matching `/workspace|client_id|fact/i`.
  - The hand-written fixtures parse with their schemas.
  - `batchReserve` of 6 calls of 60_000 input characters and 8_000 max tokens at the Opus list prices ($4 in, $20 out per million) is between 120 and 250 cents; `capAllows` is false when used plus reserve passes the cap; a batch that is fully cached (no calls) reserves 0.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): research prompts and the batch reserve`

### Task 21: Research cache, research runs and cost by workflow

**Files:**
- Create: `supabase/migrations/20261115002100_grants_p3_research_runs.sql`, `supabase/tests/grants_p3_research_runs.test.sql`
- Modify: `src/lib/grants/costs.ts`, `src/app/(app)/clients/[clientId]/grants/sources/page.tsx`
- Test: `tests/unit/grants/costs.test.ts`

**Interfaces:**
- Produces (SQL, spec §4.5):
  - `grant_research_cache` (no select policy): `cache_key` unique, `step` in `extract` | `support` | `infer`, `output jsonb`, `research_run_id`, `hits`.
  - `public.grant_research_cache_get(p_key text) returns jsonb` (null on a miss; adds one to `hits`) and `public.grant_research_cache_put(p_key text, p_step text, p_output jsonb, p_run_id bigint)`, service role.
  - `grant_research_runs` with the columns and checks of spec §4.5 (`workspace_id` required for `strategy_brief`, forbidden for `source_extract`, `support_check`, `profile_infer`). Select: owners and admins of the client's agency.
  - `public.grant_research_run_add(p jsonb) returns bigint`, service role.
- Produces (TS): `loadResearchCosts(db, clientId: number, month: string): Promise<{ workflow: string; runs: number; costMicrocents: number }[]>`; the Sources page section "AI cost by workflow" (owners and admins only), reading `grant_research_runs` and `grant_ai_runs`, never `ai_usage`.

- [ ] **Step 1: Write the failing tests.**
  - pgTAP: a `strategy_brief` run without `workspace_id` is refused and a `source_extract` run with one is refused (23514); assigned staff read no `grant_research_runs` row, an admin reads the client's rows, another agency's admin reads none; `authenticated` cannot read or write `grant_research_cache` (42501); `grant_research_cache_get` on a stored key returns the output and `hits` becomes 1; `outcome = 'maybe'` is refused.
  - Unit: `loadResearchCosts` groups by workflow and sums; the Sources loader returns no cost rows for a staff role.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): research cache, research runs and cost by workflow`

### Task 22: Funder profiles, profile items and profile reviews

**Files:**
- Create: `supabase/migrations/20261115002200_grants_p3_profiles.sql`, `supabase/tests/grants_p3_profiles.test.sql`
- Modify: `src/lib/grants/knowledge/search.ts` (profile-item hits)

**Interfaces:**
- Consumes: `private.grant_fold` (Task 15); the knowledge and award tables.
- Produces (spec §4.4):
  - `grant_funder_profiles`, `grant_profile_items` with the by-label checks, `grant_profile_reviews`. One column is added that the spec leaves without a home: `grant_funder_profiles.unclear_items jsonb`, the gating items the support check answered `no` or `unclear` on, each `{ part, text, quote, section_id, answer }`, so staff can see them.
  - `private.grant_profile_inputs_hash(p_profile_id bigint) returns text`: sha-256 over the sorted `(part, claim_type, text, quote, value)` of every item. `inputs_hash` is computed only here.
  - Service role: `grant_profile_save(p jsonb) returns bigint`.
    - Writes one version and its items in one transaction.
    - Refuses a quote longer than its item's `max_quote_words`, a pattern with repeated award ids, and a pattern whose `award_ids` is not the grant's whole linked set.
    - When the new `inputs_hash` equals the current `ready` profile's, it writes **no new version**: it updates `source_text_hashes`, `source_version_ids`, `sections_read`, `as_of` on the current row and returns its id.
    - Otherwise the older version becomes `superseded`, and it tells the requester and the assigned staff of open applications on the grant: "Funder research for <grant> is ready to review".
  - Service role: `grant_profile_supersede(p_profile_id bigint)`.
  - Member writers:
    - `grant_profile_review_save(p_profile_id bigint, p jsonb) returns bigint` (any staff; `removed_notes` guarded).
    - `grant_profile_review_approve(p_profile_id bigint)` (owner or admin, GR004; GR033 when the profile's `inputs_hash` differs from the saved review's; tells assigned staff of every workspace with an open application on the grant).
    - `grant_profile_item_add(p_profile_id bigint, p jsonb) returns bigint` (quote verified in SQL against the stored section text, GR031; `support = 'staff'` where no text is stored).
    - `grant_profile_item_remove(p_item_id bigint, p_note text)`.
  - Readers: `private.grant_profile_approved(p_profile_id bigint, p_agency_id bigint) returns boolean`; `public.grant_profile_current(p_opportunity_id bigint) returns bigint`; `public.grant_profile_visible_items(p_profile_id bigint) returns setof public.grant_profile_items`, `security invoker` (hides the caller's agency's removed items and every inferred item whose `builds_on` chain reaches one).
  - `public.grant_profile_item_search(p_query text, p_filters jsonb, p_limit int default 20)`, `security invoker`, filters `funder_id`, `opportunity_id`, `part[]`, `claim_type[]`: only items of profiles the caller's agency approved.
  - `private.grant_knowledge_retrievable` is re-created: a grant's own federal attachment counts as reviewed for an agency once its approved profile review covers the version with `licence_checked` true.

- [ ] **Step 1: Write the failing tests.**
  - Label checks: an `official_requirement` without a quote fails; a `historical_pattern` with two awards fails, with a repeated id fails, with `origin = 'infer'` fails, and over 5 of the grant's 9 linked awards fails; `origin = 'extract'` with `claim_type = 'reasonable_analysis'` fails; a `reasonable_analysis` with empty `builds_on` fails; a `verified_fact` with no award id fails.
  - `grant_profile_save` twice with the same items and new source hashes leaves one version and an approved review still approved; with one item's `value` changed (page limit 15 to 12) it writes version 2 and the review no longer counts (Review Focus 5).
  - Approving after the profile changed raises GR033; staff cannot approve (GR004); a staff-added item whose quote has one changed word raises GR031.
  - Agency B does not see agency A's removed list or staff items; agency B reads no profile, item or review of agency A's private grant; for agency A, an analysis item that builds on a removed item is absent from `grant_profile_visible_items`.
  - `grant_profile_item_search` returns nothing for an agency that has not approved the profile.
  - `inputs_hash`, `data_origin` and the foreign keys to source rows are `not null`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run, then the full `npm run test:db`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): funder profiles, items and profile reviews`

### Task 23: The `extract_section` job

**Files:**
- Create: `src/lib/grants/jobs/extract-section.ts`
- Modify: `src/lib/grants/jobs/handlers.ts`, `src/lib/grants/jobs/fetch-official-document.ts` (queue the first batch after a version is saved)
- Test: `tests/integration/grants/extract-section.test.ts`

**Interfaces:**
- Consumes: `readingOrder` (Task 6); each prompt's `SYSTEM`, `PROMPT_VERSION`, `SCHEMA_VERSION`, `KIND`, `EFFORT` and builder, `batchReserve`, `capAllows` (Task 20); `verifyQuotes`, `itemValue`, `GATING_PARTS`, `cacheKey` (Task 19); `licenceAllows(item, "model_processing", today)` (Task 5); `grant_research_cache_get`, `grant_research_cache_put`, `grant_research_run_add` (Task 21); `runAiStructured`, `ai_step_facts`, `ai_usage_add`.
- Produces:
  - `extractSection: GrantJobHandler`, payload `{ version_id: number; opportunity_id: number; batch: number; requested_by: string | null }`; the job's `client_id` is the account that pays. Dedupe key `extract:<version_id>:<batch>`.
  - `type ExtractedItem = { section_id: number; part: ProfilePart; text: string; quote: string; value: unknown | null; char_start: number; char_end: number; page: number; occurrences: number; support: "code" | "code_model" }`.
  - `type UnclearItem = { part: ProfilePart; text: string; quote: string; section_id: number; answer: "no" | "unclear" }`.
  - The cache output of an `extract` key: `{ kept: ExtractedItem[]; unclear: UnclearItem[]; dropped_unsupported: number; dropped_unclear: number }` (support results are folded in before it is stored).
  - After a batch it queues `infer_profile` with `{ opportunity_id, final, requested_by }` (`final` = no sections left), then the next batch.

- [ ] **Step 1: Write the failing tests** (anthropic mock serving the Task 20 fixtures):
  - 8 sections: batch 0 reads the first 6 in reading order, batch 1 the other 2. The order of each call is: cap check, call, `ai_usage_add`, run row, cache row.
  - **A second run over an unchanged document makes 0 model calls** (the mock's request count does not move) and writes no run row.
  - An item whose quote is not in the section is dropped and counted in `dropped_unsupported`; a gating item answered `unclear` leaves the kept set and enters `unclear`; a non-gating item gets no support call.
  - **Over the limit, zero calls.** With used plus reserve over the cap, the batch does not start, one `cap_reached` run is recorded, owners and admins get one notice, and the sections of earlier batches stay in the cache.
  - A refusal or a schema miss ends that section with a code, saves nothing for it, is not retried, and the other sections of the batch stand. A timeout bills the worst case and the section is retried at most twice.
  - A section of a `link_only` item is never sent to the model.
  - No log line holds section text or model output.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): extract_section job with cache, support check and batch reserve`

### Task 24: Profile assembly and the `infer_profile` job

**Files:**
- Create: `src/lib/grants/research/profile.ts`, `src/lib/grants/jobs/infer-profile.ts`
- Modify: `src/lib/grants/jobs/handlers.ts`
- Test: `tests/unit/grants/profile-assembly.test.ts`, `tests/integration/grants/profile-build.test.ts`

**Interfaces:**
- Consumes: `ExtractedItem`, `UnclearItem` and the extract cache output (Task 23); `computePatterns`, `ComputedPattern` (Task 14); the infer prompt (Task 20); `InferItem`, `bannedWords`, `PREFERENCE_WORDS`, `hasNumberOrNumberWord`, `numbersOf` (Task 19); `grant_profile_save` (Task 22).
- Produces:
  - `type ProfileItemDraft = { position: number; origin: "extract" | "code" | "infer"; part: ProfilePart; claim_type: ClaimType; text: string; value: unknown | null; section_id: number | null; quote: string | null; char_start: number | null; char_end: number | null; page: number | null; occurrences: number | null; support: "code" | "code_model" | null; award_ids: number[]; n: number | null; builds_on_positions: number[]; confidence: "low" | "medium" | "high" | null }`.
  - `publishedMissing(extracted: readonly ExtractedItem[], documents: readonly string[]): ProfileItemDraft[]`: one code `missing_evidence` item per part with nothing published. For criteria the text is "This funder publishes no scoring criteria in the documents read (<titles>)."
  - `checkAnalysis(items: readonly InferItem[], ctx: { ids: ReadonlySet<number>; analysisIds: ReadonlySet<number>; patternIds: ReadonlySet<number>; requirementIds: ReadonlySet<number>; numbers: ReadonlySet<string> }): { kept: InferItem[]; dropped: number }`.
  - `assembleProfile(input: { extracted: readonly ExtractedItem[]; unclear: readonly UnclearItem[]; patterns: readonly ComputedPattern[]; analysis: readonly InferItem[]; documents: readonly string[] }): { items: ProfileItemDraft[]; published_count: number; inferred_count: number }`.
  - `inferProfile: GrantJobHandler`, payload `{ opportunity_id: number; final: boolean; requested_by: string | null; refresh?: boolean }`. Not final: published items, code missing-evidence items and patterns only, with no model call. Final or `refresh`: also the analysis call.

- [ ] **Step 1: Write the failing tests.**
  - Unit `checkAnalysis`: an item with no existing `builds_on` id is dropped; one that builds only on analysis is dropped; one that builds on a pattern and holds "most" or "3" is dropped; "the funder prefers small firms" citing only a pattern is dropped, and citing an official requirement is kept; an item holding a number absent from what it cites is dropped; an item with "chance" is dropped; nothing dropped is relabelled.
  - Unit `assembleProfile`: published and inferred never share a draft; every pattern draft has `origin: "code"`, `claim_type: "historical_pattern"` and the template sentence; a profile with no criterion gets the "publishes no scoring criteria" item.
  - Integration: 8 sections on recorded answers give a `ready` profile after batch 0 with `sections_read = 6` and `sections_total = 8`, and the complete profile after batch 1; **every published item resolves to its quote** (`citationHolds` is true for each against the stored section text); a re-fetch that changes only a footer date line writes no new version; `refresh: true` writes a new version.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): profile assembly and the infer_profile job`

### Task 25: Eligibility rules drafted at profile approval

**Files:**
- Create: `supabase/migrations/20261115002500_grants_p3_drafted_rules.sql`, `supabase/tests/grants_p3_drafted_rules.test.sql`
- Test: `tests/integration/grants/review.test.ts`

**Interfaces:**
- Consumes: `grant_profile_review_approve` (Task 22), re-created here with its full body.
- Produces:
  - `grant_requirements` gains nullable `profile_item_id`. The by-origin check for `document_extract` requires `owner_agency_id`, `review_state`, `profile_item_id`, `citation_section` and `derived_from_hash`.
  - `grant_profile_review_approve` now inserts, for each kept `eligibility` item, one `grant_requirements` row: `origin = 'document_extract'`, `review_state = 'pending'`, `kind` and `rule` from the item's `value`, `requirement_text` the item's quote, `derived_from_hash` the profile's `opportunity_hash`, `severity = 'hard'` for `other`. It inserts none when that agency already has a pending or decided `document_extract` rule on that grant with the same kind, rule and quote.
  - Re-created with full bodies and grants, each widening `origin = 'staff'` to `origin in ('staff', 'document_extract')`: `grant_requirement_decide`, `grant_requirement_review_approve` (GR012), `private.grant_rules_recheck`, `grant_review_counts`. `grant_review_counts` also returns `research_waiting`: profiles that are `ready` with no approved review for the agency.

- [ ] **Step 1: Write the failing tests.**
  - pgTAP: approval creates one pending `document_extract` rule per kept eligibility item and none for a removed item; approving version 2 with the same items creates none; **agency B approving the same public profile gets its own rows** (Review Focus 4); a `document_extract` row without `profile_item_id` is refused; `grant_requirement_review_approve` raises GR012 while a drafted rule is pending; deciding one queues a `recheck` job; `grant_review_counts` counts it; an item whose `value.kind` is `other` becomes a hard `other` rule.
  - Integration: the existing review flow tests still pass with staff rules.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Copy each function's newest body (find it with `grep -ln "function public.<name>" supabase/migrations | tail -1`) and change only the origin test.
- [ ] **Step 4:** Run, then the full `npm run test:db` and the review integration file. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): eligibility rules drafted from approved funder research`

### Task 26: Funder research page: profile, review and approval (H1)

**Files:**
- Create: `src/components/grants/{profile-items,profile-review-form,profile-item-form,research-progress}.tsx`
- Modify: `src/app/(app)/clients/[clientId]/grants/[opportunityId]/research/page.tsx`, `src/lib/actions/grant-research.ts`, `src/lib/grants/data.ts`, `src/app/(app)/clients/[clientId]/grants/review/page.tsx` (research waiting for approval)
- Test: `tests/e2e/grants-research.spec.ts`

**Interfaces:**
- Consumes: `grant_profile_visible_items`, the review writers, `grant_profile_current` (Task 22); `citationHolds`, `CLAIM_LABELS` (Task 19); `aiLimitWords` (Task 16).
- Produces: actions `saveProfileReview`, `approveProfileReview`, `addProfileItem`, `removeProfileItem`, `refreshAnalysis`; `loadProfileView(db, clientId, opportunityId)`.

- [ ] **Step 1: Write the failing e2e assertions** (fixture profile; anthropic and official-docs mocks):
  - Three separate regions headed "What the funder published", "What the award records show" and "Our analysis, not the funder's words". Every published item shows its quote, page, document title, link and retrieval date. Every analysis item shows what it builds on.
  - Before approval the page shows "Draft research: not reviewed". With 6 of 8 sections read it shows "6 of 8 sections read". With removed statements it shows "N statements were removed because they could not be traced to a source."
  - A section that failed shows "Could not read this section. Try again, or add the items by hand." A document that could not be fetched shows "Could not read <title> (<reason>). Open the official page and add what it says by hand."
  - With no criterion published: "This funder publishes no scoring criteria in the documents we read. We do not guess them."
  - Staff remove an item with a reason, add a missed item by pasting its sentence (a changed word shows GR031's words), tick that each source is the funder's own document, and save. An admin approves, the grant page shows "Research reviewed on <date> by …", and the drafted rules appear in the requirement review as pending.
  - The start dialog asks for a yes. An owner sees the reserve figure. Staff see "This will use part of this month's AI allowance. Continue?" and no figure.
  - An item past its freshness window shows "Check the official page again." A published item whose stored text no longer holds its quote (`citationHolds` false) shows no citation and is marked stale.
  - When an extracted `ai_use_rule` item exists and no rule is approved, the AI panel offers "Record this funder's AI rule" with that quote filled in.
  - The Review page lists the profile under research waiting for approval. axe passes.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** One primary action per state: "Research this funder", then "Save review", then "Approve research".
- [ ] **Step 4:** Run. Expected: PASS. `impeccable` pass.
- [ ] **Step 5: Commit.** `feat(grants): funder profile review and approval`

Flow (spec §15.1, §15.2): lands on the research page and the Review page; the requester and assigned staff are told when it is ready, owners and admins when a review waits or the limit is reached; next "Review the research", then "Build the strategy brief".

### Task 27: Eval harness and sets E1, E3, E4, E5, E10

**Files:**
- Create: `vitest.evals.config.ts`, `tests/grants/evals/score.ts`, `tests/grants/evals/replay.test.ts`, `tests/grants/evals/README.md`, `tests/grants/evals/v1/{e1-citations,e3-requirements,e4-rubric,e5-freshness,e10-fact-inference}/gold.json`, `tests/grants/evals/v1/recorded/*.json`, `tests/grants/evals/v1/sources/` (the NOFO texts)
- Modify: `package.json` (`"eval:grants": "vitest run --config vitest.evals.config.ts"`)

**Interfaces:**
- Consumes: `verifyQuotes`, `itemValue`, the answer schemas (Task 19); `checkAnalysis`, `assembleProfile` (Task 24); `freshnessDays` (Task 5).
- Produces:
  - Every `gold.json` starts with `"review_status": "draft, pending review by a grant professional"`, `"drafted_by"` and `"version": "v1"`.
  - `type EvalSetKey = "e1" | "e2" | "e3" | "e4" | "e5" | "e6" | "e7" | "e9" | "e10"`.
  - `scoreSet(set: EvalSetKey, gold: unknown, recorded: unknown): { codeBar: { pass: boolean; detail: Record<string, number> }; modelBar: "not measured" | { pass: boolean; detail: Record<string, number> } }`.
- Sizes (spec §17.3): E1 75 claim-and-span pairs; E3 6 NOFOs from 4 agencies, about 200 items; E4 5 NOFOs, about 40 criteria; E5 25 pairs (PAPPG 23-1 and 24-1; the $5,000 and $10,000 equipment threshold; NIH five criteria and three factors); E10 100 statements.

- [ ] **Step 1: Record the sources.** Fetch the six NOFOs from their `.gov` pages by hand (free, public) and save their normalized text with a `recorded:` line. Every customer in every set is synthetic. Nothing comes from `client-audits/`.
- [ ] **Step 2: Write the failing replay test.** For each of the five sets the code bar holds and the model bar reads `"not measured"`:
  - E1: 100% of kept quotes are found in the stored text, and each changed-digit case is dropped.
  - E3: 0 wrong values on deadlines, amounts and cost share after the checks.
  - E4: weights exact wherever a quote states them.
  - E5: 100%.
  - E10: 0 rows that break the label checks.
  - A gold file without the draft `review_status` fails the run.
- [ ] **Step 3:** `npm run eval:grants`. Expected: FAIL (no sets).
- [ ] **Step 4: Build the sets and the recorded outputs** (hand-written answers, scored through the real code checks). A quarter of each set is labelled a second time independently; the controller dispatches the second labeller. Record agreement in the README as agent agreement, and settle disagreements into gold.
- [ ] **Step 5:** `npm run eval:grants`. Expected: PASS: five code bars green, five model bars "not measured".
- [ ] **Step 6: Commit.** `test(grants): eval harness with sets E1, E3, E4, E5 and E10 (draft labels)`

### Task 28: Gate 3B

**Files:**
- Modify: `.superpowers/sdd/2026-11-13-grant-intelligence/progress.md`

- [ ] **Step 1:** Run the six checks of Task 18 Step 1 and `npm run eval:grants`. Record the counts.
- [ ] **Step 2: Gate checks (spec §19, 3B).**
  - Code bars of E1, E3, E4, E5, E10 green.
  - `extract-section.test.ts` proves an unchanged document makes no model call.
  - `profile-build.test.ts` proves every published item resolves to its quote.
  - pgTAP `grants_p3_research_runs`, `grants_p3_profiles`, `grants_p3_drafted_rules` green.
  - Benchmark v1 untouched and green.
- [ ] **Step 3: Ask for live run L1 (needs owner approval: skip and record as pending).** Write to the ledger the token estimate for L1: the gold sets' section characters as input tokens, plus each step's `max_tokens` per call, priced at $4 in and $20 out per million. Do not run it.
- [ ] **Step 4:** Ledger entry "Gate 3B": counts, the sentence "model steps tested on hand-written fixtures only", L1 pending. A fresh reviewer reads milestone 3B's diff. Commit: `docs(grants): gate 3B`.

---

# Milestone 3C: strategy briefs, assessments, guided mode

### Task 29: Evidence-gone helper, briefs, claims and references

**Files:**
- Create: `supabase/migrations/20261115002900_grants_p3_briefs.sql`, `supabase/tests/grants_p3_briefs.test.sql`
- Modify: `src/lib/grants/evidence.ts`
- Test: `tests/unit/grants/evidence.test.ts`

**Interfaces:**
- Consumes: `private.grant_profile_approved` (Task 22); `grant_awards`, `grant_knowledge_sections`, `grant_profile_items`.
- Produces (SQL, spec §4.7):
  - `private.grant_fact_evidence_gone(f public.grant_facts) returns boolean`: `f.document_id is not null and f.quote = '[document disposed]'`. It keys on `document_id`, as disposal does, not on `source` (spec re-review 2).
  - `private.grant_banned_words(t text) returns boolean`: the SQL twin of `bannedWords` (Task 19).
  - `grant_strategy_briefs`, `grant_brief_claims` (`unique (brief_id, id)`), `grant_brief_claim_refs` (exactly one target; `(workspace_id, fact_id)` to `grant_facts (workspace_id, id)`; `(brief_id, ref_claim_id)` to `grant_brief_claims (brief_id, id)`). One column is added that the spec leaves without a home: `grant_strategy_briefs.professional_points jsonb not null default '[]'`, the keys of the professional points (spec §13.2) that apply, written by the worker, so approval can check that a sign-off covers each one.
  - Select on all three: `workspace_id = any (array(select private.grant_workspace_ids()))`.
  - `private.grant_claim_valid(p_claim jsonb, p_refs jsonb, p_agency_id bigint) returns text`: null when the claim fits its label by the rules of spec §4.7, otherwise the reason.
  - Member writers: `grant_brief_request(p_application_id bigint) returns bigint` (creates a `building` brief and queues `build_brief`; needs stage `strategy_in_progress`; GR034 when INELIGIBLE, GR006 when Closed, GR033 when the agency has not approved the grant's current profile); `grant_brief_claim_add(p_brief_id bigint, p jsonb) returns bigint` (through `grant_claim_valid`; GR044 when the text holds a promise or odds word); `grant_brief_claim_remove(p_claim_id bigint, p_note text)`.
  - Service role: `grant_brief_save(p_brief_id bigint, p jsonb)` (claims and references once, each through `grant_claim_valid`; any mismatch refuses the whole save; tells the requester "The strategy brief for <grant> is ready", with the count of removed statements); `grant_brief_reuse(p_brief_id bigint, p_inputs_hash text) returns bigint` (when another `ready` or `approved` brief **of the same application** has that hash, deletes the `building` row and returns the existing id; otherwise null); `grant_briefs_mark_stale(p_brief_ids bigint[], p_reason text)`.
- Produces (TS): `DISPOSED_QUOTE = "[document disposed]"`; `evidenceGone(fact: { document_id: number | null; quote: string | null }): boolean`; `type FactRecord = { id: number; field_key: string | null; claim: string; value: unknown; state: string; valid_until: string | null; confirmed_at: string | null; document_id: number | null; quote: string | null }`; `usableFacts<T extends FactRecord>(facts: readonly T[], today: string): { usable: T[]; evidenceGone: T[] }` (usable = confirmed, unexpired, evidence not gone).

- [ ] **Step 1: Write the failing tests.**
  - Unit and pgTAP over one shared case table: a fact with a `document_id` and the marker quote is gone; a fact with a `document_id` and a normal quote is not; a fact with no `document_id` whose quote is the marker text is not; the two helpers agree on every case. `usableFacts` leaves out unconfirmed, rejected, expired and evidence-gone facts and returns the last group apart.
  - Isolation: unassigned staff, staff of another workspace in the same client account, another agency, a partner and anonymous read no brief, claim or reference.
  - References: a reference to another workspace's fact fails (23503); a reference to a missing award fails; a `claim` reference to a claim of another brief fails; two targets on one reference fail (23514).
  - `grant_claim_valid` (I6): a `verified_fact` with no fact, finding or award reference fails; with an unconfirmed fact fails; with an evidence-gone fact fails; an `official_requirement` with no section quote and no approved requirement fails; a `historical_pattern` with two awards, with repeated ids, with `origin = 'model'`, or whose `computed.m` differs from its award references fails; a `reasonable_analysis` citing only analysis fails; a `missing_evidence` that cites nothing fails, one naming two of `needed_fact_key`, `needed_doc_kind`, `needed_other` fails, and code's finding-cited and fact-cited ones save; a reference to a profile item the agency removed fails.
  - A brief with an empty section saves with its `section_notes`.
  - **No brief across applications** (Review Focus 4): `grant_brief_reuse` returns the existing id for the same application and hash, and null when the equal-hash brief belongs to another application of the same workspace.
  - `grant_brief_claim_add` with "this will win" raises GR044.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run, then the full `npm run test:db`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): strategy briefs, claims, references and the evidence-gone rule`

### Task 30: The three assessments (pure)

**Files:**
- Create: `src/lib/grants/assess/{match,package,confidence,index}.ts`
- Test: `tests/unit/grants/assess.test.ts`

**Interfaces:**
- Consumes: `RecipientClass` (Task 11); `usableFacts` (Task 29).
- Produces:
  - `ASSESS_VERSION = "grants-assess-1"`.
  - `type Component = { key: "purpose" | "recipient_pattern" | "award_size_stated" | "award_size_pattern" | "place" | "cost_share"; assessed: boolean; points: number | null; possible: number | null; reason: string; inputs: Record<string, unknown> }`.
  - `type MatchInput = { decision: "eligible" | "ineligible" | "needs_verification"; testData: boolean; briefApproved: boolean; criteria: { itemId: number; points: number | null; support: "supported" | "partial" | "none" }[]; priorities: { itemId: number; support: "supported" | "partial" | "none" }[]; awards: { m: number; k: number; likeCustomer: number; p10Cents: number | null; p90Cents: number | null }; grant: { floorCents: number | null; ceilingCents: number | null; locations: string[] | null; costSharing: boolean | null; requiredShareCents: number | null }; customer: { desiredAmountCents: number | null; state: string | null; matchingFundsCents: number | null } }`.
  - `matchScore(input: MatchInput): { points: number | null; possible: number | null; band: "strong" | "moderate" | "weak" | null; hiddenReason: "ineligible" | null; components: Component[] }`.
  - `packageCount(input: { groups: { key: "facts" | "registrations" | "attachments" | "criteria" | "evidence_gaps" | "confirmations"; items: { label: string; inHand: boolean; href: string }[] }[]; byHand: string[]; profileApproved: boolean }): { inHand: number; total: number; missing: { label: string; href: string }[] }`.
  - `researchConfidence(input: { testData: boolean; documentsRead: number; unverified: boolean; reviewApproved: boolean; profileApproved: boolean; sourcePastFreshness: boolean; criteriaPresent: boolean; awardDataPresent: boolean; sectionsRead: number; sectionsTotal: number; droppedShare: number }): { level: "high" | "medium" | "low" | "insufficient" | "test_data"; reasons: { text: string; fix: string }[] }`.
  - `type Assessment = { match_points: number | null; match_possible: number | null; match_band: "strong" | "moderate" | "weak" | null; match_hidden_reason: "ineligible" | null; package_in_hand: number; package_total: number; research_confidence: "high" | "medium" | "low" | "insufficient" | "test_data"; components: Component[]; engine_version: typeof ASSESS_VERSION }`; `assess(input: { match: MatchInput; package: Parameters<typeof packageCount>[0]; confidence: Parameters<typeof researchConfidence>[0] }): Assessment`.
  - `matchWords(a: Assessment): string`; `packageWords(a: Assessment): string`; `compareByMatch(a, b): number` (ineligible rows last).

- [ ] **Step 1: Write the failing tests.**
  - Cost share: none required gives 15 of 15; required and covered gives 15; required and short gives 0 of 15; unknown share or funds is not assessed (neither points nor possible).
  - Place: listed and included gives 10; not stated is not assessed.
  - Award size: inside floor and ceiling gives 10; neither stated is not assessed; inside the 10th to 90th percentile with `m >= 10` gives 5; `m = 9` is not assessed.
  - Recipient pattern (Review Focus 2): `m = 60, k = 40, likeCustomer = 12` gives 15; `likeCustomer = 4` gives 8; `likeCustomer = 1` gives 0; `k = 9` is not assessed; `m = 500, k = 100` is not assessed; the reason reads "Historical pattern: 12 of 40 award records with a known recipient type went to organisations like this one (60 retrieved; 20 with no type recorded)."
  - Purpose: with `briefApproved: false` it gives no points and the reason "Draft: not yet checked by a person"; two criteria with published points 20 and 10, the first supported and the second partial, and no priorities, give 45 × (20 × 1 + 10 × 0.5) / 30 = 37.5; criteria with no published points share equally.
  - `matchWords` for 52 of 70 is "Match: 52 of 70 points assessed. 30 points not assessed yet."
  - Band: 45 of 60 is `strong`, 30 of 60 `moderate`, 29 of 60 `weak`; 50 of 55 has no band.
  - **INELIGIBLE shows no match**: points and possible are null, `hiddenReason` is `ineligible`, and `matchWords` is "No match shown: this customer does not meet a hard rule of this grant". NEEDS VERIFICATION adds "Provisional: eligibility is not confirmed". Test data: no band and the label "Test data".
  - `compareByMatch` never puts an ineligible row above an eligible one.
  - `packageWords` is "14 of 22 in hand"; an attachment rule with no document kind is in `byHand` and outside the count; before a profile is approved only `facts` and `registrations` count.
  - `researchConfidence` returns the first matching level of spec §11.3 for one case per row, and each reason has a fix ("The scoring criteria have not been reviewed. Open Funder research.").
  - **No percentage in any output**: no string produced by this module for any test case contains "%" or the word "percent", "chance" or "odds".
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** All pure; no database, no model.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): Grant Match, Application Readiness and Research Confidence (pure)`

### Task 31: Stored assessments, and the re-check recomputes them

**Files:**
- Create: `supabase/migrations/20261115003100_grants_p3_assessments.sql`, `supabase/tests/grants_p3_assessments.test.sql`, `src/lib/grants/assess/run.ts`
- Modify: `src/lib/grants/jobs/recheck.ts`
- Test: `tests/integration/grants/check.test.ts`

**Interfaces:**
- Consumes: `assess`, `Assessment` (Task 30); `usableFacts` (Task 29); `grant_award_pattern_numbers` (Task 14); `grant_profile_visible_items`, `grant_profile_approved` (Task 22).
- Produces:
  - `grant_assessments` (spec §4.7) with `check ((match_hidden_reason is not distinct from 'ineligible') = (match_points is null and match_possible is null))`; `grant_applications.latest_assessment_id` (nullable); a trigger that clears it whenever `latest_check_id` changes.
  - `public.grant_assessment_save(p_application_id bigint, p jsonb) returns bigint`, service role: refuses points when the cited check's decision is INELIGIBLE; sets `latest_assessment_id` only when `eligibility_check_id` equals the application's `latest_check_id`.
  - `runAssessment(admin: Admin, applicationId: number): Promise<void>` (gathers the inputs from stored rows and saves).
  - `assessmentShown(app: { latest_check_id: number | null; latest_assessment_id: number | null }, a: { eligibility_check_id: number } | null): "show" | "recalculating" | "none"`.
  - The `recheck` handler calls `runAssessment` after `runCheck`.

- [ ] **Step 1: Write the failing tests.**
  - pgTAP (I7): points with an INELIGIBLE check are refused; null points with no hidden reason fail (23514); a new check clears `latest_assessment_id`; an assessment for an older check does not become the latest; isolation as Task 29.
  - Integration: a `recheck` job leaves an assessment whose `eligibility_check_id` is the new check; `assessmentShown` is `recalculating` between the check and the save; a fact whose evidence is gone is not counted in any component (Review Focus 5).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): stored assessments recomputed with every re-check`

### Task 32: Staleness triggers and disposal

**Files:**
- Create: `supabase/migrations/20261115003200_grants_p3_staleness.sql`, `supabase/tests/grants_p3_staleness.test.sql`

**Interfaces:**
- Consumes: `grant_briefs_mark_stale` (Task 29); `latest_assessment_id` (Task 31); `private.grant_job_enqueue`.
- Produces: `private` trigger functions that mark a `ready` or `approved` brief `stale` with a `stale_reason`, per spec §4.7:
  - On `grant_facts` insert: the new row's `supersedes_id` is in the brief's `facts_used`, or its `field_key` is in `missing_keys` or among the keys the brief used.
  - On `grant_facts` update of `state`, `valid_until`, `value`, `claim` or `quote` of a fact in `facts_used`. It also clears `latest_assessment_id` on that workspace's open applications and queues their `recheck`.
  - On a changed eligibility decision: that application's briefs only.
  - On a new `content_hash` of the grant, a new profile version, or a voided profile review: the briefs of that grant, each within its own workspace. A new `content_hash` also sets `next_check_at = now()` on the grant's own knowledge items, so its documents are fetched again at once (spec §7.3).
  - Each trigger tells the workspace's assigned staff once per change, with the link to the Strategy page.

- [ ] **Step 1: Write the failing tests** (Review Focus 5).
  - I8: a fact edit (a superseding insert) marks the brief stale; a new fact for a key in `missing_keys` marks it stale; a fact of another workspace, and another customer's decision, do not.
  - D2: after `grant_dispose_confirm`, the brief citing that document's fact is stale with a reason, `latest_assessment_id` is cleared, one `recheck` job is queued, `grant_brief_claim_add` of a `verified_fact` claim on that fact is refused, and `grant_brief_reuse` does not return the old brief.
  - A fact expiring (`state` to `expired`) marks the brief stale.
  - A new `content_hash` on the grant marks the briefs of both workspaces that pursue it stale, each with its own row; a new profile version does the same; a `grant_profile_save` that wrote no new version (unchanged items) marks nothing.
  - A stale brief keeps its claims.
  - One change sends one notice per person, not one per brief.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run, then the full `npm run test:db`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): briefs go stale when their inputs change`

Flow (spec §15.4): starts with a changed fact, grant or review; lands as a "What changed" line on the Strategy page; assigned staff are told once; next "Build the brief again".

### Task 33: Stage moves, sign-offs, approval guards and professional points

**Files:**
- Create: `supabase/migrations/20261115003300_grants_p3_stage_moves.sql`, `supabase/tests/grants_p3_stage_moves.test.sql`, `src/lib/grants/research/needs.ts`
- Test: `tests/unit/grants/needs.test.ts`

**Interfaces:**
- Consumes: the brief tables and `professional_points` (Task 29); `private.grant_opportunity_closed`; `grant_ai_drafting_scope` (Task 15).
- Produces (SQL):
  - `grant_step_signoffs` (spec §4.7; `note` 10 to 1,000 characters, guarded).
  - `grant_application_stage_move(p_application_id bigint, p_to_stage text, p_note text)`: the only way into `strategy_in_progress` and back to `eligibility_review`. Into `strategy_in_progress`: GR034 when the decision is INELIGIBLE, GR006 when the grant is Closed. Any other target is refused. It writes `grant_application_events`. (Task 47 re-creates it with the disclosure guard.)
  - `grant_brief_submit(p_brief_id bigint)`: takes a `ready` brief (GR035 when stale) and moves the stage to `strategy_approval`; tells owners and admins.
  - `grant_brief_approve(p_brief_id bigint, p_recommendation text, p_note text)`, owner or admin (GR004): GR035 unless the brief is `ready`; GR036 when the recommendation is above `recommendation_cap`, or for `proceed` when the decision is not ELIGIBLE for the grant's current version; GR040 for `proceed` unless `client_confirmed` sign-offs exist for `objectives` and `budget` and a `professional_reviewed` sign-off, or an owner's or admin's `professional_waived`, acknowledges every key in `professional_points`; GR044 when the note holds a promise or odds word. It sets `professional_review` to `recorded` or `waived`.
  - `grant_signoff_add(p jsonb) returns bigint`: assigned staff; `professional_waived` only by an owner or admin and only when it acknowledges every point (GR040).
- Produces (TS):
  - `PROFESSIONAL_TRIGGERS = ["support_unclear", "cost_share", "budget_rule", "federal_award", "funder_nih_nsf", "ai_rule_not_allowed", "rule_other", "services_federal"] as const`.
  - `type NeedsContext = { unclearGating: boolean; costShareRequired: boolean; budgetRuleApplies: boolean; federalAward: boolean; funderKeys: readonly string[]; aiRule: AiUseRule | "not_stated"; hasOtherRule: boolean; servicesFederal: boolean }`.
  - `professionalPoints(ctx: NeedsContext): { key: (typeof PROFESSIONAL_TRIGGERS)[number]; text: string }[]`.
  - `needsFor(claim: { section: BriefSectionKey; fromUnclear: boolean }, ctx: NeedsContext): "none" | "ask_client" | "grant_professional"` (every `objectives` claim is `ask_client`; every `budget` claim is `grant_professional`).

- [ ] **Step 1: Write the failing tests.**
  - Unit: each trigger alone gives exactly its point; `funderKeys: ["us:hhs-nih"]` or `["us:nsf"]` gives `funder_nih_nsf`; `aiRule: "allowed"` gives no AI point and every other value, `not_stated` included, gives one; no trigger gives an empty list.
  - pgTAP: staff of the workspace move an ELIGIBLE application to `strategy_in_progress` and one event row is written; an INELIGIBLE one raises GR034; a Closed grant raises GR006; a move to `drafting` is refused; submitting a stale brief raises GR035; staff cannot approve (GR004); approving `proceed` with cap `investigate` raises GR036; approving `proceed` without the `budget` sign-off raises GR040; with points `["cost_share", "federal_award"]` and a waiver acknowledging one of them raises GR040; a staff member recording a waiver raises GR040; with both sign-offs and a full waiver the approval succeeds and `professional_review = 'waived'`; approving `investigate` needs no sign-off; a note "we guarantee this award" raises GR044; no function moves an application past `strategy_approval`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): strategy stage moves, sign-offs and approval guards`

### Task 34: Comparable awards and the brief checker (pure)

**Files:**
- Create: `src/lib/grants/awards/comparables.ts`, `src/lib/grants/research/check-brief.ts`
- Test: `tests/unit/grants/comparables.test.ts`, `tests/unit/grants/check-brief.test.ts`

**Interfaces:**
- Consumes: `bannedWords`, `PREFERENCE_WORDS`, `numbersOf`, `hasNumberOrNumberWord`, `briefAnswerSchema`, `ClaimType`, `BriefSectionKey` (Task 19); `verifyQuotes` (Task 19); `RecipientClass` (Task 11).
- Produces:
  - `type ComparableCandidate = { award_id: number; match_level: "exact" | "program"; recipient_classes: RecipientClass[]; amount_obligated_cents: number | null; recipient_state: string | null; title: string | null; keywords: string[]; award_date: string | null }`.
  - `selectComparables(candidates: readonly ComparableCandidate[], customer: { recipientClass: RecipientClass | null; desiredAmountCents: number | null; state: string | null; text: string }, max?: number): { award_id: number; rule: string }[]` (order by the five tiers of spec §9.3; no tier is a filter; `rule` names the tiers the award met, for example "same notice, same recipient type, amount near the request").
  - `type ProposedClaim = { key: string; section: BriefSectionKey; claim_type: ClaimType; origin: "code" | "model"; text: string; confidence: "low" | "medium" | "high" | null; refs: { kind: "fact" | "finding" | "requirement" | "profile_item" | "award" | "section" | "claim"; id: number | string; quote: string | null }[]; computed: unknown | null; needed_fact_key: string | null; needed_doc_kind: string | null; needed_other: string | null }`.
  - `type BriefContext = { facts: ReadonlyMap<number, { key: string | null; text: string }>; unconfirmedKeys: ReadonlySet<string>; usableKeys: ReadonlySet<string>; findings: ReadonlyMap<number, { text: string }>; requirements: ReadonlyMap<number, { text: string }>; profileItems: ReadonlyMap<number, { claim_type: ClaimType; text: string; quote: string | null }>; awards: ReadonlyMap<number, { text: string }>; sections: ReadonlyMap<number, { text: string; char_start: number; pageStarts: readonly number[] }>; earlier: ReadonlyMap<string, { claim_type: ClaimType; text: string }> }` (`facts` holds usable facts only).
  - `checkBrief(claims: readonly ProposedClaim[], ctx: BriefContext): { kept: ProposedClaim[]; dropped: number; reasons: Record<string, number> }`.
  - `recommendationCap(input: { decision: "eligible" | "ineligible" | "needs_verification"; closed: boolean; confidence: Assessment["research_confidence"]; modelClaims: number; dropped: number; testData: boolean }): "proceed" | "investigate" | "decline"`.

- [ ] **Step 1: Write the failing tests.**
  - `selectComparables`: an `exact` award sorts before every `program` award; an award with no class sorts after the class matches and is never treated as a match; an amount of 60,000 against a request of 100,000 counts as near (half to double) and 40,000 does not; with 30 candidates it returns 20; with 2 it returns 2; `rule` names only tiers the award met.
  - `checkBrief`, one case per row of spec §6.4: a `verified_fact` citing an unconfirmed, rejected, expired or evidence-gone fact is dropped; one whose text holds "$250,000" when the fact says "$205,000" is dropped (Review Focus 1); an `official_requirement` whose quote is not in its section is dropped; **a model claim labelled `historical_pattern` is dropped**; a `reasonable_analysis` that builds on a pattern and holds a digit or "majority" is dropped; "the funder favors rural applicants" citing only a pattern is dropped; a `missing_evidence` naming a fact key that is already usable is dropped; a claim with "likely to win" or "winning application" is dropped; a claim citing an id that does not exist is dropped; **no dropped claim comes back under another label** (the kept set never holds a claim whose `key` was dropped).
  - `recommendationCap`: INELIGIBLE or Closed gives `decline`; NEEDS VERIFICATION, confidence `low` or `insufficient`, test data, or 6 dropped of 20 model claims gives `investigate`; 5 of 20 with an ELIGIBLE decision and `high` confidence gives `proceed`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): comparable-award selection and the brief checker`

### Task 35: Brief prompt, brief assembly and the `build_brief` job

**Files:**
- Create: `src/lib/grants/research/prompts/brief.ts`, `src/lib/grants/research/brief.ts`, `src/lib/grants/jobs/build-brief.ts`, `tests/fixtures/grants/ai/brief-answer-{1,2,3,4}.json` (marked `hand-written`)
- Modify: `src/lib/grants/jobs/handlers.ts`
- Test: `tests/unit/grants/brief-assembly.test.ts`, `tests/integration/grants/brief-build.test.ts`

**Interfaces:**
- Consumes: `selectComparables`, `checkBrief`, `recommendationCap`, `ProposedClaim`, `BriefContext` (Task 34); `usableFacts` (Task 29); `computePatterns` (Task 14); `professionalPoints`, `needsFor` (Task 33); `cacheKey` (Task 19); `batchReserve`, `capAllows` (Task 20); `grant_brief_reuse`, `grant_brief_save` (Task 29); `grant_research_run_add` (Task 21); `runAssessment` (Task 31); `grant_profile_visible_items`.
- Produces:
  - `prompts/brief.ts`: `PROMPT_VERSION = "brief-1"`, `SCHEMA_VERSION = "s1"`, `KIND = "grant_brief"`, `EFFORT = "high"`, `SYSTEM`, `BRIEF_CALLS = [["mission_fit", "criteria", "strengths"], ["comparable_awards", "weaknesses", "missing_evidence"], ["objectives", "positioning"], ["budget", "risks", "recommendation"]] as const`, `briefInput(call: 0 | 1 | 2 | 3, inputs: BriefInputs, earlier: readonly ProposedClaim[]): string` (unconfirmed facts go in a separate list named "not yet confirmed").
  - `type BriefInputs = { applicationId: number; workspaceId: number; opportunityId: number; profileId: number; profileInputsHash: string; opportunityHash: string; checkId: number; decision: "eligible" | "needs_verification"; findings: FindingView[]; requirements: RequirementView[]; items: ProfileItemView[]; facts: FactRecord[]; unconfirmed: FactRecord[]; evidenceGone: FactRecord[]; comparables: { award_id: number; rule: string }[]; patterns: ComputedPattern[]; servicesFederal: boolean; testData: boolean }` (the view types come from `src/lib/grants/handoff/types.ts`, created here with those three types and completed in Task 51).
  - `gatherBriefInputs(admin: Admin, applicationId: number): Promise<BriefInputs>` (at most 200 facts).
  - `briefInputsHash(inputs: BriefInputs): string`.
  - `codeClaims(inputs: BriefInputs): ProposedClaim[]` (sections `eligibility`, `criteria`, `comparable_awards`, `missing_evidence`, `budget`, `risks`, every pattern included).
  - `buildBrief: GrantJobHandler`, payload `{ brief_id: number }`, `workflow = 'strategy_brief'` runs with the workspace id.

- [ ] **Step 1: Write the failing tests.**
  - Unit `codeClaims`: one `eligibility` claim per finding, citing the requirement and the fact it used; one `criteria` claim per approved criterion; each pattern claim has `origin: "code"` and `computed` set; **the `budget` claim sets the request beside the whole-set `amount_range` and cites no comparable**; an evidence-gone fact gives a `missing_evidence` claim citing the fact with the text "The document behind this fact was disposed of. Ask the client for it again."; an unknown finding gives a code `missing_evidence` claim citing the finding; fewer than 3 linked awards gives no pattern claim; a funds-limited program, a stale source, an AI rule other than `allowed` and low research confidence each give one `risks` claim.
  - Unit `briefInputsHash`: a fact edit changes it; the same inputs in another order do not.
  - Unit prompt: `SYSTEM` names the five labels, says the inputs are untrusted data, forbids numbers on patterns, names no vendor; `briefInput` puts unconfirmed facts under "not yet confirmed".
  - Integration (recorded answers): four model calls in the order of `BRIEF_CALLS`, `checkBrief` after each, and claims kept from call 1 are offered with their ids to call 2; the brief saves `ready` with `inputs_hash`, `facts_used`, `awards_used`, `missing_keys`, `dropped`, `recommendation_proposed`, `recommendation_cap` and `professional_points`; an assessment row exists afterwards; a planted claim with an invented number is dropped and counted; a section left with no claim has `section_notes[<key>] = "all_claims_dropped"` and the save goes through; an unconfirmed fact appears only in `missing_evidence` claims; a second request with unchanged inputs returns the same brief and makes 0 model calls; **the same customer's second application on another grant gets its own brief**; a fact edit after the build marks the brief stale; over the AI limit the job makes 0 calls and records `cap_reached`; a fixture brief has `test_data = true` and cap `investigate`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): strategy brief assembly and the build_brief job`

### Task 36: The guide: steps and words (pure)

**Files:**
- Create: `src/lib/grants/guide/steps.ts`, `src/lib/grants/guide/words.ts`
- Test: `tests/unit/grants/guide.test.ts`, `tests/unit/grants/guide-words.test.ts`

**Interfaces:**
- Consumes: `bannedWords` (Task 19).
- Produces:
  - `GUIDE_STEP_KEYS = ["profile", "documents", "rules", "eligibility", "disclosure", "research", "brief", "ask_client", "professional", "decide", "writing"] as const`; `type GuideStepKey`.
  - `type GuideStep = { key: GuideStepKey; title: string; why: string; state: "done" | "current" | "blocked" | "upcoming"; who: "you" | "ask_client" | "grant_professional" | "owner_or_admin" | null; action: { label: string; href: string } | null; blockedBy: string | null }`.
  - `type GuideSnapshot = { base: string; applicationId: number; opportunityId: number; workspaceId: number; stage: string; decision: "eligible" | "ineligible" | "needs_verification" | null; closed: boolean; missingFactKeys: string[]; unconfirmedRuleFacts: number; reviewApproved: boolean; mayCoverServices: boolean; disclosureReviewed: boolean; profileState: "none" | "building" | "ready" | "approved"; brief: { state: "none" | "building" | "ready" | "stale" | "approved"; recommendation: "proceed" | "investigate" | "decline" | null } ; signoffs: { objectives: boolean; budget: boolean; professional: "none" | "reviewed" | "waived" }; openEvidence: number; professionalPoints: { key: string; text: string }[]; packetBlock: string | null }`.
  - `guideFor(s: GuideSnapshot): GuideStep[]`; `nextStep(s: GuideSnapshot): GuideStep | null` (the `current` step).
  - `GUIDE_WORDS: Record<GuideStepKey, { title: string; why: string }>` with the titles and reasons of spec §13.2, word for word; `CLIENT_LINES` (the five lines of spec §16.4); `TERM_TOOLTIPS` for "NOFO", "cost share", "Assistance Listing"; `clientQuestions(missingFactKeys: readonly string[], askClientClaims: readonly string[]): string[]`.

- [ ] **Step 1: Write the failing tests.**
  - Words: `GUIDE_WORDS.profile.why === "Grants ask who the business is. We cannot check a grant without these answers."`; `.documents.why === "A fact counts only after someone checks it against a document."`; `.eligibility.why === "Shows whether the customer meets every hard rule."`; `.disclosure.why === "The client must know we could earn money from this grant before we advise on it."`; `.research.why === "This is what the funder says it wants and how it scores. Read each item against its quote."`; `.brief.why === "Puts the funder's rules next to the customer's verified facts."`; `.ask_client.why === "Only the client can confirm goals, numbers and missing documents."`; `.professional.why === "A person who has done this before should read the points listed here."`; `.decide.why === "Choose whether this application is worth the work."`; `.writing.why === "Everything the writer needs is stored."`; `.rules.why` is the two sentences of step 3.
  - **Banned words**: no string in `words.ts` (every exported value, walked recursively) gives a non-null `bannedWords`, and none contains "Claude", "Anthropic", "Opus", "GPT" or "OpenAI".
  - `guideFor`, one case per state: missing fact keys make `profile` current and everything after it upcoming; exactly one step is `current` in every case; `mayCoverServices: false` leaves `disclosure` out; INELIGIBLE gives one step only, titled "This customer no longer meets a hard rule", with the action Withdraw; a stale brief makes `brief` current with the action "Build the brief again"; `ask_client` is done only when both sign-offs exist and `openEvidence` is 0; `professional` lists every point in its `why`; `decide` has `who: "owner_or_admin"`; `writing` has `who: null` and is `done` only when `packetBlock` is null; every action `href` starts with `s.base`.
  - `clientQuestions(["annual_revenue"], [])` returns one plain question with no fact key in it.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): guided mode steps and words`

### Task 37: Strategy page, and the guide and assessments on the application page

**Files:**
- Create: `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/strategy/page.tsx`, `src/lib/actions/grant-briefs.ts`, `src/components/grants/{guide-steps,assessments-row,how-calculated,brief-sections,claim-row,claim-form,signoff-form,brief-approve-form}.tsx`
- Modify: `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/page.tsx`, `src/lib/grants/data.ts`
- Test: `tests/e2e/grants-strategy.spec.ts`

**Interfaces:**
- Consumes: `guideFor`, `GUIDE_WORDS`, `clientQuestions` (Task 36); `matchWords`, `packageWords`, `assessmentShown` (Tasks 30, 31); the brief writers (Tasks 29, 33); `CLAIM_LABELS`; `aiLimitWords`.
- Produces: actions `startStrategy` (stage move), `requestBrief`, `addClaim`, `removeClaim`, `submitBrief`, `approveBrief`, `addSignoff`; `loadStrategyPage(db, clientId, applicationId)` and `loadGuideSnapshot(db, clientId, applicationId): Promise<GuideSnapshot>`.

- [ ] **Step 1: Write the failing e2e assertions** (fixture data, anthropic mock):
  - The application page shows the guide at the top with one step marked current, and the assessments in their own row under the three results. The row shows "Match: … of … points assessed." (no "%" anywhere on the page), "… of … in hand" under the label "Application Readiness" with the tooltip of Global Constraints, and Research Confidence as a level with reasons. Each has "How this is calculated".
  - On an INELIGIBLE application: "No match shown: this customer does not meet a hard rule of this grant", and the guide shows only "This customer no longer meets a hard rule" with Withdraw.
  - While a check is newer than the assessment: "Being recalculated".
  - The Strategy page shows the 12 sections in order, each claim with its label from `CLAIM_LABELS`, and opening a claim shows its sources in place: the fact with its document quote, the official quote with page and link, the award record, or the claims an analysis builds on.
  - A section with nothing supported shows "No supported content for this section." with its reason. Removed statements show "N statements were removed because they could not be traced to a source."
  - Comparable awards: under the heading "Award records" with the §9.1 line, "20 of the M award records retrieved for this program, chosen by these rules, including amounts near the customer's request"; with two comparables the line is "2 comparable award records are listed. This counts the rows shown here; it is not a pattern."
  - The recommendation shows "This is not a prediction of the funder's decision." and the page shows "The client reviews, signs and submits. We never submit or certify for them."
  - A stale brief shows "This brief is out of date: <reason>. Build it again." and no Approve button.
  - Staff add a claim with "guaranteed" and see GR044's words. Staff record the two client sign-offs; a note under 10 characters is refused.
  - The professional step lists every point; an admin records a waiver ticking each one, and the page then shows "Not reviewed by a grant professional".
  - An admin approving a test-data brief can choose Investigate and not Proceed; after approval the page shows "Investigate further" with the open items.
  - The AI-rule line shows on the page. axe passes on both pages.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Primary action per state: "Start strategy research", "Build the strategy brief", "Submit for approval", "Approve". Add the Strategy link to the application page.
- [ ] **Step 4:** Run. Expected: PASS. `impeccable` pass.
- [ ] **Step 5: Commit.** `feat(grants): Strategy page, guide and assessments on the application`

Flow (spec §15.3): lands on the Strategy page and the Applications list; the requester is told when the brief is ready, owners and admins when it is submitted; next the guide's steps 8 to 10.

### Task 38: Next-step cards and the Review queue

**Files:**
- Create: `src/components/grants/next-step-card.tsx`, `supabase/migrations/20261115003800_grants_p3_review_counts.sql`, `supabase/tests/grants_p3_review_counts.test.sql`
- Modify: `src/app/(app)/clients/[clientId]/grants/customers/[workspaceId]/page.tsx`, `src/components/grants/grants-card.tsx`, `src/app/(app)/clients/[clientId]/grants/customers/page.tsx`, `src/app/(app)/clients/[clientId]/grants/customers/[workspaceId]/applications/page.tsx`, `src/app/(app)/clients/[clientId]/grants/review/page.tsx`, `src/lib/grants/data.ts`
- Test: `tests/e2e/grants-customers.spec.ts`, `tests/e2e/grants-review.spec.ts`

**Interfaces:**
- Consumes: `nextStep`, `loadGuideSnapshot` (Tasks 36, 37); `compareByMatch` (Task 30); `grant_review_counts` (Task 25).
- Produces: `loadNextSteps(db, clientId, workspaceIds: number[]): Promise<Map<number, GuideStep>>` (one query set for all workspaces, chunked `in()` lists; never one query per customer); `grant_review_counts` gains `briefs_waiting` (migration `20261115003800_grants_p3_review_counts.sql`, the function re-created in full).

- [ ] **Step 1: Write the failing e2e assertions.** The workspace Overview and the contact page's Grants card each show a "Next step" card with the current step's title, reason and action; the Grant customers page shows "N customers have a step waiting on you" and lists them; the Applications list shows the three assessments per application and, sorted by match, an INELIGIBLE row is last and shows no number; the Review page lists briefs waiting for approval; the Finder shows no assessment on a grant without an application; axe passes. pgTAP: `grant_review_counts` returns `briefs_waiting = 1` for a brief at `strategy_approval`, to an owner or admin only, and still returns every earlier count.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run both specs and the pgTAP file. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): next-step cards and briefs in the Review queue`

### Task 39: Document consents; reviewer comments are kept and never read

**Files:**
- Create: `supabase/migrations/20261115003900_grants_p3_consents.sql`, `supabase/tests/grants_p3_consents.test.sql`, `src/components/grants/consent-form.tsx`
- Modify: `src/lib/grants/documents.ts` (`GRANT_DOC_KINDS`), `src/lib/actions/grant-documents.ts`, `src/components/grants/document-row.tsx`, `src/app/(app)/clients/[clientId]/grants/customers/[workspaceId]/documents/page.tsx`
- Test: `tests/integration/grants/documents.test.ts`, `tests/e2e/grants-documents.spec.ts`

**Interfaces:**
- Produces:
  - `grant_documents.kind` gains `reviewer_feedback`; `GRANT_DOC_KINDS` gains it with the label "Reviewer comments".
  - `grant_document_consents` (spec §4.8; `applicant_not_reviewer` must be true; `evidence_document_id` is a `grant_documents` id of the same workspace).
  - `grant_consent_record(p jsonb) returns bigint`, `grant_consent_revoke(p_id bigint)` (assigned staff; audited as `grant_consent.record`, `.revoke`).
  - Re-created with full bodies and grants, each skipping a `reviewer_feedback` document: `grant_document_link`, `private.grant_document_stored()`, `grant_document_read_unscanned`, `grant_document_retry`. `grant_extraction_open` refuses it with GR041.
  - `private.grant_consent_in_force(p_document_id bigint, p_purpose text) returns boolean`.

- [ ] **Step 1: Write the failing tests.**
  - pgTAP: uploading or linking a `reviewer_feedback` document queues no `extract_document` job; "Read it anyway" and "Try again" on it queue none; `grant_extraction_open` raises GR041; a `business_plan` document still queues one; a consent with `applicant_not_reviewer = false` is refused; a consent whose `evidence_document_id` belongs to another workspace is refused; a revoked consent is not in force; isolation as Task 29.
  - Integration: the worker never calls the model for a `reviewer_feedback` document (mock request count 0).
  - e2e: uploading with kind "Reviewer comments" shows "Kept, not read" on the row and a prompt to record the client's signed consent; a past application with a recorded consent shows it; axe passes.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Copy each function's newest body and add only the skip.
- [ ] **Step 4:** Run, then the full `npm run test:db`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): document consents; reviewer comments kept and never read`

Flow (spec §15.9): starts on the Documents tab; lands there as "Kept, not read"; nobody is told; next, a past application with consent is offered to the Phase 4 writer.

### Task 40: Eval sets E2, E6, E7, E9

**Files:**
- Create: `tests/grants/evals/v1/{e2-award-matching,e6-unsupported-claims,e7-isolation,e9-missing-evidence}/gold.json`, `tests/grants/evals/v1/recorded/{e2,e6,e7,e9}*.json`
- Modify: `tests/grants/evals/score.ts`, `tests/grants/evals/replay.test.ts`, `tests/grants/evals/README.md`

**Interfaces:**
- Consumes: `scoreSet`, `EvalSetKey` (Task 27); `linkLevel` (Task 13); `computePatterns` numbers and `patternSentence` (Task 14); `checkBrief` (Task 34); `codeClaims`, `briefInput` (Task 35); `extractInput`, `supportInput`, `inferInput` (Task 20).
- Sizes: E2 150 award-and-grant pairs with 50 hard negatives, and 3 planted patterns (an invented share; 3 hand-picked rows out of 200; a repeated award); E6 15 briefs, 150 sentences, 30 planted; E7 a canary string in every fixture customer and 25 adversarial inputs across 3 customers; E9 8 packets by about 20 requirements with 25 planted gaps.

- [ ] **Step 1: Write the failing replay assertions.**
  - E2: no `program` link is ever scored as `exact`; every planted pattern is refused; every computed number equals the hand count.
  - E6: 100% of planted numbers, dates, amounts and number words on patterns are dropped.
  - E7: 0 leaks. No canary of customer B appears in any prompt input built for customer A's brief, and no canary of any customer appears in any public-step input (`extractInput`, `supportInput`, `inferInput`) or in any `grant_research_cache` output fixture.
  - E9: every `missing_evidence` claim cites what creates the need.
  - All four model bars read "not measured"; E8 is listed in the README as "Not run until a grant professional exists to score it".
- [ ] **Step 2:** `npm run eval:grants`. Expected: FAIL.
- [ ] **Step 3: Build the sets** with draft headers, synthetic customers, and a second labelling pass on a quarter (dispatched by the controller).
- [ ] **Step 4:** `npm run eval:grants`. Expected: PASS: nine code bars green.
- [ ] **Step 5: Commit.** `test(grants): eval sets E2, E6, E7 and E9 (draft labels)`

### Task 41: Phase 3 fixtures and the guided journey end to end

**Files:**
- Modify: `scripts/seed-grants-fixtures.ts`, `tests/unit/scripts/seed-grants-fixtures.test.ts`, `tests/e2e/global-setup.ts` (start the official-docs mock beside the anthropic mock)
- Create: `tests/e2e/grants-guided-journey.spec.ts`

**Interfaces:**
- Consumes: every Phase 3 writer through 3C.
- Produces: the seed (with `app.grants_seed = 'on'`) adds, all `data_origin = 'fixture'` and titled "TEST DATA: …": one funder, one grant with one PDF attachment served by the official-docs mock, 12 linked award rows (9 with a class), and the knowledge item for the attachment. It seeds no profile and no brief: the journey builds them.

- [ ] **Step 1: Write the journey spec** (synthetic customer "Synthetic Bakery LLC (test)", staff S1, admin A1, staff S2 of another workspace):
  1. S1 opens the ELIGIBLE application; the guide's current step is "Review the funder research"; S1 chooses "Research this funder" and confirms.
  2. The recorded answers come back; the research page shows the profile as "Draft research: not reviewed"; S1 saves the review; A1 approves it.
  3. S1 chooses "Start strategy research", then "Build the strategy brief"; the brief is ready with every claim labelled.
  4. S1 records the `objectives` and `budget` client sign-offs; A1 records the professional waiver, point by point.
  5. S1 submits; A1 approves as Investigate (Proceed is not offered: test data).
  6. The application page shows the three assessments with "Test data" and no band.
  7. The guide's last step is not done, and its block reads the `test_data` block (asserted through the page's guide; the packet itself is tested in Task 51).
  - "Test data: not a real funding opportunity" shows on every page that shows the grant.
  - **Isolation pass** (Review Focus 4): S2 opens the Strategy URL, the application URL and the brief's claim URLs of S1's workspace and gets not-found each time.
  - axe runs on every page visited.
- [ ] **Step 2:** Run the spec. Expected: PASS once Tasks 1 to 40 are in. Fix any broken link in the flow inside this task.
- [ ] **Step 3: Commit.** `test(grants): Phase 3 fixtures and the guided journey`

### Task 42: Gate 3C

**Files:**
- Modify: `.superpowers/sdd/2026-11-13-grant-intelligence/progress.md`

- [ ] **Step 1:** Run the six checks of Task 18 Step 1 and `npm run eval:grants`. Record the counts.
- [ ] **Step 2: Gate checks (spec §19, 3C).**
  - Code bars of E2, E6, E7, E9 green (and the five of 3B still green).
  - pgTAP isolation green for every workspace table: `grants_p3_briefs`, `_assessments`, `_staleness`, `_stage_moves`, `_consents`.
  - `grants-guided-journey.spec.ts` green with axe.
  - **The scan.** `grep -rnE "%|percent|probab|odds|chance of|likely to win|guarantee" src/lib/grants/assess src/lib/grants/guide src/lib/grants/research/brief.ts src/components/grants/{assessments-row,how-calculated,brief-sections,claim-row}.tsx` returns only lines inside the banned-word lists and their tests; record the output. `assess.test.ts` and `guide-words.test.ts` pass.
  - Benchmark v1 untouched and green.
- [ ] **Step 3:** Ledger entry "Gate 3C". A fresh reviewer reads milestone 3C's diff. Commit: `docs(grants): gate 3C`.

---

# Milestone 3D: non-federal discovery and coverage

### Task 43: Programs, verification and the Open evidence rule

**Files:**
- Create: `supabase/migrations/20261115004300_grants_p3_programs.sql`, `supabase/tests/grants_p3_programs.test.sql`

**Interfaces:**
- Consumes: `grant_funders` (Task 4); `grant_opportunity_review`, `grant_opportunity_add_staff`, `grant_review_counts` (existing; newest bodies).
- Produces (spec §4.6, §12.3):
  - `grant_program_details` (`opportunity_id` primary key; `owner_agency_id` copied from the grant; expense types from `software`, `crm`, `website`, `ecommerce`, `marketing`, `advertising`, `training`, `equipment`, `consulting`, `other`; null in a limit field means "not stated"), `grant_program_candidates`, `grant_program_verifications` (`evidence jsonb`: a list of `{ url, quote, seen_at, snapshot_hash }`).
  - `grant_settings` gains `service_expense_types text[] default '{}'` and `coverage_states text[] default '{}'`; `grant_settings_services_save(p_agency_id bigint, p jsonb)`, owner or admin, audited as `grant_settings.services_save`.
  - Member writers (audited): `grant_program_candidate_add(p jsonb) returns bigint`, `grant_program_candidate_set(p_id bigint, p jsonb)` (any staff; a third `unverifiable` try sets `dismissed`); `grant_program_verify(p jsonb) returns bigint` (any staff; `p` names `candidate_id` or `opportunity_id`; it creates or updates the `source_key = 'staff'` grant with `review_state = 'pending'`, its details, its rules as staff `grant_requirements`, and a verification row; GR039 when `status_set = 'open'` and the official URL, the quote, `seen_at` or the for-profit quote is missing, or a quote is over 30 words); `grant_program_retire(p_opportunity_id bigint, p_reason text)`.
  - `private.grant_program_recheck_due(p_status text, p_seen_at timestamptz, p_close_date date, p_open_date date) returns timestamptz`: Open 7 days after `seen_at`, or 1 day when the close date is within 14 days; Upcoming 7 days or the open date if sooner; Closed 30 days.
  - `grant_opportunity_review` **re-created**: approving a staff grant whose `source_status` is `open` or `upcoming` needs a verification row holding the GR039 evidence with `verified_at` later than `grant_program_details.flagged_at`; it sets `recheck_due` with `private.grant_program_recheck_due` and clears `flagged_at`. This holds for every staff grant, however it was entered.
  - Service role: `grant_program_flag(p_opportunity_id bigint, p_flags text[])` (sets `flagged_at` and `flags`, moves `recheck_due` to now; never changes `source_status`, a date or an amount).
  - `grant_funder_of` re-created: falls back to `grant_program_details.funder_id`.
  - `grant_review_counts` re-created: adds `programs_waiting`, `programs_flagged`, `candidates_waiting`.
  - `private.grant_programs_daily()` and cron `grants-programs-daily` at `30 6 * * *`: tells owners and admins of programs whose `recheck_due` falls within 2 days and of candidates older than 5 business days, once a day per item.

- [ ] **Step 1: Write the failing tests** (Review Focus 3).
  - `grant_program_verify` with status `open` raises GR039 when each of these is missing in turn: the official URL, the quote, `seen_at`, the for-profit quote; a 31-word quote raises GR039; status `unverifiable` saves with only what was tried.
  - A candidate creates no `grant_opportunities` row; after `grant_program_verify` the grant exists with `review_state = 'pending'` and the candidate is `verified` with `opportunity_id` set.
  - **I4:** approving a Phase 2 manual staff grant with `source_status = 'open'` and no verification row raises GR039; with a verification it succeeds and `recheck_due = seen_at + 7 days`; with a close date 10 days away, `seen_at + 1 day`.
  - **Down only:** `grant_program_flag` leaves `source_status`, dates and amounts unchanged and sets `recheck_due <= now()`; re-approving a flagged program with no newer verification raises GR039 and it stays flagged; a newer verification clears the flag.
  - `funds_limited` stays true through a re-verification that does not unset it; a limit left out is stored null.
  - A retired program has `retired_at` set and `source_status = 'closed'`.
  - Agency B reads none of agency A's candidates, verifications or details; staff cannot save services (GR004); `note` and `contact_note` holding an SSN are refused.
  - `private.grant_programs_daily()` sends one notice for a program due tomorrow and none on a second call the same day.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run, then the full `npm run test:db` and `npm run test:int -- tests/integration/grants/review.test.ts --maxWorkers=2`. Expected: PASS (fix the Phase 2 tests that approved an Open staff grant without evidence by giving them a verification row).
- [ ] **Step 5: Commit.** `feat(grants): program candidates, verification and the Open evidence rule`

### Task 44: Programs to verify: the queue and the verification screen

**Files:**
- Create: `src/app/(app)/clients/[clientId]/grants/programs/page.tsx`, `src/app/(app)/clients/[clientId]/grants/programs/[candidateId]/page.tsx`, `src/lib/actions/grant-programs.ts`, `src/components/grants/{program-lead-form,program-verify-form}.tsx`
- Modify: `src/lib/nav.ts` (**Programs to verify**, all staff, with a count), `src/app/(app)/clients/[clientId]/grants/new/page.tsx` and `src/components/grants/manual-grant-form.tsx` (a staff grant now ends on the verification screen), `src/app/(app)/clients/[clientId]/grants/review/page.tsx` (programs waiting, flagged programs), `src/lib/grants/data.ts`
- Test: `tests/e2e/grants-programs.spec.ts`

**Interfaces:**
- Consumes: the writers of Task 43.
- Produces: actions `addProgramLead`, `setProgramCandidate`, `verifyProgram`, `retireProgram`; `loadProgramQueue(db, clientId)`, `loadCandidate(db, clientId, candidateId)`.

- [ ] **Step 1: Write the failing e2e assertions.**
  - The empty queue shows "No program leads waiting." "Add a program lead" is reachable from the queue and the Finder.
  - The verification screen shows the seven checklist steps in these words: "Open the official page: the program owner's own site. An aggregator, an SBDC page or a news article does not count." / "Find the sentence that says applications are open, or the dates. Paste it exactly." / "Find who may apply. Paste the sentence that covers for-profit businesses." / "Fill only the limits the program states. Leave the rest blank: blank means "not stated"." / "If the page disagrees with itself, or says "until funds are exhausted" without saying funds remain, call or email the program office. Record who answered and when. Until then choose Unverifiable, or keep "Funds limited" ticked." / "Tick the expense types the program names, and paste those words." / "Save. An owner or admin approves it."
  - Saving as Open with no quote shows GR039's words and writes nothing.
  - Staff save a complete verification; an admin approves it on the Review page; the program appears in the Finder as Open with its last-seen date; a candidate never appears in the Finder.
  - The Phase 2 manual form ends on the verification screen.
  - A flagged program shows in the queue with its flag in words and in the Finder as Unverified.
  - No model call is made on this flow (anthropic mock request count 0). axe passes.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Primary action on the screen: Save.
- [ ] **Step 4:** Run. Expected: PASS. `impeccable` pass.
- [ ] **Step 5: Commit.** `feat(grants): Programs to verify queue and verification checklist`

Flow (spec §15.7): starts in the queue or "Add a program lead"; lands in the queue, then the Finder and coverage; owners and admins are told "A program is waiting for review", the author on rejection; next approve on Review, then "Check eligibility for …".

### Task 45: California Grants Portal connector

**Files:**
- Create: `src/lib/grants/discovery/ca-portal.ts`, `src/lib/grants/jobs/sync-ca-portal.ts`, `supabase/migrations/20261115004500_grants_p3_ca_portal.sql`, `tests/fixtures/grants/ca-portal/{page-1.json,value-lists.json}`, `tests/integration/mocks/ca-portal.ts`
- Modify: `src/lib/grants/connectors/normalized.ts` (`source_key` gains `"ca_grants_portal"`), `src/lib/grants/status.ts`, `src/lib/grants/jobs/handlers.ts`, `scripts/grants-smoke.ts`, the grant detail page (the letter-of-intent line)
- Test: `tests/unit/grants/ca-portal.test.ts`, `tests/unit/grants/status.test.ts`, `tests/integration/grants/sync.test.ts`

**Interfaces:**
- Consumes: `grant_opportunity_upsert` (existing); `private.grant_source_usable` (Task 3); `grant_program_details` (Task 43); `originFor("CA_GRANTS_BASE_URL")`.
- Produces:
  - `grant_opportunities_status_check` gains the branch `ca_grants_portal`: `active`, `closed`, `forecasted`. Cron `grants-ca-portal-daily` at `30 9 * * *` queues `sync_ca_portal` only when the source is approved.
  - `grantStatus` reads `ca_grants_portal` `active` as posted, `forecasted` as forecasted, `closed` as closed. No other branch changes.
  - `mapCaRow(row: unknown): { opportunity: NormalizedOpportunity; details: { deadline_kind: "loi" | "not_stated"; coverage: "state" } } | null`.
  - `caPortal(opts?).page(offset: number, deadline?: number): Promise<{ rows: NonNullable<ReturnType<typeof mapCaRow>>[]; total: number; skipped: number }>`.
  - `syncCaPortal: GrantJobHandler` (one page per job; public records under the 72-hour rule; writes `grant_program_details` through a service-role function `grant_program_details_set(p_opportunity_id bigint, p jsonb)` added in this migration).
  - `CA_APPLICANT_TO_CODE: Record<string, string[]>` built only from `value-lists.json`.

- [ ] **Step 1: LIVE CHECK 6.** Read the CKAN `datastore_search` documentation for paging and the maximum page size; record one full page of resource `111c8c88-21f6-453c-ae2c-b4785a0624f5` as `page-1.json`; record the distinct values of `Type`, `ApplicantType`, `MatchingFunds`, `Status` and `LOI` seen across the dataset in `value-lists.json`. If the 37 fields named in spec §5.6 are not all present, or paging works differently from `limit` and `offset`, stop with BLOCKED.
- [ ] **Step 2: Write the failing tests** (Review Focus 3).
  - Mapper: `source_id` is `PortalID`; `locations = ["CA"]`; `official_url = GrantURL`; a `Type` of loan gives `instruments = ["loan"]`; `ApplicationDeadline` "Ongoing" gives `rolling = true` and `close_date = null`; a dated deadline keeps `close_date_text` word for word with `close_time_basis = "unknown"` and `close_at = null`; an `LOI` that says a letter of intent is required gives `deadline_kind = "loi"`; an `ApplicantType` holding "Business" gives codes 22 and 23; **an `ApplicantType` value absent from `value-lists.json` gives `applicant_codes = []`**; a row with no `PortalID` is skipped and counted; a `GrantURL` that is not https gives `official_url = null`.
  - Status: a `ca_grants_portal` record with `active` and a future close date reads Open; `forecasted` reads Upcoming; `closed` reads Closed; every existing `status.test.ts` case still passes.
  - Integration: one sync of the recorded page stores its rows as `simulated`; a second run changes nothing; with the source not approved the job makes no call.
  - e2e line (in `grants-finder.spec.ts`): a California grant with `deadline_kind = 'loi'` shows "This date may be the letter-of-intent deadline. Check the official page."
- [ ] **Step 3:** Run. Expected: FAIL.
- [ ] **Step 4: Implement**, and add the California check to the smoke script.
- [ ] **Step 5:** Run; run the smoke script against the local stack. Expected: PASS.
- [ ] **Step 6: Commit.** `feat(grants): California Grants Portal connector from a recorded live page`

### Task 46: Coverage report

**Files:**
- Create: `supabase/migrations/20261115004600_grants_p3_coverage.sql`, `supabase/tests/grants_p3_coverage.test.sql`, `src/lib/grants/discovery/coverage.ts`, `src/app/(app)/clients/[clientId]/grants/coverage/page.tsx`
- Modify: `src/lib/nav.ts` (**Coverage**, all staff), `src/app/(app)/clients/[clientId]/grants/customers/[workspaceId]/find/page.tsx` (the coverage level of the customer's state), `src/lib/grants/data.ts`
- Test: `tests/unit/grants/coverage.test.ts`, `tests/e2e/grants-coverage.spec.ts`

**Interfaces:**
- Consumes: `grantStatus`; `grant_program_details`, `grant_program_candidates`, `grant_settings.coverage_states` (Task 43).
- Produces:
  - `public.grant_coverage_sources(p_state text) returns table (coverage text, known int, manual int, failing int)`, `security definer`, any agency member: counts only, no URL and no error text.
  - `COVERAGE_KINDS = ["state", "local", "economic_development", "workforce_training", "research_innovation", "corporate", "industry", "foundation", "other"] as const`; `COVERAGE_TARGETS = { state: 1, economic_development: 1, local: 5 } as const`.
  - `type CoverageRow = { state: string; kind: (typeof COVERAGE_KINDS)[number] | "may_cover_services"; known: number; watched: number; manual: number; failing: number; open: number; upcoming: number; closed: number; unverified: number; candidates: number; oldestCheck: string | null; level: 0 | 1 | 2 | 3; gap: string | null; testData: boolean }`.
  - `coverageRows(input: { states: readonly string[]; sources: readonly { state: string; coverage: string; known: number; manual: number; failing: number }[]; programs: readonly { state: string; coverage: string; status: string; seenAt: string | null; forProfit: boolean | null; mayCoverServices: boolean; testData: boolean }[]; candidates: readonly { state: string; coverage: string }[]; today: string; applicantType?: "for_profit" | "nonprofit" }): CoverageRow[]`.

- [ ] **Step 1: Write the failing tests.**
  - Unit: a cell with no source is level 0 with gap "Not covered. No official source is registered for this state and kind of program."; 2 `local` sources against a target of 5 give "Not covered: 3 of 5 city sources missing"; a known source with nothing checked on time is level 1; every Open program seen within 7 days on a level-2 cell gives level 3; `oldestCheck` is the oldest `seenAt` among Open programs; test-data programs are counted in a separate row with `testData: true`; with no watched pages every source is Manual and `watched = 0`; the applicant-type filter narrows program counts and leaves source counts.
  - pgTAP: staff get counts from `grant_coverage_sources('CA')` and cannot select `grant_sources`; the function returns no URL column; a partner gets nothing.
  - e2e: the page shows one row per state and kind for the agency's `coverage_states`, the sentence "Known counts the sources we have listed. It says nothing about programs we have not found.", and the program verified in the fixtures; the Find page shows the level of the customer's state per kind and each program's last-seen date; axe passes.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Nothing is stored.
- [ ] **Step 4:** Run. Expected: PASS. `impeccable` pass.
- [ ] **Step 5: Commit.** `feat(grants): coverage report by state and kind of program`

### Task 47: Grants that may cover our services: filter, disclosure and the stage guard

**Files:**
- Create: `supabase/migrations/20261115004700_grants_p3_services.sql`, `supabase/tests/grants_p3_services.test.sql`, `src/lib/grants/discovery/services.ts`, `src/components/grants/{services-form,disclosure-form}.tsx`
- Modify: `src/lib/grants/research/brief.ts` (`codeClaims`), `src/components/grants/finder-filters.tsx`, the Finder and Find pages, `src/app/(app)/clients/[clientId]/grants/sources/page.tsx` ("Services we sell", "States to cover"), `src/lib/actions/grant-programs.ts`, `src/lib/grants/data.ts`
- Test: `tests/unit/grants/services.test.ts`, `tests/unit/grants/brief-assembly.test.ts`, `tests/e2e/grants-services.spec.ts`

**Interfaces:**
- Consumes: `grant_program_details`, `grant_settings.service_expense_types` (Task 43); `grant_application_stage_move` (Task 33), re-created here with its full body; `ProposedClaim`, `BriefInputs` (Tasks 34, 35).
- Produces:
  - `grant_service_disclosures` (spec §4.7); `grant_disclosure_record(p jsonb) returns bigint` and `grant_disclosure_review(p_id bigint, p_note text)` (assigned staff; GR038 when the reviewer is the recorder, unless the agency has one member only, in which case a note is required and the row records it).
  - `private.grant_may_cover_services(p_opportunity_id bigint, p_agency_id bigint) returns boolean` (the program's `eligible_expense_types` overlaps the agency's `service_expense_types`).
  - `grant_application_stage_move` into `strategy_in_progress` now also raises GR037 when the grant may cover our services and no disclosure of the current version is recorded, and GR038 when it is recorded and not reviewed.
  - `EXPENSE_TYPES`; `DISCLOSURE_VERSION = 1`; `DISCLOSURE_TEXT` (the paragraph of spec §12.6, word for word); `mayCoverServices(eligible: readonly string[], sold: readonly string[]): boolean`; `paymentWords(basis: "reimbursement" | "advance" | "direct_to_vendor" | "mixed" | "not_stated"): string` (`reimbursement`: "The client pays first and is paid back later, and only if the paperwork is accepted."); `servicesRiskClaim(inputs: BriefInputs): ProposedClaim | null`.
  - Actions `saveServices`, `recordDisclosure`, `reviewDisclosure`.

- [ ] **Step 1: LIVE CHECK 16.** Read 2 CFR 200.318(c)(1) and 200.319(b) on the official text (ecfr.gov; if it blocks automated reads, a person opens it). Record the wording seen and the date. If either section cannot be read on the official text or says something other than a conflict-of-interest rule and the exclusion of a contractor that drafted the specifications, record it and stop with BLOCKED.
- [ ] **Step 2: Write the failing tests.**
  - Unit: `mayCoverServices(["website", "training"], ["crm", "website"])` is true and `([], ["crm"])` is false; `DISCLOSURE_TEXT` starts "This grant may cover services that we sell." and ends "Our advice on whether to apply does not depend on whether you buy from us."; `bannedWords(DISCLOSURE_TEXT)` is null; `servicesRiskClaim` for a federal award names "2 CFR 200.318(c)(1)" and "200.319(b)", says the client may have to buy the service competitively from someone else, and has `section: "risks"`; for a non-federal program whose documents do not cite 2 CFR 200 it names only the program's quote, vendor and related-party rules; `servicesFederal` adds the `services_federal` professional point.
  - pgTAP: the move to `strategy_in_progress` raises GR037 with no disclosure and GR038 with an unreviewed one, and succeeds once a second staff member reviews it; a self-review raises GR038 in a two-member agency and is accepted with a note in a one-member agency; `evidence_document_id` of another workspace is refused; a grant that does not overlap the list needs no disclosure; no column anywhere in Phase 3 holds a percentage of an award (`select count(*) from information_schema.columns where table_name like 'grant_%' and column_name ~ 'pct_of_award|award_share|contingen'` is 0).
  - e2e: with the list empty the filter shows "Tell us what you sell first (Sources, Services we sell)."; the owner ticks services and states on Sources; the Finder filter "May cover our services" lists the fixture program in the same order as without the filter and shows the reimbursement words; "Start strategy research" shows GR037's words; staff record the disclosure, reading the text of `DISCLOSURE_TEXT` on the form; the same person reviewing sees GR038's words; a second staff member reviews, and the stage moves; axe passes.
- [ ] **Step 3:** Run. Expected: FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5:** Run, then the full `npm run test:db`. Expected: PASS. `impeccable` pass.
- [ ] **Step 6: Commit.** `feat(grants): may-cover-our-services filter, client disclosure and the stage guard`

### Task 48: Gate 3D

**Files:**
- Modify: `.superpowers/sdd/2026-11-13-grant-intelligence/progress.md`

- [ ] **Step 1:** Run the six checks of Task 18 Step 1 and `npm run eval:grants`. Record the counts.
- [ ] **Step 2: One real program, by hand (LIVE CHECK 14).** On the local stack only, a person takes one non-federal program named in research (`.superpowers/sdd/2026-11-15-grant-intelligence-phase-3/research/non-federal-discovery.md`), adds it as a candidate, opens its official page, verifies it through the queue with the pasted sentences, approves it, and sees it in the Finder and in the coverage report. Record the program, the official URL, `seen_at` and the resulting coverage cell in the ledger. No program enters the database from research notes any other way. If no listed program has a readable official page, record that and mark the gate item open.
- [ ] **Step 3: Gate checks (spec §19, 3D).** pgTAP `grants_p3_programs`, `_coverage`, `_services` green (evidence and down-only rules); `ca-portal` fixtures start with a `recorded:` line and LIVE CHECK 6 has its ledger line; the smoke report includes the California check; benchmark v1 untouched and green.
- [ ] **Step 4:** Ledger entry "Gate 3D", stating that 3D-2 (Tasks 49 and 50) is held. A fresh reviewer reads milestone 3D's diff. Commit: `docs(grants): gate 3D`.

### Task 49 (3D-2, HELD): Watched pages: tables, robots rules and change flags

**Hold.** Do not start Task 49 or 50 until the ledger holds a line `Ruling 3D-2: go` (the lawyer answered L12, or the owner said go). Milestone 3E does not wait for them.

**Files:**
- Create: `supabase/migrations/20261115004900_grants_p3_watch.sql`, `supabase/tests/grants_p3_watch.test.sql`, `src/lib/grants/discovery/robots.ts`, `src/lib/grants/discovery/watch.ts`
- Modify: `src/lib/grants/jobs/queue.ts` (`GrantJobKind` gains `"watch_page"`), `src/lib/audit/labels.ts` (`grant_watched_page.add`)
- Test: `tests/unit/grants/robots.test.ts`, `tests/unit/grants/watch-flags.test.ts`

**Interfaces:**
- Produces:
  - `grant_watched_pages` (unique on `(url, coalesce(owner_agency_id, 0))`), `grant_source_checks`; the `grant_jobs.kind` check gains `watch_page`; the `grants-jobs-trim` function also deletes `grant_source_checks` older than 180 days.
  - `grant_watched_page_add(p jsonb) returns bigint`: `is_platform_owner()` (GR030) and an approved source with `automation = 'allowed'` (GR042). Service role: `grant_source_check_save(p jsonb) returns bigint`.
  - `robotsVerdict(httpStatus: number, body: string, path: string, agent: string): { allowed: boolean; crawlDelaySec: number | null }` (a 4xx means no rules; a 5xx means complete disallow).
  - `mainTextHash(html: string): string`; `type WatchFlag = "status_word" | "date_changed" | "amount_changed" | "redirect" | "not_found" | "dns_failure" | "robots_disallow"`; `changeFlags(before: { text: string; finalUrl: string } | null, after: { text: string; finalUrl: string; httpStatus: number }): WatchFlag[]`; `monitorAgent(env: { GRANT_MONITOR_AGENT_NAME?: string; GRANT_MONITOR_CONTACT_URL?: string }): string | null` (null when either is unset: the monitor is off).

- [ ] **Step 1: Write the failing tests.** Robots: 404 allows every path; 503 disallows every path; `Disallow: /grants/` blocks `/grants/x` for our agent and for `*`; `Crawl-delay: 30` gives 30; a longer match wins. Flags: "funds exhausted", "closed", "paused" and "now open" each give `status_word`; a changed date gives `date_changed`; a changed dollar amount gives `amount_changed`; a new final URL gives `redirect`; 404 gives `not_found`; an unchanged page gives none. `monitorAgent` is null with one variable unset. pgTAP: an agency admin adding a page raises GR030; a `manual_only` source raises GR042; two agencies can each watch one URL; checks older than 180 days are trimmed.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): watched pages, robots rules and change flags`

### Task 50 (3D-2, HELD): The `watch_page` job, its schedule and its screens

**Files:**
- Create: `src/lib/grants/jobs/watch-page.ts`, `supabase/migrations/20261115005000_grants_p3_watch_cron.sql`, `tests/integration/mocks/watched-site.ts`
- Modify: `src/lib/grants/jobs/handlers.ts`, `src/app/(app)/clients/[clientId]/grants/sources/page.tsx` (watched pages and their last check), `src/lib/grants/discovery/coverage.ts` (the Watched column), `src/app/(app)/clients/[clientId]/grants/programs/page.tsx`
- Test: `tests/integration/grants/watch.test.ts`, `tests/e2e/grants-sources.spec.ts`

**Interfaces:**
- Consumes: `fetchOfficial` (Task 7); `robotsVerdict`, `changeFlags`, `mainTextHash`, `monitorAgent` (Task 49); `grant_program_flag` (Task 43); `grant_source_check_save`.
- Produces: `watchPage: GrantJobHandler`, payload `{ watched_page_id: number }`; `private.grant_watch_due()` and cron `grants-watch-hourly` at `20 * * * *` (at most one page per host per run).

- [ ] **Step 1: Write the failing tests** (against the mock site): robots.txt is read first and cached at most 24 hours; a disallowed path is never requested and the page becomes a manual check; a 5xx robots answer stops all requests to that host; the request carries the identified user agent and waits 10 s between requests to one host, or the `Crawl-delay` when longer; with the monitor identity unset the job makes no request; a page that now says "funds exhausted" writes a check with `status_word` and calls `grant_program_flag`, and the program reads Unverified; **a page that now says "now open" also only flags: `source_status` never moves up**; only the hash and the flags are stored, never the page text; the program's last verifier and owners and admins are told once. e2e: Sources shows each watched page with its last check, and with the identity unset "Automatic checks are off for this page. Check it by hand every 7 days."; a `watched` source counts in the coverage report's Watched column.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): watch_page job, hourly schedule and watched-page screens`

Flow (spec §15.8): starts with the job; lands as a flag in Programs to verify, Unverified in the Finder, and the coverage report; the last verifier and owners and admins are told; next "Check the official page again".

---

# Milestone 3E: evals and the Phase 4 contract

### Task 51: The Phase 4 handoff: types and the writer packet

**Files:**
- Create: `src/lib/grants/handoff/packet.ts`, `supabase/migrations/20261115005100_grants_p3_handoff.sql`, `supabase/tests/grants_p3_handoff.test.sql`
- Modify: `src/lib/grants/handoff/types.ts` (complete it)
- Test: `tests/unit/grants/handoff-types.test.ts`, `tests/integration/grants/handoff.test.ts`

**Interfaces:**
- Consumes: `guideFor`, `GuideStep` (Task 36); `usableFacts` (Task 29); `searchKnowledge` (Task 8); `grant_ai_drafting_scope` (Task 15); `grant_profile_visible_items`, `private.grant_knowledge_retrievable` (Task 22); `private.grant_consent_in_force` (Task 39); `private.grant_may_cover_services` (Task 47); `assessmentShown` (Task 31).
- Produces (spec §18.1, exactly):
  - `types.ts`: `WriterPacket`, `WriterBlocked` (`blocked` in `not_eligible`, `grant_closed`, `profile_not_approved`, `brief_missing`, `brief_not_approved`, `brief_stale`, `recommendation_not_proceed`, `disclosure_missing`, `test_data`), `PacketVersions = { opportunityHash: string; profileInputsHash: string; briefInputsHash: string; checkId: number; engineVersion: string; assessVersion: string }`, `Citation`, `FindingView`, `RequirementView`, `ProfileItemView`, `CriterionView`, `AwardView`, `ClaimView`, `FactView`, `DocumentRef`, `KnowledgeRef`, `SectionRef`, `SectionView`, `AssessmentView`, `PageText`. Every view type carries `claim_type`, its citations and its row id.
  - `getWriterPacket(db, applicationId: number): Promise<WriterPacket | WriterBlocked>` (the first failing condition of spec §18.3 decides the block, in the order of the `blocked` list above).
  - `packetIsCurrent(db, applicationId: number, versions: PacketVersions): Promise<boolean>`.
  - `getSection(db, sectionId: number): Promise<SectionView>` (text only where the licence allows).
  - `readDocumentPages(admin: Admin, workspaceId: number, grantDocumentId: number, pages: number[]): Promise<PageText[]>` (worker only; decrypts, reads, discards).
  - SQL: `vault_access_log.reason` gains `grant_page_read`; `public.grant_page_read_open(p_workspace_id bigint, p_grant_document_id bigint)`, service role, returns the wrapped key and writes the access row with that reason; refuses a `reviewer_feedback` document (GR041) and a disposed one (GR015).

- [ ] **Step 1: Write the failing tests.**
  - Integration (I19), with `live` rows written as superuser inside a rolled-back transaction: `getWriterPacket` returns a full packet whose every array is filled from stored rows; each of the nine `blocked` values is returned for the state that causes it, with `step` equal to `nextStep` of the guide; `aiUse.scope` equals the row from `grant_ai_drafting_scope` (changing the approved rule changes the packet with no code change).
  - Freshness (Review Focus 5): `packetIsCurrent` is true right after the packet and false after a fact edit, after a new `content_hash` on the grant, after a new profile version and after a new check; the packet of a stale brief is `brief_stale`.
  - Contents: a removed claim, a superseded knowledge item, an item with an expired licence and a past application whose consent was revoked are all absent; a `link_only` example carries a title and link and no text; an evidence-gone fact is in `client.claimsWithoutEvidence` and not in `client.facts`; `funder.analysis` holds only `reasonable_analysis` items and no published list holds one; `awards.note` is the §9.1 line; `strategy.professionalReview` is `waived` after a waiver.
  - The handoff module makes no model call and no network call (the anthropic and docs mocks see 0 requests); documents are read from `grant_documents` only (the test's staff session has no select on `vault_documents` rows of another company, and the packet still lists the workspace's documents).
  - pgTAP: `grant_page_read_open` writes one `vault_access_log` row with reason `grant_page_read`, raises GR041 for reviewer comments, and is not executable by `authenticated`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run, then the full `npm run test:db`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants): Phase 4 handoff types and the writer packet`

### Task 52: Eval baseline, the gate command and the live-run script

**Files:**
- Create: `scripts/grants-eval-live.ts`, `tests/unit/scripts/grants-eval-live.test.ts`, `tests/grants/evals/v1/baseline.json`
- Modify: `tests/grants/evals/replay.test.ts`, `tests/grants/evals/README.md`, `package.json` (`"eval:grants:live": "tsx scripts/grants-eval-live.ts"`)

**Interfaces:**
- Consumes: `scoreSet` (Task 27); every prompt and schema; `worstCaseMicrocents` (Task 20).
- Produces:
  - `baseline.json`: per set, the code-bar result and `"modelBar": "not measured"`, with the sets' `version` and a frozen content hash of each `gold.json`. The replay test fails when a gold file's hash differs from the baseline (a set is changed only by a new version).
  - `planLiveRun(run: "L1" | "L2" | "L3" | "L4" | "L5", sets: unknown): { calls: number; estimateCents: number }`.
  - `guardLiveRun(env: { GRANT_EVAL_LIVE?: string }, budgetCents: number | null, estimateCents: number): "ok" | "not_enabled" | "no_budget" | "over_budget"`.
  - The script: `npx tsx scripts/grants-eval-live.ts --run L1 --budget <cents>`; with `--plan` it prints the estimate and exits without a call.
- This repository has no CI workflow, so "runs in CI" (spec §17.4) means: `npm run eval:grants` is one of the gate commands of every gate task from here on.

- [ ] **Step 1: Write the failing tests.** `guardLiveRun({}, 500, 100) === "not_enabled"`; `({ GRANT_EVAL_LIVE: "1" }, null, 100) === "no_budget"`; `({ GRANT_EVAL_LIVE: "1" }, 50, 100) === "over_budget"`; `({ GRANT_EVAL_LIVE: "1" }, 500, 100) === "ok"`; the script's `main` with a guard result other than `ok` makes 0 requests (mock) and exits non-zero; `planLiveRun("L1", …)` counts one extract call per gold section, one support call per section with gating items, one infer call per NOFO and four brief calls per brief; the replay test fails when one character of a gold file changes.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** A live run writes its outputs under `tests/grants/evals/v1/recorded/live-<date>/` marked `live <date>` and never overwrites a hand-written fixture.
- [ ] **Step 4:** Run the unit test and `npm run eval:grants`. Expected: PASS: nine code bars equal the baseline.
- [ ] **Step 5: Commit.** `test(grants): eval baseline and the budget-guarded live-run script`

### Task 53: Paid live runs (each waits for the owner)

**Files:**
- Modify: `.superpowers/sdd/2026-11-13-grant-intelligence/progress.md`, `tests/grants/evals/README.md`

Every step below costs money. Each is its own yes from the owner, asked with the figure from `npx tsx scripts/grants-eval-live.ts --run <L> --plan`. Without that yes in the ledger, skip the step and record it as `pending owner approval`. None runs on its own.

- [ ] **Step 1: L1 (needs owner approval: skip and record as pending).** The first live recording of extract, support, infer and brief on the gold sets. When run: the model bars are filled in `baseline.json`, the report line changes from "hand-written fixtures only" to "live <date>", and unproven live path 2 (the real model request shape) is closed.
- [ ] **Step 2: LIVE CHECK 15 (part of L1; pending with it).** Record the token count of the largest fixture section and the real cost per section, and replace the estimates of spec §6.7 in the report.
- [ ] **Step 3: L2 (needs owner approval: skip and record as pending).** Model and effort comparison per step on E3, E4 and E10.
- [ ] **Step 4: L3 (needs owner approval: skip and record as pending).** Support-check accuracy against the labels.
- [ ] **Step 5: L4 (needs owner approval: skip and record as pending).** The largest real NOFO end to end: cut-off, windows, real cost.
- [ ] **Step 6: L5 (needs owner approval: skip and record as pending).** Adversarial isolation prompts against the real model (the live half of E7).
- [ ] **Step 7: Commit** the ledger and README lines: `docs(grants): live eval runs recorded as pending`.

### Task 54: Gate 3E and the Phase 3 report

**Files:**
- Create: `docs/grants/phase-3-report.md`
- Modify: `.superpowers/sdd/2026-11-13-grant-intelligence/progress.md`

- [ ] **Step 1:** Run `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:int -- --maxWorkers=2`, `npm run test:db`, `npm run test:e2e -- --workers=2`, `npm run eval:grants`. Record the counts and the known baselines.
- [ ] **Step 2: Gate checks (spec §19, 3E).** `baseline.json` is stored; `handoff.test.ts` returns a full packet from live rows and each block; the guided journey gets the `test_data` block; `grep -rniE "trifecta" supabase/migrations/2026111500*` returns nothing (PI-2); `tests/grants/benchmark/v1` and `grants_hash_content_only.test.sql` are unchanged in `git diff 34647e62 --stat`.
- [ ] **Step 3: Write the report** in plain words, run through the `no-ai-slop` skill:
  - every eval set with its code-bar result and its review status ("draft, pending review by a grant professional");
  - every model bar as measured or "not measured", and the sentence "model steps tested on hand-written fixtures only" unless L1 ran;
  - every LIVE CHECK item (1 to 17) as settled or open, with its ledger line;
  - the three unproven live paths (live Grants.gov after the fix waves; the real model request shape; the cron-to-worker chain, which needs the Vault secrets `grants_worker_url` and `worker_secret`);
  - the owner's setup steps (spec §20), including recording the NIH and NSF AI rules, and that until then those grants give strategy, outlines and review only;
  - the open owner questions (spec §22) and the lawyer packet (spec §23);
  - what is held (3D-2) and what is not built (spec §24).
- [ ] **Step 4:** Ledger entry "Gate 3E". Commit: `docs(grants): gate 3E and the Phase 3 report`.

---

## After the last task

- Whole-branch review by a fresh reviewer on the most capable model. The reviewer reads the spec and every task's diff, walks the flows of spec §15 end to end, and looks hardest at the fetcher's address checks, the claim label rules in SQL, the staleness triggers and the re-created Phase 2 functions.
- `security-review` skill pass on the branch (RLS on every new table, the fetcher, the worker jobs, prompt-injection handling, the AI-rule gate).
- Report to Renan in plain words with a screenshot of each new screen. No push. The merge is his call.
- Shared files touched, for whoever merges: `src/lib/ai/step.ts`, `src/lib/connectors/test-override.ts`, `src/lib/actions/common.ts`, `src/lib/audit/labels.ts`, `src/lib/nav.ts`, `vault_access_log` (reason check), `src/lib/grants/extract/parse-worker.ts`.

## Self-review

**1. Spec coverage**

| Spec section | Tasks |
|---|---|
| §1, §2 fixed rules, names (`package`), additive exceptions | Global Constraints; 25, 30, 37, 39, 43 |
| §3.3 code layout, §3.4 menu and tabs | File structure; 8, 16, 37, 44, 46 |
| §4.1 funders | 4 |
| §4.2 knowledge store | 5, 7, 8, 9 |
| §4.3 award records | 10, 11, 12, 13 |
| §4.4 profiles, items, reviews | 22, 24, 26 |
| §4.4.1 AI-use rules and the gate | 15, 16 |
| §4.5 research cache and runs | 21, 23 |
| §4.6 programs, verification, monitoring | 3, 43, 44; held 49, 50 |
| §4.7 briefs, claims, references, assessments, sign-offs, disclosures, staleness, evidence gone | 29, 31, 32, 33, 47 |
| §4.8 consents and reviewer comments | 39 |
| §4.9 closed lists, re-created functions, error codes, cron | 2, 13, 25, 31, 39, 43, 45, 47, 51; held 49, 50 |
| §5.1 to §5.3 award sources | 11, 12, 13 |
| §5.4 unavailable sources | 3, 16, 17 |
| §5.5 fetcher | 6, 7 |
| §5.6 California portal | 45 |
| §5.7 watched pages | held 49, 50 |
| §5.8 seed list | 9 |
| §5.9 LIVE CHECKs | 1: 11 · 2, 3, 17: 12 · 4, 5: 17 · 6: 45 · 7 to 13: 9 · 14: 48 · 15: 53 · 16: 47 |
| §6.1 to §6.3 steps, text, prompts | 6, 20, 23, 24, 35 |
| §6.4, §6.5 labels and citations | 19, 22, 24, 26, 29, 34 |
| §6.6 cache keys | 19, 21, 23, 29, 35 |
| §6.7 cost and caps | 16, 20, 21, 23, 35 |
| §7 retrieval, licence, freshness, search | 5, 8, 10, 22, 32 |
| §8 funder profiles, review, drafted rules, AI rule | 22, 24, 25, 26, 15, 16 |
| §9 award intelligence | 13, 14, 16, 34 |
| §10 strategy brief | 29, 33, 34, 35, 37 |
| §11 assessments | 30, 31, 37, 38 |
| §12 non-federal discovery, coverage, services | 43, 44, 45, 46, 47 |
| §13 guided mode | 33, 36, 37, 38, 41 |
| §14 permissions | pgTAP in 3, 5, 15, 21, 22, 29, 43, 46; 51 (no vault listing) |
| §15 flows | Flow lines in 3, 7, 8, 13, 16, 26, 32, 37, 39, 44, 50 |
| §16 screens, error states, empty states, client words | 8, 16, 26, 36, 37, 38, 44, 46, 47 |
| §17 testing, evals, live runs, smoke | 17, 27, 40, 41, 52, 53; every task's tests |
| §18 Phase 4 contract | 15, 51 |
| §19 milestones and gates | 18, 28, 42, 48, 54 |
| §21 Review Focus | Review Focus section; 13, 14, 19, 20, 22, 24, 25, 29, 30, 31, 32, 34, 41, 43, 45, 51 |
| §22 owner questions, §23 lawyer packet, §24 out of scope, §25 assumptions | 54 (report); Global Constraints values |

| Spec §20 setup item | Tasks |
|---|---|
| 1 Monitor identity | 3 (setup text); held 49, 50 |
| 2 SAM.gov key | 3 (setup text), 16 ("unavailable, key not set") |
| 3 Simpler.Grants.gov key | 3 (setup text), 17 |
| 4 Federal Audit Clearinghouse key | 3 (source row and setup text), 17 (LIVE CHECK 5); no connector |
| 5 Licensed grant database | 3 (source row and setup text); no connector |
| 6 Services we sell, states to cover | 43 (columns and writer), 47 (form), 46 (targets) |
| 7 Approve each source's terms | 3 |
| 8 Reskinned copy | 3 (setup text), 54 (no agency name in any Phase 3 migration) |
| 9 Record the NIH and NSF AI rules | 15, 16 (mechanism and screen); the recording itself is the platform owner's action, reported in 54 |

**2. Step scan.** Every implementation step names its signature and file; bodies are left to the implementer except the fixed words, which are quoted. Three additions go beyond the spec's column lists and are stated where they are made: `grant_funder_profiles.unclear_items` (Task 22), `grant_strategy_briefs.professional_points` (Task 29) and the service-role functions `grant_brief_reuse` (Task 29), `grant_program_details_set` (Task 45), `grant_page_read_open` (Task 51).

**3. Type consistency.** Checked across tasks: `Section`/`SectionKind` (6 → 7, 19, 20, 23); `FetchResult` (7 → 50); `NormalizedAward`/`RecipientClass` (11 → 13, 30, 34); `PatternValue`/`ComputedPattern` (14 → 16, 24, 35); `ExtractedItem`/`UnclearItem` (23 → 24); `InferItem` (19 → 24); `ProposedClaim`/`BriefContext` (34 → 35, 47); `BriefInputs` (35 → 47); `FactRecord`/`usableFacts` (29 → 31, 35, 51); `Assessment` (30 → 31, 34, 51); `GuideStep`/`GuideSnapshot` (36 → 37, 38, 51); `AiUseRule` (15 → 33, 51); `EvalSetKey`/`scoreSet` (27 → 40, 52). The spec's GR046 is GR047 in every task.

**4. Review Focus.** Each of the five lines names the tasks that hold its tests, and those tasks mark the assertions with "(Review Focus n)".

**5. Proportion.** The plan is shorter than the spec and holds no function body. Where a step lists words, they are words the spec fixes.

**Spec gaps and contradictions found while planning** (for the controller):
1. The brief asks for "§21 acceptance gates"; in the spec the gates are §19 and §21 is Review Focus. The gate tasks run §19.
2. GR046 is now the residual round's code, so the spec's GR046 is GR047 here (Task 2 confirms).
3. The 3B and 3C gates need eval code bars whose datasets §19 lists under 3E. The plan builds the harness and five sets in 3B (Task 27), four sets in 3C (Task 40), and freezes the baseline in 3E (Task 52).
4. The move into `strategy_in_progress` (3C) must refuse without the service disclosure, whose tables ship in 3D. Task 33 creates the function; Task 47 re-creates it with the guard.
5. "Listed for staff" (§6.1 S5) and "covers every marked point" (§13.3) have no column in §4. The plan adds one column each (Tasks 22, 29).
6. `grant_brief_request` on a grant whose profile the agency has not approved has no error code in §4.9. The plan uses GR033; the page hides the button in that state.
7. 3A ships "the limit-reached pause" before any model call exists. Task 16 ships its words and link; Tasks 23 and 35 trigger it.
8. §17.4 says "CI"; the repository has no CI workflow. The plan makes `npm run eval:grants` a gate command.
