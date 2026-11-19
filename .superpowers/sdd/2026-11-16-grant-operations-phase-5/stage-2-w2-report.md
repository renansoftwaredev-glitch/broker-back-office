# Phase 5 stage 2, worker W2 report (2026-11-19)

Status: DONE_WITH_CONCERNS. Nothing committed. No database used.

Paths below are short. `app/` means `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/` and `board/` means `src/app/(app)/clients/[clientId]/grants/board/`.

## Items

1. **T11 M4, Disclose keeps a refusal's words.** In `app/ops-form.tsx:38-71`, `Disclose` now renders one `<details>` in both states, so the form inside is never mounted again when the next step changes.
   - Its initial `open` comes from `useState`, so React never closes it on a later render.
   - Becoming the next step opens it, in an effect.
   - A save closes it as Collapsible's form does. A form saved while it was the next step closes once it stops being the next step. A refused form stays open with its error.
   - Visual change: the next-step form shows as an open flat disclosure (chevron summary) in place of the old `h3` with a top border. The e2e only checks level-1 headings. Journey line 130 clicks the checklist summary after the first item, and that still works, because a form saved as the next step closes when the step moves on.
   - No unit test: unit tests run `*.test.ts` in node with no component renderer. The journey e2e (W3) covers it.
2. **T11 M5 and M14, contracts doc** (`docs/superpowers/specs/2026-11-16-grant-platform-contracts-v1.md`).
   - M5: `:98-99` and the paragraph at `:103` say `getOpsSnapshot` needs a request context, because the team is read through `getClientTeam` and not through `db`. The same note is in `src/lib/grants/ops/snapshot.ts:144-145`.
   - M14: the `deadline` comment at `:84-86` now says `at` is null when the time is not stated and `tz` defaults to America/New_York. The change-log entries for C-3 are prefixed "Document 1.1, C-3 1.1", and a stage 2 entry was added.
   - No field changed, so the version stays 1.1.
3. **T11 M6, snapshot unit test.** The pure part of `loadOps` moved into the exported `shapeOps` (`src/lib/grants/ops/snapshot.ts:104-140`, called at `:78`), with the same behaviour. It covers the T1-a lead and the reachable set, the current version, the approval state, and `newest()` for the submission and the decision.
   - New test `tests/unit/grants/ops/snapshot.test.ts`, 5 tests. It covers T1-a (a lead who left the workspace, staff, owner), the current version, approval states (none, waiting, approved, changes requested, and revoked back to waiting), a decision on another version, and newest on a chain of three.
4. **T11 M7, one primary button.** `app/versions-section.tsx:49` adds `writtenNext`: the step is `get_client_approval` and no signed request exists. "Record a written approval" uses it for both open and primary (`:209`, `:212`). With a signed request, "Record the signed approval" is the only primary button, and the written form is outline and closed.
5. **T11 M10, closeout words.** `src/lib/grants/ops/next-step.ts:59` now says "the keep periods of this application's documents". There is a test assertion in `tests/unit/grants/ops/next-step.test.ts` (closeout case). It failed first, then passed.
6. **T11 M15, word nits.**
   - The unit word check now covers all 10 steps and asserts 10 distinct keys (`tests/unit/grants/ops/next-step.test.ts`, "every step has plain words").
   - The EST/ET mix is in `ops-sections.tsx:180-204`, where `formatDateTime` gives "EST" and `zonedWords` gives "ET". That file is W1's, so I left it.
7. **T12 M1, unique Deadlines key.** `grant_ops_deadlines` returns no milestone id. Even with every field it returns, two milestones can match (kind, application, time, label, assignee). The key is now `kind-application_id-<row index in its week>` (`board/deadlines/page.tsx:100-101`). That is safe because the list is server-rendered and never reordered on the client.
   - The better fix is for the reader to return the milestone id, which needs a migration (W1 or later).
8. **T12 M3, all withdrawn.** When no filter is set and every application is withdrawn, the board now says "Every application was withdrawn", then "Tick Show withdrawn to see them, or start a new one from the Grant Finder" (`board/page.tsx:130-135`). A filtered empty result keeps its old words.
9. **T12 M4, removed assignee.** Before this fix, Deadlines said "A former team member" only for someone off the client account entirely. A staff member still on the account but taken off the workspace showed with no hint.
   - Now (`board/deadlines/page.tsx:47-60`, used at `:109`) the page reads the workspaces of the listed applications and their `grant_workspace_staff` rows, under RLS.
   - An assignee who is not an owner or admin and not on that workspace shows as "<email> (no longer works on this customer's grants)". This is the T1-a reachable set.
   - Cost: up to two small extra queries per render, only when milestones are listed.
10. **T12 M6, Term.** It moved to the new `src/components/grants/term.tsx` (`"use client"`). These imports were updated: `app/checklist-section.tsx`, `app/funder-updates.tsx`, `app/team-dates.tsx`, `app/versions-section.tsx`, `board/page.tsx`, `board/deadlines/page.tsx`, `grants/my-work/page.tsx`. `app/ops-form.tsx:37` keeps `export { Term }` as a re-export for the imports I may not edit:
    - `app/outcome-section.tsx:10` (W1)
    - `app/submission-section.tsx:9` (W1)
    - `src/app/(app)/clients/[clientId]/grants/analytics/page.tsx:21` (in neither worker's list)
11. **T1 M4, the shared helper. Not changed, with the reason.** No shared helper exists outside a `"use server"` file. Every grant action file has its own module-private `reachable` (grant-applications, grant-checklist, grant-submissions, grant-versions, grant-ops). Exporting the one in `grant-applications.ts` would make it a callable server action. That is a security regression, and its signature differs anyway.
    - The review's alternative, "a local copy shared within `grant-ops.ts`", is already what the code does: one `reachable` used by all four actions (`src/lib/actions/grant-ops.ts:21-26`).
    - A non-action module (for example `src/lib/grants/reach.ts`) used by all five files would be a refactor across files I do not own. I left it for the controller.
12. **Error words per path.**
    - **T2 re-review.** In `src/lib/actions/grant-ops.ts:63-64`, a 22023 from `grant_milestone_add` is now a form-level refusal that names all three causes: "This milestone's kind, due time or time zone was not accepted. Check all three, then add it again." It used to be a `dueTz` field error. The unit test changed first and failed, then passed.
    - **T4 M3, three parts.**
      - (a) In `src/lib/actions/grant-versions.ts:51-63` and `:147`, `fingerprinted` takes `justBegun`. In `registerVersion`, a failed read of the version it just made says GR503's words ("still being checked, try again"), not "Could not read the version".
      - (b) The 55000 words at `:140-141` and the evidence path `:253` now say "This file is not stored: its upload did not finish, or it was removed." They used to say only "has not finished uploading".
      - (c) The lead notice in `grant_version_internal_approve` (SQL) is a database change, so I left it (see below). New `tests/unit/actions/grant-versions.test.ts`, 2 tests. Both failed first, then passed.
    - **T6 M5. Already safe, now pinned.** Zod 4's `min` and `max` count code points, as `char_length` does: five emoji are 10 UTF-16 units, and zod refuses them (checked in node). So a note the schema passes never hits SQL's length 22023, and the existing words, which are about the stage, fit the only reachable 22023.
      - I added a comment at `grant-ops.ts:104` and two unit assertions in `tests/unit/actions/grant-ops.test.ts`: the five-emoji note is refused before any query, and 22023 maps to the stage words. The review's untested 22023 mapping is now tested.
13. **Re-review Minor 6.** There is a one-line comment at `planAhead` (`src/lib/grants/ops/next-step.ts:65`). The mirror note at `grant_milestone_plan` belongs to the database side (W1).

## Commands

| Command | Exit | Result |
|---|---|---|
| `npm run typecheck` | 0 | clean |
| `npm run lint` | 0 | clean |
| `npm test` | 1 | 523 files: 521 passed, 2 failed. 11,456 tests: 11,453 passed, 3 failed. |

The 3 failures:
- `tests/unit/scripts/demo-safety.test.ts`, 2 tests: the known baseline (port config).
- `tests/unit/scripts/pgtap-guard.test.ts`, "grants_p5_stage2.test.sql deletes agencies only inside the transaction guard": W1's new `supabase/tests/grants_p5_stage2.test.sql`, which is W1's work in progress.

Targeted runs, red then green:
- `npx vitest run tests/unit/grants/ops/next-step.test.ts`: 1 failed, then 16 passed.
- `tests/unit/actions/grant-ops.test.ts`: 1 failed, then 9 passed.
- `tests/unit/actions/grant-versions.test.ts`: 2 failed, then 2 passed.
- `tests/unit/grants/ops/snapshot.test.ts`: 5 passed. It is a characterisation test of the extracted code.

## Files changed (W2)

- `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/ops-form.tsx`
- `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/versions-section.tsx`
- `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/checklist-section.tsx` (import only)
- `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/funder-updates.tsx` (import only)
- `src/app/(app)/clients/[clientId]/grants/applications/[applicationId]/team-dates.tsx` (import only)
- `src/app/(app)/clients/[clientId]/grants/board/page.tsx`
- `src/app/(app)/clients/[clientId]/grants/board/deadlines/page.tsx`
- `src/app/(app)/clients/[clientId]/grants/my-work/page.tsx` (import only)
- `src/components/grants/term.tsx` (new)
- `src/lib/actions/grant-ops.ts`
- `src/lib/actions/grant-versions.ts`
- `src/lib/grants/ops/next-step.ts`
- `src/lib/grants/ops/snapshot.ts`
- `docs/superpowers/specs/2026-11-16-grant-platform-contracts-v1.md`
- `tests/unit/actions/grant-ops.test.ts`
- `tests/unit/actions/grant-versions.test.ts` (new)
- `tests/unit/grants/ops/next-step.test.ts`
- `tests/unit/grants/ops/snapshot.test.ts` (new)

Not mine, though they show in `git status`: `progress.md`, `src/lib/database.types.ts`, and every `supabase/` file (W1 or the controller).

## Left for W1 or the controller

- `ops-sections.tsx:180-204`: the EST/ET zone mix (T11 M15).
- `outcome-section.tsx:10` and `submission-section.tsx:9` import `Term` from `./ops-form`. They could import `@/components/grants/term`. The re-export keeps them working.
- `analytics/page.tsx:21` imports `Term` from `ops-form` and is in neither list. The re-export keeps it working.
- `src/lib/actions/grant-submissions.ts:30`: `NOT_STORED` has the same "has not finished uploading" wording as T4 M3 (b).
- T4 M3 (c): `grant_version_internal_approve`'s lead notice says "Get the client's written approval next" even on the platform track before release. This needs a migration.
- T12 M1: having `grant_ops_deadlines` return the milestone id would allow a key from the data.
- Re-review Minor 6: the matching comment at `grant_milestone_plan` in SQL.
- T1 M4: a shared non-action `reachable` module, if the controller wants one across the five action files.

## Concerns

1. **Visual change from T11 M4.** The next-step form now has a chevron summary, not an `h3` with a top border. It is not checked in a browser (no dev server, no e2e in this stage), and screenshots and the impeccable pass need a redo. If the controller prefers the old look, the other fix is to keep the refusal in `Noticed`.
2. **Disclose edge.** If a form is saved while it is the next step and stays the next step, a later refusal of the same form will close it when the step finally moves on. This is rare: a successful save usually moves the step.
3. **Line endings.** `src/lib/database.types.ts` showed as a large diff, rewritten by W1 during my run at 07:45. My typecheck ran before that, so the controller should run typecheck again after W1's `gen:types`.
