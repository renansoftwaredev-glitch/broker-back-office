# Task 2 report: placeholders, text rendering and the publish checks

Status: DONE_WITH_CONCERNS
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE fbe0f60.
Commit: `d8d0dab feat(engine): placeholder registry and publish checks` (6 files: 3 new source/test pairs plus two small edits; tree clean afterwards; not pushed).
Read first: task-2-brief.md, task-2-carries.md (binding), dispatch-common.md, task-1-report.md, progress.md carries, the spec section 3 (publish checks, placeholders) and the plan's Task 2 and Task 32/33 text.

## Built

- `src/lib/automation/placeholders.ts` (no server imports):
  - `PlaceholderContext` (exact shape of the brief with EF34: `drafts`, `event`, `vars`), `Placeholder`.
  - `PLACEHOLDERS` with exactly the ten spec keys (a test pins the key set): `business.name|phone|address|timezone|booking_link|review_link`, `contact.first_name`, `appointment.when`, `invoice.pay_link` (`vars.pay_link ?? invoice.hosted_url`), `owner.name`. Labels are plain words.
  - `appointment.when`: `Intl.DateTimeFormat("en-US", { timeZone })` `formatToParts`, joined by hand as `Tue, Oct 13 at 9:00 AM`, so the runtime's comma and the newer non-breaking space before AM/PM never leak in (Node 26 here). An unreadable date or an unknown time zone gives a missing value, not an exception.
  - `placeholderKeys(text)`: syntax `{{key}}`, whitespace inside the braces allowed, each key once in first-seen order. The pattern is "anything between `{{` and `}}`", so `{{}}` and `{{two words}}` are found and refused instead of going out as typed.
  - `placeholderFamily(key)`: `draft.<name>` / `event.<name>` (new export, used by the publish check).
  - `renderText(text, ctx)`: the text comes back as typed (never trimmed, EN21); only the substituted value is judged (null, empty or whitespace is `MISSING_VALUE`); an unknown key is `UNKNOWN_PLACEHOLDER`; the first problem in the text is reported; a function replacement is used so a value holding `$&` is inserted literally; `Object.hasOwn` guards every lookup (`{{constructor}}`, `{{draft.__proto__}}` are not placeholders). A `draft.x` / `event.x` the context does not hold is `MISSING_VALUE`; a family with no name (`draft.`) is `UNKNOWN_PLACEHOLDER`.
- `src/lib/automation/publish-check.ts`: `publishErrors(def): PublishError[]`. Workflow-wide errors first (subject, goals), then the steps in document order. One traversal over `childLists` carries a scope (draft names written, draft names approved) that only what dominates the next step flows into: an earlier step of the same list or of an enclosing list, never a branch, `else`, `on_fail` path or timeout list.
- `src/lib/automation/definition.ts`: one word, `childLists` is now exported (comment updated). It is the function the file's own comment says every new container node must be added to, so the publish check cannot drift from the tree helpers. No behaviour change.
- `tests/unit/automation/definition.test.ts`: one assertion changed (see Deviations).

## Codes, messages and node ids

| code | where reported (nodeId) | message |
|---|---|---|
| `UNKNOWN_PLACEHOLDER` | the step; one error per different unknown key | "This step uses {{key}}, which is not a known value." |
| `PURPOSE_MISSING` | the send step | "Choose whether this message is marketing or transactional." |
| `WAIT_TOO_LONG` | the wait | "This wait is longer than its limit of N days." |
| `GOTO_TARGET` | the go_to step (target missing, itself, or later); for a goal whose `then.go_to` names a missing step: `null` | "Go back to an earlier step." / goal: `The goal "<event>" goes to a step that does not exist.` |
| `UNREACHABLE` | the exit or go_to that has steps after it (once, however many follow) | "Nothing after this step can run." |
| `AI_NEEDS_APPROVAL` | the send (once per send) | "An AI draft must be approved before it is sent." |
| `APPROVAL_TIMEOUT_SENDS` | the approval (once, however many sends its timeout list holds, at any depth) | "A timed-out approval never sends." |
| `CALL_TRIGGER_SMS` | each SMS step | "Texts cannot follow a call trigger until counsel confirms it." |
| `UNKNOWN_EVENT` (new, carry 1) | the event wait; for a goal `null` | `This step waits for "<event>", which is not an event a workflow can wait for.` / `The goal "<event>" waits for an event that does not exist.` |
| `SUBJECT_MISMATCH` (new, carry 3) | a trigger that does not fit `settings.subject`; `null` when no subject fits all the triggers | "This trigger starts a workflow for the whole business, not for a contact." (and the like) / "These triggers work on different kinds of records, so one workflow cannot use them together. Make a separate workflow for each." |

Carry 2 (goal targets) reuses `GOTO_TARGET` (the brief defines it for go_to steps), with its own goal message. New codes in total: `UNKNOWN_EVENT`, `SUBJECT_MISMATCH` (Tasks 73 and 75 still add `UNKNOWN_FIELD`, `UNKNOWN_TRIGGER`, `SPLIT_TOTAL`).

## Choices where the brief was silent

1. **"Same path" / "earlier"** is dominance, not document order: an `ai_draft` or `approval` counts only when every path to the step passes it (earlier sibling in the same list or in an enclosing list). A draft written in one branch is unknown after the if/else; an approval in one branch does not cover a send after it. A second `ai_draft` of the same name clears its approval (a new text needs a new approval). `UNKNOWN_PLACEHOLDER` for `draft.x` uses the same scope.
2. `AI_NEEDS_APPROVAL` is only raised for a draft that is known (an unknown one already has `UNKNOWN_PLACEHOLDER`), and only on a step whose spec `sends`. `ai_draft` is recognised by `kind === "ai_draft"` and `params.name` (the plan's Task 33 shape); it need not be registered yet.
3. **`event.<name>`** is known only when every trigger's spec lists the name in `vars` (any one trigger may start the run). A trigger kind that is not registered carries nothing. Today no core trigger has `vars`, so no `event.*` placeholder publishes until Task 6 and the connector triggers add them.
4. **`CALL_TRIGGER_SMS`** tests `spec.sends === "sms"`, not the kind `send_sms`, so a later connector's SMS action is covered too. A workflow with any call trigger refuses every such step.
5. `APPROVAL_TIMEOUT_SENDS` is reported on the approval, not on the send inside (the message is about the approval; one error however many sends).
6. `WAIT_TOO_LONG` covers duration waits only, as the brief's table says (other kinds are bounded by `max_days` at run time, and an event wait's `timeout_minutes` is already checked by the parser).
7. `placeholderKeys` returns each key once (first-seen order). Names after `draft.` / `event.` are any non-empty text; the publish check compares them with the actual `ai_draft` names and trigger `vars`.
8. A step whose kind is not registered, or whose params are not an object or whose text field is not a string, is skipped by the placeholder and send checks (strict parsing owns that); nothing throws.

## Carries

| Carry | Result |
|---|---|
| 1 UNKNOWN_EVENT | Done, goals and event waits, against `GOAL_EVENTS`. Every `GOAL_EVENTS` entry is tested as accepted. |
| 2 Goal targets | Done (`GOTO_TARGET`, any position). |
| 3 Subject check | Done (`SUBJECT_MISMATCH`). A schedule with the default subject `contact` is refused; a schedule mixed with contact triggers is refused with the mix message (also two contact/deal triggers that share no subject). The `definition.test.ts` assertion that encoded the mix was changed (see Deviations). |
| 4 Shapes from Task 1 | Nothing in this task depends on `OnFailMode`, `wait.until.at` or `stage_kind` beyond walking `on_fail.path`, event-wait `on_timeout` lists and the opportunity trigger's subject; tests use `timeout_minutes`-free event waits and `stage_kind: "won"` for the deal trigger. |
| 5 Free text (EN21) | `renderText` never trims the author's text; only the substituted value is tested for blank. Tested with leading/trailing spaces and newlines. |
| 6 Funding copy | Not applicable here: the Task 2 brief has no client-copy check. The check (`clientCopyProblem`, F's `messageProblems` on the authored text before placeholders fill) belongs to Task 8 (EF7). `renderText` calls neither `claimProblems` nor `messageProblems`, so a contact named "Claude" cannot block a message. |
| 7 Link tokens (EN4/EN14) | Task 2 stores nothing and renders only. The `/d/` and `/p/` redaction is Task 5's `messages` trigger (EF9). The only values that could carry a link are `booking_url`, `review_url`, `hosted_url`, `vars.pay_link` and `draft.*`; none is a document or proposal token path by design. |

## TDD evidence

- Step 2: both new test files first run with the modules missing: `Cannot find package '@/lib/automation/publish-check'` (and placeholders); 2 files failed, no tests ran.
- After implementing: 153 of 153 pass (placeholders 32, publish-check 121 including one structural-validity test per case, so each fixture is proven to pass strict parsing and fail only a publish check).
- Mutation checks (each reverted afterwards, all caught by exactly one test): `target >` instead of `>=` (go_to to itself); a re-drafted draft keeping its approval; a branch's own approval leaking to its children's following steps; `key in PLACEHOLDERS` instead of `Object.hasOwn` (prototype keys); `event.*` known when any trigger carries it.

## Counts (each run once, in this worktree, before the commit)

| Check | Result |
|---|---|
| `npx vitest run tests/unit/automation` | 4 files, 270 passed (117 + 153) |
| `npm test` (full unit suite) | 121 files, 3112 passed (2959 + 153) |
| `npm run test:int` | 9 files, 58 passed |
| `npm run test:db` | 32 files, 2131 tests, PASS |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| e2e | not run: no page, route, layout or shared helper changed, and nothing imports the new files yet |

No database change, so no `db reset`, no `gen:types`, no `demo:seed`.

## Deviations

1. `definition.ts` is touched (the brief lists only new files): `childLists` exported, so the publish check walks the exact tree the tree helpers walk (a private copy would silently miss the container nodes Tasks 73 and 77 add).
2. `definition.test.ts` (carry 3): "two triggers parse; an 11th is refused; a second schedule trigger is ONE_SCHEDULE" asserted that a schedule plus `contact.created` parses strictly. Parsing still accepts it (strict parsing does not run publish checks), but the combination is one publishing refuses, so the assertion now uses one schedule on its own, with a comment pointing at the publish check. The two-contact-trigger assertion in the same test stands.
3. Commit trailer is `Co-Authored-By: Claude Opus 5.5` as dispatch-common.md requires, although the implementer is Sonnet (same as Task 1). Change it if the attribution should name the actual model.

## Concerns for later tasks

1. **Task 32 (approval executor): a timed-out approval can rejoin the main line.** `nextNodeId` returns the node after the approval at the end of its `on_timeout` list. If the executor does the same, a send after the approval that uses `{{draft.X}}` sends an unapproved draft after a timeout, and the publish check cannot see it (its rule is "after an approval on the same path", as the brief says). Task 32's executor should end the run after the `on_timeout` path (its text says "nothing was sent"), or a later rule should demand that a timeout list ends in `exit`. Worth a reviewer's look.
2. **AI_NEEDS_APPROVAL covers only steps whose spec `sends` ("sms" | "email").** `gbp.reply` (Task 31/33 `review_reply`, which has an approval in its template) is not a send by that field, so a user-built workflow could post an unapproved draft as a Google reply without this check noticing. Tasks 31/33 should either widen `sends` or add a customer-facing flag the check reads.
3. **A `go_to` has `max` and presumably continues after it is used up**, yet `UNREACHABLE` (brief) refuses any step after one in the same list. Consistent with the brief; flagging in case the executor's go_to semantics differ.
4. `event.<name>` cannot publish until a trigger spec lists `vars` (Task 6 and the connector tasks). The multi-trigger rule (every trigger must carry the name) is mine; confirm when the first `vars` trigger lands.
5. The builder (Task 13) can use `PLACEHOLDERS` (key and label) for its insert menu, `placeholderFamily` for `draft.*` / `event.*` entries, and `publishErrors(...)[i].nodeId` (`null` for workflow-wide errors, a trigger id `t_...` for a trigger) to place messages inline.
6. `renderText` substitutes a value exactly as resolved (a name stored as " Ana " renders with its spaces). If names are not trimmed at write time, Task 9 may want to trim `contact.first_name` where it builds the context.

## Fix round 1

Commit: `fix(engine): approvals survive no re-draft or jump, broken braces refused, go_to keeps the next step` (hash in the final message and in `git log`). Rulings EN22 and EN23 applied; tests were written first (27 of 208 failed in the two files before the change; all 325 automation tests pass after).

### Changes

| Item | Where | Change |
|---|---|---|
| I1 | `publish-check.ts:19-42` (`draftName`, `without`, `after`) | `after(node, scope, jumpTargets)` now also looks inside the node's child lists (`childLists` + `walkNodes`, any depth): every `ai_draft` name found there is dropped from `approved` for the steps after the container. Branch, else, `on_fail` path, event-wait timeout list and the approval's own timeout list are all covered (the approval's own reviews are added first, then the timeout list's re-draft removes them). What the lists add (drafts, approvals) still never reaches the following steps. |
| I2 | `publish-check.ts:69-73` (`jumpTargets`), `:119` (visit), `:30-42` (`after`) | Every `go_to` target and every goal `then.go_to` is a jump target. In `visit`, `approved` is emptied at a step that is a target (so a target if/else empties it for its children and for what follows). In `after`, `approved` is emptied when a container's child lists hold a target at any depth (the rejoin). `drafts` is untouched. |
| m1 | `placeholders.ts:62-67` (`strayBraces`, new export), `:81-82` (`renderText`); `publish-check.ts:98-99` | `strayBraces(text)`: blank every well-formed `{{...}}` keeping positions, find the first `{{` or `}}` left, return it with the text after it up to the next space (at most 40 characters); `null` when none. `renderText` checks it first and fails with `UNKNOWN_PLACEHOLDER` and that piece as `key` (no new code, so the failure-code mapping of Tasks 9 and 72 is unchanged). `publishErrors` reports one `UNKNOWN_PLACEHOLDER` per step (all text fields, first piece found): `This step has braces that do not make a value: "<piece>". A value looks like {{contact.first_name}}.` Single braces (`{us}`, `{{{a}}}` giving `{Ana}`) and braces inside a substituted value stay plain text. |
| EN22 | `publish-check.ts:121-122` | `UNREACHABLE` only for an `exit` with steps after it in the same list. The message "Nothing after this step can run." is kept verbatim from the brief: it only ever describes an exit now, so it needs no change. |

### Tests (55 new; 325 in `tests/unit/automation`)

- `publish-check.test.ts`: I1 cases (re-draft in a branch, else, `on_fail` path, event-wait timeout list, two levels down, the approval's own timeout list; a draft of another name leaves the approval standing); I2 cases A, B, C exactly as given, plus D (a branch holds the target, send after the if/else), E (target two levels down), F (go_to to the if/else itself, sends inside and after), and four controls that must still pass (go_to to a step before the draft, go_to to the draft, goals jumping to the draft and to the approval, a target after the send); m1 cases (missing closing brace, nested placeholder, lone `}}`, unclosed `{{` in the subject, broken braces in a task title, single braces fine) plus the one-error-per-step message and the "known value does not hide an unknown key" case; EN22 cases (a step after a go_to is clean, an exit after a go_to is clean, a missing target is one `GOTO_TARGET` only, exits are still reported once each). Every case also runs the "structurally valid definition" test.
- `placeholders.test.ts`: `renderText` with both shapes from the review and the others (`UNKNOWN_PLACEHOLDER`, key = the piece, 40-character cap), broken braces judged before a missing value, single braces and braces inside a value untouched; a `strayBraces` group.

### Commands and outputs (in the worktree)

| Command | Output |
|---|---|
| `npx vitest run tests/unit/automation` (before the change, new tests only failing) | 2 files, 27 failed, 181 passed |
| `npx vitest run tests/unit/automation` | 4 files, 325 passed (270 + 55) |
| `npm test` (full unit suite) | 121 files, 3167 passed (3112 + 55) |
| `npm run typecheck` | clean |
| `npm run lint` | clean |

`test:int`, `test:db` and e2e not re-run: this round changes two library files and their unit tests, no database, route or shared helper.

### Mutations (each reverted; all caught)

| Mutation | Failing tests |
|---|---|
| no re-draft removal inside containers | the 6 I1 cases |
| no clearing at a jump target | A, B, C, F |
| no clearing when a container holds a target | D, E |
| go_to makes the next step unreachable again | 3 EN22 tests |
| `renderText` ignores stray braces | 2 |
| publish ignores stray braces | 7 |

### Notes for later tasks

- Supersedes concern 3 of the first report (go_to and `UNREACHABLE`): settled by EN22.
- EN23 (Tasks 32 and 33): the executor must refuse at send time a `{{draft.X}}` whose latest write has no approved decision after it in the run; the publish check is no longer the only guard. Concern 1 (a timed-out approval rejoining the main line) stays a Task 32 matter: the publish check does not model it, and EN23's send-time rule is what stops an unapproved draft after a timeout.
- The draft `drafts` set (which drafts a path has written) is not cleared at a jump target: a jump to a step before a draft, with a send using that draft after it, is allowed, because the run passes the draft and the approval again. A goal that jumps past a draft the run has not written yet fails at run time with `MISSING_VALUE`, not silently.
- `strayBraces` is exported for the builder (Task 13) if it wants to flag braces while typing.
