# Task 13 carries (binding, on top of task-13-brief.md)

Read `task-1-report.md` … `task-4-report.md`, `task-9-report.md`, `task-11-report.md` and `task-12-report.md` (with fix rounds) for exact names (definition schema, catalog, publish/switch/restore functions, placeholders, webhook fields).

## Draft and publish (Tasks 2–4)
1. A new step is written with `params: {}` (zod 4 + JSON drop undefined). Inserted waits, go_tos and approvals are pre-filled with valid defaults (the draft refuses out-of-range values); a new "until" wait is pre-filled (tomorrow 09:00 in the workflow's zone, stored with its offset) because the draft refuses an empty `at`.
2. One "stage" input serves pipeline + stage; the schedule trigger's fields are either/or — pick a clear convention and say it in the report. `ParamField.options` has no labels: show app words ("deal", not "opportunity").
3. Size: measure UTF-8 bytes with `TextEncoder`, leave room for separators (jsonb::text is longer than JSON.stringify; see the DEFINITION_MAX_BYTES comment). `dbFailure` maps `workflows_draft_check` BY CONSTRAINT NAME to a plain "too large" message (23514 is shared).
4. Re-read `workflows.updated_at` after publish / switch / restore (else a false WF001 on the next publish). Pass `p_expected_updated_at` as the exact DB string (microseconds), never through a JS Date. `CODE_MESSAGES` gains WF002 (a draft the DB cannot store as a version) and NO_PHONE.
5. Audit labels for `workflow.published`, `workflow.enabled`, `workflow.disabled`, `workflow.runs_moved`, `runs.retried`, `runs.skipped`, `runs.removed`, `runs.started` (labels.ts lists every DB action; keep its pinned test passing).

## Rulings that touch the builder
6. EN42: do not offer "Owner name" in the placeholder picker until display names exist.
7. EN51: the help text on the "Contact created" trigger says leads from webhooks and connected tools start "New lead".
8. Task 12: for a status-only client (funding, credit-repair; `isStatusOnly`), the "Send a webhook" field picker hides `invoice.total_cents` and publish refuses it (EN10); `invoice.number` / `invoice.status` may stay.
9. Engine never sends funding/credit marketing (FR80, A2P): for a status-only client, marketing-purpose message steps follow the existing send-gate rules — do not add any UI that suggests marketing texts for those clients.

## Access
10. Use `getClientPowers(clientId).admin` (never `getAgencyRole()` without the client's agency, EF30) to decide who may publish and switch; staff refusals are CR007. Automations are core in every plan (FR62): the builder is not gated by the plans build; later AI steps will be.

## Rules
dispatch-common.md. New migration only via `npx supabase migration new <name>` in the worktree; newest bodies; definers `search_path=''`; explicit grants; EN13. Next.js 16: read the relevant guides under `node_modules/next/dist/docs/` before writing pages, server actions or client components (AGENTS.md). Accessibility: labels, focus on error, keyboard use of the builder (add/move/delete steps), live region for auto-save status.
