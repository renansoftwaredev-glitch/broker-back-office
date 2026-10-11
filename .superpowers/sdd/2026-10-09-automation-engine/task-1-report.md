# Task 1 report: action and trigger registry, workflow definition schema

Status: DONE_WITH_CONCERNS
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE fca4d36.
Commit: `7dfd106 feat(engine): workflow definition schema and the action and trigger registry` (5 files, all new; nothing else staged; tree clean afterwards).
Interfaces checked before use: `segmentFilterSchema` / `SegmentFilter` (`src/lib/segments/schema.ts`) and `ContentClass` (`src/lib/funding/templates.ts:9`) exist with those exact names.

## Built

- `src/lib/automation/registry.ts` (type-only zod import, safe in client components): `CONNECTOR_KEYS = ["core","webhooks"]`, `ConnectorKey`, `Delivery`, `SubjectType` (plus `SUBJECT_TYPES`, the array it comes from), `Needs`, `OnFailMode`, `ParamField`, `ActionSpec`, `TriggerSpec`, `defineAction`, `defineTrigger`.
- `src/lib/automation/catalog.ts`: the 12 core actions and 7 core triggers with the labels of the brief (a test pins every label), `ACTIONS`, `TRIGGERS`, `actionSpec`, `triggerSpec`, `listActions(connected?)`, `listTriggers()`. One spread line per connector goes where the array is built (comment marks it).
- `src/lib/automation/definition.ts`: `LIMITS`, `GOAL_EVENTS`, `OnFail`, `WorkflowNode`, `WorkflowTrigger`, `WorkflowDefinition`, `PublishError`, `parseDefinition(raw, mode)`, `walkNodes`, `findNode`, `firstNodeId`, `nextNodeId`, `newNodeId`, `newTriggerId`. Recursive node schemas use zod 4 getters (explicitly typed, one lazily built `z.array(nodeSchema)`); the TS types are written by hand as in the brief and the schemas are annotated `z.ZodType<WorkflowNode>` / `z.ZodType<WorkflowDefinition>`, so the compiler checks both agree. `content_class` is checked against `Record<ContentClass, true>`, so it fails to compile if F adds or drops a class.
- `tests/unit/automation/definition.test.ts` (42 tests), `tests/unit/automation/registry.test.ts` (28 tests).

## TDD evidence

- Step 2: both test files first run with the modules missing: `Cannot find package '@/lib/automation/catalog'` (and definition); 2 files failed, no tests ran.
- After implementing: 70 of 70 pass. First typecheck run found 6 `noUncheckedIndexedAccess` errors (fixed); then clean.
- Mutation check: changing the depth check to `>=` made "strict accepts exactly the limits" fail; restored.
- A throw-away probe (deleted) confirmed a 50,000-level tree returns `INVALID_STRUCTURE` ("nested too deeply") instead of throwing, and a 300-level tree returns `TOO_MANY_STEPS` and `TOO_DEEP`.

## Counts (run once each, in this worktree, before the commit)

| Check | Result |
|---|---|
| Unit suite (`npm test`) | 119 files, 2912 passed (Task 0 baseline 2842 + 70 new) |
| `tests/unit/automation` alone | 2 files, 70 passed |
| `npm run test:int` | 9 files, 58 passed |
| `npm run test:db` | 32 files, 2131 tests, PASS |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| e2e | not run: no page, route, layout or shared helper changed, and nothing imports the new files yet |

No database change, so no `db reset`, no `gen:types`, no `demo:seed`.

## Choices where the brief was silent

1. **`OnFailMode`** is named in `ActionSpec` but not defined. I defined `"stop" | "continue" | "task"` (a path needs steps, so it cannot be a default). `defaultOnFail`: `task` for `send_email` and `send_sms` (spec 4.5: a blocked send becomes a person's job), `stop` for every other core action.
2. **Core action params** (the brief gave only `add_tag {tag}` and `create_task {title, due_in_hours}`). Taken from the effect table in Task 7 and Task 21, all `z.strictObject`:
   - `send_email {subject 1-200, body 1-10000}`, `send_sms {body 1-1600}` (Task 28 adds `email_fallback`).
   - `internal_notice {to: "owners_and_admins" | {user_id}}` (Task 21's form; Task 82 widens it).
   - `create_task {title 1-200, due_in_hours? 0-8760}`, `add_stage_checklist {}`, `add_note {text 1-5000}`, `add_tag` / `remove_tag {tag 1-50}`.
   - `set_field {object: contact|opportunity, key, value}` (Task 7's `field_set`; the A2P template uses `opportunity`, `a2p_status`).
   - `move_stage {pipeline_key, stage_key}`, `create_deal {name, pipeline_key?, stage_key?, value_cents?}` (a stage needs its pipeline), `assign_owner {user_id}` (`z.guid()`, not `z.uuid()`, so fixture ids like `1111…` pass; Task 68 reads this as `mode: "user"`).
   - Messages are plain words ("Enter a tag"); `INVALID_PARAMS` carries the first zod issue's message.
3. **`delivery`**: `internal` for record steps, `at_most_once` for the two sends and for `internal_notice` (its staff email is never sent twice). `internal_notice` has no `sends` and no `needs` (Task 21: no provider means the task alone).
4. **`subjects`**: contact triggers and `manual` `["contact"]`; `opportunity.stage_entered` `["opportunity"]`; `task.completed` `["contact","opportunity"]`; `schedule` `["client"]`.
5. **`defineAction` / `defineTrigger` are not strict identities.** They carry the params type into `describe(params: P)` and wrap `describe` so it answers with the label when params fail the schema. `ActionSpec.describe(params: unknown)` is therefore safe on a half-filled draft, and connector specs need no defensive code.
6. **`listActions(connected?)`** returns `ActionSpec & { connected: boolean }`. No argument: all connected. `core` is always connected. An unconnected action stays in the list (Task 13 keeps it selectable for drafts). The unit test pushes a temporary `webhooks` spec into `ACTIONS` and removes it, because only core specs exist yet.
7. **Where each check lives.** Value ranges that the brief writes in the node shape are enforced in both modes: branches 1-10, `go_to.max` 1-20, `max_days` 1-365 (whole days), `timeout_hours` 1-168, 1-10 triggers, ids, `else` present, `content_class`. Strict only: step count (every node in the tree, control nodes included), depth, goals, one schedule, registered kinds, params.
8. **`depth`** is 0 for the top list and grows by one inside each branch, `else`, `on_fail` path and timeout list. A step may sit at depth 5; depth 6 is `TOO_DEEP`.
9. **`listPath`** is the path of the list a node sits in, such as `nodes[2].branches[0].nodes`, `nodes[1].else`, `nodes[0].on_fail.nodes`, `nodes[3].wait.on_timeout`, `nodes[4].on_timeout`.
10. **Error codes**: `INVALID_STRUCTURE` (draft shape errors, with the zod path in the message; `nodeId` is the nearest enclosing step or trigger id; at most 50 errors returned), `DUPLICATE_ID` (both modes, steps and triggers), `UNKNOWN_KIND`, `INVALID_PARAMS`, `ONE_SCHEDULE`, `TOO_MANY_STEPS`, `TOO_DEEP`, `TOO_MANY_GOALS`. Workflow-wide errors come first in the list. For trigger errors `nodeId` is the trigger id (`t_...`); workflow-wide errors use `null`.
11. `parseDefinition` returns the zod output (defaults applied: `settings`, `goals: []`, `max`, `max_days`); a step's `params` stay exactly as given. It never throws on junk; a stack overflow from absurd nesting becomes `INVALID_STRUCTURE` (only `RangeError` is caught).
12. `GOAL_EVENTS` is typed `readonly string[]` (so `.includes(someString)` type-checks); tasks append by editing the array.
13. Commit trailer: `Co-Authored-By: Claude Opus 5.5` as dispatch-common.md requires, although this implementer is Sonnet. Change it if the attribution should name the actual model.

## Concerns for later tasks (nothing here blocks Task 2)

1. **Stage templates in Tasks 23 and 24 will fail strict params.** The brief fixes `opportunity.stage_entered` params as `{ pipeline_key: string; stage_key?: string }`, but the plan's `review_request` (l.2357), `deposit_on_won` (l.2977) and the Matching note (l.3635) start on `{ stage_kind: "won" }` with no `pipeline_key`. The first task that installs one of those templates must change the trigger params (`pipeline_key` optional, `stage_kind` added); none of those tasks lists `catalog.ts` for it.
2. **Task 17 `speed_to_lead` waits 15 minutes for a reply** on an event wait, but an event wait's timeout is `max_days` (whole days, at least 1) by the brief. The template needs another shape, or Task 74 must add a minutes timeout.
3. **Unchecked in Task 1** (the brief does not list them; natural homes noted): event names in `wait.event` and `goals[].on` are not compared with `GOAL_EVENTS` (an unknown name just waits out `max_days`; Task 2 `publishErrors` could add `UNKNOWN_EVENT`); `wait.until.at` is any string; `go_to.target` and goal `go_to` targets are not checked to exist (Task 2 `GOTO_TARGET`); nothing checks `settings.subject` against a trigger's `subjects`.
4. Step `params` and trigger `params` are `unknown` with no size limit here; the definition size limit belongs with the column (Task 3).
5. `ParamField.input: "stage"` is used for both `pipeline_key` and `stage_key` fields, `"user"` for `internal_notice.to` (a team member, or empty for owners and admins), and the `schedule` trigger lists `daily_at`, `monthly_day` and `at` as three fields. Task 13 decides how the builder draws these.
6. `npx supabase status` printed this worktree's local-only demo keys to the console; none were copied anywhere.

## Fix round 1

Commit: `fix(engine): stage_kind triggers, event wait timeout, exact params, dated waits` `7fc72d6`. Rulings EN17 to EN20 applied. Tests were written first: after adding them, 12 of 106 failed (7 registry, 5 definition, all for the missing behaviour); after the catalog change 5 definition tests still failed; after the definition change all 106 pass.

### Changes

| Item | Where | Change |
|---|---|---|
| I1 (EN17) | `src/lib/automation/catalog.ts:18-19` (`STAGE_KINDS`, `STAGE_KIND_SENTENCE`), `:234-258` | `opportunity.stage_entered` params: `pipeline_key?`, `stage_key?`, `stage_kind?: open|won|lost`; refine "A stage needs its pipeline" (path `stage_key`); refine "Choose a pipeline or a kind of stage". New `stage_kind` select field with the three options; sentences: "A deal is won in any pipeline", "A deal is lost in the sales pipeline", "A deal enters an open stage in any pipeline", "A deal enters the stage won in the sales pipeline", "A deal enters any stage of the sales pipeline". |
| I2 (EN18) | `src/lib/automation/definition.ts:21` (type), `:81` (field), `:99-111` (refine) | Event wait gains optional `timeout_minutes` (whole, at least 1). A refine on the wait node checks it against the defaulted `max_days` times 1440 (message "The timeout cannot be longer than the wait's limit", path `wait.timeout_minutes`), in both modes. A `timeout_minutes` on any other wait kind is refused (strict object). |
| I3 (EN20) | `src/lib/automation/catalog.ts:6-14` | `text()` and `key()` no longer trim. They refuse a blank value ("Enter a tag") and a value with spaces around it ("Remove the spaces around the tag"), and keep the length limit. No param schema transforms; the pinning tests are below. |
| I4 (EN19) | `src/lib/automation/definition.ts:72` | `wait.until.at` is `z.iso.datetime({ offset: true })` with the message "Choose a date and time, with its time zone". Refused in draft too, so `at: ""` is no longer storable. |
| m1 | `src/lib/automation/catalog.ts:8-14`; `definition.ts:248` | `z.string("Enter a tag")` gives the missing-field text; `set_field {}` says "Choose contact or deal", `assign_owner {}` "Choose a person", `move_stage {}` "Choose a pipeline". A step or trigger whose `params` is `undefined` or `null` now answers "This step needs its settings filled in." / "This trigger needs its settings filled in." instead of zod's text. |
| m2 | `src/lib/automation/definition.ts:219` (`issueKey`), `:273-285` | A per-parse error map records which issues got zod's own wording; only those keep the `nodes.0.max: ` path prefix. Our own messages (ranges, ids, dates) are shown bare. Trigger duplicates now say "Two triggers share the same id." (`:237-239`); step duplicates keep "Two steps share the same id." |

### Tests added (36 new; 106 in `tests/unit/automation`)

- Registry: the four EN17 cases of the brief plus `open`, `lost`, a pipeline with a kind, `{stage_key,stage_kind}` and a bad kind refused; the issue path of the refused stage; the `stage_kind` select field; every describe sentence above.
- Registry, exact params: `params.parse(sample)` deep-equals the sample for all 11 trigger samples (every trigger kind has one, pinned by a test) and 15 core action samples (every core action has one); spaces around a tag, pipeline, stage or subject are refused with the plain message and a blank gives "Enter a tag"; no core action or trigger answers `{}` with zod's default wording; `add_tag`, `move_stage`, `assign_owner` and `set_field` give their own first message.
- Definition: timeout 15, 1 and 90 x 1440 pass; 0, -5, 1.5 and 90 x 1440 + 1 fail; with `max_days: 1`, 1440 passes and 1441 fails (message has no developer path); 365 x 1440 passes with `max_days: 365`; refused in draft too; refused on a duration wait. `until`: `Z` and offset times (with and without fractional seconds) pass; "next tuesday", "2026-12-01T09:00", "2026-12-01T09:00:00", "2026-12-01", month 13, "" and undefined are refused, with the plain message. Missing `params` messages. Path dropped for `max_days: 400` ("A wait can last at most 365 days") and kept for an unknown key (`nodes.0: Unrecognized key ...`). Trigger and step duplicate-id messages.

### Commands and outputs (in the worktree)

| Command | Output |
|---|---|
| `npx vitest run tests/unit/automation` | 2 files, 106 passed |
| `npm test` (full unit suite) | 119 files, 2948 passed (2912 + 36) |
| `npm run typecheck` | clean |
| `npm run lint` | clean |

`test:db`, `test:int` and e2e were not re-run: this round changes four unit-tested library and test files only.

### Notes

- `params` must still be present as a key. A step stored without a `params` key fails the draft structure check (zod 4: `z.unknown()` in an object is required), and JSON drops `params: undefined`. The builder must write `params: {}` for a new step. An explicit `params: undefined` or `null` reaches strict mode and gets the plain message.
- (Superseded by EN21 below: free text keeps its spacing.)
- `timeout_minutes` is only validated here; honouring it when the event wait's timeout is scheduled is the executor's job (the EN18 carry to Tasks 3 and 4). Task 17's `speed_to_lead` can now use `timeout_minutes: 15`.

### Fix round 1, addition: EN21 (free text keeps its spacing)

Commit: `fix(engine): free text keeps its spacing`. The no-surrounding-spaces rule now covers only values that are matched or looked up; nothing is trimmed anywhere.

| Where | Change |
|---|---|
| `src/lib/automation/catalog.ts:7-13` | `filled()` refuses a blank only. `text()` (free text, with a length limit) uses it: email subject and body, text body, task title, note, `set_field` value, deal name keep leading and trailing spaces and newlines. `exact()` adds the spaces check and is used by `tag()` (add and remove tag, both tag triggers) and `key()` (`set_field` key, pipeline and stage keys in `move_stage`, `create_deal` and the stage trigger). |
| `tests/unit/automation/registry.test.ts` | New "free text keeps its spacing" group: 7 samples with leading, trailing and CRLF whitespace parse and equal the sample; blanks still give "Enter the message", "Enter a subject", "Enter a title", "Enter a note"; the 1600-character limit still applies with a trailing newline; `" vip "` is still refused. The spaces test now covers tag, trigger tag, pipeline and stage keys and the `set_field` key (the `send_email` subject line was removed from it). |
| `tests/unit/automation/definition.test.ts` | A `send_email` body ending in `
` (and a subject with spaces) passes strict and is stored as typed; a tag `" vip "` fails strict with "Remove the spaces around the tag". |

Evidence: with the previous `catalog.ts` restored, 9 of the new tests fail; with this change all pass.

| Command | Output |
|---|---|
| `npx vitest run tests/unit/automation` | 2 files, 117 passed |
| `npm test` (full unit suite) | 119 files, 2959 passed |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
