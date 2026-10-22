# Audit Tool (sub-project 2c) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From any business website URL, run an audit in Trifecta's own account. Store it on the prospect's company and deal. Produce a one-page report: what you lack (observed facts with evidence), what you need, what you could save (detected tools priced from the catalog) and what you could gain (labelled pack estimates). Feed the findings into the Proposal Generator and into 2e's finding contract.

**Architecture:** Automated checks run in a worker route that pg_cron calls every minute, the sync worker's pattern.
- **The reader.** It fetches only public pages. It obeys robots.txt and connects through the engine's SSRF guard, pinned to the checked address.
- **Page facts.** Google's PageSpeed service supplies the speed, mobile, accessibility and SEO facts, the mobile screenshot and the list of hosts a page loads. Our own fingerprint list turns pages and hosts into detected tools and signals.
- **Google Places data** is fetched live when a page renders and written nowhere. Only the place ID is stored.
- **People** place the test calls and texts from their own phones, and record what they see on the public Google listing, the ad libraries and the social profiles.
- **Findings** are rows with evidence; a trigger refuses a lack without evidence. Every finding rule, the report builder and `auditFactsCheck` are pure TypeScript.
- **The report** is frozen once, at review, and printed from a `(print)` route on one Letter page.
- **The proposal** reads a reviewed audit through RLS. It recomputes savings and gains with its own code, so one rule set serves both documents.

**Tech Stack:** Next.js 16.4 App Router, React 19.3, TypeScript strict, Tailwind 4.3, Supabase Postgres with RLS, Supabase Storage, pg_cron and pg_net, zod 4.6, Vitest 5 (`npm test`, `npm run test:int`), Playwright 1.64 with `@axe-core/playwright`, pgTAP. One new runtime dependency: `parse5@8.0.1` (MIT, an HTML parser; Task 4). `@anthropic-ai/sdk` comes from the Claude panel (2b).

**Spec:** `docs/superpowers/specs/2026-10-10-audit-tool-design.md` is the authority. It is a draft for Renan's review. This plan takes every "Recommended" default in its §17 and Appendix A. Renan's answers, when given, are folded into the task text as amendments before Task 1 starts. The rulings in `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md` are binding. `AGENTS.md` applies: this Next.js differs from training data. The plan relies on these docs in `node_modules/next/dist/docs/01-app/`, read for it:
- `03-api-reference/03-file-conventions/route.md`: Route Handlers; `params` is a Promise; `POST` handlers are never cached.
- `03-api-reference/03-file-conventions/02-route-segment-config/maxDuration.md`: `export const maxDuration = 60` on the worker route.
- `03-api-reference/03-file-conventions/proxy.md` § Matcher: an excluded path skips the session gate.
- `03-api-reference/04-functions/after.md`: `after()` runs work after the response, in Server Functions and Route Handlers (the kick after an audit starts).
- `03-api-reference/04-functions/fetch.md`: `cache: 'no-store'` fetches on every request (the live Google data).
- `03-api-reference/05-config/01-next-config-js/serverActions.md`: a Server Action body is capped at 1 MB by default, so screenshots go from the browser straight to Storage.
- `03-api-reference/04-functions/not-found.md`: `notFound()` answers 404 with the segment's `not-found.tsx`.

**Amendments:** none yet (see Spec).

## Before Task 1

- **Branch.** Work on `feat/audit-tool`, created from `main` after the Claude panel (2b) is merged. RM line 13 puts F and the automation engine (4) before 2b, so both are merged too. Check that these exist, and stop and report if any is missing:
  - `TOOL_WORDS` and `claimProblems` in `src/lib/funding/claims.ts`, and the exported `normalise` in `src/lib/proposals/modules.ts` (FP Task 3);
  - `isBlockedAddress` in `src/lib/automation/net.ts` (EP Task 12);
  - `src/app/(print)/layout.tsx` (FP Task 32). If it is absent, Task 13 creates it with the same rules: no app shell, light theme;
  - `@anthropic-ai/sdk` in `package.json`, and `ANTHROPIC_API_KEY` in `.env.example` (2b);
  - `tests/unit/admin-client-guard.test.ts` (FP, ruling 54; extended by EP ruling 53).
- **Execution.** Subagent-driven. Tasks run strictly in sequence, 1 → 16, one at a time, in one worktree: there is one local database and one e2e port (3000), and most tasks reset the database. Each phase ends with a full gate in its last task: A1 is Tasks 1–8, A2 is 9–13, A3 is 14–16.
- **Ruling.** This plan appends ruling 55, the next free number after F's 54, or the next free number if the Claude panel appended one first. Tell the parity ledger its next ruling takes the number after it.
- **Codes.** This plan uses `BA001`–`BA007` (§ "Error codes" below). No other plan uses the `BA` prefix. Staff refused by `private.require_client_admin` get `CR007`, and `42501` means the client is not reachable (Team & roles).
- **Local setup.** Local Supabase must be running. After every migration, run `npm run gen:types`. Pack content keeps `version: 1` (ruling 17). A task that changes packs re-seeds with `npx supabase db reset && npm run seed:packs`.
- **Keys.** `AUDIT_GOOGLE_API_KEY` stays empty locally and in CI. Tests use the fixture services (`AUDIT_SERVICES=fixtures`, Task 7). Renan may put a key in `.env.local` (never committed) for a manual run. `.env.example` gets the empty line `AUDIT_GOOGLE_API_KEY=` with a comment (Task 7).

## Global Constraints

From the spec (verbatim):
- "The database refuses a lack without evidence (`BA005`)." (§3 rule 1)
- "It is labelled "if you pay for it", because a script on a site proves the tool is installed, not the plan." "A saving is **counted** only when two things hold. That lowest row must be a proposal source (`isProposalSource`, ruling PG5a). And every module the tool needs must be live, the PG §6 rule." (§3 rule 2)
- "Gains are never added together." "An estimate that rests on an assumption stays hidden unless the reviewer shows it, and then reads "Assumption" (PG5b)." (§3 rule 3)
- "It never asks Google's speed service to load a page that robots.txt closes to us." "It never fetches third-party platform pages (Google Maps, Google Search, Yelp, Facebook, Instagram, TikTok). Their data comes from official APIs or from a person." (§3 rule 4)
- "`auditFactsCheck` blocks a report with an unlabelled number, a lack without evidence, or a sourced number without a source." (§3 rule 5)
- "Every prospect-facing sentence passes F's `TOOL_WORDS` check" (§3 rule 6)
- "No model writes report text." (§3 rule 8)
- "**No automated, recorded or AI call or text.**" "One or two calls are anecdotes, not a rate. The report never turns them into a percentage, and gains never use them as an input." (§5.5)
- "**Stored:** only `place_id`, on the audit." Live data is "written nowhere: no table, no log, no frozen report, no proposal snapshot, no 2e signal." "They type them; the form is never pre-filled from the API." (§7)
- "**One-page caps.** 6 lacks, 6 needs, 4 savings rows, 3 gains, 3 competitors and 10 short source lines." (§8)
- "Migrations are created with `npx supabase migration new <name>` and never edited after commit. Grants are explicit. Definers use `search_path = ''`. Children reference parents with composite `(client_id, id)` keys." (§13)
- "**Logs.** Codes and ids only. No URL paths with query strings, no page text and no phone numbers." (§14)
- "**Forms** use `method="post"` (R32). Actions validate with zod, take the actor from the session (R20) and map errors with `dbFailure`." (§14)

From the rulings and earlier plans (binding):
- Create migrations only with `npx supabase migration new <name>`; the plan writes `<stamp>_<name>.sql`. A change to an existing function is a new migration with `create or replace`.
- Functions use `set search_path = ''` and schema-qualified names (rulings 8, 11, 12).
  - **User-called definer RPCs** live in `public` and start with `private.require_client_access` or `private.require_client_admin`. They revoke execute from `public, anon` and grant it to `authenticated`.
  - **Service-role functions** take `p_client_id` first, so `scopedDb.rpc` can call them. They revoke from `public, anon, authenticated` and grant to `service_role`.
  - **The one exception is `business_audit_claim`**, which claims across clients as `engine_claim` does (ruling 55).
- **Row-level security, every task.** Policies use `client_id = any (array(select private.accessible_client_ids()))` for audit rows, `client_id = any (array(select private.admin_client_ids()))` where only owners and admins act, and `agency_id = any (array(select private.admin_agency_ids()))` for agency rows (ruling 8). Tables start closed, and every grant is explicit (rulings 6, 7, 11). A task that adds no table still reaches data only through the RLS client or a definer that checks access first.
- **Every new public table gets, in its own task:**
  - a fixture row in `rls.test.sql`;
  - its policy verbs in the `rls.test.sql` verb `case`;
  - its grant line in the `schema.test.sql` grant-matrix `case`;
  - fixture rows for clients A, B and C in `access.test.sql`, when it has `client_id`.

  None of this plan's tables joins `pg_temp.admin_only()`, because assigned staff read audits (spec §14). Every table has `created_at`, `updated_at` and the `set_updated_at` trigger, and every foreign key is covered by an index (`schema.test.sql` guards).
- **pgTAP files.** Every new file opens with `begin;`, then `select plan(n);`, then the exact guard block that `tests/unit/scripts/pgtap-guard.test.ts` checks (copy it from `supabase/tests/rls.test.sql`).
  - Fixture ids go in temp table `fx`, with `grant select on fx to authenticated`.
  - Roles switch with `set local request.jwt.claims` and `set local role authenticated`, using the UUIDs of `rls.test.sql`: M owner `1111…`, M2 `2222…` (agency 2), O outsider `3333…`, S staff `4444…` (assigned to A), D admin `5555…`.
  - Plus **T** `77777777-7777-7777-7777-777777777777`: staff assigned to A's agency's Trifecta client, the `ai-agency` client, which is client A in this plan's fixtures.
- **Server code.** Server actions validate with zod (`begin`), take the actor from the session (ruling 20) and map database errors with `dbFailure` (code and message only). This plan's codes are added to `CODE_MESSAGES`.
- **Service role.** Service-role code exists only in the files ruling 55 lists, and reaches the database through `scopedDb(admin, clientId)`, except the claim.
- **E2E.** Each spec has its own members with their own TOTP factors (rulings 29, 32). Call `hydrated(page)` before the first fill or click. `workers: 1`. A `test.describe.serial` file runs whole, never with `-g`.
- **Staging.** Stage only the task's own files (`git add <paths>`), never `git add -A`. Logs carry codes and ids only.
- **Units.** Money is integer cents in the catalog and the report. Service costs are integer micro-dollars (`cost_micros`). Shares are fractions. Dates are `"YYYY-MM-DD"`, and times are `timestamptz`.
- **Facts.** Every [A] value is a named constant in `src/lib/business-audit/thresholds.ts` with its reason (FP decision 14 pattern). Every outside-service fact marked [S] in the spec is read on the official page in that task's "Verify first" step before code depends on it. A page that disagrees wins, and the task report records the difference.

## Error codes

| Code | Raised by | Message (`CODE_MESSAGES`) |
|---|---|---|
| BA001 | `business_audit_start` | Audits run in the agency's own account. |
| BA002 | `business_audit_start` | This site asked not to be read. |
| BA003 | `business_audit_start` | This month's audit limit is reached. |
| BA004 | `business_audit_start` | An audit of this business is still running. |
| BA005 | finding evidence trigger, `business_audit_review` | Every gap needs its evidence. |
| BA006 | healthcare pack guard | This pack needs the healthcare setup first. |
| BA007 | `business_audit_test_log`, `business_audit_observe` | A test result cannot be in the future or before the test. |

## Review Focus

1. **A gap shown without evidence, or Google data kept.**
   - Inputs:
     - a lack with an empty evidence list;
     - a lack whose evidence belongs to another audit;
     - a report with a number that has no label;
     - a mock Places response carrying marker values.
   - Expected: the database refuses the lack with BA005, `auditFactsCheck` blocks the report, and no table, log line or frozen report holds a Places value.
   - Tests:
     - Task 2 pgTAP `a lack without evidence is refused with BA005`, `evidence from another audit does not count`;
     - Task 9 integration `no Places value is written to any table`;
     - Task 12 unit `auditFactsCheck fails on a lack without evidence`, `auditFactsCheck fails on an unlabelled number`;
     - Task 13 e2e `a dismissed finding is not in the frozen report`.
2. **Reading what a site closed to us, or reaching an internal address.**
   - Inputs:
     - robots.txt disallowing `TrifectaAuditBot`;
     - robots.txt disallowing `*` while allowing our token;
     - a 503 robots.txt;
     - `http://127.0.0.1`, `https://[::ffff:10.0.0.1]`, port 8080, `ftp://`;
     - a host resolving to `169.254.169.254`;
     - a 302 to another site;
     - a 10 MB page.
   - Expected: no fetch, no speed call for a closed page, and a refusal before connecting.
   - Tests:
     - Task 4 unit `robots: the TrifectaAuditBot group wins over *`, `robots: a 5xx or no answer disallows everything`, `robots: a 4xx allows everything`, `the reader refuses %s`, `a redirect to another site is refused`, `a page over 2 MB is cut and marked too large`;
     - Task 7 integration `a robots-closed home page gets no page fetch and no speed call`, `an SSRF target is refused and the check fails with READER_ADDRESS_REFUSED`.
3. **A number that says more than it is.**
   - Inputs:
     - a detected tool whose lowest catalog row is T, NP or unverified;
     - a tool with a V plan and a cheaper unverified plan;
     - a tool needing a planned module;
     - two gains on the same lack;
     - an assumption-based gain with no switch;
     - two test calls, one answered;
     - a "not found" finding.
   - Expected:
     - nothing is counted unless spec §3 rule 2 holds, and each tool line says why;
     - gains are never summed, and assumption-based ones are hidden until shown;
     - no percentage is made from tests;
     - every absence names the pages read.
   - Tests:
     - Task 12 unit `a T, NP or unverified lowest price counts nothing`, `a tool whose cheaper plan is unverified counts nothing`, `a tool on a planned module is listed, not counted`, `gains are never summed and assumption-based gains stay hidden until shown`;
     - Task 10 unit `two test calls never become a percentage`;
     - Task 5 unit `an absence finding names the pages read`.
4. **Someone reaching audits they should not.**
   - Inputs:
     - agency 2's owner;
     - staff not assigned to the Trifecta client;
     - assigned staff deleting an audit or editing opt-outs;
     - a start in a client account that is not `ai-agency`;
     - anon.
   - Expected: no row, a refusal with `42501`, `CR007` or `BA001`, and a 404 page.
   - Tests:
     - Task 2 pgTAP `staff not assigned to the Trifecta account read no audit row`, `another agency reads nothing`, `no one writes audit tables directly`;
     - Task 3 pgTAP `staff cannot delete an audit (CR007)`, `staff cannot change the opt-out list`, `an audit outside the agency's own account is refused with BA001`;
     - Task 8 e2e `staff not assigned get a 404 at the audits page`.
5. **Prospect-facing text that names AI or tools, or the system contacting a prospect.**
   - Inputs:
     - every finding template;
     - every pack audit string;
     - the report's fixed copy;
     - the answer check's output;
     - the import graph of `src/lib/business-audit/**`.
   - Expected: `claimProblems` is empty for all of it, the prospect sees no answer text, and no audit file imports a texting, calling or email provider.
   - Tests:
     - Task 1 unit `every audit string passes the claims check`;
     - Task 5 unit `every finding sentence passes the claims check`;
     - Task 11 unit `the prospect sees no answer text and no assistant name`;
     - Task 10 unit `no business-audit file imports a texting or calling provider`;
     - Task 13 e2e `the printed report names no AI or tool word`.

---

## Task map

| Task | Phase | Builds (spec) | Type |
|---|---|---|---|
| 1 | A1 | Pack `audit` blocks, med-spa overlay, healthcare pack guard (§5.14, §6, §13) | data + logic + DB |
| 2 | A1 | Audit tables, RLS, evidence bucket (§9, §13) | DB |
| 3 | A1 | Functions for people and the opt-out list (§4, §13) | DB + actions |
| 4 | A1 | The reader: robots.txt, safe fetch, page parsing and picking (§3 rule 4, §14) | logic |
| 5 | A1 | Fingerprints, signals and the site finding rules (§5.2, §5.4, §5.11–5.14) | logic |
| 6 | A1 | Speed service client and its findings (§5.1, §5.13) | logic |
| 7 | A1 | Worker: claim, save, route, cron, kick, fixtures, ruling 55 (§4.2, §14) | route + DB + integration |
| 8 | A1 | Audit screens and the opt-out page; A1 gate (§4, §9) | UI + e2e |
| 9 | A2 | Google live data, usage meter, place step (§5.6, §5.7, §5.10, §7, §12) | logic + DB + UI |
| 10 | A2 | Person checks: tasks, tests, observations, uploads, findings (§4.3, §5.5, §5.6, §5.8, §5.9) | logic + UI |
| 11 | A2 | Assistant-answer check (§5.3) | logic + integration |
| 12 | A2 | Report builder and `auditFactsCheck` (§3, §6, §8) | logic |
| 13 | A2 | Report page, print, review and freeze, deal section; A2 gate (§4.5, §8, §9) | UI + e2e |
| 14 | A3 | Proposal feed: draft key, prefill, "What we found" (§10) | logic + UI |
| 15 | A3 | 2e finding contract, retention pass, cost panel (§9, §11, §12) | DB + route + UI |
| 16 | A3 | Demo prospect, docs and the final gate (§11) | script + docs |

## File Structure

```
supabase/migrations/<stamp>_{healthcare_pack_guard,business_audit_tables,business_audit_functions,business_audit_worker,
  business_audit_usage,business_audit_contract}.sql
supabase/tests/{healthcare_pack_guard,business_audits,business_audit_functions,business_audit_worker,
  business_audit_usage,business_audit_contract}.test.sql                      NEW
supabase/tests/{rls,schema,access}.test.sql                     guards, Tasks 2, 9
src/lib/business-audit/checks.ts                               T1   check and finding registry
src/lib/business-audit/thresholds.ts                           T4   every [A] constant with its reason
src/lib/business-audit/{robots,parse,pick}.ts                  T4   pure
src/lib/business-audit/reader.ts                               T4   server-only, SSRF-guarded fetch
src/lib/business-audit/{fingerprints,signals,site-rules}.ts    T5   pure
src/lib/business-audit/speed.ts                                T6
src/lib/business-audit/{server,services,fixtures}.ts           T7   server-only (server.ts: service role, ruling 55)
src/lib/business-audit/fixtures/*.json, *.html                 T7   fixture site and service answers (tests, e2e, demo)
tests/fixtures/business-audit/                                T4–T6 pages per fingerprint and speed-service responses
src/lib/business-audit/load.ts                                 T8   RLS loaders
src/lib/business-audit/{google,live}.ts                        T9   server-only live Google data; pure live findings
src/lib/business-audit/people.ts                               T10  pure person findings
src/lib/business-audit/{answers,match}.ts                      T11
src/lib/business-audit/report.ts                               T12  buildAuditReport, auditFactsCheck
src/lib/business-audit/for-proposal.ts                         T14
src/lib/actions/business-audits.ts                             T3, T8–T10, T13, T15
src/components/business-audit/*.tsx                            T8–T10, T13, T15
src/app/(app)/clients/[clientId]/business-audits/{page,new/page,[auditId]/page,[auditId]/not-found}.tsx   T8
src/app/(print)/clients/[clientId]/business-audits/[auditId]/report/page.tsx       T13
src/app/(app)/agency/site-optouts/page.tsx                     T8
src/app/api/audit-worker/route.ts                              T7
src/lib/packs/{schema,merge}.ts, packs/overlays/{med-spa,hvac,plumbing,roofing,law-firm,ai-agency}.json   T1
src/lib/automation/net.ts                                      T4   exports the pinned lookup (no behaviour change)
src/lib/proposals/{draft,build}.ts, src/components/{proposal-view,proposal-editor}.tsx   T14
src/proxy.ts, .env.example, docs/go-live.md, docs/demo.md, scripts/{seed-demo,demo-data}.ts   T7, T16
src/components/app-sidebar.tsx, src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx   T8, T13
docs/superpowers/rulings/2026-10-07-core-crm-rulings.md        T7   ruling 55
tests/unit/business-audit/*.test.ts, tests/unit/actions/business-audits.test.ts           NEW
tests/unit/packs/{schema,merge,content}.test.ts, tests/unit/proposals/{build,draft}.test.ts, tests/unit/proxy-matcher.test.ts,
  tests/unit/admin-client-guard.test.ts, tests/unit/scripts/demo-data.test.ts             changed
tests/integration/{audit-worker,audit-google,audit-answers}.test.ts                       NEW
tests/e2e/business-audits.spec.ts                              NEW (T8, T10, T13, T14, T15)
```

---

## Phase A1

### Task 1: Pack `audit` blocks, the med-spa overlay and the healthcare guard

**Files:**
- Create: `packs/overlays/med-spa.json`, `src/lib/business-audit/checks.ts`, `tests/unit/business-audit/checks.test.ts`, `supabase/migrations/<stamp>_healthcare_pack_guard.sql`, `supabase/tests/healthcare_pack_guard.test.sql`
- Modify: `src/lib/packs/schema.ts`, `src/lib/packs/merge.ts`, `packs/overlays/{hvac,plumbing,roofing,law-firm,ai-agency}.json`, `src/lib/actions/common.ts` (`CODE_MESSAGES.BA006`), `tests/unit/packs/{schema,merge,content}.test.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `roiSchema`, `uniqueKeys`, `httpsLink` (`src/lib/packs/schema.ts`); `mergePack`; `claimProblems` (`src/lib/funding/claims.ts`); `computeEstimate`, `resolveInputs` (`src/lib/proposals/figures.ts`, for the content test).
- Produces (`checks.ts`, pure):
  - `CHECK_KEYS = ["speed", "search", "answers", "booking", "response", "reviews", "profile", "ads", "social", "competitors", "tools", "offers", "basics", "industry"] as const`, `type CheckKey`. `CHECK_LABELS: Record<CheckKey, string>` gives the prospect-facing names. The `answers` label is "Assistant answers".
  - `type FindingDef = { check: CheckKey; kind: "lack" | "info"; severity: 1 | 2 | 3 | 4 | 5; need: string | null; live?: true }`.
  - `FINDINGS: Record<FindingKey, FindingDef>`, with every generic key of spec §5 and the severities of spec §6:
    - severity 4: `call_not_answered`, `no_callback`, `after_hours_not_answered`, `text_no_reply`, `reviews_unreplied`;
    - severity 3: `no_online_booking`;
    - other lacks 2, information 1;
    - `live: true` on `profile_no_hours`, `profile_no_website`, `profile_phone_mismatch`, `profile_not_operational`, `reviews_fewer_than_nearby`.
  - `isFindingKey(key: string): key is FindingKey`.
- Produces (`schema.ts`):
  - `auditSchema = z.strictObject({ search_term: text, test_question: text, questions: z.array(text).min(1).max(3), offers: z.array(z.enum(["prices", "financing", "membership"])).max(3), signals: uniqueKeys(signalSchema, "signal").max(6), needs: z.record(key, text).optional(), gains: z.array(z.strictObject({ finding: key, estimates: z.array(key).min(1).max(3) })) })`.
  - `signalSchema = z.strictObject({ key, words: z.array(text).min(1).max(20), lack: text, need: text, why: text.optional(), why_source: text.optional(), why_url: httpsLink.optional(), why_basis: z.enum(["V", "assumption"]), severity: z.number().int().min(1).max(5) })`.
  - `audit` is optional on `packSchema` and `overlaySchema`. `type AuditBlock`.
  - Pack-level checks, each with its own message:
    - every question contains `{city}`;
    - every `gains[].finding` is a generic finding key or one of this pack's signal keys;
    - every `gains[].estimates[]` is an estimate key of this pack's `roi`. Message: `audit gain "<finding>" names "<key>", which is not an ROI estimate of this pack`. A pack with `audit` but no `roi` must have no gains;
    - every `needs` key is a finding or signal key;
    - a `why_basis: "V"` signal has `why_source` and `why_url`.
- Produces (`merge.ts`): `const audit = overlay.audit ?? base.audit`. An overlay's block replaces the base's whole, like `roi`.
- Produces (data):
  - **`packs/overlays/med-spa.json`.**
    - Fields: `key: "med-spa"`, `name: "Med spa"`, `base: "appointment"`, `version: 1`, `compliance_flags: ["hipaa", "before_after_media"]` (MS §10).
    - The ROI block of spec §6: unit `{ input: "average_ticket", label: "treatment" }`; estimates `faster_lead_response`, `no_show_savings`, `reactivation_revenue`, `staff_hours_saved`.
    - The `audit` block:
      - `search_term: "med spa"`;
      - `test_question: "Do you have consult openings this week?"`;
      - three questions with `{city}`;
      - `offers: ["membership", "financing"]`;
      - signals `no_before_after_gallery` (need ends "with written photo consent"), `no_provider_credentials`, `no_consult_booking`;
      - gains `call_not_answered`, `after_hours_not_answered`, `no_online_booking` and `no_consult_booking` → `faster_lead_response`;
      - the `no_online_booking` signal's `why`: the Zenoti 79% survey line, vendor-biased, from MSP §1.
  - **`audit` blocks for the trades and law**, with signals from spec §5.14:
    - `hvac`: search term "HVAC contractor"; offers plan and financing; gains for the call lacks → `missed_calls_recovered`.
    - `plumbing`: search term "plumber"; same shape as hvac.
    - `roofing`: offers financing; gains → `speed_to_lead`.
    - `law-firm`: gains for the call lacks → `missed_calls_recovered`; `no_web_form` and `text_no_reply` → `faster_form_and_chat_response`.
    - No gains for reviews: "Reviews are not given a dollar value" (`docs/research/industries/appointment-based/_shared.md` line 91).
  - **`packs/overlays/ai-agency.json`.** The deal field `industry` options become `["HVAC", "Plumbing", "Roofing", "Law firm", "Med spa", "Other"]`, so `prefillDraft` finds the med-spa pack by name.
- Produces (SQL, migration `healthcare_pack_guard`): `private.refuse_healthcare_pack() returns trigger` and trigger `refuse_healthcare_pack before insert or update of pack_key on public.clients`. It raises `BA006` "This pack needs the healthcare setup first." when `exists (select 1 from public.packs p where p.key = new.pack_key and p.definition -> 'compliance_flags' ? 'hipaa')`. Execute is revoked from `public, anon, authenticated, service_role`.
- RLS: no new table. `packs` stays select-only for members (rulings 1, 11). `clients` keeps its existing policies on `private.accessible_client_ids()` and `private.admin_client_ids()`; the guard is a trigger, not a policy.
- **Verify first:** open each med-spa input's source page (MS §12). Give `research_basis: "V"` and `basis: "sourced"` only to a figure read on its page in this task, with the date in `note`. Otherwise use `basis: "assumption"` with the research basis found and a note (ruling PG5; the schema needs a note when the research basis is not V). Record each input's outcome in the task report.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/business-audit/checks.test.ts
test("every finding has a check, a kind, a severity from 1 to 5 and a need that passes the claims check", ...)
test("the 2e strengths: call, text and review lacks are 4, no online booking is 3", ...)
test("live findings are exactly the Google profile and nearby-review ones", ...)
// tests/unit/packs/schema.test.ts
test("an audit gain naming an estimate the pack does not have is refused", ...)
test("an audit question without {city} is refused", ...)
test("an audit need for an unknown finding key is refused", ...)
test("a V signal without a source or link is refused", ...)
// tests/unit/packs/merge.test.ts
test("an overlay's audit block replaces the base's whole", ...)
// tests/unit/packs/content.test.ts
test("med-spa estimates match MS §3 before its rounding to $10: $1,166–$4,663, $1,134–$2,916, $864–$1,728", ...)
test("every audit string passes the claims check", ...)           // questions, test questions, signals, needs: claimProblems(x) is []
test("hvac, plumbing, roofing, law-firm and med-spa have an audit block, and the ai-agency industry list names each", ...)
```

```sql
-- supabase/tests/healthcare_pack_guard.test.sql (superuser; fx holds agency a1 and client a; a pack row med-spa v1 with compliance_flags ["hipaa"])
select throws_ok($$insert into clients (agency_id, name, pack_key, pack_version) select a1, 'Spa', 'med-spa', 1 from fx$$, 'BA006', 'This pack needs the healthcare setup first.', 'a client cannot be created on a hipaa pack');
select throws_ok($$update clients set pack_key = 'med-spa', pack_version = 1 where id = (select a from fx)$$, 'BA006', null, 'a client cannot be moved to a hipaa pack');
select lives_ok($$insert into clients (agency_id, name, pack_key, pack_version) select a1, 'Shop', 'hvac', 1 from fx$$, 'other packs are unaffected');
select is((select has_function_privilege(r, 'private.refuse_healthcare_pack()', 'execute') from unnest(array['anon', 'authenticated', 'service_role']) r limit 1), false, 'no API role runs the guard function');
```

- [ ] **Step 2: Run** `npm test -- tests/unit/packs tests/unit/business-audit/checks.test.ts`, then `npx supabase db reset && npm run seed:packs && npm run test:db`. Expected: FAIL.
- [ ] **Step 3: Create the migration** with `npx supabase migration new healthcare_pack_guard`, then implement the Interfaces. Add `BA006` to `CODE_MESSAGES`.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add packs/overlays/med-spa.json packs/overlays/hvac.json packs/overlays/plumbing.json packs/overlays/roofing.json packs/overlays/law-firm.json packs/overlays/ai-agency.json src/lib/business-audit/checks.ts src/lib/packs/schema.ts src/lib/packs/merge.ts src/lib/actions/common.ts supabase/migrations/*_healthcare_pack_guard.sql supabase/tests/healthcare_pack_guard.test.sql tests/unit/business-audit/checks.test.ts tests/unit/packs/schema.test.ts tests/unit/packs/merge.test.ts tests/unit/packs/content.test.ts src/lib/database.types.ts`, then `git commit -m "feat(packs): audit blocks, a med-spa overlay for audits and proposals, and a guard that keeps healthcare packs off client accounts"`.

---

### Task 2: Audit tables, RLS and the evidence bucket

**Files:**
- Create: `supabase/migrations/<stamp>_business_audit_tables.sql`, `supabase/tests/business_audits.test.sql`
- Modify: `supabase/tests/{rls,schema,access}.test.sql`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: `private.accessible_client_ids()`, `private.admin_client_ids()`, `private.admin_agency_ids()`, `private.set_updated_at()`; the composite keys `companies (client_id, id)` and `opportunities (client_id, id)`.
- Produces (SQL). Every table:
  - has `id bigint generated always as identity primary key`, `created_at`, `updated_at` and the `set_updated_at` trigger;
  - has RLS enabled;
  - starts with `revoke all … from anon, authenticated, service_role`;
  - gets `grant select … to authenticated` and `grant select, insert, update, delete … to service_role`;
  - has no write grant for `authenticated`: functions write (Tasks 3, 7, 9, 10).

  Every child table has `client_id`, `audit_id` and the FK `(client_id, audit_id)` → `business_audits (client_id, id)` on delete cascade, with index `(client_id, audit_id)`.
  - **`business_audits`.**
    - Columns: `client_id` (FK clients, cascade); `company_id bigint not null` (FK `(client_id, company_id)` → companies, cascade); `opportunity_id bigint` (FK `(client_id, opportunity_id)` → opportunities, `on delete set null (opportunity_id)`); `url text not null check (url ~ '^https?://[^/\s]+' and length(url) <= 2048)`; `pack_key text`; `place_id text check (length(place_id) <= 300)`; `status text not null default 'running' check (status in ('running', 'review', 'done', 'failed'))`; `requested_by uuid`, `reviewed_by uuid` (FK auth.users, set null); `started_at timestamptz not null default now()`; `reviewed_at timestamptz`; `report jsonb check (report is null or (jsonb_typeof(report) = 'object' and octet_length(report::text) <= 200000))`; `cost_micros bigint not null default 0 check (cost_micros >= 0)`.
    - Keys: unique `(client_id, id)`; partial unique `business_audits_one_running (client_id, company_id) where status = 'running'` (BA004).
    - Indexes on `(client_id, company_id)`, `(client_id, opportunity_id)`, `(requested_by)`, `(reviewed_by)`.
    - Trigger `business_audit_report_frozen`: once `report` is set, it and `status = 'done'` cannot change (`22023`).
  - **`business_audit_checks`.** `check_key text not null check (check_key in (…the 14 CHECK_KEYS…))`; `status text not null check (status in ('queued', 'running', 'done', 'skipped', 'failed', 'person'))`; `reason_code text check (reason_code ~ '^[A-Z_]{3,40}$')`; `result jsonb not null default '{}' check (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 50000)`; `attempts smallint not null default 0`; `locked_until timestamptz`; `cost_micros bigint not null default 0`. Unique `(audit_id, check_key)`; index `business_audit_checks_due (status, locked_until) where status = 'queued'`.
  - **`business_audit_evidence`.** `check_key`; `kind text not null check (kind in ('page', 'pages_read', 'screenshot', 'api', 'quote', 'person'))`; `url text check (url is null or url ~ '^https?://')`; `pages text[] check (pages is null or cardinality(pages) <= 15)`; `captured_at timestamptz not null`; `quote text check (char_length(quote) <= 200)`; `content_sha256 bytea check (content_sha256 is null or octet_length(content_sha256) = 32)`; `storage_path text check (storage_path is null or storage_path like client_id::text || '/' || audit_id::text || '/%')`; `note text check (char_length(note) <= 300)`; `recorded_by uuid` (FK set null). Unique `(client_id, id)`.
  - **`business_audit_findings`.**
    - Columns: `company_id bigint not null` (FK `(client_id, company_id)` → companies, cascade); `check_key`; `key text not null check (key ~ '^[a-z0-9_]{1,60}$')`; `kind text not null check (kind in ('lack', 'ok', 'info'))`; `severity smallint not null check (severity between 1 and 5)`; `sentence text not null check (char_length(sentence) between 1 and 300)`; `values jsonb not null default '[]' check (jsonb_typeof(values) = 'array')`; `evidence_ids bigint[] not null default '{}'`; `status text not null default 'open' check (status in ('open', 'dismissed'))`; `dismissed_reason text check (char_length(dismissed_reason) <= 300)`; `dismissed_by uuid`; `measured_at timestamptz not null`. Check `status = 'open' or dismissed_reason is not null`. Index `(client_id, company_id, kind, status)`.
    - Trigger `business_audit_finding_evidence` (`private.business_audit_finding_evidence()`, before insert or update): a `lack` needs at least one id, and every id must be a `business_audit_evidence` row of the same `(client_id, audit_id)`. Otherwise `BA005` "Every gap needs its evidence."
  - **`business_audit_tests`.** `channel text not null check (channel in ('call', 'text', 'form'))`; `to_number text check (to_number ~ '^\+[1-9][0-9]{1,14}$')`, required for call and text; `placed_at timestamptz not null`; `placed_by uuid` (FK set null); `outside_hours boolean`; `outcome text not null check (outcome in ('answered_live', 'voicemail', 'rang_out', 'busy', 'phone_menu', 'not_textable', 'not_delivered', 'replied', 'auto_reply', 'no_reply', 'waiting'))`; `answer_seconds int check (answer_seconds between 0 and 600)`; `reply_at timestamptz check (reply_at is null or reply_at >= placed_at)`; `checked_until timestamptz`; `note text check (char_length(note) <= 300)`; `evidence_id bigint` (FK `(client_id, evidence_id)` → evidence, `on delete set null (evidence_id)`).
  - **`business_audit_observations`.** `check_key text not null check (check_key in ('reviews', 'ads', 'social'))`; `field text not null check (field ~ '^[a-z0-9_:]{1,60}$')`; `value jsonb not null check (octet_length(value::text) <= 500)`; `seen_at timestamptz not null`; `seen_by uuid` (FK set null); `evidence_id bigint` (FK as in tests). Unique `(audit_id, field)`.
  - **`business_audit_optouts`.** `agency_id` (FK agencies, cascade); `domain text not null check (domain ~ '^[a-z0-9.-]{1,253}$')`; `reason text check (char_length(reason) <= 300)`; `created_by uuid` (FK set null). Unique `(agency_id, domain)`. Policy select: `agency_id = any (array(select private.admin_agency_ids()))`.
  - **Policies.** For the six client tables: select `client_id = any (array(select private.accessible_client_ids()))`.
  - **Storage.** Bucket `audit-evidence`: `public false`, `file_size_limit 5242880`, `allowed_mime_types ['image/png', 'image/jpeg', 'image/webp']`. Policies on `storage.objects` for `authenticated`:
    - select and insert: `bucket_id = 'audit-evidence' and (storage.foldername(name))[1] ~ '^[0-9]+$' and ((storage.foldername(name))[1])::bigint = any (array(select private.accessible_client_ids()))`;
    - delete: the same with `admin_client_ids()`;
    - no update.
- RLS: as above. `private.accessible_client_ids()` lets staff assigned to the Trifecta client read audits, `private.admin_client_ids()` limits object deletes, and `private.admin_agency_ids()` limits opt-outs to owners and admins. Nobody writes the tables through the API.
- **Verify first:** in the local Supabase version, read `storage.buckets`' columns and the `storage.foldername` helper (https://supabase.com/docs/guides/storage/security/access-control). Record the version.

- [ ] **Step 1: Write the failing pgTAP test** `business_audits.test.sql`.
  - Fixtures: agency 1 with client A (`ai-agency`, the Trifecta client) and client B (`hvac`); a company and a deal on A; an audit on A with one evidence row; a second audit on A with its own evidence. Agency 2 with client C.
  - Members: M owner, D admin, T staff assigned to A, S staff assigned to B only, M2 on agency 2.

```sql
-- as superuser, so the trigger refuses, not RLS
select throws_ok($$insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, measured_at) select a, au1, co, 'booking', 'no_online_booking', 'lack', 3, 'x', now() from fx$$, 'BA005', 'Every gap needs its evidence.', 'a lack without evidence is refused with BA005');
select throws_ok($$insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at) select a, au1, co, 'booking', 'no_online_booking', 'lack', 3, 'x', array[ev2], now() from fx$$, 'BA005', null, 'evidence from another audit does not count');
select lives_ok($$insert into business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at) select a, au1, co, 'booking', 'no_online_booking', 'lack', 3, 'x', array[ev1], now() from fx$$, 'a lack with its own audit''s evidence is kept');
-- as T, S, M2, O
select isnt_empty($$select 1 from business_audits where client_id = (select a from fx)$$, 'staff assigned to the Trifecta account read its audits');
select is_empty($$select 1 from business_audits$$, 'staff not assigned to the Trifecta account read no audit row');
select is_empty($$select 1 from business_audit_evidence$$, 'another agency reads nothing');
select throws_ok($$insert into business_audits (client_id, company_id, url) select a, co, 'https://x.example' from fx$$, '42501', null, 'no one writes audit tables directly');
-- as superuser: freeze
select throws_ok($$update business_audits set report = '{"v":2}' where id = (select au_done from fx)$$, '22023', null, 'a frozen report cannot change');
select throws_ok($$insert into business_audits (client_id, company_id, url) select a, co, 'https://y.example' from fx$$, '23505', null, 'one running audit per company');
select is((select count(*) from business_audit_checks where audit_id = (select au1 from fx)), 0::bigint, 'deleting an audit removes its rows');  -- after delete
```

- [ ] **Step 2: Extend the guards** (Global Constraints).
  - In `rls.test.sql`, fixture rows for the seven tables, and the verb `case` gains them under `'SELECT'`.
  - In `schema.test.sql`, the grant-matrix `case` gains them under `'authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE'`.
  - In `access.test.sql`, rows for clients A, B and C in the six client tables.
- [ ] **Step 3: Run** `npx supabase db reset && npm run test:db`. Expected: FAIL.
- [ ] **Step 4: Create the migration** with `npx supabase migration new business_audit_tables`, then implement the Interfaces.
- [ ] **Step 5: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 6: Commit** `git add supabase/migrations/*_business_audit_tables.sql supabase/tests/business_audits.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql src/lib/database.types.ts`, then `git commit -m "feat(audits): audit, check, evidence, finding, test and observation tables behind RLS, with a private evidence bucket"`.

---

### Task 3: Functions for people and the opt-out list

**Files:**
- Create: `supabase/migrations/<stamp>_business_audit_functions.sql`, `supabase/tests/business_audit_functions.test.sql`, `src/lib/actions/business-audits.ts`, `tests/unit/actions/business-audits.test.ts`
- Modify: `src/lib/actions/common.ts` (`BA001`–`BA005`, `BA007`), `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 2 tables; `private.require_client_access`, `private.require_client_admin`, `private.is_agency_admin`, `private.audit(...)` (Team & roles); `CHECK_KEYS`, `FINDINGS` (Task 1).
- Produces (SQL). Each is a `public` definer that starts with the access check, revokes from `public, anon` and grants to `authenticated`.
  - **`business_audit_start(p_client_id bigint, p_url text, p_company_id bigint, p_company_name text, p_opportunity_id bigint, p_pack_key text, p_place_id text) returns bigint`.** In order:
    1. `require_client_access`.
    2. The client's `pack_key` is `ai-agency`, else `BA001`.
    3. The URL's host, lower case without `www.`, is not in `business_audit_optouts` for the client's agency, else `BA002`.
    4. This month's audits across the agency's clients are fewer than 200, else `BA003`. The SQL comment names `AUDIT_MONTHLY_CAP` (Task 4).
    5. The company is `p_company_id` of this client, or a new company (`p_company_name`, domain = host).
    6. The opportunity, when given, belongs to this client.
    7. Insert the audit. A `23505` on `business_audits_one_running` becomes `BA004`.
    8. Insert the 14 check rows. `queued`: speed, search, answers, booking, tools, offers, basics, industry, social. `person`: response, ads, and reviews when `p_place_id` is set. `done` with reason `LIVE`: profile and competitors when `p_place_id` is set. Without a place, competitors and reviews are `skipped` with reason `NO_PLACE`, and profile is `done` with a `person` evidence row ("No Google listing chosen", the caller, now) and the stored lack `profile_not_found` (severity 2, spec §5.7).
    9. Insert the person tasks of spec §4.3, assigned to the caller, with `opportunity_id` set and the company name in the title. The after-hours call is due at 19:30 today in the client's time zone [A, `AFTER_HOURS_CALL_LOCAL`].
    10. Write a `system` activity "Audit started" on the deal, when there is one.
    11. Return the id.
  - **`business_audit_test_log(p_client_id bigint, p_audit_id bigint, p_channel text, p_to_number text, p_placed_at timestamptz, p_outside_hours boolean, p_outcome text, p_answer_seconds int, p_reply_at timestamptz, p_note text, p_storage_path text) returns bigint`.**
    - The audit's status is `running` or `review`, else `22023` "This audit is reviewed; start a new one".
    - `BA007` when `p_placed_at > now() + interval '1 minute'`, or `p_reply_at < p_placed_at`, or `p_reply_at > now() + interval '1 minute'`.
    - Inserts a `person` evidence row (note, `storage_path`, `recorded_by` = caller) and the test row.
    - For a call that rang out, went to voicemail, was busy or hit a phone menu, it adds the task "Audit: check for a call back" due `p_placed_at + 48 hours` (`CALLBACK_WINDOW_HOURS`).
  - **`business_audit_observe(p_client_id bigint, p_audit_id bigint, p_check_key text, p_field text, p_value jsonb, p_seen_at timestamptz, p_note text, p_storage_path text) returns bigint`.** It upserts on `(audit_id, field)` with a new `person` evidence row. `BA007` when `p_seen_at` is in the future.
  - **`business_audit_findings_replace(p_client_id bigint, p_audit_id bigint, p_check_key text, p_findings jsonb) returns void`.** It is only for `response`, `reviews`, `ads` and `social` (else `22023`; automated findings are the worker's). It deletes that check's open findings and inserts the new ones, keeping dismissed ones and their reasons. The evidence trigger guards each lack. It sets the check `done` once at least one row exists for it (a test for `response`, an observation for the others); until then the check stays `person`.
  - **`business_audit_finding_dismiss(p_client_id bigint, p_finding_id bigint, p_reason text, p_dismiss boolean) returns void`.** The audit must not be frozen (`22023`). Dismissing needs a reason of 3 to 300 characters.
  - **`business_audit_review(p_client_id bigint, p_audit_id bigint, p_report jsonb) returns void`.** The status must be `review` (`22023` otherwise). `BA005` if any open lack has no evidence. It stores `report`, sets `status = 'done'`, `reviewed_at` and `reviewed_by`, and writes the activity "Audit reviewed: N gaps found" on the deal, where N is the count of open lacks.
  - **`business_audit_delete(p_client_id bigint, p_audit_id bigint) returns void`.** `require_client_admin` (`CR007` for staff). It writes `private.audit(agency, client, 'business_audit.deleted', 'business_audit', p_audit_id::text, null, null, auth.uid())`.
  - **`business_audit_optout_set(p_agency_id bigint, p_domain text, p_on boolean, p_reason text) returns void`.** `private.is_agency_admin(p_agency_id)`, else `CR007`. It upserts or deletes, and writes `private.audit(p_agency_id, null, 'audit_optout.added' | 'audit_optout.removed', 'business_audit_optout', p_domain, …)`.
- Produces (TS, `"use server"`, `src/lib/actions/business-audits.ts`). Each validates with zod through `begin`, takes the actor from the session and maps errors with `dbFailure`:
  - `startBusinessAudit(input: { client_id: number; url: string; company_id: number | null; company_name: string; opportunity_id: number | null; pack_key: string | null; place_id: string | null }): Promise<ActionResult<{ audit_id: number }>>`. `url` is normalised by `normaliseAuditUrl` (Task 4); a bad URL gets "Enter the website address, like https://example.com".
  - `logAuditTest(...)`, `recordAuditObservation(...)`, `dismissAuditFinding(...)`, `deleteBusinessAudit(...)`, `setSiteOptOut(...)`, with the matching shapes.
  - `CODE_MESSAGES` gains `BA001`–`BA005` and `BA007`.
- RLS: every function checks access first: `private.require_client_access` (built on `private.accessible_client_ids()`), or `private.require_client_admin` (on `private.admin_client_ids()`) for delete, or `private.is_agency_admin` (on `private.admin_agency_ids()`) for opt-outs. Writes happen only through these functions, and the tables keep their select-only grants.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/business_audit_functions.test.sql (fixtures as Task 2)
select throws_ok($$select business_audit_start((select b from fx), 'https://x.example', null, 'X', null, null, null)$$, 'BA001', null, 'an audit outside the agency''s own account is refused with BA001');
select throws_ok($$select business_audit_start((select a from fx), 'https://optedout.example/page', null, 'X', null, null, null)$$, 'BA002', null, 'an opted-out site is refused');
-- 200 audits this month inserted as superuser for agency 1
select throws_ok($$select business_audit_start((select a from fx), 'https://new.example', null, 'N', null, null, null)$$, 'BA003', null, 'the monthly cap stops the 201st audit');
select throws_ok($$select business_audit_start((select a from fx), 'https://lumen.example', (select co from fx), 'L', null, null, null)$$, 'BA004', null, 'a second running audit of one company is refused');
select is((select count(*) from business_audit_checks where audit_id = (select business_audit_start((select a from fx), 'https://z.example', null, 'Z', null, 'hvac', 'ChIJ_test'))), 14::bigint, 'a start creates the 14 checks');
select is((select string_agg(title, '|' order by title) like '%test call after hours%' from tasks where client_id = (select a from fx)), true, 'a start creates the person tasks');
select throws_ok($$select business_audit_test_log((select a from fx), (select au1 from fx), 'call', '+12125551234', now() + interval '1 hour', null, 'rang_out', null, null, null, null)$$, 'BA007', null, 'a test in the future is refused');
select lives_ok($$select business_audit_test_log((select a from fx), (select au1 from fx), 'call', '+12125551234', now() - interval '1 hour', false, 'rang_out', null, null, null, null)$$, 'a missed call is logged');
select is((select count(*) from tasks where title like 'Audit: check for a call back%' and due_at > now() + interval '46 hours'), 1::bigint, 'a missed call creates the call-back check due 48 hours after it');
select throws_ok($$select business_audit_findings_replace((select a from fx), (select au1 from fx), 'speed', '[]')$$, '22023', null, 'people cannot replace automated findings');
-- as T (staff assigned to A)
select throws_ok($$select business_audit_delete((select a from fx), (select au1 from fx))$$, 'CR007', null, 'staff cannot delete an audit (CR007)');
select throws_ok($$select business_audit_optout_set((select a1 from fx), 'x.example', true, 'asked')$$, 'CR007', null, 'staff cannot change the opt-out list');
-- as M2
select throws_ok($$select business_audit_test_log((select a from fx), (select au1 from fx), 'call', '+12125551234', now(), null, 'answered_live', 3, null, null, null)$$, '42501', null, 'another agency cannot log a test');
-- as D: delete is audited
select is((select action from audit_log order by id desc limit 1), 'business_audit.deleted', 'a deleted audit is in the audit log');
-- catalog: every new public function revokes anon
```

```ts
// tests/unit/actions/business-audits.test.ts (fake-supabase)
test("starts an audit with the session's client and a normalised URL", ...)   // rpc business_audit_start { p_url: "https://lumen.example/" }
test("a bad URL is refused before any call", ...)
test.each(["BA001", "BA002", "BA003", "BA004", "BA007"])("%s maps to its message", ...)
test("a dismissal without a reason is refused before any call", ...)
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, then `npm test -- tests/unit/actions/business-audits.test.ts`. Expected: FAIL.
- [ ] **Step 3: Create the migration** with `npx supabase migration new business_audit_functions`, then implement the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_business_audit_functions.sql supabase/tests/business_audit_functions.test.sql src/lib/actions/business-audits.ts src/lib/actions/common.ts tests/unit/actions/business-audits.test.ts src/lib/database.types.ts`, then `git commit -m "feat(audits): start, test log, observations, dismissals, review, delete and the opt-out list, each behind an access check"`.

---

### Task 4: The reader

**Files:**
- Create: `src/lib/business-audit/{thresholds,robots,parse,pick,reader}.ts`, `tests/unit/business-audit/{robots,parse,pick,reader}.test.ts`, `tests/fixtures/business-audit/pages/*.html`
- Modify: `src/lib/automation/net.ts` (export the pinned lookup), `tests/unit/automation/net.test.ts`, `package.json`, `package-lock.json`

**Interfaces:**
- Consumes: `isBlockedAddress` and the lookup guard inside `createSafePost` (`src/lib/automation/net.ts`, EP Task 12).
- Produces:
  - **`net.ts`.** Exports the existing guard as `checkedLookup(lookup?: typeof dns.lookup): typeof dns.lookup`, with no behaviour change, so the existing net tests stay green. Adds one test: `checkedLookup refuses a host with one private address among public ones`.
  - **`thresholds.ts`.** Every [A] constant of this plan, each with its reason in a comment: `READER_MAX_BYTES = 2 * 1024 * 1024`, `READER_TIMEOUT_MS = 10_000`, `READER_MAX_PAGES = 15`, `READER_MAX_REDIRECTS = 3`, `READER_MIN_GAP_MS = 1_000`, `ROBOTS_MAX_BYTES = 500 * 1024` (RFC 9309 §2.5 [S]), `AUDIT_MONTHLY_CAP = 200`, `AFTER_HOURS_CALL_LOCAL = "19:30"`, `CALLBACK_WINDOW_HOURS = 48`, `TEXT_SLOW_MINUTES = 60`, `REVIEW_STALE_DAYS = 90`, `REVIEW_REPLY_SHARE_MIN = 0.5`, `SOCIAL_STALE_DAYS = 30`, `ACCESSIBILITY_MIN = 90`, `GOOGLE_VIEWS_PER_AUDIT = 2`, `ANSWER_TOKENS_IN = 10_000`, `ANSWER_TOKENS_OUT = 500`, `RETENTION_MONTHS = 13`, `FINDING_RECHECK_DAYS = 30` (OB). `BOT_TOKEN = "TrifectaAuditBot"`.
  - **`robots.ts`** (pure, RFC 9309 [S]):
    - `parseRobots(text: string): RobotsRules`. It reads groups, `user-agent`, `allow` and `disallow`, with the `*` and `$` patterns. `crawl-delay` is read as a number. Parsing stops at `ROBOTS_MAX_BYTES`.
    - `robotsFrom(status: number | null, body: string | null): RobotsRules`. A 4xx means no rules. A 5xx or `null` (no answer) means disallow all.
    - `isAllowed(rules: RobotsRules, path: string, token = BOT_TOKEN): boolean`. Our token's group wins over `*`, the longest match wins, and Allow wins a tie.
    - `crawlDelayMs(rules: RobotsRules, token = BOT_TOKEN): number`.
  - **`parse.ts`** (pure, with `parse5`).
    - `type ParsedPage = { url: string; title: string | null; description: string | null; h1: string[]; robots_meta: string | null; links: { href: string; text: string }[]; script_hosts: string[]; iframe_hosts: string[]; forms: number; tel: string[]; sms: string[]; text: string; json_ld_types: string[]; local_business: { name: boolean; address: boolean; phone: boolean } | null }`.
    - `parsePage(url: string, html: string): ParsedPage`. `text` is the visible text, normalised and capped at 200 KB. Links are resolved against the URL.
    - `normaliseAuditUrl(input: string): string | null`. `http:` and `https:` only; it lower-cases the host, drops the fragment and the query, and adds `/` when there is no path.
    - `siteHost(url: string): string`: the host without `www.`.
  - **`pick.ts`** (pure). `pickPages(home: ParsedPage, sitemapUrls: string[], max = READER_MAX_PAGES): string[]`. It takes same-site links and sitemap URLs, ranks them by the words in `PICK_WORDS` (book, schedule, appointment, consult, pricing, prices, services, about, team, providers, financing, membership, plans, gallery, before-after, contact, faq, reviews, emergency), and drops query strings and files.
  - **`reader.ts`** (`import "server-only"`).
    - `type ReaderCode = "READER_URL_REFUSED" | "READER_ADDRESS_REFUSED" | "READER_TOO_LARGE" | "READER_TIMEOUT" | "READER_NOT_HTML" | "READER_REDIRECT_REFUSED" | "ROBOTS_DISALLOWED"`.
    - `type PageResult = { url: string; final_url: string; status: number; fetched_at: string; html: string | null; sha256: string | null; code: ReaderCode | null }`.
    - `createReader(opts?: { lookup?: typeof dns.lookup; request?: typeof https.request; httpRequest?: typeof http.request; sleep?: (ms: number) => Promise<void>; now?: () => Date }): Reader`.
    - `Reader.robots(origin: string): Promise<RobotsRules>` and `Reader.page(url: string, rules: RobotsRules): Promise<PageResult>`.
    - Rules (spec §14):
      - `http:` on port 80 and `https:` on port 443 only;
      - `checkedLookup` on every connection;
      - at most `READER_MAX_REDIRECTS` redirects, each re-checked, and only within the same site (`siteHost`) or from http to https;
      - no cookies and no auth headers;
      - `User-Agent: TrifectaAuditBot/1.0 (+<AUDIT_BOT_INFO_URL>)`;
      - `text/html` only;
      - the body read up to `READER_MAX_BYTES`, after which the page is cut and marked `READER_TOO_LARGE`;
      - a timeout of `READER_TIMEOUT_MS`;
      - at least the larger of `READER_MIN_GAP_MS` and the crawl delay between requests to one host;
      - a robots-closed path returns `ROBOTS_DISALLOWED` without connecting.
    - `AUDIT_BOT_INFO_URL` comes from the environment ("For Renan" item 3). When it is unset, the agent string carries no URL.
  - **Dependency.** `npm install --save-exact parse5@8.0.1` (MIT, https://www.npmjs.com/package/parse5).
- RLS: no table and no database access. Audit rows stay reachable only through Task 2's `private.accessible_client_ids()` policies.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/business-audit/robots.test.ts
test("robots: the TrifectaAuditBot group wins over *", ...)            // * disallows /, our group allows / → allowed
test("robots: the longest match wins and Allow wins a tie", ...)
test("robots: a 5xx or no answer disallows everything", ...)
test("robots: a 4xx allows everything", ...)
test("robots: $ and * patterns match as RFC 9309 says", ...)
test("robots: parsing stops at 500 KiB", ...)
// tests/unit/business-audit/parse.test.ts
test("parsePage reads title, description, h1, links, script hosts, forms, tel and sms links, and LocalBusiness data", ...)
test.each([["lumen.example", "https://lumen.example/"], ["HTTP://Lumen.Example/a?b=1#c", "http://lumen.example/a"], ["ftp://x", null], ["javascript:alert(1)", null]])("normaliseAuditUrl(%j) is %j", ...)
// tests/unit/business-audit/pick.test.ts
test("pickPages keeps same-site pages, ranks booking and pricing first, drops queries and PDFs, and stops at 15", ...)
// tests/unit/business-audit/reader.test.ts (fake lookup and request)
test.each(["http://127.0.0.1/", "https://[::ffff:10.0.0.1]/", "https://lumen.example:8080/", "ftp://lumen.example/"])("the reader refuses %s", ...)
test("a host resolving to 169.254.169.254 is refused before connecting", ...)
test("a redirect to another site is refused", ...)
test("a redirect from http to https on the same site is followed", ...)
test("a page over 2 MB is cut and marked too large", ...)
test("a robots-closed page is not requested", ...)
test("two requests to one host are at least the crawl delay apart", ...)
test("the agent string names TrifectaAuditBot and sends no cookie", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/business-audit tests/unit/automation/net.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces and install `parse5`.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/business-audit/thresholds.ts src/lib/business-audit/robots.ts src/lib/business-audit/parse.ts src/lib/business-audit/pick.ts src/lib/business-audit/reader.ts src/lib/automation/net.ts tests/unit/automation/net.test.ts tests/unit/business-audit/robots.test.ts tests/unit/business-audit/parse.test.ts tests/unit/business-audit/pick.test.ts tests/unit/business-audit/reader.test.ts tests/fixtures/business-audit/pages package.json package-lock.json`, then `git commit -m "feat(audits): a public-page reader that obeys robots.txt and connects only to checked public addresses"`.

---

### Task 5: Fingerprints, signals and the site finding rules

**Files:**
- Create: `src/lib/business-audit/{fingerprints,signals,site-rules}.ts`, `tests/unit/business-audit/{fingerprints,site-rules}.test.ts`
- Modify: `tests/fixtures/business-audit/pages/*.html` (one page per fingerprint)

**Interfaces:**
- Consumes: `ParsedPage` (Task 4); `CATALOG` (`src/lib/proposals/catalog.ts`); `FINDINGS`, `AuditBlock` (Task 1); `claimProblems`; the thresholds.
- Produces:
  - **`fingerprints.ts`** (pure).
    - `type Fingerprint = { tool: string | null; kind: "booking" | "chat" | "form" | "reviews" | "site_builder" | "financing" | "texting" | "other"; hosts: string[]; link_patterns: string[]; source_url: string; checked: string }`. `tool` is a CAT `tool` name, or null for a non-catalog signal such as a med-spa booking platform.
    - `FINGERPRINTS: readonly Fingerprint[]`.
    - `detect(pages: ParsedPage[], requestHosts: string[]): Detection[]`, where `type Detection = { index: number; url: string; host_or_link: string }`.
  - **`signals.ts`** (pure). `findWords(pages: ParsedPage[], words: string[]): { url: string; quote: string } | null`, whole words only after `normalise`. The quote is at most 200 characters around the first hit.
  - **`site-rules.ts`** (pure). `siteFindings(input: { pages: ParsedPage[]; pagesRead: string[]; capturedAt: string; detections: Detection[]; requestHosts: string[]; pack: AuditBlock | null; https: { used: boolean; certificate_ok: boolean; redirects_to_https: boolean; hsts: boolean } }): DraftFinding[]`.
    - `type DraftEvidence = { kind: "page" | "pages_read"; url?: string; pages?: string[]; quote?: string; captured_at: string }`.
    - `type DraftFinding = { check_key: CheckKey; key: string; kind: "lack" | "ok" | "info"; severity: number; sentence: string; values: Labelled[]; evidence: DraftEvidence[] }`. `Labelled` uses the new kind `observed`, beside PG's kinds.
    - It covers `search` (§5.2), `booking` without the after-hours part (§5.4), `tools` (§5.11), `offers` (§5.12, only what `pack.offers` lists), `basics` without the speed-service part (§5.13), `industry` (§5.14, the pack's signals) and `social` links (§5.9).
    - Every absence carries a `pages_read` evidence with the list. Every sentence is a fixed template, for example `We did not find a way to book online on the ${n} pages we read on ${date}.`
- **Verify first.** For each fingerprint, open the vendor's own install or embed page and record its URL and the date in `source_url` and `checked`. A tool without such a page gets no fingerprint.
  - Scope for v1: every catalog tool that leaves a trace on a website. That is the chat, review, booking and form widgets, and the site builders (CAT groups "All-in-one CRM / marketing", "Reviews / texting / webchat", "Scheduling", "Forms", "Website", "Web chat").
  - Plus the med-spa booking platforms named in MS §7: Boulevard, Zenoti, Mindbody, Vagaro, Mangomint, Fresha, Square Appointments.
  - Plus the financing providers named in the packs' research (CareCredit, Sunbit, HVAC financing).
- RLS: no table and no database access. Audit rows stay reachable only through Task 2's `private.accessible_client_ids()` policies.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/business-audit/fingerprints.test.ts
test("every fingerprint has a vendor source URL and a checked date, and every tool name is a catalog tool", ...)
test.each(FINGERPRINTS.map((f, i) => [f.tool ?? f.kind, i]))("%s is detected on its fixture page", ...)
test("a host loaded only by a script (request list) is detected", ...)
// tests/unit/business-audit/site-rules.test.ts
test("an absence finding names the pages read", ...)
test("a booking widget seen means no no_online_booking finding", ...)
test("an offer the pack does not list is never a lack", ...)
test("med spa: no gallery, no credentials and no consult booking are lacks with the pack's sentences", ...)
test("no HTTPS, a bad certificate and no privacy page are lacks; HSTS missing alone is information", ...)
test("every finding sentence passes the claims check", ...)       // every template, filled with fixture values
test("a tool_seen finding carries the tool, the host and the page", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/business-audit`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces, with the "Verify first" record in the task report.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/business-audit/fingerprints.ts src/lib/business-audit/signals.ts src/lib/business-audit/site-rules.ts tests/unit/business-audit/fingerprints.test.ts tests/unit/business-audit/site-rules.test.ts tests/fixtures/business-audit/pages`, then `git commit -m "feat(audits): sourced tool fingerprints and site finding rules with evidence for every gap"`.

---

### Task 6: The speed service

**Files:**
- Create: `src/lib/business-audit/speed.ts`, `tests/unit/business-audit/speed.test.ts`, `tests/fixtures/business-audit/psi-*.json`

**Interfaces:**
- Consumes: `DraftFinding` (Task 5); the thresholds.
- Produces (`speed.ts`):
  - `type SpeedFacts = { run_at: string; score: number | null; field: { lcp_ms: number | null; inp_ms: number | null; cls: number | null } | null; viewport_ok: boolean | null; seo_score: number | null; accessibility_score: number | null; accessibility_failed: number; https_ok: boolean | null; request_hosts: string[]; screenshot: { mime: "image/jpeg" | "image/webp" | "image/png"; base64: string } | null }`.
  - `runSpeedTest(url: string, key: string, fetchImpl?: typeof fetch): Promise<SpeedFacts>`. It is one GET to `https://www.googleapis.com/pagespeedonline/v5/runPagespeed` with `url`, `strategy=MOBILE`, `category=PERFORMANCE`, `category=SEO`, `category=ACCESSIBILITY`, `category=BEST_PRACTICES` and `key`, a 60 s timeout and `cache: "no-store"`. Errors map to the codes `SPEED_HTTP_<status>`, `SPEED_TIMEOUT` and `SPEED_BAD_RESPONSE`.
  - `parseSpeed(json: unknown): SpeedFacts` (pure).
  - `speedFindings(facts: SpeedFacts, url: string): DraftFinding[]`. `speed_poor_field` uses the web.dev thresholds (LCP > 4000 ms, INP > 500 ms, CLS > 0.25 [S]). `speed_poor_lab` is a score of 0–49 (the Lighthouse bands [S]). Also `no_mobile_viewport`, and `accessibility_low` below `ACCESSIBILITY_MIN`.
  - Each threshold is a named constant whose comment carries its URL, from spec §5.1.
- **Verify first** (the Google docs, spec §5.1 [S]):
  - the query parameter names and casing;
  - the response paths `lighthouseResult.categories.*.score`, `lighthouseResult.audits['final-screenshot'].details.data` and `lighthouseResult.audits.viewport`;
  - the network request audit's name and shape;
  - `loadingExperience.metrics` keys for LCP, INP and CLS;
  - whether field data needs `originLoadingExperience` for small sites.

  Save one real response, with no key in it, as `tests/fixtures/business-audit/psi-real.json` when Renan's key is available. Otherwise build the fixtures from the documented shape and note it in the report.
- RLS: no table and no database access. Audit rows stay reachable only through Task 2's `private.accessible_client_ids()` policies.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/business-audit/speed.test.ts
test("parseSpeed reads the score, field metrics, viewport, accessibility, https, request hosts and the screenshot", ...)
test("a site with no field data gets no field finding and the 'too few real visits' note", ...)
test.each([[45, "speed_poor_lab"], [75, null], [95, null]])("a lab score of %d gives %s", ...)
test("an LCP of 4,100 ms at p75 is poor; 3,900 ms is not", ...)
test("runSpeedTest asks for mobile and the four categories and never sends the key to a log", ...)
test("an HTTP 429 maps to SPEED_HTTP_429", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/business-audit/speed.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/business-audit/speed.ts tests/unit/business-audit/speed.test.ts tests/fixtures/business-audit`, then `git commit -m "feat(audits): mobile speed, field data, accessibility and SEO facts from Google's speed service, with Google's own bands"`.

---

### Task 7: The worker

**Files:**
- Create: `supabase/migrations/<stamp>_business_audit_worker.sql`, `supabase/tests/business_audit_worker.test.sql`, `src/app/api/audit-worker/route.ts`, `src/lib/business-audit/{server,services,fixtures}.ts`, `src/lib/business-audit/fixtures/{site,psi,places,answers}.json`, `tests/integration/audit-worker.test.ts`
- Modify: `src/proxy.ts` (matcher), `tests/unit/proxy-matcher.test.ts`, `tests/unit/admin-client-guard.test.ts` (allow-list), `docs/superpowers/rulings/2026-10-07-core-crm-rulings.md` (ruling 55), `docs/go-live.md` (§3 Vault secrets, §6 Vercel), `.env.example`, `src/lib/actions/business-audits.ts` (kick after start), `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Tasks 2–6; `bearerMatches`, `failureCode` (`src/lib/sync/worker.ts`); `createAdminSupabase`; `scopedDb`; `private.call_sync_worker` as the model (`supabase/migrations/20261008053927_worker_cron_trim.sql`).
- Produces (SQL, migration `business_audit_worker`):
  - **`public.business_audit_claim(p_limit int) returns setof public.business_audit_checks`** (service role). It claims due checks `where status = 'queued' and (locked_until is null or locked_until < now())`, ordered by `id`, `for update skip locked`, at most `p_limit`. Each claim sets `status = 'running'`, a 90 s lease [A, `CHECK_LEASE_SECONDS`] and `attempts + 1`.
  - **`public.business_audit_check_save(p_client_id bigint, p_check_id bigint, p_lock timestamptz, p_status text, p_reason_code text, p_result jsonb, p_cost_micros bigint, p_evidence jsonb, p_findings jsonb) returns void`** (service role). It writes only when `locked_until = p_lock` (R44), else does nothing. A failure with `attempts < 2` goes back to `queued`.
    - It inserts the evidence, maps each finding's evidence indexes to the new ids, and replaces that check's open findings, keeping dismissed ones.
    - It adds `p_cost_micros` to the check and the audit.
    - When no check of the audit is `queued` or `running`, it sets the audit's `status = 'review'`.
  - **`private.call_audit_worker() returns bigint`**: a copy of `call_sync_worker` reading Vault `audit_worker_url` and the existing `worker_secret`, trimmed the same way, doing nothing when either is unset. Schedule `audit-worker` at `'* * * * *'`.
- Produces (TS):
  - **`services.ts`** (`server-only`). `type AuditServices = { reader: Reader; speed: (url: string) => Promise<SpeedFacts>; answers: AnswerService | null; places: PlacesService | null }`, where Tasks 9 and 11 fill the last two. `liveAuditServices()` reads `AUDIT_GOOGLE_API_KEY`. `auditServices()` returns `fixtureAuditServices()` when `process.env.AUDIT_SERVICES === "fixtures"`; it throws `AUDIT_FIXTURES_IN_PRODUCTION` when that is set and `NODE_ENV === "production"`.
  - **`fixtures.ts`.** `fixtureAuditServices()` serves the fixture site, speed, places and answers from `src/lib/business-audit/fixtures/*.json` with no network. Task 16's demo seed uses it too.
  - **`server.ts`** (`server-only`, service role, ruling 55).
    - `runAuditWorker({ admin, services, budgetMs = 45_000, now }): Promise<{ claimed: number; saved: number }>`. It claims up to 3 checks [A], and runs each by key:
      - **robots and pages** (`search`, `booking`, `tools`, `offers`, `basics`, `industry`, `social`): read robots.txt, the home page, the sitemap and the picked pages once per audit. They are cached in the `search` check row's `result.pages` (URLs, hashes, parsed facts, no HTML), which the other site checks read. Then `siteFindings`.
      - **`social`**: links found → status `person` (Task 10 records the post dates); none → `done` with the information finding `no_social_links`.
      - **texting**: when the pages show an `sms:` link or texting words, insert the task "Audit: send a test text" for the person who started the audit, through `scopedDb` (spec §4.3).
      - **`speed`**: skipped with `ROBOTS_DISALLOWED` when robots.txt closes the home page. Otherwise `services.speed`, then `speedFindings`. The screenshot is uploaded to `audit-evidence/<client_id>/<audit_id>/<uuid>.jpg` with the admin Storage client.
      - **`answers`**: Task 11.

      A demo agency (`agencies.is_demo`) always uses the fixture services. Errors are stored as codes only (`failureCode`).
    - `kickAuditWorker(): void` calls `after(() => runAuditWorker({ admin: createAdminSupabase(), services: auditServices(), budgetMs: 20_000 }).catch(…))`.
  - **`POST /api/audit-worker`**: `export const maxDuration = 60`. `WORKER_SECRET` is trimmed; missing → 500 "Audit worker not configured"; `bearerMatches` fails → 401. It returns `Response.json({ claimed, saved })`. `GET` → 405 with `Allow: POST`.
  - `startBusinessAudit` calls `kickAuditWorker()` after the insert commits.
  - **`src/proxy.ts`** matcher: add `api/audit-worker(?:/|$)` to the exclusions.
  - **Ruling 55**, after ruling 54 (or the next free number): "Ruling 55 (extends rulings 53 and 54): `src/app/api/audit-worker/route.ts` and `src/lib/business-audit/server.ts` join the service-role allow-list in `tests/unit/admin-client-guard.test.ts`; they reach the database through `scopedDb`, except `business_audit_claim`, which claims across clients by design, as `engine_claim` does; the audit worker never writes Google Places content (spec §7) — the audit worker runs without a user — cost if wrong: one more reviewed line in the allow-list."
  - **`docs/go-live.md`**: §3 Vault secret `audit_worker_url`; §6 Vercel variables `AUDIT_GOOGLE_API_KEY` (server-only, Production) and `AUDIT_BOT_INFO_URL`.
  - **`.env.example`**: `AUDIT_GOOGLE_API_KEY=` and `AUDIT_BOT_INFO_URL=`, each with a comment.
- RLS: the claim and save functions are service-role only, and the save is scoped to one client through `scopedDb`. People read results through Task 2's `private.accessible_client_ids()` policies.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/business_audit_worker.test.sql
select is((select count(*) from business_audit_claim(10)), 9::bigint, 'the claim takes the queued checks once');
select is((select count(*) from business_audit_claim(10)), 0::bigint, 'a leased check is not claimed again');
select lives_ok($$select business_audit_check_save((select a from fx), (select ck from fx), '2000-01-01', 'done', null, '{}', 0, '[]', '[]')$$, 'a save with a stale lease does nothing');
select is((select status from business_audit_checks where id = (select ck from fx)), 'running', 'and leaves the check as it was');
select is((select status from business_audits where id = (select au1 from fx)), 'review', 'the audit moves to review when its last automated check is saved');
select is((select array_agg(has_function_privilege(r, f, 'execute') order by f, r) from unnest(array['public.business_audit_claim(integer)']) f, unnest(array['anon', 'authenticated', 'service_role']) r), array[false, false, true], 'only the service role claims');
```

```ts
// tests/integration/audit-worker.test.ts (fixture services; local Supabase; R3)
test("the worker runs every automated check of a fixture audit and the audit moves to review", ...)
test("a robots-closed home page gets no page fetch and no speed call", ...)
test("an SSRF target is refused and the check fails with READER_ADDRESS_REFUSED", ...)   // real reader, audit url https://127.0.0.1
test("the speed screenshot lands in the client's folder of the evidence bucket", ...)
test("a demo agency's audit calls no live service", ...)
test("no log line carries a page's text, a URL query or a key", ...)
test("AUDIT_SERVICES=fixtures is refused in production", ...)
// tests/unit/proxy-matcher.test.ts: /api/audit-worker skips the proxy
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm run test:int -- tests/integration/audit-worker.test.ts`, `npm test -- tests/unit/proxy-matcher.test.ts tests/unit/admin-client-guard.test.ts`. Expected: FAIL.
- [ ] **Step 3: Create the migration** with `npx supabase migration new business_audit_worker`, then implement the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_business_audit_worker.sql supabase/tests/business_audit_worker.test.sql src/app/api/audit-worker/route.ts src/lib/business-audit/server.ts src/lib/business-audit/services.ts src/lib/business-audit/fixtures.ts src/lib/business-audit/fixtures src/lib/actions/business-audits.ts src/proxy.ts tests/unit/proxy-matcher.test.ts tests/unit/admin-client-guard.test.ts tests/integration/audit-worker.test.ts docs/superpowers/rulings/2026-10-07-core-crm-rulings.md docs/go-live.md .env.example src/lib/database.types.ts`, then `git commit -m "feat(audits): the audit worker, its cron and kick, fixture services for tests and demos, and ruling 55"`.

---

### Task 8: Audit screens and the opt-out page

**Files:**
- Create: `src/lib/business-audit/load.ts`, `src/components/business-audit/{new-audit-form,audit-checks,findings-review,audits-table,optouts-form}.tsx`, `src/app/(app)/clients/[clientId]/business-audits/{page,new/page,[auditId]/page,[auditId]/not-found}.tsx`, `src/app/(app)/agency/site-optouts/page.tsx`, `tests/e2e/business-audits.spec.ts`, `tests/unit/business-audit/load.test.ts`
- Modify: `src/components/app-sidebar.tsx` (Audits under the Trifecta account; Site opt-outs in the Agency section for owners and admins), `src/lib/shell.ts`, `src/lib/actions/business-audits.ts`, `playwright.config.ts` (`webServer.env` gains `AUDIT_SERVICES: "fixtures"`)

**Interfaces:**
- Consumes: Tasks 2, 3, 7; `getAgencyRole`, `hydrated(page)`, `createMember(email, { role, clientIds })` (`tests/e2e/users.ts`).
- Produces:
  - **`load.ts`** (RLS client):
    - `listAudits(clientId: number): Promise<AuditRow[]>`, with company name, status, gaps count and date;
    - `getAudit(clientId: number, auditId: number): Promise<AuditDetail | null>`, with checks, findings with evidence, tests and observations;
    - `latestReviewedAudit(clientId: number, companyId: number): Promise<{ id: number; reviewed_at: string } | null>`.
  - **Pages:**
    - `/clients/<id>/business-audits` (title "Audits") lists audits with "New audit". It answers `notFound()` unless the client's pack is `ai-agency` and the caller reaches it.
    - `/clients/<id>/business-audits/new` holds the form of spec §4.1, without the place step, which Task 9 adds. Optional `?deal=<id>` prefills the company and the deal.
    - `/clients/<id>/business-audits/<auditId>` shows:
      - the 14 checks with their status in words plus an icon ("Done", "Skipped: your site asks automated readers not to read this page", "Waiting on a person");
      - the findings grouped by part, each with its evidence;
      - a Dismiss form with a reason;
      - a Delete button for owners and admins.
    - `/agency/site-optouts` (owners and admins) has a domain list with Add and Remove, and a reason.
  - Every form uses `method="post"`. The page refreshes the check list every 10 s while a check is queued or running [A].
- RLS: pages read through the RLS client, so `private.accessible_client_ids()` decides what shows, and staff not assigned to the Trifecta client get a 404. The opt-out page reads through `private.admin_agency_ids()`.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/business-audit/load.test.ts (fake-supabase)
test("getAudit groups findings by part and attaches each finding's evidence", ...)
// tests/e2e/business-audits.spec.ts (describe.serial; owner M, staff T assigned to the Trifecta client, staff S not assigned; AUDIT_SERVICES=fixtures in the web server env)
test("owner starts an audit from a URL; the fixture worker run fills the checks and findings", async ({ page }) => { /* New audit → https://lumen.example → kick → reload → "Done" on search, booking, tools */ });
test("a dismissed finding needs a reason and leaves the list", async ({ page }) => {});
test("staff assigned to the Trifecta account see the audit; staff not assigned get a 404 at the audits page", async ({ page }) => {});
test("owner adds a site opt-out and a new audit of that site is refused with the BA002 message", async ({ page }) => {});
```

- [ ] **Step 2: Run** `npm test -- tests/unit/business-audit/load.test.ts`, `npx playwright test tests/e2e/business-audits.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: A1 gate:** `npm run gen:types && npm run typecheck && npm run lint && npm test && npm run test:int && npm run test:db && npm run test:e2e`. Expected: all PASS; record the counts.
- [ ] **Step 5: Commit** `git add src/lib/business-audit/load.ts src/components/business-audit "src/app/(app)/clients/[clientId]/business-audits" "src/app/(app)/agency/site-optouts/page.tsx" src/components/app-sidebar.tsx src/lib/shell.ts src/lib/actions/business-audits.ts playwright.config.ts tests/unit/business-audit/load.test.ts tests/e2e/business-audits.spec.ts`, then `git commit -m "feat(audits): audits list, new audit, the audit page with evidence and dismissals, and the site opt-out list"`.

---

## Phase A2

### Task 9: Google live data, the usage meter and the place step

**Files:**
- Create: `src/lib/business-audit/{google,live}.ts`, `src/components/business-audit/{place-picker,live-google-panel}.tsx`, `supabase/migrations/<stamp>_business_audit_usage.sql`, `supabase/tests/business_audit_usage.test.sql`, `tests/unit/business-audit/live.test.ts`, `tests/integration/audit-google.test.ts`
- Modify: `src/lib/business-audit/{services,fixtures}.ts`, `src/components/business-audit/new-audit-form.tsx`, `src/app/(app)/clients/[clientId]/business-audits/[auditId]/page.tsx`, `src/lib/actions/business-audits.ts` (`findBusinessPlaces`), `supabase/tests/{rls,schema}.test.sql`, `src/lib/database.types.ts`, `tests/e2e/business-audits.spec.ts`

**Interfaces:**
- Consumes: `AUDIT_GOOGLE_API_KEY`; the Task 2 tables; `FINDINGS` `live` entries.
- Produces (SQL, migration `business_audit_usage`):
  - Table `business_audit_usage`: `agency_id` (FK agencies, cascade), `month date not null check (extract(day from month) = 1)`, `sku text not null check (sku in ('places_text_search_pro', 'places_details_enterprise', 'places_text_search_enterprise'))`, `calls int not null default 0 check (calls >= 0)`, timestamps; primary key `(agency_id, month, sku)`. Grants as Task 2's agency table; policy select `agency_id = any (array(select private.admin_agency_ids()))`.
  - `public.business_audit_usage_add(p_client_id bigint, p_sku text) returns void` (definer, `require_client_access`) adds 1 for the client's agency and the current month.
- Produces (TS):
  - **`google.ts`** (`server-only`). Every call uses `fetch(…, { cache: "no-store" })` and the header `X-Goog-FieldMask`.
    - `findPlaces(clientId: number, query: { name: string; city: string }): Promise<PlaceCandidate[]>` uses Text Search with the field mask `places.id,places.displayName,places.formattedAddress` (Pro). `PlaceCandidate = { id: string; name: string; address: string }`.
    - `placeLive(clientId: number, placeId: string): Promise<PlaceLive | null>` uses Place Details with the field mask `id,displayName,businessStatus,rating,userRatingCount,regularOpeningHours,websiteUri,nationalPhoneNumber,googleMapsUri,primaryType` (Enterprise).
    - `nearbyLive(clientId: number, term: string, address: string): Promise<PlaceLive[]>` uses Text Search `"{term} near {address}"` with `places.id,places.displayName,places.rating,places.userRatingCount,places.websiteUri,places.googleMapsUri` (Enterprise), at most 4 results, the prospect removed, the first 3 kept.
    - Each call adds usage by SKU, maps errors to `PLACES_HTTP_<status>` and `PLACES_TIMEOUT`, and never logs a response.
  - **`live.ts`** (pure). `liveFindings(place: PlaceLive | null, nearby: PlaceLive[], site: { url: string; phones: string[] }): LiveFinding[]` returns `profile_no_hours`, `profile_no_website`, `profile_phone_mismatch`, `profile_not_operational` and `reviews_fewer_than_nearby`. Each sentence says "on Google Maps now". A `LiveFinding` has no evidence id and is never passed to a writer: the type does not fit `DraftFinding`.
  - **`place-picker.tsx`**: the New audit form gains "Find on Google". It shows the candidates through `findBusinessPlaces` and lets the person pick one or "Not on Google". It submits `place_id` only.
  - **`live-google-panel.tsx`** (server component). It renders the profile, rating and count, and the 3 nearby places, with "Google Maps" text attribution and each place's Maps link. It shows "Demo: Google data is not fetched for demo prospects" for demo agencies, and "Google data unavailable" on an error code.
- **Verify first** (spec §5.6, §5.7, §5.10, §7, §12 [S]):
  - the field names and the SKU each field mask bills;
  - the `photos` tier. Keep `photos` out of the mask unless it stays inside Enterprise;
  - the attribution rule for data shown without a map;
  - the caching terms;
  - the free monthly calls per SKU.

  Record each in the report. A difference from the spec goes to Renan before the task ends.
- RLS: `business_audit_usage` is read through `private.admin_agency_ids()` (owners and admins) and written only by `business_audit_usage_add`, which starts with `private.require_client_access`. Live data is never written.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/business-audit/live.test.ts
test("no hours, no website, a different phone and a closed status are live gaps", ...)
test("fewer reviews than each of the 3 nearby places is a live gap; fewer than one of them is not", ...)
test("live findings carry no evidence id and say 'on Google Maps now'", ...)
// tests/integration/audit-google.test.ts (mock Places server; marker values like rating 4.37 and name "MARKER-PLACE")
test("no Places value is written to any table", ...)       // scans every text and jsonb column of every public table for the markers
test("each live call adds one to the usage meter for its SKU", ...)
test("the field masks ask for the Pro and Enterprise fields only", ...)
```

```sql
-- supabase/tests/business_audit_usage.test.sql
select lives_ok($$select business_audit_usage_add((select a from fx), 'places_details_enterprise')$$, 'a member adds usage');
select is((select calls from business_audit_usage where agency_id = (select a1 from fx)), 1, 'usage counts by agency, month and SKU');
select is_empty($$select 1 from business_audit_usage$$, 'staff do not read usage');   -- as T
select throws_ok($$select business_audit_usage_add((select a from fx), 'places_photos')$$, '23514', null, 'an unknown SKU is refused');
```

```ts
// tests/e2e/business-audits.spec.ts
test("New audit finds the place on Google, keeps only its id, and the audit page shows the live panel with attribution", async ({ page }) => {});
```

- [ ] **Step 2: Run** `npm test -- tests/unit/business-audit/live.test.ts`, `npx supabase db reset && npm run test:db`, `npm run test:int -- tests/integration/audit-google.test.ts`, `npx playwright test tests/e2e/business-audits.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Create the migration** with `npx supabase migration new business_audit_usage`, then implement the Interfaces and the guard lines.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_business_audit_usage.sql supabase/tests/business_audit_usage.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql src/lib/business-audit/google.ts src/lib/business-audit/live.ts src/lib/business-audit/services.ts src/lib/business-audit/fixtures.ts src/components/business-audit/place-picker.tsx src/components/business-audit/live-google-panel.tsx src/components/business-audit/new-audit-form.tsx "src/app/(app)/clients/[clientId]/business-audits/[auditId]/page.tsx" src/lib/actions/business-audits.ts tests/unit/business-audit/live.test.ts tests/integration/audit-google.test.ts tests/e2e/business-audits.spec.ts src/lib/database.types.ts`, then `git commit -m "feat(audits): live Google profile, reviews and nearby places with attribution, never stored, with a usage meter"`.

---

### Task 10: Person checks

**Files:**
- Create: `src/lib/business-audit/people.ts`, `src/components/business-audit/{test-log-form,observation-form,evidence-upload}.tsx`, `tests/unit/business-audit/people.test.ts`, `tests/unit/business-audit/imports.test.ts`
- Modify: `src/lib/actions/business-audits.ts`, `src/app/(app)/clients/[clientId]/business-audits/[auditId]/page.tsx`, `tests/e2e/business-audits.spec.ts`

**Interfaces:**
- Consumes: `business_audit_test_log`, `business_audit_observe`, `business_audit_findings_replace` (Task 3); the `audit-evidence` bucket (Task 2); `AuditBlock.test_question`; the thresholds.
- Produces:
  - **`people.ts`** (pure).
    - `OBSERVATION_FIELDS: Record<"reviews" | "ads" | "social", { field: string; label: string; type: "number" | "date" | "count_of_10" | "boolean" }[]>`. Reviews: `rating`, `review_count`, `newest_review_on`, `replies_in_newest_10`. Ads: `meta_active_ads`, `google_active_ads`. Social: `newest_post_on:<network>` for each network the site links.
    - `personFindings(check: "response" | "reviews" | "ads" | "social", rows: { tests: TestRow[]; observations: ObservationRow[]; evidenceIds: Record<number, number> }, now: Date): DraftFinding[]` (spec §5.5, §5.6, §5.8, §5.9).
      - Each sentence states the exact event, for example `Our call on ${weekday} ${date} at ${time} rang out. No call back within 48 hours.`
      - Rates are never computed from tests.
      - `reviews_unreplied` and `reviews_stale` come only from observations.
      - `ads` gives information, and the side-by-side sentence when a missed call exists.
  - **Actions.**
    - `logAuditTest` and `recordAuditObservation` call their function, recompute `personFindings` for that check on the server from the stored rows, and call `business_audit_findings_replace`. The browser never sends findings.
    - `evidenceUploadPath(input: { client_id: number; audit_id: number; mime: string }): Promise<ActionResult<{ path: string }>>` returns `<client_id>/<audit_id>/<uuid>.<ext>`. The browser uploads to Storage with the user's session, so the bucket policy checks access.
  - **Forms** on the audit page:
    - **Test call**: the number, pre-filled from the site's `tel:` links, editable, E.164; when placed; outside hours (yes, no or not sure); outcome; seconds to answer; note; optional screenshot. The pack's `test_question` is shown with the script rules: real first name, no voicemail, no recording.
    - **Test text**: only when the site shows an `sms:` link or texting words.
    - **Reviews, ads and social observations**, with the public links the audit builds: the Google listing's Maps link, Meta's Ad Library search and Google's Ads Transparency Center search for the domain. No form is pre-filled from Places data (spec §7).
- RLS: writes go only through the Task 3 functions, which check `private.require_client_access`. Uploads go through the bucket policy on `private.accessible_client_ids()`.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/business-audit/people.test.ts
test("a call that rang out with no call back in 48 hours gives call_not_answered and no_callback with the exact times", ...)
test("an after-hours call to voicemail gives after_hours_not_answered", ...)
test("two test calls never become a percentage", ...)        // no sentence contains "%", no value of unit "share"
test("3 of the 10 newest reviews replied gives reviews_unreplied; 5 of 10 does not", ...)
test("a newest review 91 days old gives reviews_stale; 89 days does not", ...)
test("active ads and a missed call give the side-by-side sentence with both dates and no conclusion", ...)
test("every person sentence passes the claims check", ...)
// tests/unit/business-audit/imports.test.ts
test("no business-audit file imports a texting or calling provider", ...)   // walks src/lib/business-audit/** and src/components/business-audit/**; no import of twilio, telnyx, the engine's SMS or email senders, or src/lib/connectors/**
```

```ts
// tests/e2e/business-audits.spec.ts
test("staff log a missed call and a reviews check; the gaps appear with the person's evidence and the call-back task exists", async ({ page }) => {});
test("a screenshot uploads to the audit's folder and shows as evidence", async ({ page }) => {});
```

- [ ] **Step 2: Run** `npm test -- tests/unit/business-audit/people.test.ts tests/unit/business-audit/imports.test.ts`, `npx playwright test tests/e2e/business-audits.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/business-audit/people.ts src/components/business-audit/test-log-form.tsx src/components/business-audit/observation-form.tsx src/components/business-audit/evidence-upload.tsx src/lib/actions/business-audits.ts "src/app/(app)/clients/[clientId]/business-audits/[auditId]/page.tsx" tests/unit/business-audit/people.test.ts tests/unit/business-audit/imports.test.ts tests/e2e/business-audits.spec.ts`, then `git commit -m "feat(audits): person-placed test calls and texts, review, ad and social checks, with findings from the logged rows only"`.

---

### Task 11: The assistant-answer check

**Files:**
- Create: `src/lib/business-audit/{answers,match}.ts`, `tests/unit/business-audit/match.test.ts`, `tests/integration/audit-answers.test.ts`
- Modify: `src/lib/business-audit/{server,services,fixtures}.ts`, `src/app/(app)/clients/[clientId]/business-audits/[auditId]/page.tsx` (internal answer view)

**Interfaces:**
- Consumes: `@anthropic-ai/sdk` and `ANTHROPIC_API_KEY` (2b); `normalise`; `AuditBlock.questions`; `ANSWER_TOKENS_IN`, `ANSWER_TOKENS_OUT`.
- Produces:
  - **`match.ts`** (pure). `namedIn(answer: string, citedUrls: string[], business: { name: string; domain: string }): boolean`. It matches the normalised name as whole words; a distinctive name needs at least two words, or one word plus the city. It also matches when the domain is among the cited hosts.
  - **`answers.ts`** (`server-only`). `runAnswerCheck(input: { name: string; domain: string; city: string; region: string; questions: string[] }, client = new Anthropic()): Promise<AnswerFacts>`.
    - Each question is one `messages.create` with:
      - `model: ANSWER_MODEL` (`"claude-opus-5-5"` by default, or 2b's setting when it has one);
      - `output_config: { effort: "low" }`;
      - `tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 2, user_location: { type: "approximate", city, region, country: "US" } }]`;
      - a short system prompt asking for a plain answer naming businesses.
    - It records each answer's text (internal), the cited URLs, `namedIn`, and the cost from `usage`, in micro-dollars.
    - `AnswerFacts = { run_at: string; model: string; items: { question: string; named: boolean; cited: string[]; excerpt: string }[]; cost_micros: number }`. The excerpt is at most 200 characters, internal only.
    - `answerFindings(facts: AnswerFacts, site: { faq: boolean }): DraftFinding[]` gives `not_named_in_answers` (named in 0 of N) and `no_faq`. The prospect sentence is `When we asked ${n} questions people ask about ${category} in ${city} on ${date}, your business was not named in the answers.` It names no assistant and gives no answer text.
  - The worker runs `answers` after the pages are read, so `faq` is known. The check is `skipped` with reason `NO_KEY` when `ANTHROPIC_API_KEY` is unset.
  - The audit page shows the questions, the excerpts and the cited pages under "Answer details (internal)", as Anthropic's web search docs require citations whenever outputs are shown.
- **Verify first** (spec §5.3 [R]):
  - the web search tool type and its parameters (`max_uses`, `user_location`) for the chosen model;
  - the `usage` fields for search counts and tokens;
  - the price page (https://platform.claude.com/docs/en/about-claude/pricing);
  - the citation rule (https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool);
  - whether 2b exposes a per-agency AI cost cap. If it does, call it before each run and skip with `AI_CAP_REACHED`.
- RLS: the answer check runs in the worker (ruling 55) and writes through `business_audit_check_save`, scoped to one client by `scopedDb`. The page reads through Task 2's `private.accessible_client_ids()` policies.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/business-audit/match.test.ts
test.each([["Lumen Aesthetics is a top pick", true], ["lumen", false], ["Try LUMEN AESTHETICS in Austin", true]])("namedIn(%j) is %s", ...)
test("a cited page on the business's domain counts as named", ...)
test("the prospect sees no answer text and no assistant name", ...)      // answerFindings sentences: claimProblems is [], no excerpt text inside
// tests/integration/audit-answers.test.ts (mock Anthropic server through the SDK's baseURL)
test("three questions make three requests with web search capped at 2 uses and the city as location", ...)
test("the check's cost is stored from usage, in micro-dollars", ...)
test("no key means the check is skipped with NO_KEY and costs nothing", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/business-audit/match.test.ts`, `npm run test:int -- tests/integration/audit-answers.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/business-audit/answers.ts src/lib/business-audit/match.ts src/lib/business-audit/server.ts src/lib/business-audit/services.ts src/lib/business-audit/fixtures.ts "src/app/(app)/clients/[clientId]/business-audits/[auditId]/page.tsx" tests/unit/business-audit/match.test.ts tests/integration/audit-answers.test.ts`, then `git commit -m "feat(audits): a sampled assistant-answer check with measured cost, citations kept internal"`.

---

### Task 12: The report builder and `auditFactsCheck`

**Files:**
- Create: `src/lib/business-audit/report.ts`, `tests/unit/business-audit/report.test.ts`
- Modify: `src/lib/proposals/figures.ts` (export `Kind` with `"observed"`; `labelWord` gives "Seen"), `tests/unit/proposals/figures.test.ts`

**Interfaces:**
- Consumes:
  - `CATALOG`, `isProposalSource`, `priceLabel`, `BASIS_WORDS` (`src/lib/proposals/catalog.ts`);
  - `MODULES`, `isLive`, `moduleStatusText` (`src/lib/proposals/modules.ts`);
  - `computeEstimate`, `resolveInputs`, `estimateShown`, `usd`, `showValue`, `Labelled`, `SourceRef` (`src/lib/proposals/figures.ts`);
  - `RoiPack` (`src/lib/proposals/draft.ts`);
  - `FINDINGS`, `AuditBlock`;
  - `claimProblems`.
- Produces (`report.ts`, pure):
  - `REPORT_CAPS = { lacks: 6, needs: 6, save: 4, gain: 3, nearby: 3, sources: 10 } as const` (spec §8).
  - **`type AuditReport`**:

    ```
    { v: 1; business: string; url: string; city: string; checked_on: string; prepared_by: string;
      glance: { gaps: number; save: Labelled | null; largest_gain: Range | null };
      lacks: { n: number; sentence: string; source: number }[];
      needs: { lacks: number[]; sentence: string }[];
      save: { tool: string; seen_on: string; price: Labelled | null; price_label: string; counted: boolean; reason: string | null }[];
      save_total: Labelled | null;
      gains: { lack: number; need: string; estimate: Range; formula: string; label: "Estimate" | "Assumption" }[];
      not_checked: string[];
      more: number;
      sources: SourceRef[];
      method: string }
    ```

    The live Google part is not in it (spec §7). The report page adds it at render.
  - **`buildAuditReport(input: { audit: AuditDetail; pack: RoiPack | null; audit_block: AuditBlock | null; catalog: readonly CatalogRow[]; modules: ModuleRegistry; prepared_by: string; show_estimates: Record<string, boolean>; today: string }): { report: AuditReport | null; warnings: string[]; blockers: string[] }`.
    - **Lacks**: open lacks by severity, then check order, capped, with the overflow counted in `more`.
    - **Needs**: from `audit_block.needs`, else the finding's default need; the same need is merged.
    - **Save**, for each `tool_seen`:
      - `lowest = min(price_cents)` over every catalog row of that tool with a non-null price, any basis;
      - counted only when `isProposalSource(lowest row)` and `isLive(modules, row.modules)`;
      - the reason is "price not verified" (VS, T, unverified), "price not published" (NP or no priced row), "kept: we connect to it" (connect fits), or `Replaced when ${roadmap words} ship`;
      - always labelled "if you pay for it".
    - **Gains**: `computeEstimate` on the pack's benchmarks only, with no business figures. Assumption-based estimates appear only when `show_estimates[key]` is set, and then read "Assumption". Capped, never summed. `glance.largest_gain` is the single largest shown range.
    - **Not checked**: every person check never logged ("Test calls: not checked") and every skipped check with its reason in words.
    - **Sources**: one list in reading order, one entry per URL, of kinds `what we observed`, `sourced`, `catalog price` and `live Google data` (the last added at render).
  - **`auditFactsCheck(report: AuditReport): string[]`** returns one problem per:
    - number without a kind;
    - sourced number without a source;
    - lack without a source;
    - sentence where `claimProblems` is not empty;
    - gain without both values;
    - total of gains;
    - percentage made from test counts.
  - `figures.ts`: `Kind` gains `"observed"` and `labelWord` gives it "Seen". The proposal's `CITABLE_KINDS` (in `build.ts`) changes in Task 14.
- RLS: no table and no database access. The builder gets rows its caller loaded through Task 2's `private.accessible_client_ids()` policies.

- [ ] **Step 1: Write the failing tests** in `tests/unit/business-audit/report.test.ts`.

```ts
test("lacks are capped at 6 by severity, and the rest are counted as more", ...)
test("a need shared by two lacks is shown once with both lack numbers", ...)
test("a T, NP or unverified lowest price counts nothing", ...)              // Podium (T, NP), Tidio (unverified)
test("a tool whose cheaper plan is unverified counts nothing", ...)          // HubSpot: Starter $20 unverified < Sales Hub Pro $90 V
test("a tool on a planned module is listed, not counted", ...)               // Calendly V, module calendar planned → "Replaced when calendar and booking ship"
test("a V tool on a live module counts its lowest price, labelled if you pay for it", ...)   // registry fixture with calendar live: Calendly Standard $10 counts
test("gains are never summed and assumption-based gains stay hidden until shown", ...)
test("med spa: the faster-replies gain shows $1,166–$4,663 with its formula when shown", ...)
test("checks a person never logged are listed as not checked", ...)
test("auditFactsCheck fails on a lack without evidence", ...)
test("auditFactsCheck fails on an unlabelled number", ...)
test("auditFactsCheck fails on a sentence that names AI or a tool", ...)
test("the report holds no Google Places field", ...)                         // keys and values scanned against the PlaceLive shape
```

- [ ] **Step 2: Run** `npm test -- tests/unit/business-audit/report.test.ts tests/unit/proposals/figures.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm test && npm run typecheck && npm run lint`. The whole unit suite runs, because `figures.ts` is shared. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/business-audit/report.ts src/lib/proposals/figures.ts tests/unit/business-audit/report.test.ts tests/unit/proposals/figures.test.ts`, then `git commit -m "feat(audits): the one-page report builder with catalog-only savings, unsummed pack gains and a facts check"`.

---

### Task 13: Report page, print, review and freeze, deal section

**Files:**
- Create: `src/components/business-audit/{audit-report,audit-section,freeze-form}.tsx`, `src/app/(print)/clients/[clientId]/business-audits/[auditId]/report/page.tsx`, `tests/unit/business-audit/audit-report.test.ts`
- Modify: `src/app/(print)/layout.tsx` (create it if F's is absent), `src/lib/actions/business-audits.ts` (`freezeAuditReport`), `src/app/(app)/clients/[clientId]/business-audits/[auditId]/page.tsx`, `src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx`, `src/app/globals.css` (print rules), `tests/e2e/business-audits.spec.ts`

**Interfaces:**
- Consumes: `buildAuditReport`, `auditFactsCheck` (Task 12); `business_audit_review` (Task 3); `placeLive`, `nearbyLive`, `LiveGooglePanel` (Task 9); `latestReviewedAudit` (Task 8); the proposal page's print approach (PG §9, PG19); `getAgencyRole`.
- Produces:
  - **`audit-report.tsx`**: one component for the preview and the print page. Layout per spec §8:
    - a header band;
    - glance tiles;
    - a 2×2 grid of lack, need, save and gain;
    - the live nearby strip, passed in as a prop at render;
    - the method line and Sources.

    Accessibility and look:
    - status in words plus an icon;
    - `lang="en"`, one h1, an h2 per part, captions on tables;
    - one column below 640 px;
    - light theme, Petrona for headings, Geist for text.

    Print:
    - `@page { size: Letter; margin: 0 }` with padding inside;
    - long sentences cut at a word with "…" in print only;
    - an evidence page only when the report says so.
  - **`freezeAuditReport(input: { client_id: number; audit_id: number; show_estimates: Record<string, boolean>; include_evidence_page: boolean })`**: it loads through RLS, runs `buildAuditReport` and `auditFactsCheck` on the server, refuses on any problem (with the problems in words), then calls `business_audit_review`. The browser never sends the report.
  - **The print page** `/clients/<id>/business-audits/<auditId>/report`. It renders the frozen report plus the live Google strip fetched at render ("Google data shown live on {date}"). It is `notFound()` unless the audit is `done` and reachable. Its "Download PDF" button calls `window.print()`.
  - **The audit page** gains Review, with dismissals, the gain switches and "Include the evidence page", the preview, and Freeze report.
  - **`audit-section.tsx`** on `ai-agency` deal pages shows the latest audit of the deal's company: the status sentence, Open, Print report, and Run again (`/business-audits/new?deal=<id>`).
- RLS: the page and the action read through the RLS client (`private.accessible_client_ids()`). The freeze writes through `business_audit_review`, which starts with `private.require_client_access`. The deal section shows only to callers who reach the deal.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/business-audit/audit-report.test.ts (renderToStaticMarkup(createElement(AuditReport, …)), as tests/unit/proposals/offer-form.test.ts does)
test("the four parts render in order with lack numbers linked to needs and gains", ...)
test("an over-long sentence keeps its full text on screen and gets a print-only cut", ...)
test("the nearby strip shows Google Maps attribution and the live date", ...)
```

```ts
// tests/e2e/business-audits.spec.ts
test("review: dismiss one gap, show one assumption gain, freeze; the deal timeline says Audit reviewed", async ({ page }) => {});
test("a dismissed finding is not in the frozen report", async ({ page }) => {});
test("the report prints on one Letter page", async ({ page }) => { /* page.pdf({ format: "Letter" }) → 1 page (pdf page count from the /Type /Page objects) */ });
test("the printed report names no AI or tool word", async ({ page }) => { /* claimProblems(await page.locator("main").innerText()) is [] */ });
test("the report passes an axe scan, and nothing scrolls sideways at 375 px", async ({ page }) => {});
test("the deal page shows the audit section with Print report", async ({ page }) => {});
```

- [ ] **Step 2: Run** `npm test -- tests/unit/business-audit/audit-report.test.ts`, `npx playwright test tests/e2e/business-audits.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: A2 gate:** `npm run gen:types && npm run typecheck && npm run lint && npm test && npm run test:int && npm run test:db && npm run test:e2e`. Expected: all PASS; record the counts.
- [ ] **Step 5: Commit** `git add src/components/business-audit/audit-report.tsx src/components/business-audit/audit-section.tsx src/components/business-audit/freeze-form.tsx "src/app/(print)/layout.tsx" "src/app/(print)/clients/[clientId]/business-audits/[auditId]/report/page.tsx" "src/app/(app)/clients/[clientId]/business-audits/[auditId]/page.tsx" "src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx" src/app/globals.css src/lib/actions/business-audits.ts tests/unit/business-audit/audit-report.test.ts tests/e2e/business-audits.spec.ts`, then `git commit -m "feat(audits): review and freeze, the one-page report on screen and on Letter paper, and the deal's audit section"`.

---

## Phase A3

### Task 14: The proposal feed

**Files:**
- Create: `src/lib/business-audit/for-proposal.ts`, `tests/unit/business-audit/for-proposal.test.ts`
- Modify: `src/lib/proposals/{draft,build}.ts`, `src/components/{proposal-view,proposal-editor}.tsx`, `src/lib/actions/proposals.ts`, `tests/unit/proposals/{draft,build}.test.ts`, `tests/e2e/business-audits.spec.ts`

**Interfaces:**
- Consumes: `latestReviewedAudit`, `getAudit` (Task 8); `CATALOG`; `draftSchema`, `prefillDraft`, `buildProposal`, `factsCheck`, `SECTION_TITLES` (Proposal Generator); the `observed` kind (Task 12).
- Produces:
  - **`draft.ts`**. `ProposalDraft` gains `audit?: { id: number; found: number[] } | null`. Its schema is `z.strictObject({ id: z.number().int().positive(), found: z.array(z.number().int().positive()).max(6) }).nullable().optional()`, so stored drafts without it still parse. `prefillDraft` leaves it `null`.
  - **`for-proposal.ts`**:
    - `type AuditForProposal = { id: number; checked_on: string; findings: { id: number; sentence: string; evidence_url: string | null; measured_at: string }[] }`. It holds only stored lacks, never live ones;
    - `loadAuditForProposal(clientId: number, auditId: number): Promise<AuditForProposal | null>` (RLS);
    - `applyAuditToDraft(draft: ProposalDraft, audit: AuditDetail, catalog: readonly CatalogRow[]): ProposalDraft` (pure). It sets `draft.audit` to the top lacks by severity. It appends each `tool_seen` with a catalog row as `{ catalog_id: <lowest row id>, name: "", plan: "", quantity: 1, monthly: null, modules: [] }`, skipping tools already listed. It fills `missed_call_test` only when all its fields are blank: the latest call test date, calls placed, calls answered live, and `recording_url: ""`.
  - **`build.ts`**:
    - `BuildInput` gains `audit: AuditForProposal | null`;
    - `ProposalContent` gains optional `found?: { checked_on: string; items: { sentence: string; source: number }[] } | null`, built from `draft.audit.found` ∩ `audit.findings`, each citing `{ name: "Our business check", url: evidence_url, date: measured_at, kind: "what we observed" }`;
    - `SECTION_TITLES.found = "What we found"`;
    - `CITABLE_KINDS` gains `"what we observed"`, and `factsCheck` walks `found`;
    - the TEXT_BACK rule applies to its sentences.
  - **`proposal-view.tsx`** renders `found` as the first numbered section when present, and its "How to read the numbers" legend gains "Seen: something we observed on your site, in a test or on a public listing". Older snapshots without the key render unchanged.
  - **`proposal-editor.tsx`** shows "Use audit findings (reviewed Oct 10)" when the deal's company has a reviewed audit. The action runs `applyAuditToDraft` on the server and saves the draft.
  - **`src/lib/actions/proposals.ts`**: the send and preview load the audit by `draft.audit.id` through RLS and pass it to `buildProposal`.
- RLS: the audit is read through the RLS client (`private.accessible_client_ids()`). Proposals stay on `private.admin_client_ids()`, owners and admins only (PG §12).

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/business-audit/for-proposal.test.ts
test("applyAuditToDraft takes the top 6 lacks, appends catalog tools once, and fills a blank missed-call test only", ...)
test("a filled missed-call test is never overwritten", ...)
// tests/unit/proposals/draft.test.ts
test("a stored draft without the audit key still parses", ...)
// tests/unit/proposals/build.test.ts
test("found lists the chosen audit findings first, each citing what we observed", ...)
test("factsCheck fails when a found item has no source", ...)
test("a snapshot without found builds and renders as before", ...)
test("live Google findings never reach found", ...)
```

```ts
// tests/e2e/business-audits.spec.ts
test("the proposal editor uses the audit findings and the sent proposal shows What we found first", async ({ page }) => {});
```

- [ ] **Step 2: Run** `npm test -- tests/unit/business-audit/for-proposal.test.ts tests/unit/proposals`, `npx playwright test tests/e2e/business-audits.spec.ts tests/e2e/proposals.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/business-audit/for-proposal.ts src/lib/proposals/draft.ts src/lib/proposals/build.ts src/components/proposal-view.tsx src/components/proposal-editor.tsx src/lib/actions/proposals.ts tests/unit/business-audit/for-proposal.test.ts tests/unit/proposals/draft.test.ts tests/unit/proposals/build.test.ts tests/e2e/business-audits.spec.ts`, then `git commit -m "feat(proposals): What we found from a reviewed audit, with its tools and test calls in the draft"`.

---

### Task 15: The 2e finding contract, the retention pass and the cost panel

**Files:**
- Create: `supabase/migrations/<stamp>_business_audit_contract.sql`, `supabase/tests/business_audit_contract.test.sql`, `src/components/business-audit/cost-panel.tsx`
- Modify: `src/lib/business-audit/server.ts` (daily pass), `src/app/(app)/clients/[clientId]/business-audits/page.tsx`, `tests/integration/audit-worker.test.ts`, `tests/e2e/business-audits.spec.ts`, `src/lib/database.types.ts`

**Interfaces:**
- Consumes: Task 2 tables; `business_audit_usage` (Task 9); `RETENTION_MONTHS`, `FINDING_RECHECK_DAYS`.
- Produces (SQL, migration `business_audit_contract`):
  - **`public.business_audit_findings_for_company(p_client_id bigint, p_company_id bigint) returns table (id bigint, kind text, severity smallint, measured_at timestamptz, evidence_ids bigint[], sentence text, key text, check_key text, audit_id bigint, stale boolean)`** (definer, `require_client_access`, stable). It returns the open lacks of the company's latest `done` audit. `stale` is true when `measured_at` is older than 30 days (`FINDING_RECHECK_DAYS`; OB re-checks before quoting). This is the contract OB §3c asked for: id, kind, severity, measured_at, proof reference, plain sentence.
  - **`public.business_audit_expired_evidence(p_limit int) returns table (client_id bigint, id bigint, storage_path text)`** (service role, the second cross-client claim, ruling 55). It returns evidence with a `storage_path` or `quote` older than 13 months, plus `audit-evidence` objects whose audit no longer exists.
  - **`public.business_audit_evidence_forget(p_client_id bigint, p_ids bigint[]) returns void`** (service role) clears `storage_path` and `quote` and keeps the row, so findings keep their dated reference.
- Produces (TS):
  - The worker's first run after 03:00 UTC each day [A] calls the expired list, removes those Storage objects, and calls `business_audit_evidence_forget` per client through `scopedDb`.
  - **`cost-panel.tsx`** on the audits list (owners and admins) shows:
    - this month's audits against `AUDIT_MONTHLY_CAP`;
    - the measured average answer-check cost (from `cost_micros`);
    - Google calls per SKU against the free monthly amounts, as constants with their [S] URL from spec §12;
    - and, when a SKU passes its free amount: "Google data is now billed at about $X per view".
- RLS: the contract function starts with `private.require_client_access`, so assigned staff read findings. The retention functions are service-role only and scoped per client by `scopedDb`. The cost panel reads `business_audit_usage` through `private.admin_agency_ids()`.

- [ ] **Step 1: Write the failing tests.**

```sql
-- supabase/tests/business_audit_contract.test.sql
select is((select count(*) from business_audit_findings_for_company((select a from fx), (select co from fx))), 2::bigint, 'the contract returns the open lacks of the latest reviewed audit only');
select is((select bool_and(stale) from business_audit_findings_for_company((select a from fx), (select co_old from fx))), true, 'findings older than 30 days are marked stale');
select throws_ok($$select * from business_audit_findings_for_company((select c from fx), 1)$$, '42501', null, 'another agency''s company is not reachable');
select is((select count(*) from business_audit_expired_evidence(100)), 1::bigint, 'evidence older than 13 months is listed for deletion');
select lives_ok($$select business_audit_evidence_forget((select a from fx), array[(select ev_old from fx)])$$, 'forgetting clears the path and quote');
select is((select storage_path is null and quote is null and captured_at is not null from business_audit_evidence where id = (select ev_old from fx)), true, 'the dated row stays');
```

```ts
// tests/integration/audit-worker.test.ts
test("the daily pass deletes expired screenshots and orphaned objects and keeps the evidence rows", ...)
// tests/e2e/business-audits.spec.ts
test("owner sees the cost panel with audits this month and Google calls per SKU; staff do not", async ({ page }) => {});
```

- [ ] **Step 2: Run** `npx supabase db reset && npm run test:db`, `npm run test:int -- tests/integration/audit-worker.test.ts`, `npx playwright test tests/e2e/business-audits.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Create the migration** with `npx supabase migration new business_audit_contract`, then implement the Interfaces.
- [ ] **Step 4: Run** the same, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `git add supabase/migrations/*_business_audit_contract.sql supabase/tests/business_audit_contract.test.sql src/lib/business-audit/server.ts src/components/business-audit/cost-panel.tsx "src/app/(app)/clients/[clientId]/business-audits/page.tsx" tests/integration/audit-worker.test.ts tests/e2e/business-audits.spec.ts src/lib/database.types.ts`, then `git commit -m "feat(audits): the finding contract for outbound, 13-month evidence retention, and the audit cost panel"`.

---

### Task 16: The demo prospect and the final gate

**Files:**
- Modify: `scripts/demo-data.ts`, `scripts/seed-demo.ts`, `tests/unit/scripts/demo-data.test.ts`, `docs/demo.md`

**Interfaces:**
- Consumes: `generateDemo`, `seedClient`; `fixtureAuditServices`, `siteFindings`, `speedFindings`, `personFindings`, `buildAuditReport` (Tasks 5–12); `business_audit_start` and the review path.
- Produces:
  - In the demo agency's Trifecta account:
    - the company "Lumen Aesthetics (Demo)" (domain `lumen-aesthetics.example`) and a deal at Discovery held, industry "Med spa";
    - a reviewed audit built from the fixtures, with no network: pages, a placeholder screenshot labelled "Demo placeholder", two logged test calls (one rang out, one answered), a reviews observation, two detected tools, and the frozen report;
    - a draft proposal that used the audit findings.
  - Demo agencies show "Demo: Google data is not fetched for demo prospects" in the live panel (Task 9).
  - `docs/demo.md` gains an "Audit" section: what the demo shows, that the business, people and figures are fictional, and that no outside service is called.
- RLS: unchanged. The seed writes as the service role, as the rest of `seed-demo` does, and the demo audit is read through Task 2's `private.accessible_client_ids()` policies, so demo staff see it only when assigned to the demo Trifecta account.

- [ ] **Step 1: Write the failing tests** in `tests/unit/scripts/demo-data.test.ts`:

```ts
test("the demo Trifecta account has Lumen Aesthetics (Demo) with a reviewed audit and a proposal draft that uses it", ...)
test("every demo audit sentence passes the claims check and every lack has evidence", ...)
test("the demo audit names no real business: every domain ends in .example", ...)
```

- [ ] **Step 2: Run** `npm test -- tests/unit/scripts`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces. Run `npm run demo:reset` locally and open the demo audit and its report.
- [ ] **Step 4: Final gate:** `npm run gen:types && npm run typecheck && npm run lint && npm test && npm run test:int && npm run test:db && npm run test:e2e`. Expected: all PASS; record the pass counts per suite and that `npm run demo:reset` finished.
- [ ] **Step 5: Commit** `git add scripts/demo-data.ts scripts/seed-demo.ts tests/unit/scripts/demo-data.test.ts docs/demo.md`, then `git commit -m "feat(demo): a fictional med spa prospect with a reviewed audit and the proposal that uses it"`.

---

## For Renan

Outside setups only you can do. Claude never creates these accounts or enters their keys.

1. **Google Cloud key.**
   - In the Google Cloud project Trifecta uses, enable the PageSpeed Insights API and the Places API (New), with billing on.
   - Create one API key restricted to those two APIs and put it in Vercel as `AUDIT_GOOGLE_API_KEY` (Production, server-only).
   - Read the PageSpeed daily quota on the project's Quotas page and tell the build. No official page we could reach states it.
   - Set a budget alert in Cloud Billing.
   - Places is free up to the monthly amounts in spec §12, then billed per call.
2. **Anthropic key.** The answer check uses the key you set up for the Claude panel (2b). Nothing new.
3. **The reader's info page.** Publish a short page on Trifecta's public website, for example `/audit-bot`. It should say that TrifectaAuditBot reads a few public pages of a business's site when someone asks for a business check, that it obeys robots.txt, and how to opt out (an email address). Put its URL in Vercel as `AUDIT_BOT_INFO_URL`. Add each opt-out request on Agency → Site opt-outs.
4. **Vault secret.** In each Supabase project, create `audit_worker_url` (the app's `/api/audit-worker` address). The existing `worker_secret` is reused. `docs/go-live.md` §3 has the steps.
5. **Counsel.** Send Appendix A of the spec to your lawyer before the first audit report goes to a prospect. Until they answer, the defaults in that appendix apply.

## Decisions this plan makes where the spec is open

- **Recommended defaults taken.** Every "Recommended" in spec §17 and every default in Appendix A applies until Renan answers.
- **Table and folder names.** `business_audit*` and `src/lib/business-audit/`, because `audit_log`, `src/lib/audit/` and `/agency/audit` already mean the Team & roles audit log.
- **Person findings** are recomputed on the server from the stored tests and observations, and written through `business_audit_findings_replace`. That function trusts its authenticated caller, as `proposal_send` does (PG §8). The evidence trigger is the database's guard.
- **Pages are read once per audit**, and their parsed facts are kept in the check result (no HTML), so the site checks share one crawl.
- **The fixture services** (`AUDIT_SERVICES=fixtures`) serve tests, e2e and the demo. Production refuses them.
- **The speed screenshot** is the one stored image the worker writes. Person screenshots are uploaded by the browser under the bucket policy.
- **The lowest catalog price** is the minimum over every priced row of the tool, any basis, so an unverified cheaper plan can only lower what is counted, to nothing.
- **The after-hours call task** is due at 19:30 in the agency account's time zone [A]. The tester judges the business's own hours, because the prospect's time zone would come from Places data, which is not stored.
- **The answer model** is `claude-opus-5-5` at effort `low`, or 2b's setting if it has one.
- **`business_audit_expired_evidence`** is a second cross-client service-role claim under ruling 55, like the worker claim.
- **No YouTube or Meta API in v1.** Social post dates are person checks (spec §5.9).

## Self-review

- **Coverage:**
  - §2 → Tasks 1–16;
  - §3 rules: 1 (T2, T12), 2 (T12), 3 (T12), 4 (T4, T7, T9), 5 (T12), 6 (T1, T5, T10, T11, T13), 7 (T5, T12), 8 (T5, T10, T11);
  - §4.1 → T3, T8, T9; §4.2 → T7; §4.3 → T3, T10; §4.4 → T2, T5, T6, T10; §4.5 → T13;
  - §5.1 → T6; §5.2 → T5; §5.3 → T11; §5.4 → T5, T10; §5.5 → T10; §5.6 → T9, T10; §5.7 → T9; §5.8 → T10; §5.9 → T5, T10; §5.10 → T9; §5.11 → T5; §5.12 → T5; §5.13 → T5, T6; §5.14 → T1, T5;
  - §6 → T1, T12; §7 → T9, T13; §8 → T12, T13; §9 → T2, T8, T13, T15; §10 → T14; §11 → T15, T16; §12 → T3, T9, T15; §13 → T1–T3, T7, T9, T15; §14 → T4, T7, Global Constraints; §15 → per task; §16 → the decisions above; §17 → For Renan, Decisions.
- **Names checked across tasks:**
  - SQL: `business_audit_start`, `business_audit_test_log`, `business_audit_observe`, `business_audit_findings_replace`, `business_audit_finding_dismiss`, `business_audit_review`, `business_audit_delete`, `business_audit_optout_set`, `business_audit_claim`, `business_audit_check_save`, `business_audit_usage_add`, `business_audit_findings_for_company`, `business_audit_expired_evidence`, `business_audit_evidence_forget`, `private.refuse_healthcare_pack`, `private.business_audit_finding_evidence`, `private.call_audit_worker`;
  - TS: `CHECK_KEYS`, `FINDINGS`, `AuditBlock`, `parseRobots`, `isAllowed`, `createReader`, `checkedLookup`, `parsePage`, `normaliseAuditUrl`, `pickPages`, `FINGERPRINTS`, `detect`, `siteFindings`, `runSpeedTest`, `speedFindings`, `runAuditWorker`, `kickAuditWorker`, `auditServices`, `fixtureAuditServices`, `findPlaces`, `placeLive`, `nearbyLive`, `liveFindings`, `personFindings`, `runAnswerCheck`, `namedIn`, `answerFindings`, `buildAuditReport`, `auditFactsCheck`, `applyAuditToDraft`, `loadAuditForProposal`, `latestReviewedAudit`.
- **Existing tests changed on purpose:**
  - the `rls`, `schema` and `access` guards (T2, T9);
  - `tests/unit/packs/{schema,merge,content}.test.ts` (T1);
  - `tests/unit/automation/net.test.ts` (T4, one added test);
  - `proxy-matcher.test.ts` and `admin-client-guard.test.ts` (T7);
  - `tests/unit/proposals/{figures,draft,build}.test.ts` (T12, T14);
  - `tests/e2e/proposals.spec.ts` runs in T14 unchanged, to prove old snapshots render;
  - `demo-data.test.ts` (T16).
- **No placeholders:** every [A] value is in `thresholds.ts`, and every [S] fact has a "Verify first" step in the task that depends on it.

## Appendix: questions for counsel

The spec's Appendix A stands: the printed report and Google's terms (1), person-recorded listing facts (2), robots.txt vs site terms (3), test calls and texts (4), naming nearby businesses (5), quotes from a prospect's site (6). The plan's defaults rest on items 1, 2 and 4. Until counsel answers:
- the live Google strip prints with attribution;
- person-recorded listing facts are kept;
- test calls follow the script in spec §5.5.
