# Task 86 report: owners you can see and change, and tasks you can edit (lane 2, Ruling EN157)

**Status: DONE_WITH_CONCERNS** (concerns are small, listed at the end)

**Commit on feat/lane2:** `fae996d` feat(crm): owners you can see and change, and tasks you can edit (Task 86, EN157)

## What was built

### Database: migration `20261014001528_owners_and_task_edit.sql` (made with `npx supabase migration new`)
- `private.owner_guard()` (security definer, `search_path=''`, execute revoked from public, anon, authenticated and service_role). It runs as a trigger:
  - `before insert or update of owner_user_id` on `contacts` and `opportunities`;
  - `before update of assignee_user_id` on `tasks`.
  
  When a signed-in member writes (the `role` setting is `authenticated`; a definer function still reads it), it refuses with **CR038** any owner or new assignee who does not reach the client (`private.client_ids_of`). Unchanged values pass. Writes from postgres or service_role are not checked: the engine already checks reach itself (EN001, EF6), and many existing tests and data paths keep an owner who has since left the client.
- `private.member_words(uuid)`: the member's email, or "a team member".
- `private.owner_timeline()` runs `after update of owner_user_id` when the value really changes. It writes a `system` activity: "Owner changed to <email>" or "Owner removed". On a deal the text is "Deal owner …", with `opportunity_id` and the deal's `contact_id`. `actor_user_id` is `auth.uid()`.
- `private.task_timeline()` runs `after update of title, due_at, assignee_user_id` on an open task when something changed. Example line: "Task edited: <title> (title, due date changed, assigned to <email>)". A task with no contact and no deal gets no line.
- `public.search_contacts` was dropped and created again from its newest body (20261008062854), so there is no overload. It now takes `p_owner uuid default null` and `p_no_owner boolean default false`, and returns `owner_user_id`. Grants are restated (authenticated only). The old four-argument calls (`workflows.ts`, test run) still work.
- No function the main lane is changing was re-created (engine, payments, signing and Stripe are untouched).
- **Engine owner-changed event:** the catalog (`src/lib/automation/catalog.ts`) has none, so no trigger was invented.

### App
- `src/lib/actions/tasks.ts`: new `updateTask`. It changes title, due date and assignee, each optional. "Nothing to change." when nothing is sent. `checkTeam` checks the assignee. It only touches open tasks (`done_at is null`). A refusal reads "Task not found or already completed."
- `src/lib/actions/common.ts`: CR038 now reads "Choose someone who works on this client."
- `src/lib/actions/contacts.ts` and `src/lib/contacts/search.ts`: `searchContacts(…, owner = "")` accepts "" (anyone), `NO_OWNER` ("none") or a user id. Anything else gets "Choose an owner from the list". `ContactListRow.ownerId` was added.
- `src/components/owner-form.tsx` (new): the `OwnerForm` picker with label "Owner". Choices are "No owner", then the client's team by email. An owner who has left shows as "Someone no longer on this client". There is a "Save owner" button and a live status line ("Owner saved: …", "Owner removed.", "No change to save."). It uses the existing `updateContact` and `updateOpportunity`.
- `src/components/contact-forms.tsx`: new `TaskEditForm`, which sits in a disclosure. Its fields are "Title", "Due date (optional, <zone> time)" and "Assigned to". It sends only what changed, then closes and refreshes. Its labels differ from the New task form so the two never share a name.
- `src/components/contact-sections.tsx`: `TaskList` shows "Assigned to <email>" or "Nobody assigned", and an "Edit" disclosure on each open task. Contact and deal pages pass `clientId` and the team.
- Contact page: the Owner picker is at the top of Details. Deal page: the Owner picker comes after Details, before Move stage.
- Pipelines page: each board card shows the owner's initials, with "Owner: <email>" for screen readers and as the hover title. The list view has an Owner column.
- Contacts list: new Owner column and Owner filter (Anyone / Mine / No owner / each member). The filter is kept in the URL (`?owner=mine|none|<id>`) and applies to the search box too. It is ignored while a segment is chosen, and the page says so.
- My tasks: each task has an "Edit" disclosure. The team is read once per client in the list.
- `src/lib/time.ts`: `isoToWallClock` moved here from `step-card.tsx` and is now shared. `step-card.tsx` only imports it; behavior is the same.
- `src/lib/pipelines/board.ts`: `BoardCard.owner` and `ownerInitials`.
- Owners carry no money data, and money access is unchanged.

## TDD evidence (tests I saw fail first)
- `supabase/tests/owners.test.sql` (new, 29 tests): failed before the migration with `function "private.owner_guard()" does not exist`; passed 29/29 after.
- Unit `tasks.test.ts` and `contacts.test.ts`: 8 failed first (`updateTask is not a function`, the payload and row shape, the owner filter, CR038). All pass now.
- Unit `board.test.ts` `ownerInitials`: 1 failed first, then passed.
- The full pgTAP run after the migration showed `search_contacts.test.sql` failing on the old signature. I updated the signature it checks.
- `describe.test.ts` "every code the engine's source can write has words" failed on CR038. I added CR038 to NOT_REASONS: it comes only from a member's write and never from a run.
- E2E: the first runs showed the Owner label clashing with the HVAC custom field "Owner or renter" (now `exact: true`), and the empty state being a paragraph rather than a heading. The very first run had one cold-compile timeout on the contact page, which passed on rerun. The design spec's empty-state wording was updated to the new copy.

## Gate (lane 2, after the final change)
- `npm run test:db`: 85 files, **4501 tests, all pass**.
- Unit (`npm test`): **181 files, 4633 tests, all pass**.
- `npm run test:int`: **42 files, 407 tests, all pass**.
- `npm run typecheck`: clean. `npm run lint`: clean.
- `npm run build`: succeeds.
- `npm run gen:types`: regenerated. The only change is `search_contacts` (committed); running it again gives no new diff.
- E2E:
  - `pipelines-tasks.spec.ts`: **9/9 pass**. It includes the 3 new tests: set and clear a contact owner with timeline lines, plus the list column and Mine / No owner filters; set a deal owner and see it on the board card; edit a task's due date and assignee, with the timeline line, and the task leaving My tasks.
  - `clients-contacts`, `contact-dnd`, `crm-flow`, `csv-import`: passed (14 tests, in the combined run).
  - `design` + `workflows`: **80/80 pass**. In the combined run, `workflows.spec.ts:1097` (folder menu) once timed out waiting for a menu item while I was editing a file under the dev server. It passed on the clean rerun. That page is not touched by this task.
- `npm run demo:reset`: done.

## Not tested / deviations
- Names are emails: members have no display names in this app, so "the member's name" is their email everywhere (picker, card, timeline).
- Task priority, description and note edit or pin are out of scope (Later, per the brief).
- A **new** task's assignee is not checked in the database, only in `createTask` through `checkTeam`. Offers, checklists and engine steps make tasks for a deal's owner who may have left; refusing those would break them. A **change** of assignee is checked in the database.
- The owner check applies only to member sessions (role `authenticated`), not to service-role or postgres writes. See the comment at the top of the migration.
- The full e2e suite was not run, only the specs for the changed screens plus the contact, deal and tasks specs. Shared layouts and helpers did not change.

## Concerns for later
1. On the contact timeline, a "Deal owner changed to …" line does not name the deal. A contact with several deals cannot tell which one. A fix: have Timeline prefix the deal name for system lines with an `opportunity_id`, as it does for stage changes.
2. Timeline lines are also written for engine owner changes (round robin) and for rules that retitle tasks (the tradeline task's title and due date). That is true but adds lines; a bulk round robin writes one line per record.
3. `search_contacts` changed signature. The controller should check that the main lane has no migration touching it before cherry-picking. None existed when I checked.
4. CR038 is a new code. The controller should check the main lane has not taken CR038 meanwhile. It had not when I checked.
5. `step-card.tsx` changed in two small places (the import line, and the removed local helper), so a cherry-pick conflict there is possible but small.

## Fix round 1 (review I1, M1, M2)

**Status: DONE**

**Commit on feat/lane2:** `2b2f2d9` fix(crm): no "Task edited" line for a rule's own task change; deal name on owner lines; task edit names (Task 86 fix round 1, EN166). It sits on top of `fae996d`.

### What changed
- **I1:** new migration `20261014005835_task_timeline_direct_edits.sql` (made with `npx supabase migration new`).
  - It re-creates `private.task_timeline` from its newest body (20261014001528). The only change is an early return when `pg_trigger_depth() > 1`, so a change made by another trigger writes no line. Execute stays revoked from public, anon, authenticated and service_role.
  - Direct edits still write their line: a member through the app or the API (trigger depth 1).
  - Proof in pgTAP (`owners.test.sql`, now 31 tests): a document request's status change recounts the reminder task. Its title becomes "Documents still missing: 0 of 1", and no "Task edited" line is written. Before the fix this check failed (`have: 2, want: 0`).
  - The existing member-edit checks still pass ("Task edited: Call back (…)").
- **M1:** `Timeline` (src/components/contact-sections.tsx) puts the deal's name (from `dealNames`, as stage changes do) in front of a `system` line that has an `opportunity_id` and starts with "Deal owner". The stored line does not change. Proof:
  - unit `tests/unit/contacts/owner-lines.test.ts`;
  - the e2e test "sets a deal's owner…" now also checks the contact timeline for "Duct cleaning: Deal owner changed to …".
- **M2:** each open task's edit disclosure is named "Edit <task title>", on the contact page, the deal page and My tasks.
  - `Collapsible` gains an optional `label` (the summary's `aria-label`; the visible word stays "Edit", so it starts the name, WCAG 2.5.3).
  - First try: I put the title into the visible summary text ("Edit <title>"). That broke two existing e2e specs, whose `getByText(title)` then matched two elements. So the name now comes from the aria-label.
  - Unit and e2e tests use the new name (`getByLabel("Edit Order the filter")`).

### Tests seen failing first
- pgTAP: the new reminder case (`have: 2, want: 0`).
- Unit `owner-lines.test.ts`: both tests (no deal-name prefix; no "Edit Call Pat").

### Gate (lane 2)
- `npm run test:db`: 85 files, **4503 tests, all pass**.
- Unit: **182 files, 4635 tests, all pass**, in a run on its own. A unit run at the same time as e2e had 2 timeouts in `proposals/what-if.test.ts`, which this task does not touch, caused by the load.
- `npm run test:int`: **42 files, 407 tests, all pass**.
- typecheck, lint, build: clean.
- `gen:types`: no diff.
- E2E, the same specs as before (`pipelines-tasks`, `clients-contacts`, `crm-flow`, `design`, `csv-import`, `contact-dnd`, `workflows`): **103/103 pass**. An earlier run alongside the unit suite had load timeouts at login and client creation; the clean rerun passed.
- `npm run demo:reset`: done.

### Concerns
None new. `src/components/collapsible.tsx` changed (one optional prop, used only by the task edit disclosures), so the cherry-pick should check it.
