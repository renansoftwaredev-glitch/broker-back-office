# Task 18 report: the describe-it seam and Duplicate

Status: DONE_WITH_CONCERNS. Commit `bcf4638` ("feat(workflows): describe-it seam validated by the workflow schema; duplicate as its first caller") on `feat/automation-engine`, from base 9edc492. Not pushed.

## What was built

### `src/lib/automation/describe-it.ts` (new)
- `DescribeCatalog`, `DraftGenerator` (types exactly as the brief gives them), `DESCRIBE_IT_MAX_CHARS = 500`.
- `describeCatalog()`: `triggers` and `actions` come from `listTriggers()` / `listActions()` (kind, label, and for actions `fields`), so a new connector's specs reach a generator with no change here. `placeholders = Object.keys(PLACEHOLDERS)`: that map is already the author-facing list (the render-only `owner.name` lives in a private map in `placeholders.ts`, EN42). `goals = [...GOAL_EVENTS]`.
- `draftFromSentence(sentence, generate)`: trims, refuses empty (`SENTENCE_EMPTY`, "Describe what the workflow should do.") and over 500 characters (`SENTENCE_TOO_LONG`, "Use 500 characters or fewer.") before calling the generator, passes the trimmed sentence and the catalog, then `parseDefinition(raw, "strict")`. Pass: `{ ok: true, draft, warnings: publishErrors(draft) }`. Fail: `{ ok: false, errors }` with exactly parseDefinition's errors.
- `DescribeItUnavailable` (default message "Describe it is not available yet.") and `notConfigured: DraftGenerator` that throws it. `draftFromSentence` turns a `DescribeItUnavailable` into `{ ok: false, errors: [{ nodeId: null, code: "DESCRIBE_UNAVAILABLE", message }] }`; any other generator error is rethrown (not hidden).
- `TODO(2b)` comment at the top of the file names both the AI-tier gate (`requireModule` / plan AI tier) and the `usage_take` (`ai_messages`) metering.

### `src/lib/actions/workflows.ts`
- `createDraftWorkflow({ client_id, name, draft })`: zod input (`recordId`, the shared 120-character name, draft `unknown`), then `requireClientAdmin` (staff get CR007 / ADMIN_ONLY), then `parseDefinition(draft, "strict")` (failure returns `refusal(errors)` with `error` "Fix N step(s) before creating this workflow." and per-step `fieldErrors`), then `tooLarge` (UTF-8 bytes, Task 13), then insert of only `client_id`, `name`, `draft` (the parsed value, defaults filled). The table defaults make it off and unpublished (`enabled false`, no `current_version_id`); the member insert grant gives no way to change that. A 23514 `workflows_draft_check` maps through `writeFailure` to the too-large sentence.
- `duplicateWorkflow({ id })`: `begin`, `readWorkflow` (under RLS; now also selects `name`), then **calls `createDraftWorkflow`** with the source row's `client_id`, `"<name> (copy)"` and the source draft. So the copy is strict-parsed, size-checked, admin-gated, off and unpublished. Only name, client and draft are written, so versions, runs, `enabled`, `key`, `folder` and `enabled_at` never come across.
- `copyName`: trims, cuts the base so the whole name fits 120 characters (`NAME_MAX`, now shared with the `name` schema), drops a trailing lone high surrogate so an emoji is never cut in half.

### `src/components/workflow-list.tsx`
- A "Duplicate" icon button (lucide `Copy`, `ghost`/`icon-sm`, 32 px) beside the switch in the "On or off" cell, owners and admins only (`canManage`); staff see "On"/"Off" only. Accessible name and tooltip: "Duplicate <workflow name>". On success it opens the copy in the builder (same as "Create workflow"); on failure the existing live region above the table says "<name> was not copied: <reason>". The table stays busy while navigating.

## How each carry was met
1. **EN65 (no tool names):** `notConfigured` says "Describe it is not available yet." A test asserts the message contains no "claude" or "ai" word. "Claude panel" appears only in the `TODO(2b)` code comment.
2. **Catalog:** from the registry; `placeholders` is `PLACEHOLDERS` keys (no `owner.name`, tested); goals from `GOAL_EVENTS`.
3. **Duplicate:** off, unpublished, strict-parsed; staff refused with CR007 (tested for both `createDraftWorkflow` and `duplicateWorkflow`, and the button is absent for staff in the e2e); client id comes from the source row read under RLS (the browser sends only the workflow id); name is "... (copy)"; the UTF-8 byte size check applies (tested with 60 maximum-length two-byte notes, 600 KB, which pass the schema and fail the size check); the insert payload has only `client_id`, `name`, `draft` (asserted), and no `rpc.*`, `enrollments` or `workflow_versions` call is made.
4. **TODO(2b):** present in `describe-it.ts`, naming both gates.
5. **Rules:** Next.js server-action guide pattern followed (same `"use server"` file, async exports only, input validated, `attempt`/`begin`). No migration.

## TDD evidence
Tests written first; the first run failed (`describe-it` module missing, `createDraftWorkflow`/`duplicateWorkflow` "is not a function"), then passed after implementation. Two of my own test errors were fixed along the way (a "too large" fixture that failed the schema first; a regex that lost a backslash).

New tests: `tests/unit/automation/describe-it.test.ts` (6), plus 6 added to `tests/unit/actions/workflows.test.ts` (`createDraftWorkflow` x3, Duplicate x3, with the brief's two named tests included) and 1 e2e test.

## Counts (this worktree, ports 553xx / 3100)
- `npm test`: 146 files, 3829 tests, all pass (12 new unit tests: 6 in describe-it.test.ts, 6 in workflows.test.ts).
- `npm run test:int`: 16 files, 139 tests, all pass.
- `npm run typecheck`: clean. `npm run lint`: clean.
- `tests/e2e/workflows.spec.ts` on 3100: 19/19 pass (18 existing plus the new "an owner duplicates a workflow..." test; one existing staff test gained a "no Duplicate button" assertion). The dev server printed one `[WebServer] The destination stream errored` line during the run (a client navigation aborting a stream); nothing failed.
- `npm run test:db` not run: no migration or SQL changed. `npm run demo:reset` run afterwards (no reset of the database was done otherwise, so no `demo:seed` was needed). No dev server or background process left (3100 and 4699 verified free).

## Deviations and why
1. **`tests/unit/automation/describe.test.ts` touched (not in the brief's file list):** its guard "every code the engine's source can write has words" scans `src/lib/automation` for UPPER_CASE literals; my three refusal codes (`SENTENCE_EMPTY`, `SENTENCE_TOO_LONG`, `DESCRIBE_UNAVAILABLE`) failed it. I added them to that test's `NOT_REASONS` list ("a describe-it refusal: its message is shown as it is, and no run ever logs it") rather than put never-logged codes into the product's `REASON_TEXT` table.
2. **`tests/e2e/workflows.spec.ts` touched (not in the brief's file list):** the new Duplicate flow has an e2e test (last in the serial file, since "Lead follow-up (copy)" would otherwise match the many `/^Lead follow-up/` row locators) and the staff test asserts no Duplicate button.
3. **Icon-only Duplicate button instead of a text button or new column:** several existing e2e specs (`workflows.spec.ts`, `agency-os.spec.ts`) address list cells by position and text (`cell().last()` is Needs, first cell reads "Off"). An icon button with a full accessible name leaves cell text unchanged; a text button or new column would have needed edits to those specs.
4. **`readWorkflow` selects `name`** as well (one more column on the existing helper).

## Concerns
1. **Duplicating a workflow whose draft has unfinished steps is refused** (carry 3 says strict-parsed; a half-filled draft fails strict). The person sees "<name> was not copied: Fix N step(s) before creating this workflow." and must fix the source first (the builder's per-card messages show on publish, not on open). If Renan wants "copy my work in progress", `createDraftWorkflow` would need a draft-mode path for Duplicate only; that is a ruling, not done here.
2. **Near the size limit:** `tooLarge` counts every `:` and `,` once more, including those inside text, so a stored draft just under 512 KB could be refused on Duplicate with the too-large sentence. Practically unreachable.
3. **Task 80 (`addTemplate` -> `createDraftWorkflow`):** the preflight row says T80 writes `key`; `createDraftWorkflow`'s interface (per the brief) is `{ client_id, name, draft }` with no `key`, and it requires owner/admin. T80 will need to extend the input or use its own path.
4. **No live caller of `draftFromSentence`/`notConfigured` yet** (as intended): only tests. The action that wires them (2b) must add the AI-tier gate and `usage_take` per the `TODO(2b)`, and decide how `warnings` reach the person (they come back from `draftFromSentence` but `createDraftWorkflow` does not store them).
5. Working-copy line endings: the edit tools wrote CRLF into some files in this Windows checkout (`core.autocrlf=true`); git stores LF and the diff is clean.

## Pre-review fix (EN66)

Ruling EN66: Duplicate copies work in progress as a draft. This resolves Concern 1 above and replaces the statement "Duplicate is strict-parsed" in the carries section; every other carry-3 rule stands.

- `src/lib/actions/workflows.ts`: the body of `createDraftWorkflow` moved into a private `insertDraft(mode: "draft" | "strict", input)`. `createDraftWorkflow` (the describe-it path) calls it with `"strict"` and nothing else; `duplicateWorkflow` calls it with `"draft"`, the same structure-only parse auto-save uses (an unfinished step copies as it is). `mode` is an argument of the private function only, never of an exported action, so a call from the browser cannot pick it; a test sends an extra `mode: "draft"` to `createDraftWorkflow` and it is still refused with the strict message. Unchanged for both: staff refused (CR007), client id from the source row read under RLS, "(copy)" name, UTF-8 size check, off and unpublished (insert of only `client_id`, `name`, `draft`), no runs, versions, key or `enabled_at` copied.
- Tests (`tests/unit/actions/workflows.test.ts`, 24 now): the old "Duplicate refuses a draft that fails strict" assertion became "Duplicate refuses staff, a missing workflow, an id that is not one, and a draft that cannot be read at all" (a source that is not a workflow at all is still refused). New: "Duplicate copies a draft with an unfinished step, and the copy cannot be published until it is fixed" (two unfinished steps copy unchanged; feeding the stored copy to `publishWorkflow` returns "Fix 2 steps before publishing." and never calls `workflow_publish`). `createDraftWorkflow refuses a draft that fails the strict schema` gained the extra-`mode` case.
- Counts: `npm test` 146 files, 3830 tests pass; typecheck and lint clean; `tests/e2e/workflows.spec.ts` 19/19 on port 3100; `npm run demo:reset` run; port 3100 has no listener. The existing e2e Duplicate test duplicates a finished workflow, so no e2e covers the unfinished copy (unit tests do).

## Fix round 1

1. **Catalog copies** (`src/lib/automation/describe-it.ts`): `describeCatalog()` now copies each action's fields (`{ ...field }`, with `options` as a new array), so a generator that changes its input cannot reach the builder or the publish check. Triggers, placeholders and goals were already new arrays and objects. New test "the catalog is a copy": it changes labels, pushes onto `options`, adds a field, a trigger, a goal and `owner.name`, then asserts `listActions()` (deep-cloned beforehand) and a fresh `describeCatalog()` are unchanged, and that there is an options list to change.
2. **One session per Duplicate** (`src/lib/actions/workflows.ts`): `insertDraft(mode, supabase, userId, data)` is now the body only (admin check, parse, size, insert) and takes an already-checked input (`draftInput`, a shared zod schema). `createDraftWorkflow` calls `begin(draftInput, input)` once, then `insertDraft("strict", ...)`; `duplicateWorkflow` calls `begin` once, reads the source, then `insertDraft("draft", ...)`. Behaviour unchanged: same refusals, same messages, strict stays strict, `mode` still never an input of an exported action.
3. **Firmer Duplicate test** (`tests/unit/actions/workflows.test.ts`): asserts the `clients.select` of the admin check filtered on `["eq", "id", 7]` (the source row's client), and pins the copy's draft with `toEqual`, both against `parseDefinition(original, "draft").def` and against the literal original plus the default settings and goals.
4. **EN65 check** (`tests/unit/automation/describe-it.test.ts`): the vendor-word regex is now `claude|anthropic|openai|chatgpt|gpt|llm|assistant|\bai\b` (case-insensitive) and runs on the error's default message and on the message `draftFromSentence(..., notConfigured)` answers.

Counts: `npm test` 146 files, 3831 tests pass; typecheck and lint clean; `tests/e2e/workflows.spec.ts` 19/19 on port 3100; `npm run demo:reset` run; no listener left on 3100 or 4699.
