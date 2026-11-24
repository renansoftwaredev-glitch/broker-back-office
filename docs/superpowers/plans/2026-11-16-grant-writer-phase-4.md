# Grant Writer Phase 4 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn an approved Grant Strategy Brief into a cited, reviewed, budgeted application that people approve and the client submits: plan, section writer, editable workspace with history, budget builder, independent reviewer, citation integrity, DOCX, PDF and submission packages, and human approval controls.

**Architecture:** Everything lives in the workspace layer. Phase 4 reads Phase 3 only through the contract (`writer-packet/1`): a frozen snapshot of Phase 3's §18 packet, indexed as refs, that every sentence cites. Code decides sections, limits, arithmetic, scores, staleness and gates; the model plans, writes cited sentences and reviews; people approve. Until Phase 3's handoff lands, labelled fixtures stand in, and the database refuses any submission built on them.

**Tech Stack:** Next.js 16.4.2 (App Router, server actions, one Route Handler), React 19.3, Supabase (Postgres, RLS), zod 4.6.7, `@anthropic-ai/sdk` 0.129.0 through `src/lib/ai/step.ts`, `@pdfme/pdf-lib` 6.2.1 (installed), `node:zlib` (`crc32`; Node 26; ZIP entries stored uncompressed, ruling T19-a), `yauzl` and `extract/docx-text.ts` for round-trip tests, Vitest 5, pgTAP, Playwright 1.64 with `@axe-core/playwright`. No new npm dependency.

**Spec:** `docs/superpowers/specs/2026-11-16-grant-writer-phase-4-design.md`, cited as "spec §n". **Contract:** `docs/superpowers/specs/2026-11-16-grant-writer-phase-4-contract.md`, cited as "contract §n". Both bind; read the sections your task cites. Phase 3 spec (`2026-11-15-grant-intelligence-phase-3-design.md`) is cited as "P3 §n". Ledger: `.superpowers/sdd/2026-11-16-grant-writer-phase-4/progress.md`.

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
- **Migrations** are `2026112000NNNN_grants_writer_<topic>.sql`, NNNN = task number × 100 (a fix round adds 10), letters and underscores only after `_grants_`. (Final merge, rulings M-c and M-d: all 26 were re-stamped in order to `20261124100300` to `20261124100550`, steps of 10, after Phase 3's `20261124100212`; the stamps below name the new files.) pgTAP files are `supabase/tests/grants_p4_<topic>.test.sql`. A re-created function carries its full body and grants. After a migration run `npm run gen:types` and stage `src/lib/database.types.ts`.
- **Phase 5** (contract §12). Phase 4 moves only `strategy_approval` → `drafting` → `internal_review` → `client_review`, and back to `drafting`; never `ready_to_submit` or later. It never calls Phase 5 code, never writes `prep_track` (it reads it as `to_jsonb(a) ->> 'prep_track'` and refuses `outside`), and never writes `grant_application_versions`.
- **Shared files** (contract §11): only append, inside a block that starts with `// Phase 4` (or `-- Phase 4`), to `src/lib/grants/documents.ts`, `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`, `src/lib/ai/step.ts`, `src/lib/grants/jobs/queue.ts`, `src/lib/grants/jobs/handlers.ts`, `src/lib/actions/common.ts`, `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`, `src/lib/grants/costs.ts`, `src/lib/monitoring/app-routes.ts`, `tests/unit/grants/error-codes.test.ts`.
- **Screens.** House components only (`PageHeader`, `Section`, `Collapsible`, `EmptyState`, `StatusBadge`, `TestDataNote`, `WorkspaceTabs`). One sentence on what the page is for, exactly one primary action, a tooltip on every term of art, an `impeccable` pass (Operate mode), axe in the page's e2e spec. Pages live under `/clients/[clientId]/grants/applications/[applicationId]/writing`, refuse a non-funding client with `notFound()`, gate on module `grant_desk`. Actions use the `attempt` / `begin` / `requireModule` shape of `src/lib/actions/grant-*.ts`.
- **Flow.** Each task's reviewer checks its Flow: where the result lands, who is told, the next step. Notices are sent inside SQL writers with `private.grant_notify`.
- **Five-role read test** on every new table: unassigned staff of the agency, staff assigned to another workspace of the same client account, a member of another agency, a partner, and anonymous each read 0 rows.
- **Fixtures.** Fixture packets live in `tests/fixtures/grants/writer/packets/`, carry `"fixture": true` and the label "TEST DATA: hand-written stand-in for a Phase 3 packet", use negative ids, and are never imported from `src/app` or `src/lib/actions`.

**Step conventions**
- Run commands: unit `npx vitest run <file>`; database `npm run test:db -- <file>`; integration `npm run test:int -- <file> --maxWorkers=2`; e2e `npx playwright test <file> --workers=1`. Only full e2e runs take the lock (ruling R0-e).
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

## Review Focus

1. **A cite that does not say what the sentence says.** "1,200 clients" citing a fact that says 1,020; a pattern cited as support; "$1.2 million" against a fact of 120,000,000 cents (must pass). Tests in Task 8 (the shared case table), Task 10 (model sentences dropped), Task 28 (W1).
2. **A guided edit that changes a fact.** Improve clarity drops "about", rounds 1,020 to 1,000, or adds a year. The whole result is refused and nothing is saved. Tests in Task 11.
3. **Research that changes mid-writing.** A fact edited after the client confirmed; the input superseded while a review runs. Sign-offs stop counting, review rounds on old versions do not satisfy GR109, model jobs on a superseded input save nothing (GR101). Tests in Tasks 12, 17 and 23.
4. **Test data that looks real.** An internal draft of a fixture proposal sent to a client; a release or package attempt. Every page of every file carries the test mark, names start `TEST-DATA-`, and every path to a package refuses GR102. Tests in Tasks 20, 22, 23 and 25.
5. **One customer's material in another's prompt or file.** Staff of workspace B open A's export by id; a canary of customer A in B's drafting input. B gets 404; the canary never appears. Tests in Tasks 10, 17 and 22.

---

## File structure

| Path | Holds | First task |
|---|---|---|
| `src/lib/grants/writer/contract/` | `packet-v1.ts`, `refs.ts`, `extras.ts`, `source.ts`, `compat.ts` (Task 26) | 2 |
| `src/lib/grants/writer/plan/` | `skeleton.ts`, `budget-words.ts`, `notes.ts`, `prompt.ts` | 5 |
| `src/lib/grants/writer/draft/` | `body.ts`, `counts.ts`, `check.ts`, `words.ts`, `edits.ts`, `rebase.ts`, `diff.ts`, `prompts/{write,clarity,evidence,align}.ts` | 8 |
| `src/lib/grants/writer/budget/` | `lines.ts`, `check.ts`, `reconcile.ts`, `prompt.ts` | 14 |
| `src/lib/grants/writer/review/` | `input.ts`, `score.ts`, `compliance.ts`, `loop.ts`, `prompt.ts` | 16 |
| `src/lib/grants/writer/export/` | `zip.ts`, `docx.ts`, `pdf.ts`, `budget-table.ts`, `checklist.ts`, `evidence-index.ts`, `manifest.ts`, `integrity.ts`, `package.ts` | 19 |
| `src/lib/grants/writer/approve/` | `points.ts` (professional points), `confirm.ts` (what client confirmation covers) | 23 |
| `src/lib/grants/writer/guide/` | `steps.ts`, `words.ts` | 24 |
| `src/lib/grants/jobs/` | `write-outline.ts`, `write-section.ts`, `build-budget.ts`, `review-proposal.ts` | 6 |
| `src/lib/actions/` | `grant-writing.ts`, `grant-budget.ts`, `grant-review.ts`, `grant-exports.ts` | 4 |
| `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/writing/` | `page.tsx`, `plan/`, `sections/[sectionId]/`, `budget/`, `review/`, `approve/` | 7 |
| `src/app/api/grants/exports/[exportId]/route.ts` | The download route | 22 |
| `scripts/seed-grant-writer.ts` | Seeds fixture inputs | 3 |
| `tests/fixtures/grants/writer/` | `packets/`, `model/` | 2 |
| `tests/grants/evals/writer/v1/` | W1–W10 | 28 |

## Sync procedure (S1, S2, S3)

Used by the sync tasks below. The controller runs it; no implementer merges.
1. Read the last 20 lines of Phase 3's ledger (`.superpowers/sdd/2026-11-15-grant-intelligence-phase-3/progress.md` in Phase 3's worktree, read-only) and confirm the named task is marked complete with its commit.
2. `git merge --no-ff <that commit> -m "merge: Phase 3 through <task> (sync S<n>)"` on `claude/grant-writer-p4`. Conflicts can only be in the shared files' `// Phase 4` blocks or in `src/lib/database.types.ts`: keep both blocks; for the types file take Phase 3's side, then regenerate.
3. `supabase db reset` on this stack (lock held), `npm run gen:types`, then the gate commands. Commit the regenerated types as `chore: regenerate database types after sync S<n>`.
4. Ledger entry `Sync S<n>: merged <commit>, gate <counts>`. Send the Phase 3 session one line: "Phase 4 merged your branch at <commit> (S<n>); nothing changed on your side."

---

# Milestone 4.0: foundation

### Task 1: Closed lists, error codes, labels, model kinds and writing runs

**Files:**
- Create: `supabase/migrations/20261124100300_grants_writer_lists.sql`, `supabase/tests/grants_p4_lists.test.sql`, `.superpowers/sdd/2026-11-16-grant-writer-phase-4/progress.md` (if absent)
- Modify (append `// Phase 4` blocks): `src/lib/grants/documents.ts`, `src/lib/ai/step.ts`, `src/lib/grants/jobs/queue.ts`, `src/lib/grants/jobs/handlers.ts`, `src/lib/actions/common.ts`, `tests/unit/grants/error-codes.test.ts`, `src/lib/grants/costs.ts`
- Test: `tests/unit/grants/writer/kinds.test.ts`

**Interfaces:**
- Produces:
  - `grant_jobs_kind_check` re-created as: every value of Phase 3's list in `20261124100028_grants_lists.sql`, plus `watch_page`, plus `write_outline`, `write_section`, `build_budget`, `review_proposal`.
  - `grant_documents_kind_check` re-created as Phase 1's nine kinds plus `reviewer_feedback` plus `platform_export`; `GRANT_DOC_KINDS` gains `platform_export` with the label "Application package (made here)".
  - `GrantJobKind` gains the four kinds; `grantJobHandlers` maps each to a handler that throws `NotBuiltYet` until its task (Tasks 6, 10, 15, 17 replace them).
  - `runAiStructured`'s kind union gains `grant_outline | grant_write | grant_budget | grant_review`; `AI_MODELS` maps each to `"claude-opus-5-5"`; `GRANT_WRITER_MAX_TOKENS` and `GRANT_WRITER_TIMEOUT_MS` (Values table) are exported and used by the max-token logic.
  - `CODE_MESSAGES` gains GR100–GR120 with the exact words of the table above.
  - Table `grant_writing_runs` (spec §5.5) with its select policy (owners and admins of the client's agency only, as `grant_research_runs`), and `public.grant_writing_run_add(p jsonb) returns bigint`, service role.
  - `loadWritingCosts(db, clientId, month): Promise<{ workflow: WritingWorkflow; costMicrocents: number; runs: number }[]>` in `costs.ts`; `type WritingWorkflow = "plan" | "section_write" | "section_edit" | "budget" | "review"`.

- [ ] **Step 1: Write the failing tests.** pgTAP: every value of `GrantJobKind` (listed literally in the test) inserts into `grant_jobs`; every value of `GRANT_DOC_KINDS` passes `grant_documents_kind_check`; an unknown kind fails; `grant_writing_runs` five-role read test plus staff of the same workspace read 0 rows and an owner reads the row; `grant_writing_run_add` is not executable by `authenticated`. Unit: `AI_MODELS.grant_write === "claude-opus-5-5"` for all four; `GRANT_WRITER_MAX_TOKENS` values exact; every new code's words equal the table (add a test block to `error-codes.test.ts` with the 21 strings).
- [ ] **Step 2:** Run. Expected: FAIL (kinds missing, table missing).
- [ ] **Step 3: Implement.** Re-grep the GR codes first (Global Constraints). Write the ledger's first lines: base commit, ports, sync points.
- [ ] **Step 4:** Run the files, then the full `npm run test:db` (lock). Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): closed lists, error codes, model kinds and writing runs`

### Task 2: The contract schema, refs and fixtures (pure)

**Files:**
- Create: `src/lib/grants/writer/contract/packet-v1.ts`, `src/lib/grants/writer/contract/refs.ts`, `src/lib/grants/writer/contract/extras.ts`, `tests/fixtures/grants/writer/packets/{nsf-rubric-full,nih-review-only,state-no-rubric,cost-share-indirect,no-parts}.json`, `tests/fixtures/grants/writer/README.md`
- Test: `tests/unit/grants/writer/contract.test.ts`, `tests/unit/grants/writer/refs.test.ts`

**Interfaces:**
- Produces:
  - `CONTRACT_VERSION = "writer-packet/1"`; zod `WriterPacketV1` (contract §2.2, `.strict()` objects), `OpportunityHeaderV1` (contract §3), `WriterInputV1` (contract §4) and their inferred types; the view types `FactView`, `FindingView`, `RequirementView`, `ProfileItemView`, `CriterionView`, `AwardView`, `ClaimView`, `DocumentRef`, `KnowledgeRef`, `SectionRef`, `AssessmentView`, `Citation`.
  - `parseWriterInput(raw: unknown): { ok: true; input: WriterInputV1 } | { ok: false; code: "GR100"; issues: string[] }`.
  - `type RefKind = "fact" | "finding" | "requirement" | "item" | "claim" | "award" | "section" | "document"`; `type UsableFor = "fact" | "plan" | "basis_only" | "document"`; `type Ref = { key: string; kind: RefKind; claimType: string; label: string; text: string; textHash: string; usableFor: UsableFor }`.
  - `refsOf(input: WriterInputV1): Ref[]` (contract §5; `usableFor` by spec §8).
  - `namesOf(input: WriterInputV1): string[]` (grant title, funder name, applicant legal name).
  - `textHash(s: string): string` (sha-256 hex of NFC text).

- [ ] **Step 1: Write the failing tests.**
  - Every fixture parses; each has `origin: "fixture"`, the label and negative ids.
  - Planted breaks each return `ok: false`: `aiUse.scope` missing; an unknown `claim_type`; a `reasonable_analysis` item inside `requirements.instructions`; one fact id in both `client.facts` and `client.claimsWithoutEvidence`; `origin: "fixture"` without the label; `origin: "phase3"` with `dataOrigin: "fixture"`; `contractVersion: "writer-packet/2"`.
  - `refsOf`: one ref per distinct citable row; a row cited from two places is one ref; a pattern item is `basis_only`; a confirmed objectives claim is `plan`; a fact in `claimsWithoutEvidence` is absent; a `link_only` example is `document` with an empty `text`; `textHash` changes when one character of the text changes.
- [ ] **Step 2:** Run. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement.** Write the five fixtures by hand from spec §20's list (contract §9): synthetic customers, one canary string per customer in a `project_summary` fact (`CANARY-<fixture>-7f3a`).
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): writer-packet/1 contract schema, refs and labelled fixtures`

### Task 3: Writer inputs and refs in the database; the seed path

**Files:**
- Create: `supabase/migrations/20261124100310_grants_writer_inputs.sql`, `supabase/tests/grants_p4_inputs.test.sql`, `src/lib/grants/writer/contract/source.ts`, `scripts/seed-grant-writer.ts`
- Modify: `package.json` (`"seed:grant-writer": "tsx scripts/seed-grant-writer.ts"`), `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`
- Test: `tests/unit/grants/writer/source.test.ts`, `tests/integration/grants/writer-seed.test.ts`

**Interfaces:**
- Consumes: `WriterInputV1`, `refsOf`, `parseWriterInput` (Task 2).
- Produces:
  - Tables `grant_writer_inputs`, `grant_writer_refs` (spec §5.1; refs also store `text`, at most 4,000 characters, for the source picker).
  - `private.grant_writer_refs_of(p_packet jsonb) returns table (ref_key text, kind text, claim_type text, label text, text text, text_hash text, usable_for text)`: the SQL walk; its output must equal `refsOf` on every fixture.
  - `public.grant_writer_input_seed(p_application_id bigint, p_input jsonb) returns bigint`, service role; GR008 without `app.grants_seed = 'on'`; writes `origin`/`data_origin` `fixture` only; supersedes the previous input.
  - `public.grant_writer_input_take(p_application_id bigint, p_input jsonb) returns bigint`, authenticated, assigned staff; raises GR120 for every call until Task 26 re-creates it. Audit label `grant_writing.input_take`.
  - `type PacketSource = { take(db, applicationId: number): Promise<{ ok: true; input: WriterInputV1 } | { ok: false; code: "GR100" | "GR120"; blocked?: string; step?: unknown }> }`; `phase3Source` returns `{ ok: false, code: "GR120" }` until Task 26; `fixtureSource(path)` usable only from scripts and tests.
  - `scripts/seed-grant-writer.ts`: for each fixture, creates a synthetic workspace and application at stage `strategy_approval` on a fixture grant (through the existing seed helpers of `scripts/seed-grants.ts` with `app.grants_seed`), then `grant_writer_input_seed`.

- [ ] **Step 1: Write the failing tests.**
  - pgTAP: the five-role read test on both tables; a `fixture` insert without the flag raises GR008; `grant_writer_input_take` raises GR120; refs of a seeded input equal the TypeScript list for every fixture (the integration test writes the expected list into a temp table first); `unique (input_id, ref_key)`; one current input per application (a second seed supersedes the first, sets `superseded_at` and `superseded_by`); a `phase3` origin row with `data_origin = 'fixture'` fails its check.
  - Unit: `phase3Source.take` returns GR120; importing `fixtureSource` from a file under `src/app` or `src/lib/actions` fails the lint test (a test that greps those trees for the import path).
  - Integration: `npm run seed:grant-writer` twice leaves one current input per fixture application.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run, then the full `npm run test:db`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): frozen writer inputs, refs and the fixture seed path`

### Task 4: Proposals and starting the writing

**Files:**
- Create: `supabase/migrations/20261124100320_grants_writer_proposals.sql`, `supabase/tests/grants_p4_proposals.test.sql`, `src/lib/actions/grant-writing.ts`
- Modify: `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`
- Test: `tests/unit/actions/grant-writing.test.ts`

**Interfaces:**
- Consumes: `grant_writer_inputs` (Task 3).
- Produces:
  - Table `grant_proposals` (spec §5.2).
  - `public.grant_writing_start(p_application_id bigint) returns bigint` (assigned staff): requires stage `strategy_approval` and a current input (GR100 otherwise); refuses `to_jsonb(a) ->> 'prep_track' = 'outside'` with 22023; creates the proposal with the input's `data_origin`; moves the stage to `drafting`; writes `grant_application_events`; tells the workspace's assigned staff "Writing started for <grant>". Idempotent: a second call returns the same proposal.
  - `public.grant_writing_stage_move(p_application_id bigint, p_to_stage text, p_note text) returns void`: this task allows only moves back to `drafting` (with a note of at least 10 characters) and refuses every other target with 22023; Task 23 re-creates it with every guard and a fourth argument, `p_export_id bigint default null` (the client package the release just made, ruling T23-a), dropping this 3-argument form. It refuses any stage outside Phase 4's four.
  - Server actions `startWriting(clientId, applicationId)` and `moveWritingStage(clientId, applicationId, toStage, note)` in `grant-writing.ts`.
  - Audit labels `grant_writing.start`, `grant_writing.stage_move`.

- [ ] **Step 1: Write the failing tests.** pgTAP: five-role read test; start refused at `strategy_in_progress` and without an input (GR100); the `prep_track` read returns null on this branch (no column) and start passes; start moves the stage and writes one event; a second start returns the same id and writes no event; the move function refuses `strategy_approval` and `submitted` as targets; unassigned staff get 42501. Unit: the actions return the code's words on refusal.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run, then the full `npm run test:db`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): proposals and starting the writing`

# Milestone 4A: the application plan

### Task 5: The plan skeleton and word budgets (pure)

**Files:**
- Create: `src/lib/grants/writer/plan/skeleton.ts`, `src/lib/grants/writer/plan/budget-words.ts`
- Test: `tests/unit/grants/writer/skeleton.test.ts`

**Interfaces:**
- Consumes: `WriterInputV1`, `Ref` (Task 2); `fold` from Phase 3's `src/lib/grants/research/` (already on the base branch; if absent, the quote-check fold of `extract/quote-check.ts`).
- Produces:
  - `type SkeletonSection = { sectionKey: string; title: string; required: boolean; sourceRefKeys: string[]; criterionRefKeys: string[]; limit: { kind: "words" | "characters" | "pages"; value: number; refKey: string } | null; wordBudget: Record<string, number> | null }`.
  - `type Skeleton = { sections: SkeletonSection[]; unplacedCriteria: string[]; handChecks: { refKey: string; reason: "unknown_unit" | "no_matching_section" }[]; attachments: string[]; budgetNeeded: boolean }`.
  - `buildSkeleton(input: WriterInputV1): Skeleton` (spec §9.1, rules 1 to 5).
  - `splitWordBudget(limitWords: number, criteria: { refKey: string; points: number | null }[]): Record<string, number>` (spec §9.3; sums to the limit exactly, remainder to the first criteria).

- [ ] **Step 1: Write the failing tests.** On each fixture: `nsf-rubric-full` gives one section per named part in instruction order with criteria mapped; `state-no-rubric` gives sections from instructions only and `unplacedCriteria` empty; `no-parts` with a rubric gives one section per top-level criterion; a fixture edited to have neither gives `sections: []`; a `word_limit` with unit `characters` gives `kind: "characters"`; unit `"lines"` goes to `handChecks` as `unknown_unit`; a limit naming no section goes to `handChecks` as `no_matching_section`; attachments never become sections; no section title absent from the input (scan every title against the input's texts); `splitWordBudget(500, [{a,30},{b,20}])` is `{a:300,b:200}`; with null points it splits equally; the parts always sum to the limit.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): plan skeleton from the funder's own instructions and criteria`

### Task 6: Sections, plan notes and the `write_outline` job

**Files:**
- Create: `supabase/migrations/20261124100330_grants_writer_plan.sql`, `supabase/tests/grants_p4_plan.test.sql`, `src/lib/grants/writer/plan/notes.ts`, `src/lib/grants/writer/plan/prompt.ts`, `src/lib/grants/jobs/write-outline.ts`, `tests/fixtures/grants/writer/model/outline-*.json`
- Modify: `src/lib/grants/jobs/handlers.ts` (`// Phase 4` block), `src/lib/actions/grant-writing.ts`, `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`
- Test: `tests/unit/grants/writer/notes.test.ts`, `tests/integration/grants/write-outline.test.ts`

**Interfaces:**
- Consumes: `buildSkeleton` (Task 5); `grant_proposals` (Task 4); `refsOf` (Task 2).
- Produces:
  - Table `grant_proposal_sections` (spec §5.2).
  - `public.grant_plan_build(p_proposal_id bigint, p_skeleton jsonb) returns void` (assigned staff; writes sections from a skeleton the server action computed; refuses a source key that is not a ref of the proposal's input, GR117).
  - `public.grant_plan_save(p_proposal_id bigint, p_sections jsonb)`, `public.grant_plan_confirm(p_proposal_id bigint)` (GR118 with no sourced section; refuses while `unplacedCriteria` has entries without a note), and `public.grant_plan_notes_save(p_section_id bigint, p_notes jsonb, p_run_id bigint)` (service role). Editing sources or limits clears `plan_confirmed_at`.
  - `type PlanNotes = { purpose: string; answers: string[]; evidence: string[]; carry: string[]; gaps: { factKey?: string; docKind?: string; other?: string }[]; questions: string[] }`; `checkNotes(notes: PlanNotes, refs: Ref[]): { kept: PlanNotes; dropped: number }` (unknown keys and banned words dropped; `basis_only` refs allowed here).
  - `PLAN_PROMPT_VERSION = "plan-1"`; `buildPlanInput(input: WriterInputV1, section: SkeletonSection): string` (takes no workspace id; escapes `<`).
  - Job `write_outline` with payload `{ proposalId: number; sectionId: number }`: one call per section, kind `grant_outline`, run row, `grant_plan_notes_save`. Allowed under every AI scope (no gate call).
  - Actions `buildPlan`, `savePlan`, `confirmPlan`, `requestPlanNotes(sectionIds)` (asks the yes of spec §7.3 in the UI before queueing).
  - Audit labels `grant_plan.build`, `grant_plan.save`, `grant_plan.confirm`, `grant_plan.notes_request`.

- [ ] **Step 1: Write the failing tests.**
  - Unit: `checkNotes` drops a note key not in refs and a "will win" question; keeps a pattern ref in `evidence`; `buildPlanInput` contains the section's criteria with weights and contains no string from another fixture (canary).
  - pgTAP: five-role read; GR117 on a foreign key; confirm refused with no sources (GR118); a confirmed plan's limit edit clears the confirmation; `grant_plan_notes_save` not executable by `authenticated`.
  - Integration (mock model with `outline-nsf.json`): the job writes notes on each section, one run row each, `ai_usage` added before the run row; a refusal answer saves nothing and ends `refused`; cap reached makes no call; a re-run after lock expiry makes no second call.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** The prompt follows spec §7.1's rules.
- [ ] **Step 4:** Run the files, then the full `npm run test:db`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): sections, cited plan notes and the write_outline job`

### Task 7: The Writing page and the Plan page

**Files:**
- Create: `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/writing/page.tsx`, `.../writing/plan/page.tsx`, `.../writing/plan/plan-form.tsx`, `src/components/grants/writer/source-chip.tsx`
- Modify: `src/lib/monitoring/app-routes.ts` (`// Phase 4` block)
- Test: `tests/e2e/grants/writer-plan.spec.ts`

**Interfaces:**
- Consumes: Tasks 4–6 actions; `TestDataNote`.
- Produces: `SourceChip({ refKey, refs })` (shows kind and label; opens the source in place with quote, page, link and retrieval date, or the fact with its quote and confirmation date); the two pages per spec §18 (the guide slot on the Writing page stays empty until Task 24).
- Flow: Plan page "Confirm plan" lands on the Writing page with the plan marked confirmed; the next step names "Write each section".

- [ ] **Step 1: Write the failing e2e** (fixture `nsf-rubric-full`, seeded): open Writing, see `TestDataNote` and "Start writing"; start; open Plan; see sections with sources and limits; request notes (mock); place an unplaced criterion with a note; confirm; back on Writing the plan reads confirmed. Fixture `no-parts` edited to empty shows GR118's words. axe passes in each state.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Run the `impeccable` skill (Operate mode) on both pages.
- [ ] **Step 4:** Run. Expected: PASS. Screenshot each page to `.superpowers/sdd/2026-11-16-grant-writer-phase-4/screens/`.
- [ ] **Step 5: Commit.** `feat(grants-writer): Writing and Plan pages`

# Milestone 4B: the section writer and the workspace

### Task 8: Section bodies, counts and the draft check (pure)

**Files:**
- Create: `src/lib/grants/writer/draft/body.ts`, `counts.ts`, `check.ts`, `words.ts`, `rebase.ts`, `diff.ts`, `tests/fixtures/grants/writer/check-cases.json`
- Test: `tests/unit/grants/writer/check.test.ts`, `tests/unit/grants/writer/body.test.ts`

**Interfaces:**
- Consumes: `Ref`, `namesOf` (Task 2); the money and year reader of Phase 3 Task 1 (`extract/quote-check.ts` value comparison).
- Produces:
  - `SectionBody`, `Sentence` (spec §10.1) and zod `SectionBodySchema` (`.max()` on arrays; `text` at most `SENTENCE_MAX_CHARS`).
  - `counts(body: SectionBody): { words: number; characters: number }` (words: runs of letters or digits; characters: every character of the joined text with one space between sentences and one newline between paragraphs).
  - `type Flag = { sentenceId: number; rule: "cite_missing" | "cite_unknown" | "basis_only_cited" | "number_untraced" | "name_untraced" | "banned_word" | "quote_too_long" | "link_only_quoted" | "gap_shape" | "source_changed"; detail: string }`.
  - `checkDraft(body: SectionBody, refs: Ref[], ctx: { mode: "model" | "staff"; names: string[]; budgetLines: { id: number; amountCents: number }[]; budgetTotals: number[]; maxQuoteWords: Record<string, number | null> }): { kept: SectionBody; dropped: { sentenceId: number; rule: Flag["rule"] }[]; flags: Flag[] }`. Mode `model` drops a failing sentence; mode `staff` keeps it and flags it.
  - `BANNED_WORDS` and `bannedIn(text: string): string | null` in `words.ts` (Phase 3's list from spec §6.4 copied once; Task 26 switches to Phase 3's export when it exists).
  - `rebaseBody(body, oldRefs: Ref[], newRefs: Ref[]): { body: SectionBody; flags: Flag[] }` (spec §10.6).
  - `diffBodies(a: SectionBody, b: SectionBody): { op: "same" | "added" | "removed" | "changed"; before?: string; after?: string }[]` (sentence-level LCS).
  - `check-cases.json`: the shared case table (input body, refs, expected kept, dropped and flags), also read by Task 9's pgTAP for the structural rules.

- [ ] **Step 1: Write the failing tests**, one per row of the case table, at least: a fact sentence with no cite (dropped / flagged `cite_missing`); a cite not in refs (`cite_unknown`); a fact sentence citing only a pattern (`basis_only_cited`); "served 1,200 clients" citing a fact "1,020 clients" (`number_untraced`); "$1.2 million" citing a fact of 120,000,000 cents (kept); "2022 to 2024" citing a fact listing 2023 only (`number_untraced`); an untraced capitalised name (`name_untraced`) and the applicant's own name (kept); "likely to win" (`banned_word`); a quote longer than its item's `max_quote_words` (`quote_too_long`); a `framing` sentence with a digit (dropped); a gap naming two needs (`gap_shape`); an amount equal to a cited budget line (kept). Model mode never changes a sentence's `kind`. Counts: "It is 3.5 percent." is 4 words; characters equal the joined text length. `rebaseBody`: same key and hash carries; same key, new hash drops the cite and flags `source_changed`; missing key flags. `diffBodies` on a one-sentence edit gives one `changed`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): section bodies, counts and the sentence check`

### Task 9: Section versions, cites and staff saves

**Files:**
- Create: `supabase/migrations/20261124100340_grants_writer_versions.sql`, `supabase/tests/grants_p4_versions.test.sql`
- Modify: `src/lib/actions/grant-writing.ts`, `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`
- Test: `tests/unit/actions/grant-writing-save.test.ts`

**Interfaces:**
- Consumes: `checkDraft`, `counts`, `check-cases.json` (Task 8); `grant_proposal_sections` (Task 6).
- Produces:
  - Tables `grant_section_versions`, `grant_section_cites`, `grant_writer_requests` (spec §5.2). Versions have no update or delete path for any role, including the service role's writers (a trigger refuses `update` and `delete` with 42501).
  - `private.grant_writer_counts(p_body jsonb) returns table (words int, characters int)` (equals `counts` on the case table).
  - `private.grant_writer_body_valid(p_body jsonb, p_input_id bigint, p_proposal_id bigint) returns jsonb` (the structural rules of spec §10.3: 1, 2, 5, 6, 7; returns structural flags).
  - `public.grant_section_version_save(p_section_id bigint, p_body jsonb, p_action text, p_parent_version_id bigint, p_trace_flags jsonb) returns bigint` (assigned staff; actions `manual_edit` and `revert` only; GR044 on banned words; stores structural flags plus the TypeScript trace flags; sets counts and `over_limit`; writes cites; sets the section's `current_version_id`; opens a request for each gap sentence).
  - `public.grant_writer_request_add(...)`, `public.grant_writer_request_set(p_request_id bigint, p_status text, p_note text)`.
  - Action `saveSection(clientId, sectionId, body, parentVersionId)`: runs `checkDraft` in staff mode, then the RPC with the trace flags. `restoreVersion(clientId, versionId)` writes a `revert` copy.
  - Audit labels `grant_section.save`, `grant_section.revert`, `grant_writer_request.add`, `grant_writer_request.set`.

- [ ] **Step 1: Write the failing tests.** pgTAP: five-role read on three tables; a cite to a ref of another input fails (23503) and a cite to another workspace's input fails; update and delete of a version fail for `authenticated` and for `service_role`; counts equal the case table; a staff body with "guaranteed" raises GR044; a structural case of the table produces the same flags as TypeScript; `over_limit` set when words exceed a `words` limit; a gap sentence opens one request; `revert` copies the body of the named version as a new number. Unit: `saveSection` passes trace flags; a body that fails `SectionBodySchema` is refused before the RPC.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run, then the full `npm run test:db`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): immutable section versions, cites and staff saves`

### Sync S1 (before Task 10)

Run the Sync procedure for Phase 3 Task 15 (AI-use rules and the drafting gate) once Phase 3's ledger marks it complete. Task 10 does not start before it.

### Task 10: The `write_section` job: drafts and regeneration, behind the AI gate

**Files:**
- Create: `supabase/migrations/20261124100350_grants_writer_model_save.sql`, `supabase/tests/grants_p4_model_save.test.sql`, `src/lib/grants/writer/draft/prompts/write.ts`, `src/lib/grants/jobs/write-section.ts`, `tests/fixtures/grants/writer/model/write-*.json`
- Modify: `src/lib/grants/jobs/handlers.ts`, `src/lib/actions/grant-writing.ts`, `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`
- Test: `tests/unit/grants/writer/write-input.test.ts`, `tests/integration/grants/write-section.test.ts`

**Interfaces:**
- Consumes: `checkDraft` (Task 8); versions (Task 9); `private.grant_ai_drafting_require` and `public.grant_ai_drafting_scope` (Phase 3 Task 15, merged at S1).
- Produces:
  - `public.grant_section_version_save_model(p_section_id bigint, p_body jsonb, p_action text, p_run_id bigint, p_parent_version_id bigint, p_trace_flags jsonb, p_dropped int) returns bigint` (service role): calls `private.grant_ai_drafting_require(application_id)` first; GR101 when the body's input is not the proposal's current input; GR103 without a confirmed plan; then the same rules as the staff writer, `author_kind = 'model'`.
  - `WRITE_PROMPT_VERSION = "write-1"`; `buildWriteInput(inputRow: { packet: WriterInputV1 }, section: SectionRow, action: "draft" | "regenerate", current: SectionBody | null): string` (spec §10.5; facts capped at `WRITER_FACTS_MAX`; no other section's notes; no workspace id parameter).
  - Job `write_section`, payload `{ proposalId: number; sectionId: number; action: WriteAction; parentVersionId: number | null }` with `type WriteAction = "draft" | "regenerate" | "improve_clarity" | "strengthen_evidence" | "align_criteria"` (Task 11 adds the last three's rules); kind `grant_write`; asks `grant_ai_drafting_scope` before reserving spend and ends `scope_refused` with no call when the scope is not `full_drafting`.
  - Action `requestSectionWrite(clientId, sectionId, action)`: refuses with GR043 or GR046 (the scope's code) before queueing.
  - Notice on done: "Section <title> is ready to review." plus the dropped line when N > 0.
  - Audit label `grant_section.write_request`.

- [ ] **Step 1: Write the failing tests.**
  - pgTAP: with no AI rule the model save raises GR046; with an approved `no_substantial_ai` funder rule GR043; with an approved `allowed` rule it saves; a staff save still works under every rule; GR101 on a superseded input; not executable by `authenticated`.
  - Unit: `buildWriteInput` holds the section's criteria, limits and notes, no other section's notes, and none of the other fixtures' canaries; the `<` of a fact is escaped.
  - Integration (mock, `write-nsf-draft.json` with 2 planted untraceable sentences): the version keeps the others, `dropped = 2`, one run row, the notice names 2; under the `nih-review-only` fixture the action refuses GR043 and the mock sees 0 requests; a cut-off answer saves nothing; cap reached makes no call.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Tests write approved AI rules for fixture grants as superuser in `beforeAll` and delete them in `afterAll` (Phase 3's seed writes none, ruling T15-g).
- [ ] **Step 4:** Run the files, then the full `npm run test:db`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): section drafting behind the AI-use gate`

### Task 11: Guided edits and information requests

**Files:**
- Create: `src/lib/grants/writer/draft/edits.ts`, `src/lib/grants/writer/draft/prompts/{clarity,evidence,align}.ts`, `tests/fixtures/grants/writer/model/edit-*.json`
- Modify: `src/lib/grants/jobs/write-section.ts`, `src/lib/actions/grant-writing.ts`
- Test: `tests/unit/grants/writer/edits.test.ts`, `tests/integration/grants/write-edits.test.ts`

**Interfaces:**
- Consumes: Task 10's job; `checkDraft` (Task 8).
- Produces:
  - `editAllowed(action: "improve_clarity" | "strengthen_evidence" | "align_criteria", before: SectionBody, after: SectionBody): { ok: true } | { ok: false; reason: "cite_lost" | "fact_changed" | "fact_added" | "gap_lost" | "sentence_lost" | "criterion_unanswered" }` (spec §11): clarity keeps every cite, every number, date, amount and name token and every qualifier next to a number (`about`, `approximately`, `up to`, `at least`, `nearly`, `over`, `under`, `more than`, `less than`) as a multiset, every gap, and adds none; evidence keeps every earlier sentence and its cites; align returns `answers` per paragraph and every mapped criterion is answered or appears as a gap.
  - The align answer schema adds `answers: { paragraph: number; criterionRefKeys: string[] }[]`.
  - Action `requestMissingInformation(clientId, sectionId, need, question)` (writes a request and a gap sentence through `saveSection`).
- Flow: a refused edit shows "This edit changed or added a fact, so it was not saved. Your text is unchanged."

- [ ] **Step 1: Write the failing tests.** Unit: clarity turning "about 1,020" into "1,000" is `fact_changed`; dropping "about" before "1,020" is `fact_changed` (qualifiers are in the multiset); adding "in 2024" is `fact_added`; reordering two sentences with the same tokens is ok; evidence dropping an old sentence is `sentence_lost`; align leaving a criterion out with no gap is `criterion_unanswered`. Integration: a clarity answer that changes a number saves no version and ends `bad_output`; a good strengthen answer saves a version with new cites; every edit under `nih-review-only` is refused before the call.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): clarity, evidence and criteria edits that cannot change a fact`

### Task 12: Currency and new research during writing

**Files:**
- Create: `supabase/migrations/20261124100370_grants_writer_rebase.sql`, `supabase/tests/grants_p4_rebase.test.sql`, `src/lib/grants/writer/contract/currency.ts`
- Modify: `src/lib/actions/grant-writing.ts`, `src/lib/grants/jobs/write-section.ts`, `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`
- Test: `tests/unit/grants/writer/currency.test.ts`, `tests/integration/grants/writer-rebase.test.ts`

**Interfaces:**
- Consumes: `rebaseBody` (Task 8); `PacketSource` (Task 3).
- Produces:
  - `inputCurrent(db, input: InputRow): Promise<boolean>`: for `fixture`, true while the input is not superseded; for `phase3`, Phase 3's `packetIsCurrent` (wired in Task 26; until then no `phase3` row can exist).
  - `public.grant_section_rebase(p_section_id bigint, p_body jsonb, p_flags jsonb) returns bigint` (assigned staff; `action = 'rebase'`; the body and flags come from `rebaseBody`; GR117 for a cite outside the new input).
  - Action `takeNewResearch(clientId, applicationId)`: takes through the source (fixture inputs re-seed only in tests), then rebases every section with a current version.
  - The job checks `inputCurrent` before its call and ends `stale` with no call when false.
  - Audit label `grant_section.rebase`.

- [ ] **Step 1: Write the failing tests.** Integration: seed input A, write a version citing `fact:-1` and `item:-5`; seed input B where `fact:-1` has a new text; rebase: `item:-5` carries, `fact:-1` is removed and its sentence flagged `source_changed`; a job queued on A after B ends `stale` with 0 model requests. pgTAP: a rebase body citing a ref only in A is refused GR117.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): new research rebases sections and stops stale jobs`

### Task 13: The section editor, history and sources

**Files:**
- Create: `.../writing/sections/[sectionId]/page.tsx`, `.../sections/[sectionId]/editor.tsx`, `.../sections/[sectionId]/history.tsx`
- Modify: `.../writing/page.tsx` (section list with status), `src/lib/monitoring/app-routes.ts`
- Test: `tests/e2e/grants/writer-editor.spec.ts`

**Interfaces:**
- Consumes: Tasks 9–12 actions; `SourceChip` (Task 7); `diffBodies` (Task 8).
- Produces: the editor of spec §11 (sentence rows with kind and chips; source picker over the input's refs; the four model actions shown only when the scope is `full_drafting`, with the yes of spec §7.3; flags beside their sentence; counts against the limit and the word budget; history with compare and restore).
- Flow: saving shows the flags; "Next step" on the Writing page names the first section with a flag or gap.

- [ ] **Step 1: Write the failing e2e** (`nsf-rubric-full` with an approved `allowed` rule in `beforeAll`): draft (mock); see "2 sentences were removed…"; edit a sentence to add an untraced number; see the flag; restore the previous version from history; compare two versions; add a source from the picker; request missing information and see the gap sentence highlighted. Under `nih-review-only`: no draft or edit buttons, the review-only sentence shows, the plan notes sit beside an empty editor, a hand-written save works. A second staff member assigned elsewhere opens the section URL and gets the not-found page. axe in each state.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** `impeccable` pass (Operate mode).
- [ ] **Step 4:** Run. Expected: PASS. Screenshots to `screens/`.
- [ ] **Step 5: Commit.** `feat(grants-writer): section editor with sources and full revision history`

# Milestone 4C: the budget builder

### Task 14: Budget tables, arithmetic, checks and reconciliation

**Files:**
- Create: `supabase/migrations/20261124100390_grants_writer_budget.sql`, `supabase/tests/grants_p4_budget.test.sql`, `src/lib/grants/writer/budget/lines.ts`, `check.ts`, `reconcile.ts`, `src/lib/actions/grant-budget.ts`
- Modify: `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`
- Test: `tests/unit/grants/writer/budget.test.ts`

**Interfaces:**
- Consumes: `grant_proposals` (Task 4); versions (Task 9); `OpportunityHeaderV1` (Task 2).
- Produces:
  - Tables `grant_budgets`, `grant_budget_lines`, `grant_budget_links` (spec §5.3); view `grant_budget_totals (budget_id, period, category, funding_source, amount_cents)` with `security_invoker = true`.
  - `lineAmountCents(quantityHundredths: number, unitCostCents: number): number` (`Math.floor((q * u + 50) / 100)` for non-negative inputs; refuses negatives and non-integers); equal to the generated column on the case table.
  - `checkBudget(lines: BudgetLine[], ctx: { floorCents: number | null; ceilingCents: number | null; costSharing: boolean | null; rules: ProfileItemView[] }): BudgetFinding[]` with `type BudgetFinding = { kind: "missing_amount" | "missing_basis" | "outside_range" | "cost_share_short" | "rule_named_category" | "rate_over_rule" | "indirect_unsourced"; lineId: number | null; severity: "critical" | "major" | "human_judgement"; quoteRefKey: string | null }`.
  - `reconcile(lines, links, sections: { id: number; body: SectionBody }[]): { unlinkedLines: number[]; untracedAmounts: { sectionId: number; sentenceId: number; amountCents: number }[]; totals: TotalsRow[] }`.
  - Writers (assigned staff): `grant_budget_new(p_proposal_id, p_periods)`, `grant_budget_line_save(p_budget_id, p jsonb)`, `grant_budget_line_remove(p_line_id)`, `grant_budget_link_set(p_line_id, p_links jsonb)`, `grant_budget_confirm(p_budget_id, p_unlinked_notes jsonb)` (GR107 for a line with no amount or no basis, GR108 outside a stated range; refuses an unlinked line without a note). Any line change returns a confirmed budget to `draft`.
  - Actions in `grant-budget.ts` for each writer.
  - Audit labels `grant_budget.new`, `.line_save`, `.line_remove`, `.link_set`, `.confirm`.

- [ ] **Step 1: Write the failing tests.** Unit and pgTAP on one case table: `lineAmountCents(250, 1999)` is 4998 and SQL agrees; 25 hundredths of 8,000,000 cents is 2,000,000; totals per period and category; GR107 for `client_to_provide`; GR108 for a total above the ceiling, none when floor and ceiling are null; a cost-share requirement with too little cost share gives `cost_share_short`; an indirect line with no rate source gives `indirect_unsourced` and confirmation still requires its amount; a line edit after confirmation returns `draft`; reconcile finds a line with no link and a "$45,000" sentence that matches no line; five-role read on three tables; `basis_ref_key` outside the input fails GR117.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run, then the full `npm run test:db`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): budget lines in integer cents with checks and reconciliation`

### Task 15: The `build_budget` job and the Budget page

**Files:**
- Create: `supabase/migrations/20261124100410_grants_writer_budget_model.sql`, `supabase/tests/grants_p4_budget_model.test.sql`, `src/lib/grants/writer/budget/prompt.ts`, `src/lib/grants/jobs/build-budget.ts`, `tests/fixtures/grants/writer/model/budget-*.json`, `.../writing/budget/page.tsx`, `.../writing/budget/budget-table.tsx`
- Modify: `src/lib/grants/jobs/handlers.ts`, `src/lib/actions/grant-budget.ts`, `src/lib/monitoring/app-routes.ts`, `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`
- Test: `tests/unit/grants/writer/budget-prompt.test.ts`, `tests/integration/grants/build-budget.test.ts`, `tests/e2e/grants/writer-budget.spec.ts`

**Interfaces:**
- Consumes: Task 14; the gate (S1).
- Produces:
  - The budget answer schema: lines with `category`, `period`, `description`, `quantityUnit`, `quantityHundredths | null`, `justification`, `amountFrom: { factKey: string } | "client_to_provide"`, `links: { sectionId, sentenceId }[]`. **No amount field.**
  - `public.grant_budget_proposal_save(p_budget_id bigint, p_lines jsonb, p_run_id bigint)` (service role; calls the gate; copies an amount only from the cited fact's typed cents value; `author_kind = 'model'`).
  - Job `build_budget`, payload `{ proposalId: number; budgetId: number }`, kind `grant_budget`; scope check before spend as Task 10.
  - The Budget page (spec §18): lines by period and category, totals, the checks with their quotes, the reconciliation report, "Confirm budget"; the model action only under `full_drafting`.
  - Audit label `grant_budget.proposal_request`.
- Flow: the requester is told "A budget structure is ready. Fill in the amounts marked for the client."; the next step names the lines still needing an amount.

- [ ] **Step 1: Write the failing tests.** Unit: the answer schema has no key matching `/amount(_cents)?$/i` except `amountFrom`. pgTAP: the gate refuses under `not_stated`; an `amountFrom` fact key absent from the input is refused GR117. Integration (mock): proposal lines enter `client_to_provide` except one copied from a `matching_funds` fact as a cost-share line. E2E: request a proposal, fill amounts, see GR108 for an over-ceiling total, fix, link an unlinked line, confirm; axe.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** `impeccable` pass.
- [ ] **Step 4:** Run. Expected: PASS. Screenshot.
- [ ] **Step 5: Commit.** `feat(grants-writer): budget proposals with no model-written amount, and the Budget page`

# Milestone 4D: the independent reviewer

### Task 16: Review input, compliance, score and loop (pure)

**Files:**
- Create: `src/lib/grants/writer/review/input.ts`, `compliance.ts`, `score.ts`, `loop.ts`
- Test: `tests/unit/grants/writer/review.test.ts`

**Interfaces:**
- Consumes: `WriterInputV1`, `Ref` (Task 2); `SectionBody` (Task 8); `Skeleton` (Task 5).
- Produces:
  - `buildReviewInput(args: { criterion: CriterionView | null; instruction: ProfileItemView | null; sections: { id: number; title: string; body: SectionBody }[]; refs: Ref[]; guidance: ProfileItemView[]; requirements: ProfileItemView[]; previousFindings: { id: number; text: string; status: string }[] }): string` (spec §13.1). Its parameter type has no field for plan notes, runs, past versions or brief analysis.
  - `compliance(input: WriterInputV1, state: ComplianceState): Finding[]` (spec §13.4; `origin: "code"`).
  - `practiceScore(results: { weightPoints: number; level: "meets" | "partly" | "does_not_meet" | "cannot_judge" }[]): { points: number; possible: number; notJudged: number }` (spec §13.3; half points round down to whole points [A]).
  - `weightsOf(rubric: WriterPacketV1["rubric"]): { refKey: string; weightPoints: number }[] | null` (points as published; shares as points out of 100; null when not published).
  - `noGainStreak(rounds: { openCriticalMajor: number; points: number | null }[]): number`; the advice shows at `REVIEW_NO_GAIN_ROUNDS`.

- [ ] **Step 1: Write the failing tests.** `buildReviewInput` built from a state where plan notes, a run output, an old version and a brief analysis claim each hold a planted string contains none of the four (W4 seed cases); `practiceScore` with levels meets 30, partly 20, cannot_judge 15, does_not_meet 20 gives 40 of 70, 15 not judged; no output field holds a `%` or a value between 0 and 1 labelled as a share; `weightsOf` on an unpublished rubric is null; compliance on a fixture with a missing attachment gives one `critical` `compliance` finding and on a deadline with `close_time_basis = 'unknown'` writes "time unknown"; `noGainStreak` counts two flat rounds as 2 and resets on a gain.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): independent review input, compliance and the internal practice score`

### Task 17: Reviews, findings and the `review_proposal` job

**Files:**
- Create: `supabase/migrations/20261124100430_grants_writer_reviews.sql`, `supabase/tests/grants_p4_reviews.test.sql`, `src/lib/grants/writer/review/prompt.ts`, `src/lib/grants/jobs/review-proposal.ts`, `tests/fixtures/grants/writer/model/review-*.json`, `src/lib/actions/grant-review.ts`
- Modify: `src/lib/grants/jobs/handlers.ts`, `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`
- Test: `tests/integration/grants/review-proposal.test.ts`

**Interfaces:**
- Consumes: Task 16; versions (Task 9).
- Produces:
  - Tables `grant_reviews`, `grant_review_criteria`, `grant_review_findings` (spec §5.4); `check` on findings: `suggested_text is null` unless the review's `scope = 'full_drafting'` (through a trigger reading the review row).
  - `public.grant_review_request(p_proposal_id bigint, p_code_findings jsonb) returns bigint` (assigned staff): writes the round with `versions_hash` over the current version ids, saves the code compliance findings, queues one `review_proposal` job per published criterion (or per section with no rubric).
  - `public.grant_review_save(p_review_id bigint, p jsonb)` (service role): one criterion's result and findings; marks the round `done` when every job reported; computes points with the SQL twin of `practiceScore`.
  - `public.grant_finding_set(p_finding_id bigint, p_status text, p_note text, p_version_id bigint)` (assigned staff; `critical` → `rejected` needs owner or admin, GR113; `rejected` and `noted` need 10+ characters; `fixed` needs a version of the finding's section newer than the review).
  - `REVIEW_PROMPT_VERSION = "review-1"`; job `review_proposal`, payload `{ reviewId: number; criterionRefKey: string | null; sectionId: number | null }`, kind `grant_review`; runs under every AI scope; drops `suggestedText` from the answer when the scope is not `full_drafting`; drops findings with banned words or unknown ids.
  - Action "Use this wording" (`applySuggestion(findingId)`) writes a model version through `grant_section_version_save_model` (gate) and marks the finding `fixed`.
  - Audit labels `grant_review.request`, `grant_finding.set`, `grant_finding.apply`.
- Flow: when a round is done the requester and the workspace's owners and admins are told "Review round N is done: X critical, Y major findings."

- [ ] **Step 1: Write the failing tests.** pgTAP: five-role read; a `suggested_text` on a review with scope `strategy_outline_review_only` fails; staff rejecting a critical finding gets GR113, an owner succeeds with a note; `fixed` with an older version fails. Integration (mock): a round over two criteria saves two results and their findings, points equal `practiceScore`, a finding citing an unknown sentence id is dropped; under `nih-review-only` the answers' replacement text is dropped and `applySuggestion` refuses GR043; the reviewer's request body (read from the mock) contains none of the planted strings.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run, then the full `npm run test:db`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): independent review rounds and finding resolution`

### Task 18: The Review page

**Files:**
- Create: `.../writing/review/page.tsx`, `.../writing/review/findings.tsx`
- Modify: `src/lib/monitoring/app-routes.ts`
- Test: `tests/e2e/grants/writer-review.spec.ts`

**Interfaces:**
- Consumes: Task 17 actions.
- Produces: the Review page of spec §18: rounds; the practice score with its fixed sentence (or the no-rubric sentence); criterion results; findings grouped by severity with Fix (opens the section at the sentence), Reject, Note and, under `full_drafting`, "Use this wording"; the no-gain advice.

- [ ] **Step 1: Write the failing e2e:** request a review (mock), see the score sentence word for word, fix a finding in the editor and mark it fixed, reject a major finding with a note, see a critical finding's Reject refused for staff; on `state-no-rubric` see no score and the no-rubric sentence; axe.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** `impeccable` pass.
- [ ] **Step 4:** Run. Expected: PASS. Screenshot.
- [ ] **Step 5: Commit.** `feat(grants-writer): Review page`

# Milestone 4E: exports and submission packages

### Task 19: ZIP and DOCX writers (pure)

**Files:**
- Create: `src/lib/grants/writer/export/zip.ts`, `src/lib/grants/writer/export/docx.ts`
- Test: `tests/unit/grants/writer/docx.test.ts`

**Interfaces:**
- Produces:
  - `zip(entries: { name: string; data: Uint8Array }[], mtime: Date): Uint8Array` (local headers, central directory, end record; entries stored uncompressed, method 0, ruling T19-a; CRC through `zlib.crc32`; fixed `mtime`; names ASCII only).
  - `type DocBlock = { kind: "heading"; level: 1 | 2; text: string } | { kind: "paragraph"; text: string; highlight?: boolean } | { kind: "table"; header: string[]; rows: string[][] }`.
  - `docx(doc: { title: string; watermark: string | null; blocks: DocBlock[] }, createdAt: Date): Uint8Array` (spec §15.2 parts; every text node XML-escaped; the watermark in the page header).

- [ ] **Step 1: Write the failing tests.** `yauzl` lists exactly the six parts; `extract/docx-text.ts` reads back every block's text exactly, including `&`, `<`, `"`, an em dash and "ñ"; a text holding `</w:t><w:t>` stays one literal text; the same input and date give identical bytes twice; `zip` output opens with `yauzl` and each CRC matches.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): DOCX and ZIP writers on node:zlib`

### Task 20: The PDF renderer

**Files:**
- Create: `src/lib/grants/writer/export/pdf.ts`
- Test: `tests/unit/grants/writer/pdf.test.ts`

**Interfaces:**
- Consumes: `DocBlock` (Task 19).
- Produces:
  - `unprintable(text: string): string[]` (the distinct characters outside Windows-1252, as `@pdfme/pdf-lib`'s WinAnsi encoding defines it).
  - `pdf(doc: { title: string; watermarks: string[]; blocks: DocBlock[]; format: { fontSizePt: number; marginPt: number } }, createdAt: Date): Promise<{ ok: true; bytes: Uint8Array; pages: number } | { ok: false; code: "GR116"; characters: string[] }>` (Times Roman narrative, Helvetica tables, each watermark on every page, creation and modification dates set to `createdAt`, producer and creator fixed to "Grant writer").

- [ ] **Step 1: Write the failing tests.** `pdfPageTexts` (from `src/lib/funding/statement-scan.ts`) reads back every paragraph in order; every page carries each watermark; a text with "→" or a CJK character returns GR116 listing it and no bytes; the same input gives identical bytes; a 3,000-word fixture with 11 pt and 54 pt margins gives fewer pages than with 12 pt and 72 pt; no output string names a vendor.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): PDF renderer that refuses characters it cannot print`

### Task 21: Manifest, integrity, checklist, evidence index and package (pure)

**Files:**
- Create: `src/lib/grants/writer/export/manifest.ts`, `integrity.ts`, `checklist.ts`, `evidence-index.ts`, `budget-table.ts`, `package.ts`
- Test: `tests/unit/grants/writer/export.test.ts`

**Interfaces:**
- Consumes: Tasks 8, 14, 19, 20.
- Produces:
  - `type ExportPurpose = "internal_draft" | "client_package"`; `type Manifest = { purpose: ExportPurpose; proposalId: number; inputId: number; versionIds: number[]; budgetId: number | null; signoffIds: number[]; dataOrigin: "live" | "fixture" | "simulated"; createdAt: string; rendererVersion: "grants-export-1" }`; `manifestHash(m: Manifest): string`.
  - `integrityReport(m: Manifest, rows: ExportRows): { ok: boolean; failures: { rule: string; sectionId?: number; sentenceId?: number; detail: string }[] }` (spec §14 layer 3; re-runs `checkDraft` in staff mode over every included version; for `client_package` every failure blocks; for internal drafts, flags, gaps and limits are listed, not blocking).
  - `checklistBlocks(input: WriterInputV1, rows: ExportRows): DocBlock[]` (spec §15.4, the two fixed lines word for word).
  - `evidenceIndexBlocks(rows: ExportRows): DocBlock[]`; `budgetBlocks(rows: ExportRows): DocBlock[]`.
  - `buildExport(m: Manifest, rows: ExportRows): Promise<{ ok: true; fileName: string; bytes: Uint8Array; contentHash: string } | { ok: false; code: string; failures: unknown[] }>`: one DOCX or PDF for internal drafts; for `client_package` a ZIP with the files of spec §15.1 and `README.txt`; watermarks by purpose and data origin; `TEST-DATA-` prefix on non-live names; GR102 for a non-live package before any rendering.

- [ ] **Step 1: Write the failing tests.** A client package from a fixture manifest returns GR102 and renders nothing; an internal draft of fixture data carries both the draft and the test watermark on every page of both formats and its name starts `TEST-DATA-`; integrity on a manifest whose version has a gap blocks a package and lists it for a draft; the checklist opens with "What to check before you approve" listing every plan sentence and figure, and holds the deadline with its time zone, the disclosure in the funder's quoted words for `disclosure_required`, both fixed lines exactly, and every hand check; a client-package narrative has no citation markers and the evidence index lists every cite with title, link and retrieval date; the same manifest gives the same `contentHash` twice; a scan of every fixed string in `export/` finds no banned or vendor word.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): export manifests, integrity report, checklist and submission package`

### Task 22: Exports table, the stored client package, the download route and the files section

**Files:**
- Create: `supabase/migrations/20261124100440_grants_writer_exports.sql`, `supabase/tests/grants_p4_exports.test.sql`, `src/app/api/grants/exports/[exportId]/route.ts`, `src/lib/actions/grant-exports.ts`, `.../writing/approve/page.tsx` (files section first)
- Modify: `src/lib/monitoring/app-routes.ts`, `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`
- Test: `tests/integration/grants/writer-download.test.ts`, `tests/e2e/grants/writer-export.spec.ts`

**Interfaces:**
- Consumes: Task 21.
- Produces:
  - Table `grant_exports` (spec §5.5); `public.grant_export_create(p_proposal_id bigint, p_manifest jsonb, p_content_hash text) returns bigint` (assigned staff, `internal_draft` from `drafting`; a `client_package` only by an owner or admin at `internal_review` on live data, GR113, GR102).
  - `public.grant_export_store(p_export_id bigint, p_vault_document_id bigint) returns bigint` (service role): for a `client_package` only; writes the `grant_documents` row (kind `platform_export`, `text_status = 'no_text'`, the application's company, R1) and sets `grant_exports.grant_document_id`.
  - Trigger `grant_writer_export_never_read` (before update of `text_status` on `grant_documents`): refuses any change for a `platform_export` row with 22023 "A package made here is never read for facts."
  - `storeClientPackage(admin, exportId, bytes)` in `grant-exports.ts`: seals and stores the bytes through the vault's server-side store that signing uses for signed PDFs (read `src/lib/actions/signing.ts` and `src/lib/vault/server.ts` first; no new store), then `grant_export_store`.
  - Action `createExport(clientId, proposalId, format)` for internal drafts: loads rows, builds once to get the hash, creates the row.
  - Route `GET /api/grants/exports/[exportId]`: member session; reads the row under RLS (404 when not visible); an internal draft is rebuilt, GR115 on a hash mismatch; a client package is never rebuilt (ruling T19-b): its stored bytes are opened through the vault with the member's session and hash-checked; headers `Content-Type` per format, `Content-Disposition: attachment; filename="<name>"`, `Cache-Control: no-store`; audit `grant_export.download`.
  - Audit labels `grant_export.create`, `grant_export.download`.

- [ ] **Step 1: Write the failing tests.** pgTAP: five-role read; a staff `client_package` gets GR113; a fixture proposal's package gets GR102 for an owner too; after `grant_export_store`, `grant_document_retry` and `grant_document_read_unscanned` on that row fail (the trigger) and the upload-finish trigger queues no `extract_document` job. Integration: a stored package decrypts back to bytes whose hash equals `content_hash`. Integration: download returns the same bytes as creation; changing a stored version's body by superuser makes the download return GR115; staff of another workspace get 404 and no audit row; the response has `no-store`. E2E: create an internal draft of a fixture proposal, download it, read it back and find both marks on page 1; axe on the files section.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Read `node_modules/next/dist/docs/` for Route Handlers before writing the route.
- [ ] **Step 4:** Run, then the full `npm run test:db`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): exports rebuilt on download with hash checks`

# Milestone 4F: human review and approval controls

### Task 23: Sign-offs, professional points and the release guards

**Files:**
- Create: `supabase/migrations/20261124100450_grants_writer_approvals.sql`, `supabase/tests/grants_p4_approvals.test.sql`, `src/lib/grants/writer/approve/points.ts`, `src/lib/grants/writer/approve/confirm.ts`
- Modify: `src/lib/actions/grant-writing.ts`, `src/lib/audit/labels.ts`, `tests/unit/audit/labels.test.ts`
- Test: `tests/unit/grants/writer/approve.test.ts`

**Interfaces:**
- Consumes: every Phase 4 table; `integrityReport` (Task 21); the gate (S1).
- Produces:
  - Table `grant_writer_signoffs` (spec §5.5); `public.grant_writer_signoff_add(p_proposal_id bigint, p jsonb) returns bigint` (`professional_reviewed` and `hand_checks_done` by assigned staff; `professional_waived` by owner or admin only, acknowledging every point; `internal_review_passed` and `client_release_approved` only through the release move).
  - `professionalPoints(input: WriterInputV1, state: PointsState): { key: string; words: string }[]` (spec §16.5) and its SQL twin `private.grant_writer_points(p_proposal_id)`; `clientChecks(state): { plans: { sectionId: number; sentenceId: number; text: string }[]; figures: { sectionId: number; sentenceId: number; text: string; source: string }[]; budgetTotalsCents: number[]; aiDisclosure: string | null }` (the "What to check before you approve" list of spec §16.4).
  - `public.grant_writing_stage_move` re-created with every guard of spec §16.1 and its codes (targets `drafting`, `internal_review`, `client_review` only); the release to `client_review` re-asks the gate for every current `author_kind = 'model'` version and raises GR114 listing their sections, and needs a stored `client_package` whose manifest names exactly the current version ids and budget (GR111); sign-offs count only when `versions_hash` and `budget_id` equal the current ones.
  - Action `releaseToClient(clientId, applicationId, note)` (owner or admin): builds the `client_package` manifest from the current versions, runs `integrityReport` server-side and refuses on any failure, builds the ZIP, creates the export, stores it (`storeClientPackage`, Task 22), then calls the move.
  - Notices: owners and admins when a release waits; assigned staff on release or refusal.
  - Audit labels `grant_writer_signoff.add`, `grant_writing.release`.

- [ ] **Step 1: Write the failing tests.** pgTAP, one assertion per guard and code: GR103, GR104, GR105, GR106, GR107 into internal review; GR109 when the latest round's `versions_hash` is old; GR110 with an open critical; GR113 for staff releasing; GR111 with no stored package, and with a package built before the last version; GR112 with one uncovered point; GR119 with an unticked hand check; GR102 on fixture data at release even with every sign-off; GR114 after superseding an `allowed` rule with `no_substantial_ai` while a model version is current; a waiver recorded before a new version stops counting; a staff waiver is refused; `ready_to_submit` is refused as a target (22023); `client_review` → `drafting` with a note passes. Unit: points for `cost-share-indirect` include budget, cost share and indirect; `clientChecks` lists every plan sentence and every figure with its source.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Live-data tests write a `live` grant, application and input as superuser in `beforeAll` (the live input enters through a superuser insert that bypasses the GR120 take, deleted in `afterAll`), so the GR102 path and the passing release are both proven.
- [ ] **Step 4:** Run, then the full `npm run test:db`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): sign-offs, professional points and approval guards`

### Task 24: The writing guide and the Release page

**Files:**
- Create: `src/lib/grants/writer/guide/steps.ts`, `src/lib/grants/writer/guide/words.ts`, `.../writing/approve/approvals.tsx`
- Modify: `.../writing/page.tsx`, `.../writing/approve/page.tsx`
- Test: `tests/unit/grants/writer/guide.test.ts`, `tests/e2e/grants/writer-approve.spec.ts`

**Interfaces:**
- Consumes: Task 23.
- Produces:
  - `writerGuide(snapshot: WriterSnapshot): GuideStepView[]` with steps 12–20 of spec §17, each `{ n, title, why, state: "done" | "current" | "blocked" | "upcoming", who: "you" | "ask_client" | "grant_professional" | "owner_or_admin" | "client", action: { label: string; href: string } | null, blockedBy: string | null }`; both scope variants of step 14.
  - `WRITER_WORDS` in `words.ts` (every fixed sentence of spec §17 and the Global Constraints' fixed words).
  - The Release page: the professional points with record or waive, the hand checks, the copyable "What to check before you approve" list, the integrity report, the "Release to the client" button, the files section of Task 22.

- [ ] **Step 1: Write the failing tests.** Unit: `writerGuide` for every state of a scripted proposal (no input, input, plan confirmed, flags open, budget missing, review done with critical, waived, hand checks done, released) gives exactly one `current` step until release, and step 20 names Phase 5's client approval; review-only scope changes step 14's words; a scan of `WRITER_WORDS` finds no banned or vendor word. E2E: on a fixture proposal the guide walks to step 19 and the release shows GR102's words; axe on Writing and Release.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** `impeccable` pass.
- [ ] **Step 4:** Run. Expected: PASS. Screenshots.
- [ ] **Step 5: Commit.** `feat(grants-writer): the writing guide and the Release page`

### Task 25: The fixture journey end to end, and gate 4F

**Files:**
- Create: `tests/e2e/grants/writer-journey.spec.ts`
- Modify: `.superpowers/sdd/2026-11-16-grant-writer-phase-4/progress.md`

- [ ] **Step 1: Write the journey** (spec §19.1, E2E row) on `nsf-rubric-full` with an `allowed` rule, and the review-only variant on `nih-review-only`. Assert the test mark on every downloaded page and GR102 at release and at the client package.
- [ ] **Step 2:** Run it alone. Expected: PASS.
- [ ] **Step 3: Gate 4F.** Run the gate commands (lock held). Record counts and the known baselines in the ledger.
- [ ] **Step 4:** Ledger entry "Gate 4F". Commit: `test(grants-writer): fixture journey and gate 4F`.

# Milestone 4G: integration with Phase 3

### Sync S2 (any time after Phase 3's Gate 3C)

Run the Sync procedure. Then one small task-sized change, reviewed like a task: `draft/words.ts` imports Phase 3's banned list from `research/check-brief.ts` if it exports one (else the ledger notes contract request A2 as open); the shared case table still passes. Commit: `refactor(grants-writer): one banned-word list with Phase 3`.

### Sync S3 (after Phase 3's Task 51)

Run the Sync procedure. Task 26 starts after it.

### Task 26: The live research path

**Files:**
- Create: `supabase/migrations/20261120002600_grants_writer_live.sql` (built as three files, now `20261124100500_grants_writer_live_parts.sql`, `20261124100510_grants_writer_live_current.sql` and `20261124100520_grants_writer_live_take.sql`), `supabase/tests/grants_p4_live.test.sql`, `src/lib/grants/writer/contract/compat.ts`, `tests/integration/grants/writer-contract.test.ts`
- Modify: `src/lib/grants/writer/contract/source.ts`, `src/lib/grants/writer/contract/currency.ts`, `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/page.tsx` (one link line, agreed with the Phase 3 session at S3)
- Test: as above

**Interfaces:**
- Consumes: Phase 3's `getWriterPacket`, `packetIsCurrent`, `WriterPacket` (Task 51); `grant_opportunities` (Phase 2).
- Produces:
  - `phase3Source.take`: calls `getWriterPacket`; a `WriterBlocked` becomes `{ ok: false, code: "GR100", blocked, step }`; adds the extras of contract §3 by `loadOpportunityHeader(db, opportunityId)` in `extras.ts`; validates with `parseWriterInput`.
  - `compat.ts`: `const _check = (p: WriterPacket) => p satisfies z.input<typeof WriterPacketV1>;`
  - `private.grant_writer_input_current(p_input_id bigint) returns boolean` (spec §16.3, contract §8.2), used by `grant_writing_stage_move`'s approvals and by `grant_section_version_save_model`.
  - `grant_writer_input_take` re-created: for `origin = 'phase3'`, checks versions against the current rows, that every ref exists and is visible to the caller's agency (each kind against its Phase 3 or Phase 2 table) with the stated text hash, and `data_origin = 'live'` on the grant; GR100 on any mismatch. GR120 is no longer raised.
  - `inputCurrent` for `phase3` calls `packetIsCurrent`.

- [ ] **Step 1: Write the failing tests** of contract §10.2: on live rows written as superuser in `beforeAll` (the fixture set of Phase 3's handoff test), the packet parses; each of the nine blocks maps to GR100 with Phase 3's guide step; `refsOf` covers every id in the packet; `grant_writer_input_current` equals `packetIsCurrent` after a fact edit, a new `content_hash`, a new profile version and a new check; a forged packet (one fact text changed) is refused by the take; a packet from a test-data grant never arrives (Phase 3's `test_data` block); `npm run typecheck` fails if `compat.ts` is changed to a wrong shape (proved once by hand and recorded in the ledger).
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run, then the full `npm run test:db` and `npm run test:int -- --maxWorkers=2`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(grants-writer): live research path through Phase 3's handoff`

### Task 27: Gate 4G and the live journey

**Files:**
- Create: `tests/e2e/grants/writer-live-journey.spec.ts`
- Modify: the ledger

- [ ] **Step 1:** E2E on the live rows of Task 26 (an approved Proceed brief, an `allowed` rule written in `beforeAll`): start writing, plan, draft (mock model), review, waive, tick the hand checks, release to the client, download the client package, and find no test mark and no citation markers in the narrative; the application is at `client_review` and the package is a `platform_export` document of its workspace.
- [ ] **Step 2: Gate 4G.** The gate commands (lock held); `tests/grants/benchmark/v1` and `grants_hash_content_only.test.sql` untouched (`git diff 049081f5 --stat` lists neither).
- [ ] **Step 3:** Ledger entry "Gate 4G". Commit: `test(grants-writer): live journey and gate 4G`.

# Milestone 4H: evaluations and the report

### Task 28: Writer evaluation sets W1 to W10

**Files:**
- Create: `tests/grants/evals/writer/v1/{w1-citations,w2-limits,w3-scope,w4-independence,w5-coverage,w6-budget,w7-isolation,w8-test-data,w9-export,w10-words}/gold.json`, `tests/grants/evals/writer/replay.test.ts`, `tests/grants/evals/writer/v1/baseline.json`, `tests/grants/evals/writer/README.md`
- Modify: `vitest.config.*` or the `eval:grants` project config only to include `tests/grants/evals/writer/**` (a `// Phase 4` line)

**Interfaces:**
- Consumes: every pure checker; recorded model answers.
- Produces: the sets of spec §19.3 at their v1 sizes, each gold file headed `review_status: "draft, pending review by a grant professional"` and naming the build agents that drafted it; `baseline.json` with each set's code bar and `"modelBar": "not measured"`, plus a content hash per gold file (the replay test fails on a changed gold file).

- [ ] **Step 1: Write the replay test** scoring each set through the real code against its code bar.
- [ ] **Step 2:** Run. Expected: FAIL (sets missing).
- [ ] **Step 3: Build the sets.** Two independent labelling passes by build agents on at least a quarter of items; agreement reported as agent agreement.
- [ ] **Step 4:** `npm run eval:grants`. Expected: PASS, every code bar met.
- [ ] **Step 5: Commit.** `test(grants-writer): evaluation sets W1 to W10 with draft labels`

### Task 29: Live-run guard, paid runs and the Phase 4 report

**Files:**
- Create: `scripts/grants-writer-eval-live.ts`, `tests/unit/scripts/grants-writer-eval-live.test.ts`, `docs/grants/phase-4-report.md`
- Modify: `package.json` (`"eval:grants-writer:live": "tsx scripts/grants-writer-eval-live.ts"`), the ledger

**Interfaces:**
- Produces: `planWriterRun(run: "WL1" | "WL2"): { calls: number; estimateCents: number }`; the guard reuses Phase 3's `guardLiveRun` when it is exported (after S3), else an equal local copy: `"ok" | "not_enabled" | "no_budget" | "over_budget"`; `--plan` prints the estimate and makes no call.

- [ ] **Step 1: Write the failing tests:** each guard outcome; `main` with any outcome but `ok` makes 0 requests and exits non-zero.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: WL1 (needs owner approval: skip and record as pending).**
- [ ] **Step 5: WL2 (needs owner approval: skip and record as pending).**
- [ ] **Step 6: Write the report** in plain words, through the `no-ai-slop` skill: each eval set's code bar and review status; model bars "not measured" and "model steps tested on hand-written fixtures only" unless WL1 ran; which sync points ran; the owner questions of spec §22 and the lawyer items of spec §23; what stays unproven (the real model request shape for the four writer kinds; a real funder's form page count).
- [ ] **Step 7:** Ledger entry "Phase 4 report". Commit: `docs(grants-writer): evaluation guard and the Phase 4 report`.

---

## After the last task

- Whole-branch review by a fresh reviewer on the most capable model: the spec, the contract and every task's diff; the flows of spec §16 and §17 end to end; hardest on the AI gate calls, the GR102 paths, the cite foreign keys, the reviewer's input builder and the download route.
- `security-review` skill pass (RLS on every new table, the download route, prompt-injection handling, the gate, the export rebuild).
- Report to Renan in plain words with a screenshot of each new screen. No push. The merge is his call.
- Phase 5 bridge, after Phase 4 merges (Phase 5's task, contract §12): the `registerVersion` call on release, the `export_ref` foreign key to `grant_exports (id)`, analytics on `grant_reviews`.
- Shared files touched, for whoever merges: the files of contract §11, `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/page.tsx` (one line, S3), the `eval:grants` config line, `package.json` (two scripts).

## Parallel lanes

Phase 4 runs beside Phase 3 with no shared file beyond contract §11. Inside Phase 4, after Task 4: Tasks 5–7 (plan) and Tasks 19–20 (writers for DOCX and PDF) touch no common file and can run at the same time; after Task 9, Milestone 4C (Tasks 14–15) and Task 16 can run beside Tasks 10–13. Every lane takes the e2e lock for full runs and runs targeted e2e with one worker. Only Milestone 4G waits for Phase 3.

## Self-review

- **Spec coverage.** §5.1 → 3, 26; §5.2 → 4, 6, 9, 10, 12; §5.3 → 14, 15; §5.4 → 17; §5.5 → 1, 22, 23; §6 → 2, 3, 26; §7 → 1, 6, 10, 11, 15, 17; §8 → 2; §9 → 5, 6, 7; §10 → 8–13; §11 → 11, 13; §12 → 14, 15; §13 → 16–18; §14 → 9, 21, 23; §15 → 19–22; §16 → 4, 23; §17 → 24; §18 → 7, 13, 15, 18, 22, 24; §19 → every task, 25, 27, 28; §19.5 → 29; §20 → sync tasks, 26, 27; contract §10 → 2, 3, 26.
- **Types.** `WriterInputV1`, `Ref`, `SectionBody`, `Flag`, `Manifest` and `ExportPurpose` are defined once (Tasks 2, 8, 21) and used by name after.
- **Review Focus.** Each line has its test in the named tasks.
- **Proportion.** No function body is written out; each step names its signature, values and assertions.
