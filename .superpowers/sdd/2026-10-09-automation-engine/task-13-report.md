# Task 13 report: Workflows list and builder with auto-save

Status: DONE_WITH_CONCERNS (all checks pass; the concerns are links and sentences that point at screens later tasks build, and choices
that need a nod)
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE 0084b19.
Commit: `16a637f feat(workflows): list with plain-words needs and a step-list builder that saves itself` (26 files, staged by path;
tree clean afterwards; not pushed).
Read first: task-13-brief.md, task-13-carries.md, dispatch-common.md, task-1/2/3/4/9/11/12 reports with every fix round, progress.md
(EN17–EN53 and every Task 13 carry, including EN42's "refuse send steps in client-subject workflows" and the Task 5 time-zone carry),
preflight.md (T13 rows, EF30, EF41), the plan's Global Constraints, amendments and Task 13, the shipped code it consumes, and
`node_modules/next/dist/docs/01-app/01-getting-started/07-mutating-data.md` (server functions: `"use server"` files export async functions
only, the client dispatches them one at a time; pages read `params` as a promise, `PageProps<"/route">` is global after `next typegen`).

## Built, file by file

### Database: `supabase/migrations/20261011023310_workflow_list.sql` (made with `npx supabase migration new workflow_list`)
- `public.workflow_run_counts(p_client_id bigint) returns table (workflow_id bigint, active int, waiting int, failed int, last_run_at
  timestamptz)`: sql, stable, **security invoker**, `search_path = ''`; non-test runs only; `waiting` = active with `next_run_at > now()`;
  `last_run_at` = latest `started_at`. A workflow with no runs has no row. Revoked from public and anon, granted to authenticated.
  `ponytail:` it counts every run of the client on each list load; a per-workflow summary table if a client keeps very many runs.
- `public.workflow_step_counts(p_workflow_id bigint) returns table (node_id text, reached int, held int, failed int)` (not in the brief:
  the cards' "Reached N · Held N · Failed N" from `enrollment_events`, aggregated in the database rather than pulling rows): invoker,
  `search_path = ''`, the last 30 days, non-test lines; each number counts **runs**, not lines (`count(distinct enrollment_id)`): reached =
  any line at the step, held = `held`, failed = `step_failed` or `failed`. Same grants.
- Index `enrollment_events_workflow_id_created_at_idx (workflow_id, created_at)` on the partitioned table (made on every partition), so the
  step counts read one workflow's recent history.
- EN13: re-stamped before the merge like the other engine migrations; nothing depends on the stamp.

### `supabase/tests/workflow_list.test.sql` (new, 11)
Owner, assigned staff, another agency's owner, owner without MFA; counts with a test run and a workflow without runs left out; step counts
with a 40-day-old line and a test line left out; both functions invoker with an empty search_path; anon cannot call, members can.

### `src/lib/automation/needs.ts` (no server imports)
- `type NeedsStatus` (the brief's status shape).
- `neededConnectors(def): Needs[]`: each action's `needs` plus the connector (other than core) of every action and trigger, once, from every
  list of the tree.
- `placeholderGaps(def, data: PlaceholderContext): string[]`: the `business.*` registry keys the workflow's text fields use that resolve
  empty for the client, in the order used (a contact's, appointment's or invoice's value is per run, never a gap).
- `workflowNeeds(def, status): string[]`: "Connect Google to send email", "Connect Twilio to send texts", "Texts wait for A2P approval",
  "Connect a payment provider", "Connect a calendar", "Connect an e-signature tool", "Add a webhook for this client first" (connector
  `webhooks`), and per gap "Add the business phone in Settings → Locations", "Add the business address in Settings → Locations", "Add the
  booking link for this client", "Add the review link for this client". Empty = Ready.
- `connectionProviders(needs, settings): string[]` (publish's `p_needs`): `email_provider` → the connection behind
  `messaging_settings.email_provider` (gmail → `google`, microsoft, resend; none set → `google`); `sms_provider` → `sms_provider` (default
  `twilio`); a connector key other than `core`/`webhooks` → itself (a webhook is an endpoint, not a connection). Sorted.

### `src/lib/automation/load.ts` (`server-only`, RLS client)
- `type WorkflowRow { id, name, enabled, version, triggers: string[], active, waiting, failed, lastRun: string | null, needs: string[] }`.
- `loadWorkflows(clientId)`: workflows not in the trash by name; the current version numbers; `workflow_run_counts`; the client's facts
  (clients row, first location, `messaging_settings`, `connections`, `webhook_endpoints`) → each row's needs (`workflowNeeds` +
  `placeholderGaps`). Last run formatted in the client's zone.
- `loadWorkflow(clientId, workflowId)`: the draft as stored, `updated_at` (the exact database string), versions (newest first),
  `workflow_step_counts`, `canManage` = `getClientPowers(clientId).admin` (EF30), the preview count `workflow_move_runs(p_apply false)` for
  owners and admins only when there is more than one version, the client's zone and `statusOnly`, and the choices the fields offer
  (pipelines with stages, contact and deal custom fields, tag options, the client team from `getClientTeam`, webhooks, connected
  connectors, whether email and texts are connected). Another client's, a trashed or a missing workflow is a 404.
- `type StepCounts`, `type BuilderOptions`.

### `src/lib/actions/workflows.ts` (`"use server"`)
- `createWorkflow({ client_id, name })` → `{ id }`: name 1–120 (trimmed, "Enter a name"); draft = one `manual` trigger with
  `newTriggerId()`, default settings, no goals, no steps.
- `saveWorkflowDraft({ id, draft, base_updated_at, name? })` → `{ updated_at }`: `parseDefinition(draft, "draft")` (a refusal answers its
  first message, with `fieldErrors` by step id); the size check (UTF-8 bytes with `TextEncoder` plus one more byte for every `:` and `,`,
  so a draft this lets through always fits `workflows_draft_check`); `update … .eq("id").eq("updated_at", base).select("updated_at")`; no
  row → `CODE_MESSAGES.WF001`. `workflows_draft_check` is mapped **by constraint name** to "This workflow is too large to save. Remove some
  steps or shorten long messages." (23514 is shared); CR020 etc. through `dbFailure`.
- `publishWorkflow({ id, base_updated_at })` → `{ version, updated_at }`: reads the workflow (with `clients(pack_key)`),
  `requireClientAdmin` first, a stale `base_updated_at` → WF001 before anything; strict parse plus `publishErrors` (on the draft-parsed
  definition when strict parsing fails, so both kinds show together) plus, for a status-only client, any `webhook.send` ticking
  `invoice.total_cents` (carry 8); errors → `{ ok: false, error: "Fix N steps before publishing." ("1 step"), fieldErrors: { [nodeId or
  "workflow"]: first message } }` and no RPC; else `workflow_publish(p_expected_updated_at = the row's own updated_at string, p_needs =
  connectionProviders(neededConnectors(def), messaging_settings))`, then `updated_at` read again.
- `setWorkflowEnabled({ id, enabled })` → `{ updated_at }`, `restoreWorkflowVersion({ id, version })` → `{ updated_at, draft }`,
  `moveRunsToCurrent({ id, apply })` → `{ runs }`. Switch and move: `requireClientAdmin` first. Restore: any member (the definer checks
  access). Each hands back the new `updated_at` (carry 4).

### `src/lib/actions/common.ts`
`CODE_MESSAGES` gains `WF001` "Someone else changed this workflow. Reload to see their version.", `WF002` "This workflow cannot be published
as it is. Check its triggers and its settings.", `WF003` "Publish the workflow before turning it on.", `WF004` "This workflow cannot be
started by hand.", `WF007` "Restore this workflow before turning it on.", `NO_PHONE` "This contact has no phone number, so no text can go
to them."

### `src/components/use-auto-save.ts`
`CONFLICT_MESSAGE` (= WF001's text; a test keeps them equal), `type AutoSaveState`, `type AutoSaveEvent`, `initialAutoSave`, the pure
`autoSaveReducer(state, event)` (edit → "Saving…", saved → "Saved", failed → "Not saved: <reason>", conflict → stops for good),
`createAutoSaver(save, dispatch, delayMs)` (the timing apart from React: debounce, saves one after another each with the latest value,
"Saved" only when no newer edit waits, a field error's own message preferred, a thrown save "Could not reach the server…", `flush()`), and
`useAutoSave(value, save, delayMs = 1500): { status, message }`. The loaded value is never saved; leaving the page asks first while
something is not saved (`beforeunload`); moving to another app page flushes what waits.

### `src/components/workflow-list.tsx`
`ConfirmDialog` (a modal `<dialog>`, exported for the builder) and `WorkflowList`: the failed-runs banner ("2 workflows have failed runs:
Speed to lead, Review request" with links), the "New workflow" form (`method="post"`, field "Name", button "Create workflow", then the
builder), the empty state, and `.card overflow-x-auto` (`relative`, see TDD) with `<table className="data-table">` captioned "Workflows":
Name and triggers (link; triggers joined by "or"), On or off (a `role="switch"` named "<name> is on/off" with "On"/"Off" beside it for
owners and admins; the words for staff), Version ("v2" / "Draft only"), Active, Waiting, Failed (a link to `…/runs?status=failed` when
above 0), Last run ("Never"), Needs (sentences or "Ready"). On asks once ("Turn on <name>? It will send real messages to customers who
match." / "Turn on" / "Cancel"); off is at once; a refusal is said in the dialog (on) or above the table (off).

### `src/components/step-card.tsx`
The step list and cards (client): `ListRef`, `readList`, `editList`, `editNode` (immutable edits anywhere in the tree), `stepLabel`,
`BuilderContext`, `NumberField` (typed freely, only valid numbers reach the step), `ParamFields`/`ParamInput` (native inputs from
`ParamField`), `FilterRows` ("Only for contacts who…": field, condition, value; every row stays a filter the schema accepts so the draft
always saves), `StepList` (an `<ol>`; "Add a step here" before every card and at the end), `AddStep` (a native `<select>` with `<optgroup>`
per `group` from `listActions(connected)`, then "Flow": Wait, If/else, Go back to an earlier step, End the workflow; then Add / Cancel),
`StepCard` (`role="group"` named by its heading "Step N: <label>", "Reached N · Held N · Failed N", Move up / Move down / Delete, its
publish error), and the bodies: action fields, "What this message is" and (status-only) "Message type" for sends, "What if it fails"
(Stop the run / Go on to the next step / Create a task / Run these steps, with an optional task title or a nested list), waits (for a time
in minutes/hours/days; until a date and time in the client's zone; until something happens, with "Stop waiting after (days)" and a nested
"If it does not happen in time" list), if/else (branch name, conditions, its steps, Add a branch up to 10, Remove this branch from 2,
Otherwise), go to (an earlier step, at most N times), end, and a read-only approval.

### `src/components/workflow-builder.tsx`
`WorkflowBuilder` (a draft that does not read shows the versions to restore) and the editor: "All workflows", the h1 (the name), the
auto-save status top right (`<p role="status" aria-live="polite">`), "Workflow name", "Starts when any of these happens" with one card per
trigger ("Starts when", the trigger's fields or the schedule's, "Only for contacts who…" for contact triggers, "Remove this trigger" from
two, "Add another trigger" up to 10), "Steps", "Settings" (Who it runs for, Runs again: Never / After the last run ends / Queue one, Stop
when they reply, Pause on closed days), "Publish" (owners and admins; "Only owners and admins publish." for staff; a summary with links to
the cards that takes focus; "Published version N"), and "Versions" ("Version N (live), published …", "Restore into the draft" with one
confirmation; "Move N running contacts to this version" with one confirmation). Focus follows a step or trigger that was added, moved or
deleted; moves and deletions are announced.

### Pages
- `src/app/(app)/clients/[clientId]/workflows/page.tsx` (title "Workflows", h1 "Workflows").
- `src/app/(app)/clients/[clientId]/workflows/[workflowId]/page.tsx` (title "Workflow").

### Other changes
- `src/components/app-sidebar.tsx`: Workspace gains "Workflows" (icon `Workflow`) after Pipelines, `aria-current` below it.
- `src/lib/automation/publish-check.ts`: `SEND_NEEDS_CONTACT` "A message needs a contact to send to, and this workflow runs for the whole
  business." on every send step when `settings.subject` is `client` (EN42's carry to the builder/publish task; Task 9 fails it at run time
  with NO_CONTACT). Not in Task 9's run checks, so live versions are unaffected.
- `src/lib/automation/registry.ts`: `OPTION_WORDS`, the words for stored option values (contact → Contact, opportunity → Deal, open/won/
  lost, webhook, and the twelve webhook values: "Contact first name" … "Invoice total") (carry 2).
- `src/lib/audit/labels.ts`: `workflow.published` "Published a workflow", `workflow.enabled` "Turned a workflow on", `workflow.disabled`
  "Turned a workflow off", `workflow.runs_moved` "Moved running contacts to the newest version", `runs.retried` "Retried workflow runs",
  `runs.skipped` "Skipped a step of workflow runs", `runs.removed` "Removed contacts from a workflow", `runs.started` "Started a workflow by
  hand" (carry 5; the pinned test lists them).
- `src/lib/database.types.ts`: regenerated (additive: the two functions).
- `tests/e2e/users.ts`: `seedWorkflowRuns(clientId, workflowName)` (one failed run, one waiting a day).
- `tests/e2e/design.spec.ts`: Workspace links 4 → 5 (EF41), "Workflows" in the sidebar list, `workflows` in the link allow-list's route
  words (the dashboard test checks every link on a client page).

## Conventions chosen (carry 2)
- **Stage input**: the field keyed `pipeline_key` is a select of the client's pipelines (by key, shown by name); the field keyed
  `stage_key` is a select of the stages of the pipeline chosen in the same params; choosing another pipeline clears the stage. Empty
  removes the param (an optional one's help says what empty means).
- **Schedule trigger**: "Repeats: Every day / Every month". Every day stores `{ daily_at }`; every month stores `{ monthly_day (1–28), at }`;
  switching stores only the other shape (never both). Times are native `type="time"` inputs (`HH:MM`). A new schedule trigger is
  `{ daily_at: "09:00" }`, and "Who it runs for" follows the triggers (it moves to "The whole business").
- **Option words**: `OPTION_WORDS` above; no stored code shows on these screens (the e2e checks the page text).
- **New steps** (carry 1): `params: {}` always; a wait is 60 minutes (max 90 days), an if/else one branch "Branch 1" with no conditions and an
  empty else, a go to points at the first step with `max 3`; switching a wait to "Until a date and time" fills tomorrow 09:00 in the
  client's zone, stored as an instant (`wallClockToIso`, `…Z`), and to "Until something happens" fills `message.replied` with an empty
  timeout list. Approvals are not offered (Task 32 builds their executor; one from a template shows read-only).

## Carries

| Carry | How it is met | Test |
|---|---|---|
| 1 new steps | `params: {}`; valid pre-filled waits, go tos; until = tomorrow 09:00 zone instant; no approvals offered | unit (draft with `params: {}` saves); e2e test 1 (wait, task) |
| 2 stage, schedule, words | conventions above; `OPTION_WORDS` | registry "every option … has the words"; e2e words check |
| 3 size | TextEncoder bytes + `:`/`,` count before the write; `workflows_draft_check` by name | unit (530 KB note; 300,000 commas; the DB error; CR020) |
| 4 updated_at | every publish/switch/restore returns the re-read `updated_at`; `p_expected_updated_at` is the row's string; WF002, NO_PHONE | unit (payload carries the exact microsecond string); e2e publishes twice in a row with an edit between (no false WF001) |
| 5 audit labels | the eight labels | labels.test.ts |
| 6 EN42 | the picker lists `PLACEHOLDERS` only (no `owner.name`); publishing a send in a whole-business workflow is refused | publish-check test; e2e words check |
| 7 EN51 | "Leads from webhooks and connected tools start “New lead” instead." under "Starts when" for Contact created | e2e test 3 |
| 8 status-only webhook | "Invoice total" not offered for status-only clients (shown only if already ticked, to untick); publish refuses it | unit (funding refused, hvac published) |
| 9 no marketing texts | for a status-only client's text step, "What this message is" offers only "Transactional: about something they asked for"; "Message type" (status, document, stip, appointment in words) is offered for its sends | (render only; see concerns) |
| 10 access | `getClientPowers(clientId).admin` decides switch and Publish; `requireClientAdmin` first in publish, switch and move; staff refusals are CR007's text; nothing gated by plans | unit (staff); e2e staff test |
| Rules | `migration new`; invoker functions with `search_path=''` and explicit grants; Next 16 page props; labels, live region, focus on error, keyboard add/move/delete, ≥24 px targets, `method="post"` | pgTAP, e2e axe |

## TDD evidence
- Red first: `npx vitest run` on the four unit files → `needs.test.ts`, `auto-save.test.ts`, `workflows.test.ts` failed to import (modules
  missing), and the new publish-check test failed (`expected [] to deeply equal …`). pgTAP: `workflow_list.test.sql` → "function
  workflow_run_counts(bigint) does not exist", 0 of 11 ran.
- First green: the 197 tests of those four files passed on the first run after implementing; pgTAP 11/11 after the migration.
- The e2e spec was written after the components (not run red first). Its first run found a real bug: at 375 px the list scrolled sideways,
  because the screen-reader text inside the Failed link is absolutely positioned and escaped the scrolling card; the card is now
  `relative`. Second run: 7/7.
- Mutants (each applied alone, the file run, the original restored):
  - auto-save sends "saved" for an older edit → "a saved answer for an older edit does not say Saved while a newer edit waits" fails;
  - the size check without the separator count → the 300,000-comma case fails;
  - `placeholderGaps` without the `business.` filter → the gap test fails (a contact's first name became a gap);
  - SQL: `workflow_run_counts` counting test runs → pgTAP tests 1 and 3 fail (then the database was reset).

## Counts (in this worktree, after `npx supabase db reset`, `npm run seed:packs` (13 packs), `npm run demo:seed`)

| Check | Result |
|---|---|
| `npm run test:db` | 42 files, 2814 tests, PASS (2803 + 11) |
| `npm test` | 133 files, 3578 passed (3544 + 34: needs 7, auto-save 7, workflows 11, publish-check +1, registry +1, pgTAP guard +1 for the new file, and 6 per-code cases team-check.test.ts makes for the new CODE_MESSAGES) |
| `npm run test:int` | 13 files, 132 passed; `npm run demo:reset` afterwards |
| `npm run gen:types` | additive (`workflow_run_counts`, `workflow_step_counts`); no further change after the reset |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npx playwright test tests/e2e/workflows.spec.ts tests/e2e/design.spec.ts` (port 3100) | 46 passed (workflows 7, design 39) |
| whole e2e suite (the sidebar is a layout) | 184 tests: 183 passed, 1 failed: `vault.spec.ts` "an owner reads the vault access log from Funding HQ…" (a link click did not navigate within 5 s on the dev server). `vault.spec.ts` alone afterwards: failed once (another step, element not found), then 4/4 and 4/4. That spec and its pages are untouched by this task; it reads as dev-server timing. |
| after the last UI wording change | `workflows.spec.ts` 7/7 five times in a row (one earlier run failed one wait for "Saved" right after a file change recompiled the dev server; `saved()` now waits up to 15 s); typecheck, lint clean; `npm test` 3578 passed; `npm run demo:reset` run last |

The e2e tests (`tests/e2e/workflows.spec.ts`, describe.serial, own owner and staff with TOTP, an HVAC client):
1. an owner creates a workflow, adds two steps, and the draft saves itself (focus follows the new step; no Save button; after a reload the
   wait reads 15 minutes and the task "Call them"; Move up keeps focus on the moved step's button, Enter moves it back);
2. publish shows errors on their card, then publishes (empty title → the card says "Enter a title" and the summary "Fix 1 step before
   publishing."; editing clears the card's message; "Published version 1"; an edit, then "Published version 2");
3. an owner adds a second trigger and the list shows both, joined by or ("Started from a contact or Tag added: vip"; the row reads Off, v2,
   0, 0, 0, Never, Ready);
4. staff cannot see the switch or publish (Off in words, no switch; staff build a draft with a wait and a task and see "Saved"; "Only owners
   and admins publish.");
5. an owner turns a workflow on in 2 clicks (and a never-published draft answers "Publish the workflow before turning it on.");
6. the list counts runs and names the workflows with failed runs ("1 workflow has failed runs: Lead follow-up", Active 1, Waiting 1, the
   Failed link to `…/runs?status=failed`);
7. the list and builder work at 375 px without sideways scroll, and pass axe (also with "Add a step here" open), and their text holds no
   code (`snake_case`, `dotted.names` other than a `{{placeholder}}` in a field's help, `UPPER_CODES`).

## Deviations (and why)
1. **The list shows each trigger as its label plus its values** ("Tag added: vip"), not its `describe` sentence: the brief's own e2e
   expects "Started from a contact or Tag added: vip", which is the labels. An endpoint shows by its name.
2. **The list's triggers and needs come from the draft** (what the builder shows and what a publish makes live). For a workflow that is on
   with unpublished changes they describe the next version, not the live one.
3. **Return shapes**: `publishWorkflow` → `{ version, updated_at }`, `setWorkflowEnabled` → `{ updated_at }`, `restoreWorkflowVersion` →
   `{ updated_at, draft }`; `saveWorkflowDraft` takes an optional `name` (the name field saves itself with the draft). Carry 4 needs the
   re-read value in the builder.
4. **Extra database pieces**: `workflow_step_counts` and its index (the per-step counts), and a pgTAP file for both functions.
5. **Files beyond the brief's list**: `publish-check.ts` + its test (EN42 carry), `registry.ts` + its test (option words), `labels.ts` +
   its test (carry 5), `supabase/tests/workflow_list.test.sql`.
6. **"Fix N steps"** counts every card with a problem, triggers and the workflow as a whole included.
7. **Not built here**: "Duplicate" on each row (the brief assigns it to Task 18), goals (not in the brief's builder), editing a
   `record` wait or an event wait's `timeout_minutes` (shown read-only; Tasks 22/24 and templates), branch conditions beyond the contact
   filter rows (Task 73), approvals (Task 32).
8. **`ConfirmDialog`** lives in `workflow-list.tsx` and the builder imports it (no new file).
9. **Until-waits use the client's time zone**; the workflow's own zone is Task 74.
10. Commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` as required.

## Concerns for later tasks
1. **Task 14**: the Failed count and the banner link to `/clients/<id>/workflows/<id>/runs?status=failed`, which is a 404 until Task 14
   builds the run log (the design allow-list will need `runs` and `status` then).
2. **Task 15**: "Add a webhook for this client first" (needs) and the webhook step's help "Add one under Connections" point at the
   Connections screen Task 15 builds; today an endpoint can only be made through `webhook_endpoint_create`.
3. **Booking and review links** have no editor yet; the needs say "Add the booking link for this client" / "Add the review link for this
   client" rather than naming a screen.
4. **Sentences fixed by the brief** say Google and Twilio even when `messaging_settings` names Microsoft, Resend, Telnyx or GHL (Task 70 adds
   "Turn on GoHighLevel texting"). The needs status counts email as connected only when `email_provider` is set and that connection is
   `connected` (Task 9's send check); a demo agency also sees these needs, although its sends are recorded as demo.
5. **Status-only purpose and message type (carry 9)**: Marketing is hidden for a status-only client's **text** steps only (the gate rule is
   about texts); its email steps keep both. No e2e covers a funding client's builder; the run-time gate stays the backstop. Say if email
   marketing should be hidden too.
6. **Audit labels still missing** for actions other tasks write: `webhook.created|rotated|deleted` (Task 11) and
   `settings.client_closed_days.*`, `settings.messaging_settings.*`, `settings.connections.*` if those tables audit (Tasks 3, 5). Not
   added here (carry 5 named the eight above).
7. **Task 5's time-zone carry** ("offer Area/Location zones only" in a contact time-zone picker) does not apply: this task builds no
   time-zone picker.
8. **Step numbers** are document order across branches ("Step 3" may sit inside a branch); a go to lists steps by those numbers.
9. A dev-server log line "The destination stream errored while writing data" appears once per e2e run, at the end of test 3 (the page
   closes while the list's link prefetches stream); no test or user path is affected.
10. **Restore and Publish wait for "Saved"** (disabled while an edit is not saved), so a pending edit can never overwrite a restored draft
    or publish an older one.

## Fix round 1

Commit: `fix(workflows): no lost edits on navigation, list describes the live version, provider-true needs, updated_at only for draft and name`
(hash in the final message and in `git log`). 16a637f is untouched. Rulings EN54 and EN55 applied.

### Changes

| Item | Where | Change |
|---|---|---|
| 1 lost edits | `use-auto-save.ts` | `createAutoSaver` tracks the newest saved edit, so it knows when the latest edit is not saved ("dirty"). `flush()` saves an edit waiting for its delay **or one whose save failed**, and never sends again an edit whose save is already in line. `connectAutoSaver` is the hook's mount/unmount pair (unmounting flushes). While the status is not "Saved", a capture-phase document click listener (`guardLinks`) asks "Leave this page? Your last change is not saved yet." before following a link to another page of the app; links that open a new tab or a download, carry a modifier key, go to another site or stay on this page pass without asking. The beforeunload prompt stays. |
| 2 EN54 | `load.ts`, `workflow-list.tsx` | The list reads `definition` with each current version. A published workflow's triggers and Needs come from its **live** definition; a never-published one's from its draft. `WorkflowRow.unpublished` is true when the draft's jsonb text differs from the live definition's (the database writes jsonb in one key order, so the texts compare); the row shows "Has unpublished changes" under the name. |
| 3 EN55 | `needs.ts` (`Sending`, `senderName`, `NeedsStatus.sending`), `load.ts`, `step-card.tsx` | Needs name the provider the sending settings point at: "Connect Google / Microsoft / Resend to send email", "Connect Twilio / Telnyx to send texts"; with no email sender chosen (no settings row, or none in it) "Choose an email sender in the sending settings"; texts default to Twilio. The add-step notes follow: "(connect Microsoft first)", "(choose an email sender first)". GHL texting reads "Connect GoHighLevel to send texts" until Task 70 (`ponytail:` note). All through `connectionProviders()`. |
| 4 stale number text | `step-card.tsx` (`numberText`, `NumberField`) | When `value` changes, the field re-syncs during render (the adjust-state-on-prop-change pattern): it keeps what was typed if that still means the value, else shows the value. Typing an invalid number still stays on screen. |
| 5 WCAG 2.5.3 | `step-card.tsx`, `workflow-builder.tsx` | Visible words first, the rest screen-reader-only: "Move up step 2", "Move down step 2", "Delete step 2", "Remove condition 1", "Remove this branch (Branch 1)", "Remove this trigger (trigger 2)", "Restore into the draft (version 1)". The extra text is in brackets: the sr-only span is a block for name computation, so a colon got a space in front of it. Every `aria-label` that replaced visible text is gone; the e2e uses the new names. |
| 6 publish vs saves | `use-auto-save.ts` (`enqueue`), `workflow-builder.tsx` | Publishing, restoring and moving runs go through `enqueue`, the same promise line as the saves: they wait for the save before them, and an edit made meanwhile is saved after them. The publish reads `base_updated_at` when its turn comes. |
| 7 Try again | `use-auto-save.ts` (`canRetry`, `retry`), `workflow-builder.tsx` | After a failed save a "Try again" button sits beside the status and sends the dirty edit again; not shown after a conflict (that needs a reload). |
| 8 destructive edits | `step-card.tsx` | A native confirm before steps are lost: deleting a step with steps inside ("Delete this step and the 1 step inside it?"), removing a branch with steps, switching "What if it fails" away from "Run these steps" with steps in the path, switching a wait away from "Until something happens" with steps in its timeout list. Declining changes nothing. |
| 9 switch override | `workflow-list.tsx` | A switch the server has not confirmed is kept as `{ from, to }` and shown only while the row still holds `from`; fresh server data wins once it arrives. |
| 10 stamp reads | `actions/workflows.ts` | `readStamp` selects `updated_at` only (publish, switch); restore reads `updated_at, draft` itself. |
| 11 tests | below | Restore → save → publish, Move runs, the unmount flush. |
| 12 updated_at scope | `supabase/migrations/20261011033731_workflows_updated_at_scope.sql` (made with `npx supabase migration new workflows_updated_at_scope`) | The `set_updated_at` trigger on `workflows` re-made from its newest form (EN36, `20261010201552_engine_events_fixes.sql`) with the condition `old.draft is distinct from new.draft or old.name is distinct from new.name`: publishing, switching, `enabled_at`, `trigger_kinds`, `next_fire_at`, `alerted_on`, `folder` and any later column leave `updated_at` alone; restore still moves it when the draft changes. The actions still return the stamp they read. `engine_events.test.sql`'s two EN36 lines now say switching and publishing keep it. |

### Tests

- pgTAP `workflow_list.test.sql` 11 → 16 (switch on, trigger kinds, next fire, alert day and folder keep `updated_at`; a new name moves it;
  a new draft moves it; publish keeps it; restoring an older version moves it). `engine_events.test.sql`: two lines changed in place. Red
  first, with the old trigger put back in the database: workflow_list tests 12 and 15 and engine_events 58 and 59 failed; with the new
  trigger they pass.
- Unit:
  - `auto-save.test.ts` 7 → 12: flush after a failed save re-sends, then nothing more; no second send while a save is on its way;
    `connectAutoSaver`'s disconnect saves a waiting edit (the unmount wiring); a publish waits for the save before it and a later save
    waits for the publish; `guardLinks` asks for an app link and refusing stops the click, while same-page anchors, new tabs, downloads,
    other sites and modifier keys pass, and the remover detaches it.
  - `needs.test.ts` 7 → 8: provider-true sentences and `senderName`.
  - `load.test.ts` (new, 2): the live version describes a published workflow, the draft a never-published one, "unpublished" marks a
    changed draft; EN55 with no sending settings.
  - `step-card.test.ts` (new, 2): `numberText`, and the tree helpers `readList`/`editList`/`editNode`.
  - Red first with the committed files put back: auto-save 4 failed, needs 1 failed, load 1 failed (`unpublished`); step-card could not
    import `numberText`.
- e2e `workflows.spec.ts` 7 → 9:
  - names "Move up step 2" / "Move down step 1";
  - test 3 now checks EN54: the list shows "Started from a contact" and "Has unpublished changes"; after a publish (v3), both triggers
    joined by or and no mark;
  - the staff test adds an If/else holding a note: "Delete step 3" asks; dismissing keeps it, accepting removes it (both questions exact);
  - new "an owner restores an older version, edits it, publishes, and moves the running contacts to it": Restore (version 1) → "Version 1 is
    in the draft now." → Saved → an edit → Saved → "Published version 4" → "Move 2 running contacts to this version" → "Moved 2 running
    contacts to version 4." → the button goes away;
  - new "leaving with an edit not saved yet asks first, and an edit made just before leaving is saved": dismissing stays on the builder;
    accepting leaves, and reopening shows the edit;
  - `seedWorkflowRuns` now puts the runs at the version's first step (so a newer version can take them).

### Commands and outputs (in the worktree, after `npx supabase db reset`, `npm run seed:packs` (13 packs), `npm run demo:seed`)

| Command | Output |
|---|---|
| `npm run test:db` | 42 files, 2819 tests, PASS (2814 + 5) |
| `npm test` | 135 files, 3588 passed (3578 + auto-save 5, needs 1, load 2, step-card 2) |
| `npm run test:int` | 13 files, 132 passed; then `npm run demo:reset` |
| `npm run gen:types` | no change |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npx playwright test tests/e2e/workflows.spec.ts tests/e2e/design.spec.ts` (port 3100) | 48 passed (workflows 9, design 39) |

No dev server or background process left running; port 3100 free.

### Notes
- Item 8 and the leave question use the browser's own confirm (a native modal dialog); the app's other confirmations are `<dialog>`s, but
  these four sites are plain yes/no questions.
- With publish no longer moving `updated_at` (item 12), a publish can no longer stop auto-save; item 6 also orders a publish against a save
  landing mid-publish.
- Item 10 has no unit test of its own (the fake client does not record selected columns); the e2e publish and switch paths exercise it.
