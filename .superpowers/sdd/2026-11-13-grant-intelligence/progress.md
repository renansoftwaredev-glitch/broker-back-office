# SDD ledger — plan: docs/superpowers/plans/2026-11-13-grant-intelligence.md

Grant intelligence progress ledger.

Branch `claude/grant-intelligence-8d6ac1`, worktree `.claude/worktrees/grant-intelligence-8d6ac1`. Base f4ee0f35.
Spec: `docs/superpowers/specs/2026-11-13-grant-intelligence-design.md`. Plan: `docs/superpowers/plans/2026-11-13-grant-intelligence.md`.
Execution: subagent-driven-development (Renan's global rule for builds). Each task gets a fresh reviewer before the next starts.
API research notes: `C:\Users\Renan\AppData\Roaming\Claude\side-session-notes\local_ea775373-deb1-443f-8b15-56d58b8b09b5\grant-api-research-2026-11-13.md`.

## Rulings

- G1 (2026-11-13): Renan chose a grant customer = a company in the Trifecta Funding account with its own workspace (D1); staff-only access for Phases 1–2 (D2); Grants.gov + SAM.gov + staff-entered sources (D3); both Grants.gov backends, keyless legacy by default (D4).
- G2 (2026-11-13): spec sections 1–5 approved in chat; spec committed 651a5751.
- G3 (2026-11-13): Renan approved the spec with refinements R1–R7 (company-bound documents, completeness review before ELIGIBLE, status/eligibility/readiness apart, configurable retention, live verification gate, the whole Phase 3–4 vision, a Phase 3 plan for non-federal business grants). Folded in dc6972c1. He authorized live smoke tests of the free public APIs and said not to ask about ordinary technical decisions.
- G4 (2026-11-13): no company page exists in the CRM; the Grants card goes on the contact pages of the company's contacts (spec §3.3).
- G5 (2026-11-13): implementation not started. Renan: "Do not begin implementation, modify production, or push changes yet." Waiting for his go on the plan, and for `e2e.lock` (held by `release-1 R10.1 run2`) to clear before Task 0.

## Tasks

| # | Task | Status |
|---|---|---|
| 0 | Local environment | waiting (lock, go) |
| 1 | Workspaces, staff, isolation, notifications | — |
| 2 | Vault changes, company-bound documents | — |
| 3 | Facts, catalogue, profile | — |
| 4 | Retention policies | — |
| 5 | Job queue and worker | — |
| 6 | Document text | — |
| 7 | Document fact extraction | — |
| 8 | Module, menu, contact Grants card | — |
| 9 | Customers list, add, overview | — |
| 10 | Onboarding wizard, evidence library | — |
| 11 | Documents tab | — |
| 12 | Retention page | — |
| 13 | Grant data schema | — |
| 14 | Status and readiness | — |
| 15 | Grants.gov legacy connector (live field check) | — |
| 16 | Simpler connector, backend choice | — |
| 17 | SAM.gov connector | — |
| 18 | Sync jobs, daily schedule | — |
| 19 | Eligibility engine, benchmark v1 | — |
| 20 | Applications, checks, re-checks | — |
| 21 | Grant Finder, detail | — |
| 22 | Manual grants, review, requirement review | — |
| 23 | Application page, Find grants | — |
| 24 | Sources page, setup guide | — |
| 25 | E2E journey, seed | — |
| 26 | Live verification | — |

## Shared files this branch will touch (merge watch)

`vault_open` (latest migration's definition), vault class/mime/file-name checks, `src/lib/vault/files.ts`, the vault disposal selection, `src/lib/ai/step.ts`, `src/lib/funding/statement-scan.ts`, `src/lib/proposals/modules.ts` (+ every `lender_hub` list), `src/lib/nav.ts`, `src/lib/connectors/test-override.ts`, `vitest*.config.ts`, `playwright.config.ts`, `tests/e2e/global-setup.ts`, `src/lib/actions/common.ts`, `src/lib/audit/labels.ts`, the contact page.

## Lawyer packet items

- Grant record retention defaults, including 2 CFR 200.334 for federal awards (spec §4.3.2).

## Log
- G6 (2026-11-13): Renan approved the plan and authorized the build once the release-1 lock is free, with final requirements F1-F6 (no 500-employee default, the program's size standard or NAICS standard with affiliates, else NEEDS VERIFICATION; deadlines with stated time and zone, cited source default only, unknown shown as unknown; no unscanned-as-clean, DOCX through yauzl + saxes in an isolated worker; simulated and fixture data never shown as verified live; delete guards so no cascade removes protected documents; spec wording says planned, not built). Folded into spec and plan. Execution: subagent-driven development, no further approvals for ordinary technical decisions. Not started: lock still names release-1.

## Pre-flight scan (2026-11-13, before Task 1)

| Pair / task | Produces vs consumes | Finding |
|---|---|---|
| T1-T2 | `grant_workspaces unique (client_id, company_id, id)` -> T2 composite FK | agrees |
| T2-T3 | `grant_documents unique (workspace_id, vault_document_id)` -> T3 fact FK | agrees |
| T2-T5-T7 | T2 leaves `-- Task 7: enqueue` in `grant_document_link` and `grant_document_read_unscanned`; T5 makes `private.grant_job_enqueue`; T7 re-creates both functions with the call | agrees (order 2, 5, 7) |
| T2-T4 | T2 GR002 trigger on `vault_documents.company_id`; T4 delete guards on the same table | no overlap (update vs delete) |
| T3-T19 | `FactKey`, `buildProfile`, `applicantCodesFor` (codes 22+23, `forProfit`); T19 also needs `size_standard`, `has_affiliates`, `affiliate_*`, `average_annual_receipts` | agrees: T3 takes keys from spec §4.2.1, which lists them |
| T5-T7/T18/T20 | `GrantJobHandler`, `handlers.ts`, kinds incl. `recheck`, `expire_facts` | agrees |
| T6-T7 | `documentPages` -> `PageText[]` | agrees |
| T7-step.ts | `runAiStructured` kind union + optional `effort` | agrees |
| T8-T9 | menu hrefs `/grants`, `/grants/customers`, review, sources | agrees |
| T12-T22 | `loadDueForDisposal` | agrees |
| T13-T14 | columns `data_origin`, `close_at`, `close_tz`, `close_time_basis`, review `deadline_at/tz` -> `StatusInput` | agrees |
| T13-T15-T18 | `private.grant_opportunity_upsert(jsonb)` takes `NormalizedOpportunity` + `data_origin`/`retrieved_from` | **conflict P1**: T15's `NormalizedOpportunity` lacks `close_at`, `close_tz`, `close_time_basis`, yet T15's tests map them |
| T14-T20 | SQL mirror of the closed rule for GR006 | agrees; pgTAP pins boundaries |
| T15-T16 | `GrantsGovBackend` | agrees |
| T19-T13 | requirement kinds incl. `small_business_size` | agrees (spec §4.4 list) |
| T19-T20/T23 | `checkEligibility`, `EligibilityInput.review` from `grant_requirement_reviews` | agrees |
| T21-T14 | `STATUS_WORDS`, `deadlineWords` | agrees |
| T24-T2 | `grant_settings_save` | agrees |
| T25-T13 | `app.grants_seed` | agrees |
| T26-T18 | `originFor`, override refusal | agrees |
| T1 self | tests vs code: no update grant -> 42501; contact/company -> 23503 | agrees |
| T2 self | GR009 listed in Global Constraints but no T2 path raises it | **gap P3** |
| T3 self | codes test now `["22","23"]`, interface "entity_type only" | agrees |
| T4 self | guards + tests incl. privilege-aware delete test | agrees |
| T6 self | new deps, worker bundling check, `npm run build` | agrees |
| T7 self | vault access log reason "Grant fact extraction" | **risk P2**: `vault_access_log` reason may be a fixed list |
| T9-T12 self | pages vs actions vs e2e | agree |
| T13-T26 self | files, tests, interfaces | agree, except P1 |

Rulings:
- Ruling P1: `NormalizedOpportunity` (T15) gains `close_at: string | null; close_tz: string | null; close_time_basis: "stated" | "source_default" | "unknown"` — spec §4.4 has the columns and T15's own tests map them — cost if wrong: a type field renamed later.
- Ruling P2: if `vault_access_log`'s reason check does not allow a system extraction read, T7's migration adds one value (`grant_extraction`) the same way the statement reader logs (or does not log) its reads; the implementer reads `statement_read_key` first and mirrors it — cost if wrong: one extra reason value in a shared table, flagged for merge.
- Ruling P3: GR009 is raised by a T11 server action `retryExtraction` when the policy is `ask` and the document has no acknowledgement; T2 maps its words — cost if wrong: an unused message.

## Task 0 (2026-11-14)
- e2e.lock gone at 2026-11-14T04:08:58Z (release-1 finished). config.toml set to 583xx/3580, skip-worktree. npm ci exit 0 (warning: esbuild and unrs-resolver install scripts not approved; left as is). Supabase stack AI_CRM_Platform_Grants up, all 456 migrations applied. .env.local written from `supabase status` plus generated local secrets (never printed).
- Baseline at b08ae6e9+ledger: typecheck exit 0; lint exit 0; unit 10517 passed, 2 failed (both in tests/unit/scripts/demo-safety.test.ts: "expected 58321 to be 54321" and a message check), caused by this worktree's local port change, not by product code.
- Ruling P5: the 2 demo-safety failures are a known environment baseline for this worktree; any other unit failure is real — the test pins the main checkout's 54321 port — cost if wrong: a real demo-safety regression hidden (checked by reading both failure messages).
- Ruling P4: the ledger stays tracked in git (force-added by name) because the session brief asks for a ledger in the worktree; briefs, reports and review packages stay ignored scratch — cost if wrong: one extra tracked doc file.
- Baseline test:db: Files=238, Tests=13009, 1 failed: supabase/tests/funding_f1_hq.test.sql test 47 (Alpha Capital "sent" have 4, want 3; likely a calendar-date dependency on 2026-11-14). Pre-existing funding test, not grant code; left for the funding lanes and named in the final report.
- Ruling P6: grant tasks treat funding_f1_hq #47 as known baseline; any other pgTAP failure is real — cost if wrong: a grant change that breaks HQ counts would hide behind it (the reviewer compares the failing set, not just the count).
- Task 1: dispatched (BASE e79e912b, implementer opus)
- Task 1: controller check: `supabase db reset` replays all migrations incl. 20261114000100 (exit 0); grants_workspaces.test.sql PASS after reset.
- Task 1: review 1 (opus): spec ✅, quality Approved, 0 Critical, 0 Important, 8 Minor, 3 ⚠️.
- Ruling T1-a: Minor 1 (no two-workspace test in one client) is a confirmed spec gap, not a minor: spec R1 requires automated tests of company isolation inside one client account — enters fix round 1 with the ⚠️ partner case — cost if wrong: one extra test round.
- Ruling T1-b: Minors 2 (company-id existence oracle), 3 (outbound_finder_company_remove can cascade a workspace away), 6 (grant_notify skips reach/Deleted checks and keeps stale text) and 8 (privilege assertion gaps) go into fix round 1 because later tasks build on them and each fix is small — cost if wrong: a slightly larger round.
- Task 1: minor (deferred to Task 9): 4 primary contact can drift to another company after create; Task 9 re-checks on change and the overview flags a mismatch.
- Task 1: minor (deferred to Task 9): 5 `p_primary_contact_id` typed number; Task 9 adds `default null` (and a `p_staff` default) via create or replace.
- Task 1: minor (deferred to Task 9): 7 archive is one-way and staff_set still runs on archived; Task 9 adds unarchive and freezes staff_set on archived (22023).
- Ruling T1-c: ⚠️ workspaces not limited to funding-pack clients in SQL; the grant_desk module and funding menu gate it (Tasks 8-9), the DB keeps the same isolation for any client — cost if wrong: a workspace on a non-funding client via direct RPC, with no leak.
- Task 1: fix round 1 dispatched (FIX_BASE 53dd410b): items 1-5 above.
- Task 1: fix round 1/5 (5 addressed, 0 open — isolation test, oracle, finder cascade + words, grant_notify house rule, privilege test; commits 53dd410b..e42fff53). Controller checks: db reset replay exit 0; grants_workspaces + prospecting_screens PASS; typecheck exit 0.
- Task 1: complete (commits e79e912b..e42fff53, review clean)
- Task 2: dispatched (BASE c9f38565, implementer opus)
- Task 2: vault_open changed (staff branch + grant_document_reachable): flag for merge with the funding lanes. funding_f1_hq #47 passed in Task 2's run: it is date-dependent, not a stable failure.
- Task 2: review 1 (opus): spec ✅ with ⚠️; quality Needs fixes: 1 Important (plan-mandated), 8 Minor.
- Ruling T2-a (Important 1, plan-mandated): linking an EXISTING vault document requires the caller to hold vault access to the client (`private.vault_client_ids()`: owners, admins, staff with the vault grant), and the classes identity, credit_report, croa_document, dispute_letter and consent_record can never be linked as grant evidence; a fresh `grant_evidence` upload bound by `grant_document_bind_upload` stays open to workspace staff — spec §8 says other vault access still follows the vault grant, so whoever shares a loan document into a workspace must already be allowed to open it, and personal-credit classes have no grant use — cost if wrong: a staffer without the vault grant asks an admin to link a document.
- Ruling T2-b: Minors 1 (binary bytes in files.test.ts), 2 (grant_evidence in generic class pickers escapes retention), 4 (link into archived workspace / disposed document), 5 (cross-company raw-insert test on the wrong case), 6 (grant_settings cross-agency and no-MFA tests) join fix round 1 — small and later tasks rely on them.
- Task 2: minor (deferred to Task 11): 3 DOCX accepted by the TS type map before vault `*_begin` accepts it (22023 instead of the type message; zod words list old types).
- Task 2: minor (deferred to Task 11): 7 `grant_document_bind_upload` does not set `contact_id` to the primary contact (spec §4.3.1).
- Task 2: minor (deferred to Task 11): 8 vault_open still opens linked documents marked infected or scan_failed (spec §11); Task 11 adds the refusal with the open-dialog change.
- Task 2: fix round 1 dispatched (FIX_BASE 681173e3)
- Task 2: fix round 1/5 (6 addressed + server-side refusals, 0 open; commits 681173e3..75166ff4). Re-review (opus): all addressed, no new breakage beyond 2 minors.
- Task 2: minor (deferred to Task 11): the vault-power skip in grant_document_link keys on "grant_evidence bound to this company", not "bound here by bind_upload"; bind_upload does not require a pending new row — Task 11's upload path must create the row and bind it in one call.
- Task 2: minor (deferred): test :288 pins code 42501 without the message.
- Task 2: deferred to Task 11 (real gap at the DB boundary): `vault_document_begin` RPC still accepts class grant_evidence for any writer; Task 11 must refuse grant_evidence there and give grant uploads their own begin function that binds company and primary contact.
- Task 2: deferred to Task 11: the 42501 vault-power refusal reads as "Sign in again with MFA" through dbFailure; Task 11's action gives it and the 22023 refusals their own words.
- Task 2: complete (commits c9f38565..75166ff4, review clean)
- Task 3: dispatched (BASE db7efd88, implementer opus)
- Ruling P7 (from Task 3 concern 1): every database function the worker or server code calls with the service role lives in `public`, with execute revoked from public, anon and authenticated and granted to service_role only — the house pattern (public.ai_usage_add, public.statement_read_claim); `private.*` stays for helpers called only from SQL. Applies to the plan's private.grant_facts_save_extracted, private.grant_facts_expire (Task 3), private.grant_job_enqueue (Task 5; keep a private copy for SQL callers or call the public one), private.grant_opportunity_upsert (Task 13), private.grant_check_save (Task 20), and any TS-side use of private.grant_notify (add a public service-role wrapper when first needed) — the service role has no usage on schema private — cost if wrong: renaming a few functions later.
- Task 3: review 1 (opus): Needs fixes: 2 Important (P7 reachability; superseded row returns to profile), 12 Minor.
- Ruling T3-a (Minor 3): an edit records `source = 'staff_entry'` and keeps document_id/location/quote as the reference that was corrected — the corrected value no longer rests on that quote — cost if wrong: a staff edit hides that the old value came from a document (the old row keeps it).
- Ruling T3-b: Minors 4 (`forProfit` becomes `boolean | null`, null for `other`), 6 (grants state list adds PR, GU, VI, AS, MP), 8 (value size cap 16 KB), 10 (rejecting a confirmed fact needs a note), 11 (CRLF-safe sync regexes, honest test title) and 13 (composite FK on supersedes_id) join fix round 1.
- Task 3: minor (deferred to Task 19): government maps to 5 codes; partial overlap with a program's codes must give `unknown`, never `met`; `forProfit: null` means unknown.
- Task 3: minor (deferred to Task 7): grant_facts_save_extracted must be idempotent per run, cap at EXTRACT_MAX_FACTS in SQL, refuse archived workspaces and disposed documents (Task 7 re-creates it).
- Task 3: minor (deferred to Task 4): verbatim quotes on facts outlive document disposal; Task 4's disposal blanks `quote` on facts citing the disposed document.
- Task 3: minor (deferred): the F1 guard in codes.test.ts is a word grep; a key-recording Map proxy would be stronger.
- Task 3: fix round 1 dispatched (FIX_BASE fed58b8a)
- Task 3: fix round 1/5 (9 addressed, 0 open; commits fed58b8a..02f22a10). Re-review (sonnet): all addressed, no new breakage.
- Task 3: complete (commits db7efd88..02f22a10, review clean)
- Task 4: dispatched (BASE 5320676f, implementer opus)
- Task 4: review 1 (opus): F5 holds on every path; Needs fixes: 1 Important (stored retain_until drifts/shrinks on protected docs), 10 Minor.
- Ruling T4-a: approve deviation 1 — a grant_documents link is refused deletion while its document is protected, not always — the literal rule would block every later workspace/company/client delete forever because facts reference the link — cost if wrong: none found; F5 still holds.
- Ruling T4-b: approve deviation 2 — vault_dispose_due skips protected documents (not all grant documents) so an approved disposal's file is still removed — cost if wrong: none.
- Ruling T4-c: approve deviation 3 — only truncate is revoked; service_role keeps delete on vault_documents (signing store needs it) and guard 1 covers it — cost if wrong: none while guard 1 stands.
- Ruling T4-d: carry deviation 4 to Task 20 — retention `applies_to` by application stage and application-level assignments land with grant_applications.
- Ruling T4-e (Important 1): fix by trigger — after update of retain_until, received_on, contact_id, opportunity_id on vault_documents, recompute while the document is protected, so the stored date stays the effective date and never shrinks — cost if wrong: one more trigger on a shared table, flagged for merge.
- Ruling T4-f: the disposal note stays in the audit row (an approval reason is the record) — cost if wrong: free text in audit.
- Task 4: minor (deferred to Task 11): pending grant_evidence uploads whose file never arrived are protected forever; Task 11 cleans abandoned unlinked pending uploads inside the disposal flag or un-protects them.
- Task 4: minor (deferred to Task 25): any seed writing grant documents breaks pgTAP/e2e cleanups that `delete from public.agencies`; seeds must dispose through the flag or the cleanup must.
- Task 4: merge watch: vault_dispose_due, signing_written_sweep, vault_document_company_kept, purge_deleted_clients edits are silently lost if a funding/signing lane re-creates them later.
- Task 4: note for final security review: Storage-API deletes of vault bucket objects are outside the five guards; check bucket policies.
- Task 4: fix round 1 dispatched (FIX_BASE 27a67c25)
- Task 4: fix round 1/5 (5 addressed, 1 new Important — restore-on-null lets a document on a reopened deal be disposed once its restored date passes; commits 27a67c25..5239375b).
- Ruling T4-g: option (b) — keep the restore (date only grows) and make grant_dispose_confirm also refuse (GR003) a non-grant_evidence document while its live vault basis (private.vault_basis) is null, i.e. in use again — satisfies both "only grows" and "unknown keeps" — cost if wrong: an in-use loan document waits until its deal closes before it can be disposed.
- Task 4: fix round 2 dispatched (FIX_BASE 5239375b)
- Task 4: fix round 2/5 (3 addressed, 0 open; commits 5239375b..c28da051). Re-review (sonnet): all addressed, no new breakage; implementer's two over-keep cases accepted (unknown keeps).
- Task 4: minor (deferred to final review): the UPDATE privilege test on grant_documents uses has_table_privilege, which misses column-level grants; use has_any_column_privilege.
- Task 4: note for Renan's report: a linked lender agreement or a never-received loan document with no contact/deal is kept until its vault basis is known (safe over-keep).
- Task 4: complete (commits 5320676f..c28da051, review clean)
- Task 5: dispatched (BASE 3d06e95a, implementer opus)
- Task 5: implementer DONE_WITH_CONCERNS (commit aaedb803). jobs.test.ts 13/13, test:db pass, npm test only P5 failures, typecheck/lint/gen:types clean. test:int 11 failures in 4 files (stripe-platform, demo-prospects, outreach-fact-check, reply-suggest) from packs missing after db reset; those 4 files 33/33 after `npm run seed:packs`.
- Task 5: review 1 dispatched (opus)
- Task 5: review 1 (opus): spec compliant, Approved; 0 Critical, 0 Important, 6 Minor. Concerns 1-5 judged sound (6 tries = plan; no lock token safe while lock 90 s > maxDuration 60 s; purge later; notice Task 18; extra edits needed).
- Ruling T5-a: fix Minors 1, 2, 3, 5a, 5b now (Retry-After must be finite and > 0 else backoff; worker stops claiming when under 10 s of budget remain; column comment on max_attempts; route 500 status asserted; grant_job_status admin case) — they bite the handler tasks (15, 17, 18) if left — cost if wrong: one short fix round.
- Ruling T5-b: Minor 4 carried to Task 18 — the final-failure notice goes in the worker/SQL finish path (covers lock_expired and no_handler), not in each handler; Task 18 also adds a grants-jobs-trim cron and a row limit on grant_job_status.
- Ruling T5-c: Minor 6 — the Phase 1 gate runs `npm run seed:packs` before the full test:int, and records the full result.
- Task 5: minor (deferred to Task 15/17/18 dispatch): admin-client-guard glob covers jobs/*.ts only; handler files in other folders must be added.
- Task 5: minor (accepted): claim's fail-update does not skip locked rows; negligible wait.
- Task 5: fix round 1 dispatched (FIX_BASE aaedb803)
- Task 5: fix round 1/5 (5 addressed, 0 open; commits aaedb803..78a5c16f). backoff 4/4, jobs.test.ts 14/14, test:db pass. Re-review (sonnet): all addressed, no new breakage.
- Task 5: complete (commits 3d06e95a..78a5c16f, review clean)
- Ruling T6-a: Task 6 limits live in the file that applies them (EXTRACT_MAX_PAGES/EXTRACT_MAX_CHARS exported from extract/text.ts, DOCX_MAX_UNPACKED/DOCX_MAX_ENTRIES from extract/docx-text.ts), as JOB_MAX_ATTEMPTS lives in backoff.ts — no shared constants file — cost if wrong: a later import move.
- Ruling T6-b: the `__test_hang` hook must be inert outside tests (accepted only when the parent passes a test flag that production code never sets) — a reachable hang is a denial of service — cost if wrong: none.
- Ruling T6-c: the implementer records the yauzl/saxes registry and advisory findings in its report; the controller copies them here (implementers never stage progress.md).
- Task 6: dispatched (BASE 78a5c16f, implementer opus)
- Task 6: BASE corrected to 66e7ac0d (ledger commit landed after 78a5c16f)
- Task 6: Step 1 findings: yauzl@3.4.0 passes (released 2026-06-07, maintainers active; only advisory GHSA-gmq8-994r-jv83 affects 3.2.0 only). saxes@6.0.0 fails maintenance (last release 2021-11-07, repo archived, sole maintainer stepped away in issue #143); no advisories.
- Ruling T6-d: replace saxes with sax@1.6.1 (the library saxes forked from; maintained by isaacs; 1.6.1 published 2026-07-24, over 14 days; no advisories; controller confirmed version, date and maintainer on the registry), strict mode, with any doctype aborting as docx_dtd; types from @types/sax (1.2.7, exact, dev) to match @types/yauzl, no hand-written declaration — F3 asks for a well-tested, maintained library, and the plan's own Step 1 gate rejects an archived one — cost if wrong: a swap of one parser dependency; spec §11 and plan wording "saxes" are corrected in the final docs pass.
- Task 6: implementer DONE_WITH_CONCERNS (commit 1083033a). text.test.ts 20/20, pdf-pages + statement suites pass, npm test only P5 failures, typecheck/lint clean, npm run build exit 0, bundled DOCX worker answered read under next start. Concerns: Task 7 worker route needs pdfjs outputFileTracingIncludes; DOCX 3,000-char page cuts can split a quote; tsconfig allowImportingTsExtensions added; w:tab/w:br unmapped.
- Task 6: review 1 dispatched (opus)
- Task 6: review 1 (opus): Needs fixes; 0 Critical, 2 Important (unclosed DOCTYPE internal subset is read, not refused — probe returned "read"; w:tab/w:br/w:cr dropped so words run together — plan-mandated), 6 Minor.
- Ruling T6-e: fix round 1 covers Important 1-2 and Minors 3 (char cap inside the worker), 4 + concern 2 (cut pages at a newline/space in the last ~300 chars, never inside a surrogate pair), 5 (documentPages never throws on the PDF path), 7 (skip mc:Fallback so text-box text is not doubled) and the matching tests from Minor 8 — all touch text that Task 7 quotes from and stores — cost if wrong: one fix round.
- Ruling T6-f: Minor 6 (namespace prefix other than w:) deferred to final review — Word and LibreOffice both write the w: prefix; a mismatch gives no_text, never wrong text — cost if wrong: a rare valid DOCX reads as no_text.
- Ruling T6-g: keep tsconfig allowImportingTsExtensions (with noEmit only .ts specifiers type-check; no per-file option exists) — flagged for merge watch.
- Task 6: carried to Task 7: grant worker route gets the pdfjs-dist outputFileTracingIncludes entry; Task 7's `npm run build` must prove the DOCX worker chunk bundles from the committed tree (Task 6 proved it only with a temporary probe route); quote check matches across page boundaries.
- Task 6: fix round 1 dispatched (FIX_BASE 1083033a)
- Task 6: fix round 1 done (commit 3175926b); text.test.ts 28/28, focused suites 133 pass, npm test only P5 failures, typecheck/lint clean. DTD_STATES kept for doctype-after-root and unclosed <!ENTITY cases. Re-review dispatched (opus, security-sensitive).
- Task 6: fix round 1/5 (7 addressed, 0 open; commits 1083033a..3175926b). Re-review (opus) probed the real docxText with ~35 hostile DOCTYPE/ENTITY variants incl. all 21 inflate-chunk split positions: all docx_dtd. New Minor: a tab stop inside a text box adds a stray leading \t (cosmetic; quote check folds whitespace).
- Task 6: minor (deferred to final review): stray \t from w:pPr/w:tabs/w:tab inside text boxes; skip break elements inside w:tabs.
- Task 6: complete (commits 66e7ac0d..3175926b, review clean)
- Ruling T7-a (plan defect): an Opus high-effort extraction over up to 400,000 chars cannot finish inside the 60 s route maxDuration, and a 90 s claim lock shorter than a long call would let a second worker re-run a paid call. Mirror the statement worker: /api/grants/worker maxDuration 300, claim lock 6 minutes (edited into the Task 5 migration and its tests), worker start budget stays 35 s with the 10 s start margin, the extraction call gets timeoutMs 240_000 with no retry so it ends inside maxDuration — cost if wrong: crashed jobs wait 6 minutes before another try; global constraints "Route maxDuration 60 s" and spec §11 are corrected in the final docs pass.
- Ruling T7-b (P7): the handler saves through public.grant_facts_save_extracted (Task 3 put it in public per P7); the brief's "private." is superseded.
- Task 7: dispatched (BASE 64cccf15, implementer opus)
- Task 7: implementer DONE_WITH_CONCERNS (commit 7343c307). npm test only P5; test:int extract+jobs 27/27; test:db 13,312 pass; typecheck/lint/gen:types/build clean; route trace has DOCX worker chunk + pdfjs. SDK 0.129.0 output_config.effort 'high', max tokens 20,000 (< 21,333 non-streaming guard). Concerns: vault_access_log reason grant_extraction (shared table); timed-out call not counted to AI cap; document stuck pending on final non-AI failure; crash after call pays twice (facts never duplicated); notice names company's kind; 'archived document' read as not stored; cap estimate 1 char = 1 token. Local cleanup of 2 leftover test agencies.
- Task 7: review 1 dispatched (opus)
- Task 7: review 1 (opus): Needs fixes; all rulings T7-a..i met; 0 Critical, 4 Important (timed-out call billed but not counted to the cap; a 1-word quote can back an invented fact; ID numbers blocked only by the prompt, spec §4.2.1; last-try non-AI failure leaves the document pending with no notice), 7 Minor.
- Ruling T7-j (Important 1): on AI_NO_ANSWER spend and record the pre-call estimate as the statement reader does; a second timeout for the same document fails the job for good (not retryable), sets text_status failed and sends the "Could not read" notice — at most 2 billed timeouts per document — cost if wrong: a slow-but-valid long document needs a manual retry (Task 11).
- Ruling T7-k (Important 2): a quote under 12 characters or under 2 words after folding is unsupported — cost if wrong: a rare true 1-word fact is dropped.
- Ruling T7-l (Important 3, spec §4.2.1): drop (count as withheld, not saved) any fact whose claim, value or quote holds an SSN (ddd-dd-dddd or 9 digits), an EIN (dd-ddddddd), a UEI-like token (12 uppercase alphanumerics with at least one letter and one digit) or a run of 8+ digits — "not collected" means not stored, and masking a quote breaks its re-check — cost if wrong: a fact quoting a phone or long reference number is dropped.
- Ruling T7-m (Important 4): the handler body is wrapped; when the job is on its last try and an error escapes, it best-effort ends the document as failed with the code and the "Could not read" notice, then rethrows; the SQL lock_expired path waits for Task 18's final-failure notice — cost if wrong: none.
- Ruling T7-n: fix Minors — all-digit string values (NAICS) checked as the raw string; a typed key with a null value becomes a free claim before save so one fact cannot fail the whole paid save; the <document> comment says the real boundary is the escaped input tags; tests for timeout, try-6 failure.
- Ruling T7-o: accept concern 5 wording "<company>'s <kind>" (staff work several customers), concern 6 (not stored = refused), concern 7 (1 char = 1 token over-estimates) — cost if wrong: wording change later.
- Task 7: minor (deferred to Task 11): a Read-it-anyway click landing between end(awaiting_ack) and grant_job_finish is deduped and the document stays awaiting_ack; retryExtraction must re-queue it.
- Task 7: minor (deferred to final review): machine_read check fails forever when linked_by and unscanned_ack_by are both null (no such caller today); cap check not atomic across overlapping runs (same gap as statement reader); crash after the call pays twice (facts never duplicate).
- Task 7: merge watch: vault_access_log reason list and machine_read check now accept grant_extraction.
- Task 7: fix round 1 dispatched (FIX_BASE 7343c307)
- Task 7: fix round 1 done (commit 5ee1ca09); npm test only P5; extract+jobs 30/30; test:db 13,312 pass; typecheck/lint clean; gen:types adds withheld column + p_withheld.
- Ruling T7-p: accept the implementer's T7-l reading — ID patterns check claims, quotes and string values, not numeric values (amounts in cents would always trip the 8-digit rule; no FactKey holds an ID number) — cost if wrong: none found.
- Ruling T7-q: accept the over-count — a billed no-answer spends the cap's upper-bound estimate (~4x likely input), as the statement reader does; "never opened" connections are not billed — cost if wrong: two timeouts on a long document use more of a small monthly limit than they cost.
- Task 7: merge watch: step.ts keeps the SDK error as `cause` on every failed call; `neverOpened` exported from statement.ts.
- Task 7: re-review dispatched (sonnet)
- Task 7: fix round 1/5 (7 addressed, 0 open; commits 7343c307..5ee1ca09). Re-review (sonnet): all addressed, no new breakage; cause-chain leak, never-opened billing bypass and blind-run reset checked: none.
- Task 7: minor (deferred to Task 11): the billed no-answer count is per document across all jobs, so retryExtraction after a failure would fail on its first timeout; Task 11's retry should count only runs since the last staff retry.
- Task 7: complete (commits 64cccf15..5ee1ca09, review clean)
- Ruling T8-a: if any test or check requires a module's evidence file to exist, grant_desk ships with status "planned" and Task 9 (which builds /clients/[clientId]/grants/page.tsx) flips it to "live" — client-facing lists never show proof we don't have (memory deliver-what-we-promise) — cost if wrong: one-line flip in Task 9.
- Task 8: dispatched (BASE a7d0abb7, implementer sonnet)
- Task 8: implementer DONE_WITH_CONCERNS (commit f4f99b57). nav/plans/proposals 529 pass, npm test only P5, typecheck/lint clean. T8-a applied (grant_desk planned; evidence test). lender_hub sites: modules.ts, nav.ts, funding pack core list; no SQL. Review count (spec §3.3) not built; grantAdmin from offer flag; card not checked in a browser.
- Task 8: review 1 dispatched (sonnet)
- Ruling T8-b (correction to T8-a): /clients/[clientId]/grants/page.tsx is built by Task 21 (plan line 888), not Task 9; Task 21 flips grant_desk to live with that evidence — cost if wrong: none.
- Task 8: review 1 (sonnet): Needs fixes; 1 Important (sidebar grantAdmin uses the any-agency `offer` flag, so a multi-agency user sees Review/Sources on a client where they are not owner/admin; the card's canStart is correctly per-client), 5 Minor.
- Ruling T8-c: fix Important 1 with a per-client check (canManageBilling(roles, client agency) or the existing per-client admin value), and make the command palette agree; fix Minor 1 (a failed grants read hides the card instead of breaking the contact page) and Minor 2 (card checks the plan holds grant_desk) — cost if wrong: one fix round.
- Ruling T8-d: no browser check in Task 8 (Task 9's e2e covers the grants pages; Task 25's journey covers the card); dead menu links until Tasks 9-24 are expected on this branch — cost if wrong: a card layout bug found at Task 25.
- Task 8: minor (carried to Task 22): the Review menu item's count of waiting items (spec §3.3) lands with the review queue.
- Task 8: fix round 1 dispatched (FIX_BASE f4f99b57)
- Task 8: fix round 1 done (commit 4da11006); npm test 10,612 pass, only P5 failures; typecheck/lint clean. Re-review dispatched (sonnet).
- Task 8: fix round 1/5 (3 addressed, 0 open; commits f4f99b57..4da11006). Re-review (sonnet): all addressed; layout.tsx:50-53 computes admin per client agency, fails closed.
- Task 8: minor (deferred to Task 25): no test drives the sidebar with a multi-agency user (palette path tested; sidebar wiring correct by inspection); Task 25's journey checks an admin-of-A/staff-of-B menu.
- Task 8: complete (commits a7d0abb7..4da11006, review clean)
- Ruling T9-a: Task 1's deferred minors land in migration 20261114000900 (defaults null for p_primary_contact_id/p_staff; contact change re-checks the company; unarchive for owners/admins; staff_set on archived raises 22023) with pgTAP — cost if wrong: none.
- Ruling T9-f: the workspace tabs link to the future routes of Tasks 10, 11, 21, 23; no placeholder pages — cost if wrong: dead tabs until those tasks land on this branch.
- Task 9: dispatched (BASE 71cc36f8, implementer opus)
- Task 9: implementer DONE (commit ebd5c1c7). unit 10,629 pass (only P5), test:db 243 files/13,342 pass (new pgTAP 30), typecheck/lint 0, gen:types committed, e2e 4/4 under lock (one of three runs failed on a dev-server stall at first sidebar click). Concerns: orphan company/contact if create fails after making them; company picker first 1,000 by name; no open-applications count until Task 20; overview controls without e2e. Screens in workspace screens/.
- Task 9: review 1 dispatched (opus)
- Task 9: review 1 (opus): spec compliant, Approved; 0 Critical, 0 Important, 7 Minor. IDOR, authorization, T9-a SQL and the S2 not-found page hold.
- Ruling T9-g: fix Minors 1-5 now (archive/restore focus per subscription-list pattern; pre-check staff ids against client_assignments before createCompany plus compensating delete on a coded refusal; the current primary contact is always offered and the 200 caps carry shortcut comments; requireClientAdmin in workspaceClient per spec §8; Add customer submit waits for the picked company's contacts) and check the ⚠️ required-custom-fields case — cheap, and 2/3 lose or duplicate data — cost if wrong: one fix round.
- Task 9: minor (deferred to final review): the customers list loads every fact of every workspace (data.ts:29); move counts to SQL or narrow the select.
- Task 9: minor (deferred to Task 25): overview settings controls (staff, contact, archive, restore) have no e2e.
- Task 9: carried to Task 20/23: the customers list "open applications" column (spec §10) and the overview count.
- Task 9: fix round 1 dispatched (FIX_BASE ebd5c1c7)
- Task 9: fix round 1 done (commit d26baa80); npm test only P5, typecheck/lint clean, e2e 4/4 under lock (11:34:50Z-11:35:52Z). Required custom fields broke the new-company path; fixed by loading and showing the client's required company/contact fields (~30 lines). Re-review dispatched (sonnet).
- Task 9: fix round 1/5 (6 addressed incl. required custom fields, 0 open; commits ebd5c1c7..d26baa80). Re-review (sonnet): all addressed; compensating delete only touches ids made in the same call; custom fields validated server-side. Controller checked client_assignments_select: rows visible for any accessible client, so admins never get a false GR005.
- Task 9: complete (commits 71cc36f8..d26baa80, review clean)
- Ruling T10-a: saveWizardStep validates each answer with zod against the catalogue, writes only diffAnswers keys (edit supersedes an existing fact; add for a new key, source staff_entry), and refuses Confirmed without a note before any write — cost if wrong: none.
- Ruling T10-d: the wizard never asks for SSN/EIN/UEI/bank/account or other ID numbers (spec §4.2.1) — cost if wrong: none.
- Task 10: dispatched (BASE 8a4b7b66, implementer opus)
- Task 10: implementer DONE (commit 9eaf0bab). npm test 10,665/10,667 (P5), typecheck/lint clean, e2e grants-onboarding 3/3 + grants-customers 4/4 under lock; no SQL. Concerns: editing an unconfirmed answer goes through grant_fact_edit which saves confirmed (wizard asks a note on any change); confirm of unchanged answer; no source/?document= filter (spec §10); one call per changed answer, not one transaction; two test files written after code.
- Task 10: review 1 dispatched (opus)
- Task 10: review 1 (opus): Needs fixes; 0 Critical, 1 Important (plan-mandated by T10-a + T3-a: a changed saved answer is written confirmed even when Confirmed is not ticked — breaks spec §9.2 and the page text), 10 Minor.
- Ruling T10-g (supersedes part of T10-a and T3-a): new migration 20261114001000 replaces grant_fact_edit with a p_confirm boolean — false writes the new row unconfirmed, no confirmer, note optional, allowed only when the old row is unconfirmed; true behaves as today. The wizard sends the tick (always true when the saved fact is confirmed) and needs a note only when ticked or the saved fact is confirmed; Evidence edits stay true; hint and step intro match — only a person who ticks Confirmed confirms (spec §9.2) — cost if wrong: one SQL signature change, types regenerated.
- Ruling T10-h: fix Minors 2 (server builds the claim for catalogue keys in editFact), 3 (show confirmation and rejection lines when both are set), 4 (Evidence treats valid_until < today as expired), 5 (hide an expired row once its key has a current fact), 6 (no Confirm on a not-valid value), 7 (refuse confirm/reject/edit of a superseded fact), 9 (the changed note resets) — cost if wrong: one fix round.
- Task 10: carried to Task 11: the evidence library's ?document=<id> filter (spec §9.3) and source filter (spec §10); the wizard shows a document fact's quote before Confirm (Minor 8); the wizard's 404 links close when Task 11 lands.
- Task 10: fix round 1 dispatched (FIX_BASE 9eaf0bab)
- Task 10: fix round 1 done (commit abdb7439); new pgTAP 21/21, test:db 244 files/13,363 pass, npm test only P5, typecheck/lint clean, e2e 3/3 under lock, gen:types committed. grant_fact_edit one signature with p_confirm default true. Re-review dispatched (sonnet).
- Task 10: fix round 1/5 (8 addressed, 0 open; commits 9eaf0bab..abdb7439). Re-review (sonnet): all addressed; grant_fact_edit diffed against 0300 — no check dropped; one signature; default true is the stricter path.
- Task 10: complete (commits 8a4b7b66..abdb7439, review clean)
- Ruling T11-a: vault_document_begin refuses grant_evidence for every caller; grant uploads use their own begin function that creates the pending row (company = workspace company, contact = primary contact) and binds it in one call; migration 20261114001100 — closes the Task 2 DB-boundary gap — cost if wrong: one more vault function on a shared path (merge watch).
- Ruling T11-f: retryExtraction re-queues failed/no_text/finished-awaiting_ack documents, raises GR009 under ask without acknowledgement, and the billed no-answer limit counts only runs since the last staff retry (new grant_documents column) — closes P3 and the Task 7 click race — cost if wrong: none.
- Task 11: dispatched (BASE ee372f10, implementer opus)
- Task 11: implementer DONE (commit 8fbb6437). pgTAP 245 files/13,427 (64 new), npm test 10,714/10,717 (P5), grants integration 36/36, e2e 64/64 under lock (3 grants + 7 vault specs), typecheck/lint clean, gen:types committed. Concerns: two clicks under ask for failed/blocked; picker leaves out images; linkableDocuments reads all client PDFs/DOCX each load; two contract-file routes show no-access words for infected files; Task 2 bind_upload function now unused.
- Task 11: review 1 dispatched (opus)
- Task 11: review 1 (opus): spec compliant, Approved; 0 Critical, 0 Important, 8 Minor; R1 binding, F3 wording and MALWARE refusal hold; vault_document_begin, vault_open and grant_document_protected re-created from newest bodies with no check dropped.
- Ruling T11-l: one fix round — Minor 1 (cleanup cascade of a grant_documents link writes audit_log — global constraint), Minor 2 (own words for "upload not finished"), ⚠️ narrow T11-e cleanup to grant_evidence rows, Minor 5 (danger colours for the blocked dialog state), Minor 6 (accept .docx by extension when the browser sends an empty type; the parse worker's Content_Types check is the real gate), Minor 7 (pgTAP for begin on an archived workspace; test for the dialog's blocked branch), concern 5 (drop the unreachable private.grant_document_bind_upload and its Task 2 pgTAP cases) — Task 11's own migration edited in place (not pushed) — cost if wrong: one fix round.
- Task 11: minor (deferred to final review): CODE wording matched on DB message text (grant-documents.ts:33-44); "Not scanned for malware" not shown in the vault panel list, packs and two contract routes (spec §11 "wherever it appears"); a contact changing company makes linked evidence name two companies (only vault_documents.company_id guarded); linkableDocuments reads every client PDF/DOCX per load; contract routes show no-access words for MALWARE; two clicks under ask for failed/blocked.
- Task 11: fix round 1 dispatched (FIX_BASE 8fbb6437)
- Renan standing rule (2026-11-14, via the starting session): never wait for a quiet machine; keep the e2e lock; fewer workers when busy (int --maxWorkers=2, e2e --workers=2); a failing file is rerun alone — passes alone = load flake noted, fails alone = real. Added to global-constraints.md so every brief and reviewer carries it.
- Task 11: fix round 1 done (commit bf672ceb); pgTAP 245 files/13,429, npm test only P5, grants integration 36/36, typecheck/lint clean, no type diff; e2e grants-documents 3/3 alone, vault 4, submissions 12. Five funding e2e files (business-credit, funding-hq, funding-money, lenders, partners) failed alone under load: all 5 s waits or 30 s timeouts, a different test each run in two of them; all five passed at 13:24Z on 8fbb6437. Fix round touched shared code only in vault-open-dialog.tsx (colours), files.ts (.docx by extension), common.ts/labels (GR011).
- Ruling T11-m: the five failures are not accepted as flakes yet (the rule says fails-alone = real). The Phase 1 gate re-runs those five files first, alone, --workers=2, under the lock; any that fails there gets systematic debugging before Task 13 — cost if wrong: an hour of gate time.
- Ruling T11-n: accept GR011 "This upload has not finished. If it stopped, upload the file again." as a new code; global constraints and spec code list updated in the final docs pass — cost if wrong: none.
- Task 11: re-review dispatched (sonnet)
- Task 11: fix round 1/5 (7 addressed, 0 open; commits 8fbb6437..bf672ceb). Re-review (sonnet): all addressed; .docx-by-extension only in the grant upload path; the cascade audit cannot block a purge; nothing in the fix touches the five funding e2e flows (machine load likely; T11-m re-run at the gate still stands).
- Task 11: complete (commits ee372f10..bf672ceb, review clean)
- Ruling T12-h: the controller runs the Phase 1 gate after Task 12's review (through the test-runner agent, under the lock), not the implementer — keeps gate output out of task reports — cost if wrong: none.
- Ruling T12-e: no default retention period is ever shown; no policy = "No retention rule assigned", which keeps the document (R4) — cost if wrong: none.
- Task 12: dispatched (BASE 4b8cc8b0, implementer opus)
- Task 12 implementer report: BLOCKED on the e2e lock (lane2 QF-7 gate held it 14:35:44Z to past 16:19Z; lane2 Playwright still running at 16:19Z). Work uncommitted; unit, typecheck, lint, gen:types pass; pgTAP, integration, e2e unrun.
- Ruling T12-i: while another holder has the e2e lock, single-file pgTAP and integration runs on this worktree's own Supabase stack (ports 583xx) go ahead; full gates and every e2e run still wait for the lock — Renan's 2026-11-14 rule says the lock only keeps two gates from running at once, and our stack shares nothing with lane2 but CPU — if wrong, a lane2 gate run sees extra load and may show a flake, which its rerun-alone rule absorbs.
- Task 12 implementer: DONE_WITH_CONCERNS, commit b499f3e5. pgTAP 16/16, integration 3/3, typecheck, lint pass; npm test load flakes (workflows, proposals/build, proposals/draft, statement-server pass alone; demo-safety only its 2 known P5). e2e grants-retention.spec.ts unrun: lock held (lane1 DS-9 red at 16:36Z). Concern: removing a rule from a customer is one click and can shorten a grant-evidence keep-until.
- Task 12 review: dispatched (opus, 4b8cc8b0..b499f3e5).
- Ruling EN844 (parent controller, adopted, commit f9076b58): playwright.config.ts budgets for a loaded PC: test 120 s, expect 15 s, action and navigation 45 s (test config only, never app code). Passes at these budgets = load; still times out at 120 s or a wrong value = real. Vitest timeouts unchanged; the rerun-alone rule covers unit and integration flakes. Merge watch: lane2 makes the same playwright.config.ts change.
- Ruling T12-j: the full e2e gate runs with the config's own `workers: 1`, not `--workers=2` — playwright.config.ts keeps one worker because specs share the GHL mock port and the sync worker takes any client's job; 1 is already fewer than the rule's 2 — if wrong, the gate takes longer than it needs to. Single-file runs may pass --workers=2 (one file's tests run in order).
- Rulings T12-a to T12-g as given in the Task 12 dispatch (recorded here late; the review found only e, h, i in the ledger):
  - Ruling T12-a: inputs checked with zod plus the code-level owner/admin check, and SQL GR004 behind it — two layers, as every grant action — if wrong, one extra check per call.
  - Ruling T12-b: add a dates migration only if no entry path for trigger dates exists — grant_retention_assign already enters event dates (owner/admin, recompute, audited), so the implementer added a read-only page function instead — if wrong, dates need a second path later.
  - Ruling T12-c: the page shows keep-until or Unknown, the deciding and applicable rules, legal hold and due status; Dispose only when due, not held and not in use, behind a dialog with the "deletes for good" warning and a required note — spec §4.3.2 manual disposal — if wrong, one more click.
  - Ruling T12-d: loadDueForDisposal matches grant_dispose_confirm's rule exactly — the Review page (Task 22) relies on it — if wrong, a listed document is refused or an unlisted one disposed.
  - Ruling T12-f: the e2e lock and the machine-load rule bind; screenshots go to the workspace screens/ folder.
  - Ruling T12-g: an impeccable pass on the page and focus management on every action.
- Task 12 review (opus): Needs fixes. Important 1: due requires status stored but grant_dispose_confirm has no status check (a grant upload pending 2-24 h with a past rule is disposed but never listed). 10 Minors. Retention protection verdict: one-click Remove bypasses no guard (Minor, UX and Flow gap).
- Rulings for Task 12 fix round 1:
  - Ruling T12-k: fix I1 on the dispose side — grant_dispose_confirm refuses any document that is not stored (GR003), re-created in this task's migration with its grants; pending fixtures in pgTAP and the integration test — dropping stored from due would list rows the vault refuses with 55000 — if wrong, a pending upload past its rule waits for its 24 h cleanup instead.
  - Ruling T12-l: Remove gets a confirm dialog and a status line naming the rule and the old event date (retention protection, Flow "who is told") — if wrong, one more click.
  - Ruling T12-m: rule form hint and saved status say the rule is the agency's and changing it updates every client it applies to; the apply form hint says a blank date clears an entered one — if wrong, extra words.
  - Ruling T12-n: Minors 4-8 and 10 fixed as the review says; Minor 9 (statement-scan not rerun alone) is the Phase 1 gate's job.
- Task 12 e2e waiter stopped at 16:45Z before the fix round (lane1 DS-9 gate holds the lock from 16:44:03Z); it restarts after the fix commit.
- Task 12: fix round 1 dispatched (resumed implementer; review file task-12-review-1.md).
- Task 12 fix round 1: commit 8b19f594. pgTAP 17/17 (RED 2/17), integration 3/3 (RED 2), Task 4 and 11 pgTAP 90/90, 72/72, unit load flakes only, typecheck, lint pass; e2e still unrun (lock: lane1 DS-9 gate). Re-review dispatched (sonnet, b499f3e5..8b19f594).
- Task 12 re-review (sonnet): Clean, all findings addressed, no new breakage. Task 12 complete waits only on its e2e run and screenshots (lock).
- Ruling T12-o: the Phase 1 gate starts with the parts the lock does not cover (unit npm test, typecheck, lint; global-constraints line 61 lists only supabase start, npm ci, build, test:int, test:db and test:e2e) while lane1's gate holds the lock; test:int, test:db and the full e2e run when the lock frees. Phase 2 (Task 13) waits for the whole gate, per Renan's 'continue into Phase 2 if its required gates pass' — if wrong, Phase 2 starts later than it could.
- Phase 1 gate part 1 (17:20Z, HEAD 8b19f594, loaded PC): unit 10,731/10,737 in 486 files: only the 2 P5 demo-safety failures (fail alone, known baseline) plus funding/statement-scan (passes alone 29/29: load flake). typecheck and lint pass. Waiting on the lock (lane1 DS-9 gate since 16:44:03Z) for the Task 12 e2e, then test:int, test:db and the full e2e.
- Ruling T12-p: one lock hold runs the Task 12 e2e and then the rest of the Phase 1 gate (T11-m five funding files alone, test:db, seed:packs + test:int --maxWorkers=2, full e2e with workers 1); a red Task 12 e2e stops it before the gate. Waiter bounded at 3 h (C:\Users\Renan\AppData\Local\Temp/p1-gate.sh, logs in C:\Users\Renan\AppData\Local\Temp/p1-gate/) — fewer lock hand-offs on a busy lock — if wrong, a Task 12 e2e fix forces a gate re-run of the files it touches.
- Phase 1 gate part 2 (lock 18:27:50Z to 20:33:30Z, HEAD 8b19f594, loaded PC):
  - Task 12 e2e `grants-retention.spec.ts`: 3/3 pass (1.3 min); `retention.png` and `retention-phone.png` written.
  - T11-m five funding files, each alone: business-credit 3/3, funding-hq 9/9, funding-money 8/8, lenders 9/9, partners 5/5.
  - test:db: one failure, `grants_retention.test.sql` test 4 "the removal queue skips a protected document's object" (have 14, want 0). Real test-isolation bug: it counted the whole `vault_removals` queue, which the e2e disposals earlier in the same lock hold had filled (56 rows by 20:3xZ). Fixed in the test only: the queue is emptied inside the test's transaction, as `vault_removals.test.sql:16` does. Rerun alone: 90/90 pass. Every other pgTAP file ok.
  - seed:packs: 0 new, 14 up to date. test:int `--maxWorkers=2`: 133 files, 1360/1360 pass.
  - Full e2e (workers 1): 658 passed, 5 failed, 21 did not run, 1 skipped. All 5 failures say "No demo …: run npm run demo:seed before this spec" (demo-audit, demo-funding, demo-readiness, owner-interview, readiness-page); the 21 are those files' serial tests. After `npm run demo:seed` (local-only guard), the five files alone (lock 20:34:50Z to 20:43:24Z): 3 + 10 + 2 + 6 + 5 = 26/26 pass.
- Ruling P1-a: the five demo specs' missing seed is a gate precondition, not a code failure; seed once, rerun those files alone, note it in global-constraints.md — the specs say so themselves and the seed refuses non-local stacks — if wrong, an ordering dependency on the demo seed stays hidden until a fresh stack runs the full e2e without it.
- Phase 1 gate: PASS. Unit only the 2 known P5 demo-safety failures (port 54321 vs this worktree's 58321) and one load flake (statement-scan, passes alone); typecheck, lint, test:db, test:int and full e2e green after the fixes and reruns above.
- Task 12 screenshot review (controller): desktop and phone read clearly, chips, due line and dialogs match the house look. One defect: the two-column grid in the half-width Add a rule card cut the select text ("Choose where the rule cc"). Fixed: that grid is one column (`retention-forms.tsx`). e2e rerun for fresh screenshots dispatched.
- Task 12 e2e rerun after the one-column fix (lock 20:43:35Z to 20:44:47Z): 3/3 pass. New `retention.png` checked: the Comes from and Counted from selects show their whole text.
- Task 12: complete (commits b499f3e5, 8b19f594, a81c20f9).
- Phase 2 begins. Task 13 BASE a81c20f9. Implementer dispatched (opus); P7 carried: the upsert is public.grant_opportunity_upsert, service-role only. GR007/GR008 user words go to Task 22's actions.
- Task 13 implementer: DONE_WITH_CONCERNS, commit f1d40d47. pgTAP new file 107/107; full test:db 247 files, 13,553 tests (lock taken and released); typecheck, lint pass; npm test only the 2 P5 demo-safety failures (pgtap-guard fix rerun alone). Rulings T13-a to T13-j in task-13-report.md, adopted by the controller pending review:
  - T13-a: the database computes content_hash; the upsert refuses a TS hash (22023). Carry to Task 15 (contentHash stays for unit tests only) and Task 18.
  - T13-b: a field left out of the upsert keeps its stored value; explicit null clears. Carry to Task 18.
  - T13-c: approving a requirement review also approves the agency's pending staff rules on that record. Carry to Task 22 (per-rule approve/reject function).
  - T13-d: added grant_requirement_reviews.no_requirement and outcome_note (spec §4.4).
  - T13-e: agency-scoped functions take agency_id in p, checked with private.is_agency_member.
  - T13-f: private.grant_tz_valid granted to service_role (a CHECK runs with the writer's execute rights); no schema usage, so no API call.
  - T13-g: audit labels added in labels.ts (global constraint).
  - T13-h: IANA zone check also requires UTC or Area/Location form.
  - T13-i: staff-entered grants get no source_field rules and cannot use close_time_basis source_default.
  - T13-j: grant_sources readable by owners and admins only. Carry to Task 21 (source names for staff in TS).
  - Carry to Task 20: findings FK to grant_requirements must be on delete set null (the rebuild deletes changed source-field rules). Carry to Task 22: its own migration for the §9.7 and §9.8 notifications.
- Task 13 review: dispatched (opus, a81c20f9..f1d40d47).
- Task 13 review (opus): Needs fixes. Important: (1) F4: a partial live upsert merges into a simulated or fixture row and marks it live and verified with changed = {}; (2) T13-c approves unseen staff rules and gives no reject path (spec §9.7, §8); (3) GR007/GR008 missing from CODE_MESSAGES. 8 Minors. Rulings T13-a, b, d to j agreed by the reviewer.
- Rulings for Task 13 fix round 1 (detail in task-13-review-1.md):
  - Ruling T13-k: an origin change replaces the whole row (hash, changed, change row, rules, verification) — F4 says test data never shows as live and live data is never mixed with simulated text — if wrong, a sync that flips origin rewrites more fields than it needed to.
  - Ruling T13-l: replaces T13-c. Per-rule decide function (owner/admin, note to reject, audited); review approval refuses with new GR012 while staff rules are pending and GR013 for a stale version — spec §9.7 and §8 want each rule decided and seen — if wrong, one more click per staff rule in Task 22.
  - Ruling T13-m: GR007, GR008, GR012, GR013 in CODE_MESSAGES now, as every earlier task added its codes — if wrong, none.
  - Minor 1 (search records must omit keys search2 lacks, or T13-b's null-clears blanks details daily) carried to the Task 15 and Task 18 dispatches. Minors 2-8 fixed in this round.
- Task 13: fix round 1 dispatched (resumed implementer).
- Task 13 fix round 1: commit a58b5384. pgTAP 140/140, other grants_* files alone pass, full test:db 247 files / 13,586 (lock taken and released), typecheck, lint, 4 unit files / 264 pass. New rulings T13-n (hash covers data_origin), T13-o (changed lists data_origin first), T13-p (decision note only in the audit row; carry to Task 22: a review_note column if authors must see it), T13-q (GR guard test reads migrations). Carry to Task 20: findings FK on delete set null. Re-review dispatched (sonnet, f1d40d47..a58b5384).
- Task 13 re-review (sonnet): Clean, every finding addressed, rulings T13-n to T13-q agreed. New Minor carried to Tasks 15 and 18: a record that sends close_date must also send close_at, close_tz and close_time_basis, or the close-day check (23514) sticks that record's sync.
- Task 13: complete (commits f1d40d47, a58b5384).
- Task 14: BASE 472a4caf. Implementer dispatched (sonnet; pure TS, no DB).
- Task 14 implementer: DONE, commit dc429d44. status.test.ts 30/30, typecheck, lint, npm test 10,772 passed + 2 P5 demo-safety. Readiness thresholds match spec §7.1 (controller checked; not the implementer's own). Review dispatched (opus, 472a4caf..dc429d44) with the stale-Closed, unknown source_status and archive-zone rulings named.
- Task 14 review (opus): Needs fixes. Important 1: `now > at` shows Open at the exact deadline instant and for an unparseable instant (Review Focus 2). 8 Minors.
- Ruling T14-a (spec clarification): stale or unreviewed data makes only Open and Upcoming Unverified; Closed, Historical and Program only stand — R3 binds and closed records leave the sync, so the literal "in place of the above" would turn every Closed grant Unverified after 72 h — if wrong, a funder's extension of a stale Closed grant shows only after the next sync sees it. Spec §6 wording goes in the final docs pass.
- Ruling T14-b: an unrecognised source_status shows Unverified (underlying closed, reason "status not recognised") — §6 "never called Closed while it might still be open" — if wrong, one more Unverified row for a future source.
- Task 14: fix round 1 dispatched (resumed implementer).
- Task 14 fix round 1: commit 6dbd2884. status.test.ts 41/41 (9 of 11 new failed first), typecheck, lint pass; full npm test skipped (only these files changed). T14-b reuses verification 'unreviewed' with reason 'status not recognised'. Re-review dispatched (sonnet, dc429d44..6dbd2884).
- Task 14 re-review (sonnet): Clean; both implementer notes agreed. New Minor parked for the final review: deadlineWords throws RangeError and readiness gives daysLeft NaN on an unparseable instant (grantStatus shows Closed); unreachable while the column is timestamptz.
- Task 14: complete (commits dc429d44, 6dbd2884).
- Task 15: BASE 2cf97f2a. Rulings for the dispatch:
  - Ruling T15-a: no `src/lib/grants/hash.ts` and no hash test — T13-a made the database the only content_hash authority and the upsert refuses a TS hash, so a TS hash would be unused code that can drift — if wrong, a later task adds a 10-line function.
  - Ruling T15-b: `search()` returns `SearchOpportunity`, holding only the keys search2 carries (no null placeholders for keys it lacks); `fetch()` returns the full NormalizedOpportunity — enforces the T13-b contract by type, so a daily search sync cannot blank detail fields (Task 13 review Minor 1) — if wrong, one extra type for Task 16 to implement.
  - Ruling T15-c: NormalizedOpportunity's keys match the upsert's accepted keys exactly and gain close_at, close_tz, close_time_basis; any record with close_date carries all three, close_at ISO with an offset — Task 13's close-day check (23514) and offset rule — if wrong, renames in one type.
  - Ruling T15-d: if Grants.gov's official guidance states a default closing time, it goes in a new migration 20261114001500_grants_gov_close_default.sql with its quote and URL; otherwise none.
  - Ruling T15-e: until an e2e calls Grants.gov (Task 25), playwright.config.ts points GRANTS_GOV_BASE_URL at a port where nothing listens, as OVERTURE_BASE_URL does; vitest configs likewise — never the real API from a test run.
  - The live field check (one search2, three fetchOpportunity) is part of the approved plan (R5); the API is public and keyless.
- Task 15: implementer dispatched (opus).
- Task 15 implementer: DONE_WITH_CONCERNS, commit 5439af4e. Connector tests 37/37 (+3 override), pgTAP 140/140, typecheck, lint pass; npm test: 2 P5 plus 2 env-checklist failures fixed (GRANTS_GOV_BASE_URL in .env.example and go-live §11; the file passes 3/3 alone).
- Task 15 field check (R5), live 2026-11-14T21:51:45Z (search2) and 21:52:33Z (fetchOpportunity 357305, 355824, 329436), docs search2, fetchopportunity, api-guide read the same day:
  - endpoints: POST https://api.grants.gov/v1/api/search2 and /v1/api/fetchOpportunity; HTTP 200, errorcode 0; no rate-limit or Retry-After headers; limits unpublished.
  - paging: `startRecordNum` only seen echoed in the response (second page not yet called); max rows undocumented, 25 used.
  - search2 hits: id (string), number, title, agencyCode, agency (docs say agencyName), openDate, closeDate (MM/DD/YYYY, "" on forecasts), oppStatus, docType, cfdaList (docs say alnist).
  - close date: synopsis.responseDate ("Nov 17, 2026 12:00:00 AM EST", a date, not a time); archive: synopsis.archiveDate (absent on forecasts and search2); no structured close time or zone; free text in responseDateDesc / estApplicationResponseDateDesc ("no later than 6:00 pm Eastern Time") kept in close_date_text, never parsed.
  - Grants.gov's own stated default: Release Notes R2026-01.5 (https://a.storyblok.grants.gov/f/21/x/9d7010c620/release-notes_r2026-01-5-search-time-zone.pdf): "All users can now apply for packages through midnight Eastern Time (ET) on the given closing date."
  - eligibility text: synopsis.applicantEligibilityDesc (none on forecasts); estimatedFunding and numberOfAwards exist; awardCeiling/awardFloor "none" when not stated; ALNs cfdas[].cfdaNumber (docs say alns[].alnNumber); status field `ost` POSTED/FORECASTED, docType synopsis/forecast.
  - instruments CA, G, O, PC; applicant codes 00-08, 11, 12, 13, 20-23, 25, 99 (matches spec §5.1).
  - attachments: synopsisAttachmentFolders[].synopsisAttachments[] {id, fileName, mimeType, fileLobSize}, no URL in the API; download route read from grants.gov's own page script (apply07.grants.gov/grantsws/rest/opportunity/att/download/<id>); no file requested.
  - official page: https://grants.gov/search-results-detail/<numeric id> returns 200 (a Nuxt shell; the route takes the numeric id per its script); not confirmed rendered. Carry to Task 26's live smoke: open one record page rendered.
  - titles carry HTML entities; descriptions are HTML; each response carries a JWT `token`, redacted in fixtures.
- Ruling T15-f: no Grants.gov default close time; drop migration 20261114001500 and revert its pgTAP edit. Records without their own stated time stay `unknown` — the release note is the system's acceptance window, not the funder's deadline (the live forecast says 6:00 pm ET; NIH uses 5:00 PM local), so a default would show grants Open after real deadlines, against F2's "never Open after the deadline"; the unknown window is never Open on the close day — if wrong, grants show "closes today, time unknown" on their close day instead of Open until midnight ET. The quote and URL go to Renan's report as an option he can turn on.
- Ruling T15-g: two more keyless live calls, both recorded as fixtures: one search2 with startRecordNum 25 (paging proof: no id overlap with page 1) and one fetchOpportunity for an id that does not exist — closes two unverified items; R5 asks that real behaviour be checked — if wrong, two extra public requests.
- Task 15: pre-review fix round (T15-f, T15-g) sent to the implementer.
- Task 15 pre-review round: commit 2a8bba33. Migration 20261114001500 removed (local: default_close_* cleared, schema_migrations row deleted, migration list ends at 20261114001300); pgTAP 140/140; connector + override 42/42; typecheck, lint; npm test 10,823 passed + 2 P5. Paging proven live: startRecordNum 25 moves startRecord 0 to 25, hitCount 1428, no id overlap. Unknown id (1): HTTP 200, errorcode 0, data without id, errorMessages ["There is no record found for your search."]; fetch() returns null only for that, any other empty answer throws GRANTS_GOV_SHAPE. Page size stays 25 (max undocumented; about 58 calls per daily sync).
- Task 15 review: dispatched (opus, 2cf97f2a..2a8bba33).
- Task 15 review (opus): Spec ✅, Approved; 0 Critical, 0 Important, 8 Minor. ⚠️ official page URL not confirmed rendered (carried to Task 26).
- Ruling T15-h: a search2 hit's empty string never clears a stored value: "" fields are omitted from a SearchOpportunity (close keys with closeDate) — prevents a daily Open/Unverified flip with change rows when search2 and the detail disagree (8 recorded posted hits have closeDate "") — if wrong, a close date the funder removed stays until the next detail fetch.
- Task 15 fix round 1 (Minors 1, 2 via T15-h, 4, 5, 6) sent to the implementer. Carried: Minor 3 (Task 26 smoke: a closed-record fetch and hit 103313), Minor 7 (Task 21: decode entities, sanitize HTML), Minor 8 kept (public data).
- Task 15 fix round 1: commit ee7c4a94. Connector + override 48/48, typecheck, lint pass. Implementer also omits an empty cfdaList ([]) from a search record (controller agrees: same reason as T15-h, assistance_listings is a not-null array). Key guard and three Minor 6 tests passed first run (behaviour already present). Re-review dispatched (sonnet, 2a8bba33..ee7c4a94).
- Task 15 re-review (sonnet): Clean; cfdaList addition agreed. New Minor (a non-empty but unparseable search openDate/closeDate still sent null) fixed by the controller (2 lines in mapSearchHit, test first: RED then 46/46; typecheck, lint clean).
- Task 15: complete (commits 5439af4e, 2a8bba33, ee7c4a94, plus the controller's follow-up).
- Task 16: BASE bec81b58. Implementer dispatched (sonnet). Carried: T15-a (no hash), T15-b/T15-h (search records hold only keys carried with a value; empty or unparseable left out), T15-c (close fields together, offset), T15-e (SIMPLER_GRANTS_BASE_URL at 127.0.0.1:9 in test configs). No live call (needs Renan's key); fixtures from the OpenAPI examples; live check in Task 26 only if the key is present.
- Task 16 implementer: DONE, commit 3fa7e0a0. Simpler 34/34, legacy + Simpler 80, typecheck, lint, npm test 10,865/10,867 (2 P5). Docs check (openapi.json, OpenAPI 3.1.0, 2026-11-14): POST /v1/opportunities/search, GET /v1/opportunities/{uuid} and /{legacy_opportunity_id}; security ApiUserKeyAuth = header X-API-Key; page_size 1-5000 (connector uses 100); 17 applicant_types one to one with the spec's codes; no response examples (fixtures are minimal schema-shaped bodies, header says so); not in the docs: rate limits, download_path shape, agency_code form (Task 26 smoke with Renan's key). Deviation, disclosed: two keyless calls (GET /health 200; search without key 401), no data read — confirms a key is required; no harm. Carry to Task 18: pass closeDefault to grantsGovBackend.
- Task 16 review: dispatched (opus, bec81b58..3fa7e0a0).
- Task 16 review (opus): Spec ✅ (⚠️ real response shapes only in the smoke run), Needs fixes. Important 1: every Simpler field parses with `.catch(undefined)`, so a wrong-typed detail field becomes an explicit null that clears the stored value (probe: award_ceiling "100000" and a null applicant type gave null and []); legacy throws SHAPE (Review Focus 5). 6 Minors. Reviewer note: backend and simpler_id are in the content hash, so setting the Simpler key would void every requirement review.
- Ruling T16-a: content_hash covers content only — fields minus backend, simpler_id and source_updated_at, plus data_origin (new migration 20261114001600 re-creating private.grant_opportunity_hash; fields list and change rows unchanged) — a review is of the funder's content, not of which API carried it or when it last reindexed; T13's report already named source_updated_at as the field to drop if noisy — if wrong, a funder edit that changes only the source's updated date (no field we keep) no longer voids reviews. Renan's report: setting the key can still void a review once where the two APIs word a field differently.
- Task 16 fix round 1 (Important 1, T16-a, Minors 1-4, 6) sent to the implementer; Minor 5 carried to Task 26.
- Task 16 fix round 1: commit 2361f030. Simpler 45/45; grants unit + override + env-checklist 275 in 21 files; every grants_* pgTAP alone (new grants_hash_content_only 12, grants_opportunities 140); typecheck, lint; npm test 10,877/10,879 (2 P5). Funding categories: only Health and Energy descriptions confirmed (others add no text; Task 26 smoke). Beyond the ruling: migration 001600 rehashes stored rows and moves reviews and rules that name a row's old current hash (voids nothing). Re-review dispatched (sonnet, 3fa7e0a0..2361f030).
- Task 16 re-review (sonnet): Clean. Rehash addition acceptable (moves only reviews and rules naming the row's current old hash; only set_updated_at fires; safe on an empty database; checked by reading, the test DB has no rows to move). New Minor carried to Task 26: a mix of confirmed and unconfirmed funding categories gives a partial activities text (e.g. "Health"); confirm the other 26 descriptions in the smoke run.
- Task 16: complete (commits 3fa7e0a0, 2361f030).
- Task 17: BASE 406b5d52. Implementer dispatched (sonnet). Carried: T16 Important 1 (wrong-typed or unknown value = shape problem: page skips and counts), T15-c (programs: close fields null, basis unknown), T15-e + T16 Minor 3 (SAM_BASE_URL at 127.0.0.1:9 and SAM_API_KEY pinned empty in test configs), key in the api_key query param never in an error, log or raw (URLs included). No live call; fixtures from docs.
- Task 17 implementer: DONE, commit 99222c45. sam-listings 71/71; grants, docs, override and connector tests 782; typecheck, lint; npm test only 2 P5.
- Task 17 docs check (https://open.gsa.gov/api/assistance-listings-api/ and its OpenAPI yaml, 2026-11-14): GET https://api.sam.gov/assistance-listings/v1/search, `api_key` query param required; limits 10 requests/day without a SAM.gov role, 1,000 with a role or federal (key: sam.gov profile, Public API Key); params pageSize, pageNumber, status (Active default), and filters; envelope totalRecords, pageSize, pageNumber, totalPages, assistanceListingsData[]. Assistance types F001 Grant, F002 Cooperative Agreement, F003-F010, N001-N007; SAM_GRANT_TYPES = F001, F002. 44 ET applicant codes, all mapped into the spec's 17. CONFLICTS in the docs: pageSize max 1000 (parameter table) vs 100 (error table); pageNumber default 0 (field table) vs 1 (OpenAPI, examples). Connector sends 1000 and 1-based pages and throws SAM_SHAPE if the answer's pageNumber differs. Official page URL not in the docs: uses https://sam.gov/fal/<programId>/view (unverified; Task 26 smoke opens one real listing before the UI links it). programWebPage http:// becomes null (https only).
- Carry to Task 18: SAM sync must fit 10 calls a day without a role (about 3 calls at pageSize 1000, 23 at 100): stop at quota or 429 and resume by page the next day. Carry to Renan's report: a SAM.gov role (1,000/day) may be needed.
- Task 17 review: dispatched (opus, 406b5d52..99222c45).
- Task 17 review (opus): Spec ✅ (⚠️ page base, pageSize cap, page URL, status=Active, quota answer: need a key), Needs fixes. No key-leak path found. Important 1: the pageNumber echo check cannot catch a 0-based API (probe: pages 1-3 pass, first 1,000 listings never read). CORRECTION to the docs-check line above: the pageNumber check alone does not "fail loudly"; the fix adds a per-page record-count and pageSize check. 9 Minors.
- Ruling T17-a: source_updated_at is exempt from the shape rule (unparseable gives null) — outside the content hash, describes the source not the funder — if wrong, a stored update date is cleared once.
- Ruling T17-b: SAM programs leave award floor and ceiling null — the historical range of past awards is not a floor or ceiling, and the source-field rule would cite a field SAM lacks — if wrong, a program shows no award range until a later task adds one.
- Task 17 fix round 1 (Important 1, Minors 1-9 per task-17-review-1.md) sent to the implementer. Carry to Task 18: a SAM page() can make up to N calls (implementer reports N); no 429 retry.
- Task 17 fix round 1: commit 2996cddd. sam-listings 78/78 (12 new failed first); related 789; typecheck, lint. A page() makes at most 4 calls (1 + 3 retries on 5xx, timeout, network); 429, 4xx, shape: 1. 0-based API caught on page 2 by the record count; Task 26 smoke compares pageNumber=1 with no pageNumber. SAM_GRANT_TYPES derived from the instrument map. Range text not added to the description (would mix past awards into the objective). Re-review dispatched (sonnet, 99222c45..2996cddd).
- Task 17 re-review (sonnet): Clean, no new issues.
- Task 17: complete (commits 99222c45, 2996cddd).
- Task 18: BASE f41261c1. Implementer dispatched (opus). Carried: P7 (TS calls public service-role functions; private.* only from SQL; a public service-role wrapper for any TS notify), T13-a/T16-a (no TS hash), T13-b/T15-b/T15-h (search records sent as returned, never padded), close fields together, closeDefault from grant_sources passed to grantsGovBackend (T16), T5-b (final-failure notice in the worker/SQL finish path incl. lock_expired and no_handler, a grants-jobs-trim cron, a row limit on grant_job_status), T7-m (lock_expired path), SAM quota (10 calls/day without a role; a page() can make up to 4 calls; a 429 is not retried and ends the run with the source failing 'quota').
- Task 18 implementer: DONE, commit bbbd9ff5. Alone, RED first: sync.test.ts 7/7, grants_sync_cron.test.sql 35/35, sources.test.ts 10/10, all 11 grants_* pgTAP 624, jobs 14/14, extract 16/16, documents 6/6, retention 3/3; typecheck, lint, gen:types no change; npm test 10,965 + 4 failed: 2 P5, go-live-lists and pgtap-guard (both fixed, pass alone). Full test:db and test:int OWED (lock held by release-1 R10.2 s01-npm-ci 2026-11-14T22:13:34Z); they run at the Phase 2 gate. Notes: a SAM run failing part-way restarts at page 1 on retry (quota then stops it, source failing quota_exceeded); failed public jobs (client_id null) are not in a client's grant_job_status (carry to Task 24: its own read); jobs.test.ts assertion changed (recheck now ends done through a no-op handler until Task 20).
- Task 18 review: dispatched (opus, f41261c1..bbbd9ff5).
- Task 18 review (opus): Spec ❌ on one item, Needs fixes. Important 1: failure notices go once per client, not once a day per person (an owner with K grant clients gets K copies; spec §11 "once a day per source"). 7 Minors (zombie rows starve the 50 detail slots; no SAM page cap; jobErrorOf ignores retryable; an all-refused page ends available; copy; archived-only clients in the audience; small test gaps). Re-created functions, F4, failure safety, cron and the jobs.test.ts change all verified.
- Task 18 fix round 1 (Important 1, Minors 1-7; SAM_MAX_PAGES = 3) sent to the implementer.
- Task 18 fix round 1: commit 943dd9e5 (new migration 20261114001810_grants_sync_notices.sql). grants_sync_cron 41/41 (11 RED first), sync 11/11 (7 RED), sources 12/12 (2 RED), all grants_* pgTAP 630, jobs 14, extract 16, documents 6, retention 3; typecheck, lint. Full test:db and test:int still OWED (lock: release-1 R10.2 since 22:13:34Z). Minor 3 done through the house PERMANENT_CODES list (ProviderError has no retryable field). Carry to Renan's report: raising SAM_MAX_PAGES (3) is a code change that goes with a SAM.gov role. Re-review dispatched (sonnet, bbbd9ff5..943dd9e5).
- Task 18 re-review (sonnet): Clean; PERMANENT_CODES accepted. Carried: Task 24 must ship the setup steps the source notice points to, including how the SAM page limit is raised (SAM.gov role plus SAM_MAX_PAGES); Task 20 must requeue a failed recheck at the next daily sync or reword the notice ("runs again at the next daily sync" is not true today: a failed recheck is requeued only when its record changes again).
- Task 18: complete (commits bbbd9ff5, 943dd9e5). Full test:db and test:int owed to the Phase 2 gate.
- Task 19: BASE 2105414e. Implementer dispatched (opus). Carried: Task 3 minor (government maps to 5 codes: a partial overlap with a program's codes is unknown, never met; forProfit null is unknown); T13-l (any requirement not approved gives rule_pending); Task 14 grantStatus verification feeds source_stale; Task 17 university codes.
- Task 19 implementer: DONE_WITH_CONCERNS, commit 6a3cb8a6. comparators + decide + benchmark 58 tests; benchmark v1: 29/29 cases agree (100%), precision and recall 100% for eligible, ineligible and needs_verification; typecheck, lint; npm test 11,027/11,029 (2 P5), no flakes. Rulings in task-19-report.md (unverified = verification !== verified gives source_stale; test data source_stale; rule gaps text_unresolved; `other` unknown with missing_facts; codes 25/99 met only after a resolved current review; type `other` never matches a code; only-22 inverse of size; both/either size bases; sba_naics from the size_standard fact only; programs through the same rules; INELIGIBLE wins over NV conditions). Carry to Task 20/22: hard `other` rules always give NEEDS VERIFICATION until a staff judgement can reach the engine (no catalog key); Task 20 filters rejected rules (review_state) and counts missingSources.
- Task 19 review: dispatched (opus, 2105414e..6a3cb8a6).
- Task 19 review (opus): Spec ❌, Needs fixes; 1 Critical, 4 Important, 7 Minor. C-1: under code 25 a customer the codes do not cover is met whenever the review resolved the text (probe: an individual ELIGIBLE on live NIH 357305). I-1: an unconfirmed fact records met. I-2: a hard staff request_range gives INELIGIBLE. I-3: linked-rule lookups and findings follow input order (shuffling flips ELIGIBLE to INELIGIBLE). I-4: an adjustable rule decides through a linked hard rule.
- Ruling T19-a: an adjustable rule never decides, by itself or through a link (a hard finding needing an adjustable value takes the adjustable severity); for only-22 or only-23 codes, any approved small_business_size rule is the definition of "small" the hard applicant_type finding uses (a definition, not a requirement); a hard size rule also gives its own "must be small" finding; no size rule leaves the classification unknown (F1) — matches §7.1 "adjustable never decides" and the codes' meaning — if wrong, a share entered as adjustable shows as a warning where the funder meant it as binding.
- Task 19 fix round 1: C-1 (code 25 needs an approved rule naming the customer's type; 99 unchanged), I-1, I-2 (request_range always adjustable; Task 22 form default), I-3 (sort by id, combine linked rules, shuffle test), T19-a, Minors; M-4 hard `other` gives text_unresolved, and the staff judgement path is carried to Task 22.
- Task 19 fix round 1: commit e37b82f2. Engine files 73 tests (18 new failed first), benchmark v1 41/41 agree (was 35/41 before the fix; 12 cases added B30-B41 incl. NIH 357305 individual and `other` org = needs_verification; B14 reason missing_facts -> text_unresolved per M-4; B14/B15 gained an applicant rule admitting for-profits as code 25 now needs; B15 stays eligible), precision and recall 100% per decision; typecheck, lint; npm test 11,042/11,044 (2 P5).
- Ruling T19-b: applicant_type rules stay AND-combined, also under code 25 — a staff mistake then makes a result stricter (needs verification or ineligible), never a wrong ELIGIBLE (R2) — if wrong, staff must restate the listed codes in an admitting rule. Carry to Task 22: under code 25 the applicant-rule form pre-fills the record's listed codes, so staff only add the types the text names.
- Task 19 re-review: dispatched (opus, 6a3cb8a6..e37b82f2).
- Task 19 re-review 1 (opus): Needs another round. C-1, I-1..I-3, T19-a, M-1..M-4, M-6, M-7 fixed; 6,000 shuffles gave no change. New: NI-1 (only-22 + hard size rule makes every for-profit INELIGIBLE), NI-2 (required cost share with only adjustable share rules gives ELIGIBLE on no or $0 matching funds), NI-3 (averaging period never compared: wrong ELIGIBLE 480 vs 500 and sba 990 vs 1,000; wrong INELIGIBLE 520); M-5 partly. T19-b allows a wrong INELIGIBLE when a code-25 staff rule omits listed codes.
- Ruling T19-c: under only-22 codes every size rule is only the definition of small (no own finding); under only-23 a hard one may add "must be small"; 22+23 ignores size — the codes already decide size — if wrong, none found.
- Ruling T19-d: a required cost share is two checks: hard "has matching funds" (confirmed > 0 met; missing unknown; confirmed 0 not_met only if the fact covers in-kind, else unknown) and the stated share at the share rule's severity — R2: a requirement with no supporting fact is never met — if wrong, a customer with in-kind support only shows needs verification.
- Ruling T19-e: on a code-25 record, a staff applicant rule that omits any listed code cannot give not_met to a customer the listed codes cover (unknown, text_unresolved) — guards the T19-b wrong INELIGIBLE before Task 22's pre-fill — if wrong, an incomplete staff rule yields needs verification instead of a decision.
- Carried to Task 20: staff rules approved before the record's current content hash count as pending.
- Task 19: fix round 2 (NI-1 via T19-c, NI-2 via T19-d, NI-3, T19-e) sent to the implementer.
- Task 19 fix round 2: commit 44c0554e. Engine 79 tests (10 new failed first), benchmark 48/48 (41/48 before; B42-B48 added; B24 reasons [rule_pending] -> [missing_facts, rule_pending]); typecheck, lint; npm test 11,048/11,050 (2 P5). Catalog: matching funds is cash only (confirmed $0 gives unknown "In-kind contributions toward the match"); employee and affiliate-employee counts carry a free-text period; average receipts store years averaged; affiliate receipts and size_standard have no period (an SBA rule must state its period or gives text_unresolved).
- Ruling T19-f: confirm the implementer's extension — a cash shortfall against a stated share is unknown ("In-kind contributions toward the match"), never not_met, until the catalog has an in-kind fact — same reasoning as T19-d: cash alone cannot prove the share is out of reach — if wrong, a hard share rule never gives INELIGIBLE (needs verification instead). Carry to the backlog: an in-kind contribution fact. Carry to Task 22: the rule form offers the same period wording as the fact form (periods match on words today).
- Task 19 re-review 2: dispatched (opus, e37b82f2..44c0554e).
- Task 19 re-review 2 (opus): Needs another round. NI-1, NI-2, NI-3, M-5 fixed; T19-f matches; 8,000 reorderings no change; B42-B48 and B24 follow the rulings. NI2-1: the T19-e guard fires only when listed codes clearly admit the customer; when unknown, the incomplete staff rule still gives INELIGIBLE (probes E1-E6).
- Ruling T19-g: a program size rule whose funder states no period compares the count as stated (explanation says so) — the funder set no period; §7.1's period applies when given — if wrong, a count on another basis meets a period-less limit. C7 confirmed by design (T19-a, T19-c).
- Task 19: fix round 3 (NI2-1) sent to the implementer.
- Task 19 fix round 3: commit 32582bf9. Engine 81 tests (E1 failed first), benchmark 49/49 (B49 = E1, needs_verification; staff records in the harness may carry their own codes); T19-g explanation "(the funder states no counting period)"; typecheck, lint; npm test 11,050/11,052 (2 P5). Open Minors carried: Task 22 form writes "cost share required" as its own row (required: true on a share row has no effect); a required share with no fact and no share rule shows only missing_facts until the fact exists; a pending size definition beside an approved one does not hold back INELIGIBLE (spec: rule_pending applies only when INELIGIBLE does not); final fix wave: facts.ts accepts duplicate years in average receipts ([2025, 2025, 2025] passes a 3-year check).
- Task 19 re-review 3: dispatched (sonnet, 44c0554e..32582bf9).
- Task 19 re-review 3 (sonnet): Clean. Probes E1-E6 give needs_verification; probes 19-19e unchanged; 8,000 reorderings 0 changes; tests/unit/grants 440/440. Mi2-1..Mi2-3 carried as listed above.
- Benchmark v1 final (Task 19 Step 4): 49 cases, 49/49 agreement (100%); precision and recall 100% for eligible, ineligible and needs_verification. Expected answers set by hand from spec §7.1 and rulings T19-a..g, each with a `why`.
- Task 19: complete (commits 6a3cb8a6, e37b82f2, 44c0554e, 32582bf9).
