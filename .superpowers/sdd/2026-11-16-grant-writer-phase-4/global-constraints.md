## Global Constraints

Every task's requirements include this section. An implementer sees only this section and their own task.

**House rules (all Phase 1–3 rules still bind)**
- Read `AGENTS.md`, then the guide in `node_modules/next/dist/docs/` for what you touch, before writing Next.js code. This Next.js has breaking changes. Task 22's Route Handler reads the route handler guide first.
- Every model call uses `claude-opus-5-5` through `runAiStructured` in `src/lib/ai/step.ts`. No other model, no direct SDK call, no tools, no web search or fetch tool. Each kind takes its model from `AI_MODELS`. **One model call per job.** Every call passes `timeoutMs` from `GRANT_WRITER_TIMEOUT_MS` and first passes the `no_time` guard of `src/lib/grants/jobs/extract-document.ts`. A job re-run after its lock expired checks `grant_writing_runs` and makes no second call for work already saved. Tests never call the real model or a paid API: recorded fixtures and the `ANTHROPIC_BASE_URL` mock (`tests/integration/mocks/anthropic.ts`).
- No new npm dependency. DOCX is written by `writer/export/docx.ts` and `zip.ts`; PDF by `@pdfme/pdf-lib` with `StandardFonts`.
- Words promise no results, give no probability, percent chance or odds, and name no AI tool, vendor or model, on every screen and in every export. An award record is never called a "winning application", "successful proposal", "winners" or "example".
- Logs hold codes and ids only, never text, prompts, model output, facts or keys.
- Never read `.env.local`, `.demo/login.md` or anything in `client-audits/`. No key is pasted, committed or printed.
- Git: stage files by name, never `git add -A`, no force-push, no bare `git stash`, no push, never `supabase db push`, `--linked`, `--db-url` or `config push`. Nothing is merged into main, deployed or sent to staging. Never kill a process you did not start.
- **Phase 3 is read-only.** Never edit a file Phase 3 created or owns (contract §7) except the appended `// Phase 4` blocks of contract §11. Never touch the worktree `.claude/worktrees/grant-intelligence-8d6ac1`. A needed Phase 3 change goes to the controller, who messages the Phase 3 session; it is never made here.
- Ports for this worktree only: Supabase API 59321, DB 59322, shadow 59320, Studio 59323, Inbucket 59324, analytics 59327, pooler 59329; app 3590 (`APP_URL=http://localhost:3590`); Docker `project_id = "AI_CRM_Platform_GrantWriter"`. `supabase/config.toml` is local, `git update-index --skip-worktree`, never committed.
- **The e2e lock** (ruling R0-e). Only a full e2e run takes `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`: take it with `(set -o noclobber; echo "grant-writer <task> <UTC>" > "<lock>")` and remove it when the run ends; never while another holder is named. `supabase start`, `supabase db reset --local`, `test:db`, `test:int`, unit tests, typecheck and lint run on this worktree's own stack without the lock. A targeted e2e file runs without the lock with `--workers=1`. Integration never runs beside an e2e run of this worktree. Never touch another worktree's stack.
- **Machine load.** Never wait for a quiet machine. Integration `--maxWorkers=2`; full e2e `--workers=2`. A failing file is rerun alone: passes alone = load flake (note it, move on); fails alone = real.
- **Ruling P7.** Worker-called functions are `public`, `revoke execute … from public, anon, authenticated`, `grant execute … to service_role`. Member-called writers are `public`, `security definer`, `set search_path = ''`, check reach and role inside, write `audit_log` through `private.audit`, and are granted to `authenticated` only. `private.*` is SQL-only. Each writer's task adds its labels to `src/lib/audit/labels.ts` and to `CODES` in `tests/unit/audit/labels.test.ts`.
- **Tables.** ids `bigint generated always as identity`; `created_at`, `updated_at` (with `set_updated_at`); RLS on; `revoke all … from public, anon, authenticated, service_role`, then `grant select` only; no member insert, update or delete policy. Every table has `client_id`, `workspace_id`, the composite key `(client_id, workspace_id)` to `grant_workspaces`, and the select policy `workspace_id = any (array(select private.grant_workspace_ids()))`. Every free-text column a person writes has the `private.grant_reject_sensitive` trigger. A workspace-bound foreign key needs `unique (workspace_id, id)` on its target; the task that adds the key adds the constraint if missing.
- **Test data.** `data_origin` is `live`, `simulated` or `fixture`. Only `grant_writer_input_seed` writes `fixture`, and only with `app.grants_seed = 'on'` (GR008). A non-live proposal never reaches `client_review`, never gets `client_release_approved`, never yields a `client_package` (GR102), and every page of every file it exports carries "TEST DATA. NOT FOR SUBMISSION." Screens show `TestDataNote`.
- **AI gate.** Every SQL function that saves model-written text calls `private.grant_ai_drafting_require(application_id)` first (from S1). Staff-written text does not.
- **Migrations** are `2026112000NNNN_grants_writer_<topic>.sql`, NNNN = task number × 100 (a fix round adds 10), letters and underscores only after `_grants_`. pgTAP files are `supabase/tests/grants_p4_<topic>.test.sql`. A re-created function carries its full body and grants. After a migration run `npm run gen:types` and stage `src/lib/database.types.ts`.
- **Phase 5** (contract §12). Phase 4 moves only `strategy_approval` → `drafting` → `internal_review` → `client_review`, and back to `drafting`; never `ready_to_submit` or later. It never calls Phase 5 code, never writes `prep_track` (it reads it as `to_jsonb(a) ->> 'prep_track'` and refuses `outside`), and never writes `grant_application_versions`.
- **Shared files** (contract §11): only append, inside a block that starts with `// Phase 4` (or `-- Phase 4`), to `src/lib/grants/documents.ts`, `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`, `src/lib/ai/step.ts`, `src/lib/grants/jobs/queue.ts`, `src/lib/grants/jobs/handlers.ts`, `src/lib/actions/common.ts`, `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`, `src/lib/grants/costs.ts`, `src/lib/monitoring/app-routes.ts`, `tests/unit/grants/error-codes.test.ts`.
- **Screens.** House components only (`PageHeader`, `Section`, `Collapsible`, `EmptyState`, `StatusBadge`, `TestDataNote`, `WorkspaceTabs`). One sentence on what the page is for, exactly one primary action, a tooltip on every term of art, an `impeccable` pass (Operate mode), axe in the page's e2e spec. Pages live under `/clients/[clientId]/grants/applications/[applicationId]/writing`, refuse a non-funding client with `notFound()`, gate on module `grant_desk`. Actions use the `attempt` / `begin` / `requireModule` shape of `src/lib/actions/grant-*.ts`.
- **Flow.** Each task's reviewer checks its Flow: where the result lands, who is told, the next step. Notices are sent inside SQL writers with `private.grant_notify`.
- **Five-role read test** on every new table: unassigned staff of the agency, staff assigned to another workspace of the same client account, a member of another agency, a partner, and anonymous each read 0 rows.
- **Fixtures.** Fixture packets live in `tests/fixtures/grants/writer/packets/`, carry `"fixture": true` and the label "TEST DATA: hand-written stand-in for a Phase 3 packet", use negative ids, and are never imported from `src/app` or `src/lib/actions`.

**Step conventions**
- Run commands (typecheck as `NODE_OPTIONS=--max-old-space-size=8192 npm run typecheck`, ruling S1-b): unit `npx vitest run <file>`; database `npm run test:db -- <file>`; integration `npm run test:int -- <file> --maxWorkers=2`; e2e `npx playwright test <file> --workers=1`. Only full e2e runs take the lock (ruling R0-e).
- **Gate commands:** `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:int -- --maxWorkers=2`, `npm run test:db`, `npm run test:e2e -- --workers=2` (lock held), and from Task 28 `npm run eval:grants`. Known baselines that may fail: 2 unit demo-safety tests (P5) and pgTAP `funding_f1_hq` #47 (P6).
- "FAIL" means the new assertions fail for the stated reason. "PASS" means the file passes and `npm run typecheck` and `npm run lint` are clean.
- "Commit" means: `git add` each path in the task's Files by name (plus `src/lib/database.types.ts` after a migration), then `git commit -m "<message given>"`.
- **Model answers** in tests are files under `tests/fixtures/grants/writer/model/`, marked `"recorded": "hand-written"`.
- **Paid steps** are marked "needs owner approval": skipped and recorded in the ledger as `pending owner approval`.

**Error codes (Phase 4).** Reserved GR100–GR149 (Phase 3 holds GR029–GR099, Phase 5 GR500–GR599). Task 1 re-greps `grep -rhoE "GR[0-9]{3}" supabase/migrations src | sort -u | tail -3`; if anything landed at GR100 or above, it shifts the block and edits this table and the ledger, which are then authoritative.

| Code | Words |
|---|---|
| GR100 | "The research for this application is not ready for writing. Open the Strategy page to see what is missing." |
| GR101 | "The research changed since this text was written. Take the new research before going on." |
| GR102 | "Test data cannot be released to the client or exported as a client package." |
| GR103 | "Confirm the application plan before writing sections." |
| GR104 | "A section is over the funder's limit. Shorten it before going on." |
| GR105 | "Some sentences are not linked to a verified source, or a required section has no text. Fix them before going on." |
| GR106 | "Some text still says information is needed. Fill it in or remove it before going on." |
| GR107 | "Every budget line needs an amount and where the amount comes from." |
| GR108 | "The budget total is outside the award range the funder states." |
| GR109 | "Run the internal review on the current text before this step." |
| GR110 | "Resolve every critical review finding before this step." |
| GR111 | "Build the client package from the current text, and let it pass every check, before releasing it to the client." |
| GR112 | "A grant professional's review, or an owner's or admin's waiver of each listed point, is needed before approval." |
| GR113 | "Only an owner or admin can do this." |
| GR114 | "This funder's rule does not allow AI-written text. Rewrite the marked sections by hand." |
| GR115 | "This export can no longer be rebuilt exactly. Create a new export." |
| GR116 | "The PDF cannot show some characters in this text. Replace them, or export DOCX only." |
| GR117 | "This source is not part of the research this text was written from." |
| GR118 | "The funder's documents we read list no application questions or criteria. Add them on the Funder research page before planning." |
| GR119 | "Tick each item that must be checked by hand before approval." |
| GR120 | "Writing cannot start yet: the research handoff is not switched on in this build." |

**Values, used exactly (spec §25)**

| Name | Value |
|---|---|
| `CONTRACT_VERSION` | `"writer-packet/1"` |
| `GRANT_WRITER_MAX_TOKENS` | `grant_outline` 8_000, `grant_write` 12_000, `grant_budget` 8_000, `grant_review` 6_000 |
| `GRANT_WRITER_TIMEOUT_MS` | `grant_outline` 150_000, `grant_write` 240_000, `grant_budget` 150_000, `grant_review` 150_000 |
| Efforts | outline `high`, write `high`, budget `medium`, review `high` |
| `PACKET_MAX_BYTES`; `REF_LABEL_MAX` | 2_000_000; 300 |
| `SENTENCE_MAX_CHARS`; `WRITER_FACTS_MAX` | 1_200; 200 |
| `CHARS_PER_WORD_GUIDE` | 6 |
| `BUDGET_PERIODS_MAX`; `LINE_DESCRIPTION_MAX`; `LINE_JUSTIFICATION_MAX` | 10; 300; 1_000 |
| `REVIEW_NO_GAIN_ROUNDS` | 2 |
| `RENDERER_VERSION` | `"grants-export-1"` |
| Default PDF format | Times Roman 12 pt narrative, Helvetica tables, 72 pt margins, line height 1.2 × size |
| Watermarks | Internal draft: "Draft, not for submission". Client package: none. Test data (added to any file): "TEST DATA. NOT FOR SUBMISSION." File prefix for test data: `TEST-DATA-` |

**Fixed words used on more than one screen**
- Practice score: "Internal practice score: P of Q points assessed. R points not judged. This is our reviewer's reading of the draft against the funder's published criteria. It is not the funder's score and does not predict the funder's decision."
- Dropped: "N sentences were removed because they could not be traced to a source."
- Research changed: "The research changed. Take the new research to go on."
- Review-only scope: "Write this section by hand. This funder's rule does not allow AI-written text."
- Submission line: "The client reviews, signs and submits. We never submit or certify for them."
- Evidence index and checklist header: "Internal: do not submit".
- Award line (P3 §9.1): "These are public records of money awarded. They are not applications, and they do not show why an applicant was chosen or how many applied."

