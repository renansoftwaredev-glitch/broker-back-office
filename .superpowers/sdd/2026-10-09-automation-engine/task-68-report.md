# Task 68 report: round-robin and weighted owner assignment (GHL E15)

Status: DONE_WITH_CONCERNS (every check passes; the concerns are two deliberate departures from the brief's executor wording, both forced
by carry 1, and limits named below)
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE 8312ce2.
Commit: `5ca3350 feat(engine): round-robin and weighted owner assignment, only unassigned by default` (13 files, staged by path; tree clean
afterwards; not pushed).
Read first: task-68-brief.md, task-68-carries.md, dispatch-common.md, task-7/9/13/14 reports with every fix round, progress.md (T68 carry:
executors run on `spec.params.parse` output), preflight.md (T68 rows, EF6), the plan's Global Constraints and Task 68, the newest bodies of
`engine_apply` (`20261010205103_engine_steps.sql`) and `private.engine_effect` (`20261010212449_engine_steps_fixes.sql`, no later body),
`private.client_ids_of`, `getClientTeam`, step.ts/effects.ts/catalog.ts/describe.ts/step-card.tsx, and
`node_modules/next/dist/docs/01-app/01-getting-started/05-server-and-client-components.md` (the step card stays a client component; the team
arrives as props from the server loader, only `{id, email}` cross the boundary; no new Next API is used).

## Built, file by file

### `supabase/migrations/20261011103443_assignment_rotation.sql` (made with `npx supabase migration new assignment_rotation`)
- `private.assignment_rotations (client_id bigint not null references public.clients (id) on delete cascade, rotation_key text not null
  check 1–200 chars, user_id uuid not null, assigned int not null default 0 check >= 0, created_at, updated_at, primary key (client_id,
  rotation_key, user_id))`, `set_updated_at` trigger, `revoke all ... from public, anon, authenticated, service_role` (no API grants, as
  `private.automation_events`). The primary key leads with `client_id`, so the foreign key is covered. Comment carries the ponytail note
  "counters only grow; add a "start the split again" button if teams change often".
- `public.engine_pick_owner(p_client_id bigint, p_rotation_key text, p_users uuid[], p_weights int[]) returns uuid`: plpgsql, security
  definer, `search_path = ''`, revoked from `public, anon, authenticated`, granted to `service_role`. Checks: client and key present (key
  ≤ 200), 1–20 users, a weight per user, no null user, weights 1–100, no duplicate user, else `22023`. Then
  `pg_advisory_xact_lock(hashtextextended('rotation:' || client || ':' || key, 0))`; inserts the missing rows of the users who reach the
  client (`p_client_id in (select private.client_ids_of(u))`) `on conflict do nothing`; selects, among those who still reach the client,
  the smallest `(assigned + 1)::numeric / weight`, ties by array order (`with ordinality`), `for update of a`; adds 1; returns the user, or
  null (nothing counted) when nobody is left.
- `private.engine_effect` re-created from its newest body (diff of the bodies: two declared variables, `owner_rotate` added to the
  "no record" check beside `note_add`, and `when 'owner_assign'` → `when 'owner_assign', 'owner_rotate'` with the rotate branch; the
  owner_assign path is unchanged). Effect `owner_rotate {users: [{user_id, weight}], only_unassigned}`: `22023` unless `users` is an array
  and `only_unassigned` a boolean; reads the record's current owner (the run's deal for a deal run, else the contact) `for no key update`;
  with `only_unassigned` and an owner → returns `{"kind": "owner_rotate", "skipped": "has_owner"}` (no pick); else
  `public.engine_pick_owner(r.client_id, r.workflow_id || ':' || r.node_id, users, weights)`; null → `raise ... using errcode = 'EN002'`;
  else the same owner write as owner_assign. Same signature, so its grants stay.

### `supabase/tests/assignment_rotation.test.sql` (new, 31)
Guard block, agency 1 (M owner, D admin, S staff assigned to A, S0 staff unassigned), agency 2 (M2 owner of C), client A back-dated; each
fixture run has its own published workflow. The brief's four assertions verbatim in text (`weights 5:2 give 5 and 2 over 7 picks`, `an
equal split alternates`, `a member who cannot reach the client is never picked`, `only the service role picks`), plus: another agency's
owner never picked; 2:1:6 over 9; the split starts in list order; staff unassigned are skipped and keep their count; nobody left → null
and no counter rows; a person taken off the list is not picked and keeps their count (a person added starts at 0); five `22023` refusals;
service role may execute, anon may not, postgres-owned definer with empty search_path; no API role reads the counters; through
`engine_apply`: the next person becomes the contact's owner, the split is per workflow and step, **a retried step re-uses the first pick
and the counter moved once**, a step whose owner write fails (test trigger raising 40001) fails whole and leaves the split as it was, and
the step tried again picks the same person once; only unassigned skips an owned contact (history detail `{"kind": "owner_rotate",
"skipped": "has_owner"}`, no counter); with it off the owner is replaced; a deal's run sets the deal's owner; nobody left → `EN002` and the
step is not written.

### `src/lib/automation/registry.ts`
`ParamField.input` gains `"users_weighted"`.

### `src/lib/automation/catalog.ts`
`assign_owner.params` = `z.preprocess` (an object with no `mode` becomes `{ mode: "user", ...raw }`) over
`z.discriminatedUnion("mode", [{ mode: "user", user_id }, { mode: "rotate", users: [{ user_id, weight }] 2–20 unique, only_unassigned:
boolean default true }], "Choose a person")`. Messages: "Choose a person", "Tick at least 2 people to take turns", "Take turns among 20 people
or fewer", "Tick each person once", "Use a whole number from 1 to 100". `defaultOnFail: "task"` (was `stop`). Field `{ key: "users", label:
"Who becomes the owner", input: "users_weighted", help }`. `describe`: "Make one team member the owner" / "Take turns among 2 people, shares
2 and 1, only where there is no owner yet" / "…, an equal share each".

### `src/lib/automation/effects.ts`
`buildEffect("assign_owner")`: `rotate` → `{ kind: "owner_rotate", users, only_unassigned }`, else `{ kind: "owner_assign", user_id }`.

### `src/lib/automation/step.ts`
`runInternal`'s refusal path records `EN002` as `NO_ASSIGNEE` (one expression); everything else (EN43 classes, on_fail) is the existing path.

### `src/lib/automation/describe.ts`
`REASON_TEXT.NO_ASSIGNEE` = "nobody in the step can take this contact" (verbatim), `REASON_TEXT.EN002` the same words (the source scan
requires words for the SQL literal); `failureTitle(…, "NO_ASSIGNEE", …)` = "Nobody to assign: check the people in this step" (verbatim).

### `src/components/step-card.tsx`
- `NumberField` gains optional `name` (passed as `aria-label`; it starts with the visible label, WCAG 2.5.3).
- `ParamInput` case `users_weighted`: a fieldset "Who becomes the owner" with the help line and one row per member of
  `options.team` (from `getClientTeam`, emails only, this client's team only): a checkbox named by the email and, once two or more are
  ticked, a "Share" field (accessible name "Share for <email>", default 1, whole numbers 1–100) beside each ticked person, then the checkbox
  "Only people with no owner yet" (ticked by default). One ticked person stores `{ mode: "user", user_id }`; two or more `{ mode: "rotate",
  users, only_unassigned }` in the team's order (role, then email), so ties never depend on the order of ticking; none stores `{}` ("Choose a
  person" at publish). A ticked person no longer on the team shows as "A former team member", so they can be unticked. No code shows on the
  card. Setting 2:1 is: tick two names, type 2 beside one.

### Tests changed
- `tests/unit/automation/definition.test.ts` (+3): "an older assign_owner { user_id } still parses as mode user", "rotate needs 2–20 people
  with whole-number shares from 1 to 100", "the card's sentence says how the turns go".
- `tests/unit/automation/registry.test.ts`: the defaultOnFail pin now names assign_owner beside the sends; the "params are never changed"
  samples use the stored shapes (`{ mode: "user", user_id }`, a rotate sample), since the legacy shape is now normalized on parse (pinned in
  definition.test.ts).
- `tests/integration/engine-assign.test.ts` (new, 4): only unassigned skips a contact that already has an owner; two ticks at once give 10
  leads 5 and 5 to two people (`Promise.all([tick(), tick()])`); nobody left to assign makes the on_fail task (both staff unassigned from
  the client: owner null, task "Nobody to assign: check the people in this step", the next step still runs, `step_failed NO_ASSIGNEE`); an
  older `{ user_id }` step still makes that person the owner.
- `tests/e2e/workflows.spec.ts` (+1, last in the serial file): an owner sets a 2:1 split in the step card and the draft saves itself (one
  tick shows "Make one team member the owner" and no share; the second tick shows both shares at 1 and the box ticked; typing 2 updates the
  sentence; Saved; after a reload the ticks, shares 2/1 and the box are kept; the workflow publishes; axe passes).
- `src/lib/database.types.ts`: regenerated, additive (`engine_pick_owner`).

## Carries

| Carry | How it is met | Test |
|---|---|---|
| 1 exactly once | The pick and the owner write are one `engine_apply` (one transaction, under the run's lease). A step key whose step run exists is not applied again (Task 7), so no second pick; a failure after the pick rolls the pick back with the step. No window exists between pick and assignment. | pgTAP "a retried step re-uses the first pick and the counter moved once"; "a step whose owner write fails fails whole" + "leaves the split as it was" + "the step tried again picks the same person, once" |
| 2 concurrency | `pg_advisory_xact_lock` per (client, split) in `engine_pick_owner`, then the rows `for update`. Lock order: contact → workflow → run (engine_lease) → the record (`for no key update`) → the split. No provider call is involved. | integration "two ticks at once give 10 leads 5 and 5"; run 3 more times: 3/3. Mutant (advisory lock removed): 3/3 runs failed with 7:3 or 3:7. |
| 3 reach | `private.client_ids_of` on insert and on the pick; removed members skipped; nobody → `EN002` → `NO_ASSIGNEE`, REASON_TEXT words, default on_fail task with the brief's title | pgTAP reach tests; integration "nobody left" |
| 4 EN43 | Errors from the pick surface from `engine_apply` into `runInternal`'s existing `refused()` path: classes 40/53/57/58/55P03 ladder, 42/XX/0A stall, others permanent (EN002 → NO_ASSIGNEE) | existing step.test.ts EN43 cases cover the path; integration covers EN002 |
| 5 rotation key | `<workflow id>:<node id>`, computed in SQL from the run (the executor cannot pass another). Editing the list keeps everyone's count; a person removed keeps their count and is not picked; a person added starts at 0 | pgTAP "a person taken off the list is not picked" / "and keeps their count"; "staff unassigned ... are no longer picked" / "their count stays" |
| 6 privacy | The card lists `options.team` from `getClientTeam` (server-only, RLS-read members, batched email lookup): only this client's owners/admins and assigned staff; ids and emails only | e2e |
| 7 rules | migration via `migration new`; definer `search_path=''`; explicit revokes/grants; table closed to API roles; engine_effect from its newest body; EN13 noted; Next guide read | pgTAP grants tests |

## TDD evidence
- Red first: `definition.test.ts` 3 failed / 48 passed; `assignment_rotation.test.sql` 0 of 31 ran (`relation "private.assignment_rotations"
  does not exist`); `engine-assign.test.ts` 3 failed, 1 passed (the legacy `{ user_id }` test pins behaviour that already held). The e2e
  test was written before the card code but first run after it (passed first time).
- First green run of the pgTAP file: 2 fixture mistakes (one live run per workflow and subject; the EN002 run's contact already had an
  owner, so it was skipped) fixed in the test; then 31/31.
- Mutants (each applied alone, the file run, the original restored; all caught): advisory lock removed → integration split 7:3 / 3:7 (3/3);
  reach filter removed from the pick → pgTAP 7, 8; ties by reverse order → pgTAP 2, 6, 11, 12, 21–23, 26, 28, 29; `EN002 → NO_ASSIGNEE`
  mapping removed → integration "nobody left" fails.

## Counts (in this worktree, after `npx supabase db reset`, `npm run seed:packs` (13 packs), `npm run demo:seed`)

| Check | Result |
|---|---|
| `npm run test:db` | 49 files, 3129 tests, PASS (+31) |
| `npm test` | 146 files, 3836 passed (3831 + 5: definition 3, registry 1 new sample, pgTAP guard 1 for the new file) |
| `npm run test:int` | 17 files, 143 passed (139 + 4); then `npm run demo:reset` |
| `npm run gen:types` | additive: `engine_pick_owner` |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npx playwright test tests/e2e/workflows.spec.ts` (port 3100) | 20 passed (19 + 1); then `npm run demo:reset` again (the spec's matcher consumes queued demo events) |

No dev server or background process left running; ports 3100 and 4699 free.

## Deviations (and why)
1. **The executor makes one call, not two.** The brief's executor calls `engine_pick_owner` and then `engine_apply owner_assign`, accepting
   "a pick whose apply is lost leaves one counter a step ahead". Carry 1 forbids a retried step picking again or advancing the split twice,
   so the pick moved into the effect: `engine_apply` with `owner_rotate` calls `engine_pick_owner` inside its own transaction. The brief's
   function, signature, grants and tests are kept; the executor just never calls it directly. The split never drifts.
2. **"Only unassigned" is decided in SQL**, inside the same `engine_apply` (with the record locked), not by an executor read followed by
   `engine_apply none`. The history detail is `{"kind": "owner_rotate", "skipped": "has_owner"}` (it holds the brief's `"skipped":
   "has_owner"`).
3. **NO_ASSIGNEE travels as SQLSTATE `EN002`** (a SQLSTATE has 5 characters) and step.ts records it as `NO_ASSIGNEE`; `REASON_TEXT.EN002`
   exists only because describe.test.ts requires words for every code literal in engine migrations.
4. **`defaultOnFail` of assign_owner is now `task` for both modes** (the brief's "default on_fail task"). A one-person step whose person left
   the client (`EN001`) now makes a task and goes on instead of stopping the run. Reason: a lead nobody can take should still get the rest
   of its workflow, and a person must hear about it. Existing drafts that set `on_fail` explicitly keep theirs. The registry pin was
   updated.
5. **One field drives both modes.** Ticking one person stores mode `user`; two or more store mode `rotate`; shares and "Only people with no
   owner yet" appear once two are ticked. No separate mode switch: the acceptance ("tick two names, type 2 beside one") is met with no
   extra control. Going back to one person drops the shares and the box (they return as 1 and ticked).
6. **Files beyond the brief's list:** `tests/unit/automation/registry.test.ts` (two pins), and the pgTAP file's extra assertions.
7. Commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` as required.

## Concerns for later tasks
1. **A person added to a long-running split takes the next records until they catch up** (counters start at 0 and only grow; the brief's
   ponytail). Example: two reps at 300 each, a third added → the third gets about the next 300. A person re-assigned after a long absence
   catches up the same way. The upgrade is the "start the split again" button, or starting a newcomer at the others' level; say if wanted
   before agencies use it.
2. **Rotation rows of a deleted member stay** (no foreign key to auth.users, as the brief's table shape); they are never picked again.
3. **"nobody in the step can take this contact"** (verbatim) also shows for a deal's run, where the record is a deal.
4. **The run log line for a skip reads "Done: Assign an owner"** (the detail says `skipped: has_owner`; `describeEvent` has no words for
   it yet). A one-line `describeEvent` case would make it "Skipped: they already have an owner".
5. **Test runs (Task 14's simulateRun)** do not simulate the pick (record steps' own checks are not simulated there).
6. "Only unassigned" counts any owner, including one who no longer reaches the client; such a record is skipped, not reassigned.
7. Assigning to a team waits for teams (#1e, row O8), as the brief says; the zod union refuses any other mode.

## Fix round 1

Commit: `17dc0cf fix(engine): rotations level out after share changes and returns, deleted deals use no turn` (6 files, staged by path;
tree clean; not pushed). `5ca3350` and `20261011103443_assignment_rotation.sql` are untouched. Ruling EN68b applied.

### Changes

New migration `supabase/migrations/20261011114634_assignment_rotation_fixes.sql` (made with `npx supabase migration new
assignment_rotation_fixes`). `public.engine_pick_owner` and `private.engine_effect` are re-created from their newest bodies
(`20261011103443_assignment_rotation.sql`); a diff of each body against that one shows only the lines below. Grants restated:
`engine_pick_owner` revoked from `public, anon, authenticated` and granted to `service_role`; `private.engine_effect` revoked from
`public, anon, authenticated, service_role`.

| Item | Where | Change |
|---|---|---|
| 1 EN68b | `engine_pick_owner`, after the missing rows are inserted and before the choice (under the split's advisory lock) | One `update ... from active, leader`. `active` = the step's people who still reach the client, with their rows. `leader` = the active row with the highest `assigned / weight`. Each active person gets `assigned := greatest(assigned, (a_j * w_i + w_j - 1) / w_j - 1)` (integer ceil minus one, in bigint). An unchanged split is never moved: the pick rule already keeps everyone within one turn of the leader (proof: when j was last picked, `a_j / w_j <= (a_i + 1) / w_i`). |
| 2 | `engine_effect` owner_rotate | The owner is read with `select ... into v_user ... for no key update`. If no row is found, it raises `23503` "The run's deal no longer exists" (for a deal's run, as checklist_add and stage_move do), or "The run's contact no longer exists", before any pick. |
| 3 | `engine_effect` owner_rotate | "Only unassigned" skips only when `v_user is not null and r.client_id in (select private.client_ids_of(v_user))`. |
| 4 | `src/components/step-card.tsx` | New exported `ownerPeople(team, picked)` lists the card's people in order: the team, then anyone ticked who is no longer on it. Each gets a name of its own: the email, else a numbered "A team member N" or "A former team member N". The card uses it for the checkbox labels and the "Share for …" names. |
| 5 | migration | `revoke execute on function private.engine_effect(public.enrollments, jsonb) from public, anon, authenticated, service_role` restated. |
| 6 | `src/lib/automation/describe.ts` | A `step_done` line whose detail has `skipped: "has_owner"` reads "Skipped: already has an owner". `REASON_TEXT.NO_ASSIGNEE` and `EN002` now read "nobody in the step can take this record". This replaces the brief's "contact", so the words fit a deal's run too. |

### Tests
- `supabase/tests/assignment_rotation.test.sql`: plan 31 → 37. New fixtures: contact k4 owned by S0 (S0 does not reach A), deal d2 of k3, runs r7 and r8. New helpers: `pg_temp.pick_n(key, n, users, weights)` and `pg_temp.longest_run(uuid[])`.
  - after 300 each at 1:1, a change to 2:1 gives no one more than 3 in a row (`cmp_ok <= 3`)
  - a newcomer to a split of 10 each takes turns at once: the longest run is 1
  - a person who comes back after 100 picks (unassigned, then assigned again) takes turns at once: the longest run is 1
  - an owner who left the client counts as no owner (k4 gets M)
  - a run whose deal is gone is refused (23503) and uses no turn (counter empty)
  - 5:2 over 7 (test 1), the equal split, 2:1:6 over 9, the list and reach tests all pass unchanged. Levelling never moves an unchanged split.
- `tests/unit/automation/describe.test.ts` +1: a skipped assignment says "Skipped: already has an owner"; a normal one still reads "Done: …"; the NO_ASSIGNEE words and task title.
- `tests/unit/automation/step-card.test.ts` +1: `ownerPeople` numbers unnamed people and keeps the team's order.
- Red first:
  - The old bodies were put back in the database with the new tests in place. Tests 13–15 (levelling: runs of 9, and over 3 after the share change) and 33–35 (owner `S0` kept; no 23503; counter `D:0,M:1`) failed. With the new bodies all 37 passed.
  - describe failed ("Done: Call them"), and step-card failed (`ownerPeople is not a function`).
- Mutant: levelling to `ceil` without the minus one breaks 10 tests, including 5:2, the equal split and 2:1:6. So "an unchanged split is unaffected" is pinned.

### Commands and outputs (in the worktree, after `npx supabase db reset`, `npm run seed:packs` (13 packs), `npm run demo:seed`)

| Command | Output |
|---|---|
| `npm run test:db` | 49 files, 3135 tests, PASS (3129 + 6) |
| `npm test` | 146 files, 3838 passed (3836 + 2) |
| `npm run test:int` | 17 files, 143 passed; then `npm run demo:reset` |
| `npm run gen:types` | no change (signatures unchanged) |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npx playwright test tests/e2e/workflows.spec.ts` (port 3100) | 20 passed; then `npm run demo:reset` |

No dev server or background process left running; ports 3100 and 4699 free.

### Notes
- Concerns 1 and 6 of the first report are resolved: newcomers, returns and share changes now take turns at once, and an owner who left
  the client no longer blocks "only unassigned". The first migration's comment ("a person added starts at 0, so they get the next records
  until they catch up") is out of date. That file is committed, so the new migration's header gives the current rule.
- Right after a share change, the person whose share went up can take a short run. In the 2:1 test this is 3 in a row once; after that
  the pattern is two and one.

## Fix round 2

Commit: `4f5e8df fix(engine): rotation counters subtract whole rounds so alternating share lists never overflow` (2 files, staged by path;
tree clean; not pushed). Earlier commits and migrations are untouched. Ruling EN68c applied.

### Changes

New migration `supabase/migrations/20261011115940_assignment_rotation_rounds.sql` (made with `npx supabase migration new
assignment_rotation_rounds`). `public.engine_pick_owner` is re-created from its newest body (`20261011114634_assignment_rotation_fixes.sql`),
grants restated (revoked from `public, anon, authenticated`, granted to `service_role`). A diff of the body shows only the levelling
statement changed:
- `levelled`: each active person (on the step's list and still reaching the client) gets `greatest(assigned, (a_j*w_i + w_j - 1)/w_j - 1)`, in bigint (EN68b, unchanged).
- `rounds`: `k = min(levelled / weight)` over the active people.
- The update sets `assigned := levelled - k * weight` on active rows whose value changes. Inactive rows are left as they are.
- Every pick key `(a+1)/w` and every levelling target moves by the same k, so who is picked does not change. Only the numbers stay small.
- A person who comes back may lead the split for about one round. With these tests, they take turns at once.

The header corrects the round-1 header's claim about two versions sharing a split: alternating share lists used to level each other up
until `assigned` overflowed (22003). It also says that `assigned` is now the position in the current round, not a lifetime total.

### Tests (`supabase/tests/assignment_rotation.test.sql`, plan 37 → 40)
- Raw-count assertions became pick assertions:
  - `'M:3,S:1'` → "assigned again, they take turns at once: no catching up, no waiting" (the next 2 picks are M, S)
  - `'D:2,M:1,S:1'` → "put back on the list, they take turns with the others at once" (the next 3 picks are S, M, D)
  - The single-pick split counts (`D:0,M:1`, the retry and roll-back tests) still hold, since k is 0 at a split's first picks.
- New helper `pg_temp.alternate(key, n, every)`: n picks of one split whose shares flip between `[1,1]` and `[100,1]` (M, D) every `every` picks.
- New tests:
  - shares flipping on every pick for 200 picks raise no error (`lives_ok`)
  - and the counters stay ≤ 200
  - 200 picks in stretches of 10, alternating 1:1 and 100:1: every 1:1 stretch gives M and D 5 each
- The EN68b tests still pass unchanged: share change ≤ 3 in a row, newcomer longest run 1, returning person longest run 1, 5:2 over 7, 2:1:6 over 9.
- Red first, against the round-1 body:
  - the flip test died with `22003: integer out of range`, and the counters test failed
  - the stretch test aborted the file with `integer out of range`
  - the two rewritten pick tests failed: [S, M] and [M, D, M], the round-1 counts' catch-up
  - with the new body, 40/40 passed

### Commands and outputs (in the worktree, after `npx supabase db reset`, `npm run seed:packs` (13 packs), `npm run demo:seed`)

| Command | Output |
|---|---|
| `npm run test:db` | 49 files, 3138 tests, PASS (3135 + 3) |
| `npm test` | 146 files, 3838 passed |
| `npm run test:int` | 17 files, 143 passed; then `npm run demo:reset` |
| `npm run gen:types` | no change |
| `npm run typecheck` / `npm run lint` | clean / clean |
| e2e | not run (not asked this round; no app code changed) |

No dev server or background process left running; ports 3100 and 4699 free.
