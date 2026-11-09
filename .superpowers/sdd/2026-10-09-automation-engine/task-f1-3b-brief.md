# Task F1-3b: reader data and worker (LANE 1; M; review: fresh reviewer; re-review: yes)

**Why now (spec §23).** Lane 1's next task after F1-2b. F1-3a (lane 2, merged) built the bank-statement reader's core with no
database: the PDF checks, the text-layer scan, the schema, `proposeFigures`, the call shape and the accuracy check's fixtures. F1-3b
gives it its data, its worker and its actions, so a person can press Read statements and confirm six numbers. F1-6b (the deal page's
Review) and F1-10 (HQ's "numbers waiting to be confirmed") draw on it. Start from the feat that holds Merge F1-2b.

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.7: §16 (all of it: §16.1 the flow, §16.2 what is read and kept, §16.3 model,
  call and guards, §16.4 labels and the person check, §16.5 flags and checks, §16.6 the data path, §16.7 cost and caps, §16.8 the
  accuracy check, §16.9 the vendor slot), §18.3 (`funding_f1_statements`), §18.4 (FN004 to FN008), §18.5 (retention), §19, §21's F1-3b
  lines, §23's F1-3b row and the lane table, §27 item 2 (the staging Vault secret is Renan's step after F1-3b);
- `LEDGER\task-f1-3a-report.md`, `LEDGER\task-f1-3a-review.md`, `LEDGER\task-f1-3a-rereview.md`, `LEDGER\merge-f1-3a-report.md` (what the
  core exports and how it is tested);
- code: `src/lib/funding/statements.ts` and the F1-3a reader files (read only unless the brief's scope names them), `src/lib/ai/step.ts`
  (client, failure mapping, `usageOf`, pricing), `src/lib/ai/prices.ts`, `ai_usage_add`, `src/lib/vault/server.ts` (unseal in memory, as
  signing's store does), `/api/audit-worker` and its cron (the worker pattern), `vault_access_log` and its checks' newest bodies,
  `private.vault_client_ids()`, `private.mfa_fresh()`, `src/lib/funding/hq.ts`;
- memories: priority-ai-funding, cost-aware rules; skills: `supabase`, `supabase-postgres-best-practices`, `security-review`,
  `cost-aware-llm-pipeline`, `claude-api`, `test-driven-development`.

**The bar:**
- (a) Migration `funding_f1_statements` (one, from `npx supabase migration new`) with exactly §18.3: the four tables with RLS select on
  `private.vault_client_ids()` and no member writes; the definers `statement_read_request`, `statement_read_claim`, `statement_read_key`,
  `statement_read_save` (own read's rows only, under `select … for update` on the opportunity), `statement_read_fail`,
  `statement_figure_confirm` (the same lock; FN008 when a read of the deal changed after `p_seen_at`), `statement_read_discard`;
  `vault_access_log`'s action and reason checks re-created from their newest lists with `machine_read` (not counted toward the
  20-opens-an-hour alert); the retention trigger on `vault_documents` disposal; pg_cron `statement-worker` every minute calling the
  vault secret `statement_worker_url` with the worker secret, as the audit worker does. Every definer `search_path = ''`, explicit revoke
  and grant; service-role ones never callable by members.
- (b) `src/lib/funding/statement-server.ts` and `src/lib/ai/statement.ts`: claim, key, unseal in memory, F1-3a's checks and scan, one
  call per §16.3 (model, effort, streaming, `max_tokens`, timeout, no SDK retries, PDF as a document block before the text, never the
  Files API), validate in code, save or fail; `statementReaderBlocked(facts)`; the retry rule (only `retryable`, 3 tries at 1, 5, 15
  minutes); a timed-out call adds the §16.3 estimate; cost through `ai_usage_add`; nothing logged but model, token counts, cost and codes.
- (c) `src/app/api/statement-worker/route.ts` (POST with the worker secret, as `/api/audit-worker`), the allow-list and proxy-matcher
  entries; `src/lib/actions/statements.ts` (request, read again, confirm with `p_seen_at`, discard); codes FN004 to FN008 in
  `CODE_MESSAGES` (FN010 is taken by F1-2b; do not reuse it); `hq.ts`'s "numbers waiting to be confirmed" item (the data only; F1-10
  draws the card); `docs/go-live.md` gains the worker secret and the staging Vault step.
- (d) Security and privacy (§16.6, §19, G1, G2): every vault open stays a person's logged act; the file never leaves memory except to the
  model call; no file, page text or number in a log, URL or error; the test-only `ANTHROPIC_BASE_URL` override refuses to start in
  production.
- (e) **Never call the real model in any test or gate and never run the paid statement eval** (`statement-eval`'s paid mode). Tests use
  the existing test-only base URL mock and F1-3a's fixtures.

**Scope (lane 1 only):** the migration; `src/lib/database.types.ts` (only your migration's change); `statement-server.ts`,
`src/lib/ai/statement.ts` (and the one-line exports from `step.ts`); the worker route; `src/lib/actions/statements.ts`; `hq.ts`'s item;
`CODE_MESSAGES`; allow-list and proxy-matcher; `docs/go-live.md`; pgTAP, unit, integration. If F1-3a's lane 2 core needs a change, stop
and hand back.

**Out of scope:** every screen (F1-6b's Review, F1-10's card); the vendor slot (§16.9); routing to Haiku (a ponytail note only).

**Tests:** pgTAP for every table's RLS, every definer's grants and refusals (no vault grant, no fresh MFA, no `lender_hub`, a document of
another deal, a member calling a service-role definer), the lease and `skip locked`, Read again's discard, FN008, retention, the
`machine_read` alert exclusion; unit for the worker's steps with the mock, the retry rule, the timeout estimate, validation; integration
through the worker route and the actions with the mock. One mutant per rule, each killed; failing first with counts.

**Extras at dispatch:** branch: lane 1, local `feat/automation-engine` at the head the controller names; backup
`origin/feat/lane1-f1-3b`. Gate (EN501): your own files green; db reset then `seed:packs`; test:db for your files and every funding,
vault and lender pgTAP file; under the lock the WHOLE unit suite once and the funding, vault and worker integration files (EN688: a game
may be open; a failure rerun alone at once; passes alone = load flake, listed; fails alone twice = red, stop and hand back; a setup error
is not a test failure); typecheck and lint clean (clear `.next` first); gen:types only your migration. Lock, never-rules, commits, report
(`task-f1-3b-report.md`, `task-f1-3b-package.diff`): exactly as in `LEDGER\task-f1-2d-brief.md`'s "Extras at dispatch".

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.
