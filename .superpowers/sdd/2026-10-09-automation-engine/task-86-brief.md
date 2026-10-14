### Task 86: Owners you can see and change, and tasks you can edit (lane 2; Ruling EN157)

**Renan first:** nothing.

**Why:** `contacts.owner_user_id` and `opportunities.owner_user_id` exist (core_schema.sql:87, :172) and workflows fill them (round robin, Task 68), but no screen shows or changes who owns a contact or a deal. Tasks can be created and completed, but not edited (tasks.ts:16, :26). GHL shows the owner on the contact panel, the deal and the board card, and lets staff edit a task. Source: LEDGER\ghl-gaps.md Top 20 #1 and #12; ghl-study.md (contact record: "Owner", "Followers").

**Scope:**
1. **Owner on the contact page:** an "Owner" picker (members of the client who can reach it; "No owner") near the top of the contact panel; saving writes `owner_user_id`, writes a timeline line "Owner changed to <name>" (or "Owner removed"), and emits the engine's existing owner-changed event if one exists (grep the event catalog; if none exists, do not invent a trigger — say so in the report).
2. **Owner on the deal:** the same picker on the deal page, and the owner's name (or initials with an accessible name) on each board card.
3. **Contact list:** an "Owner" column and an owner filter ("Mine", "No owner", a member) on the contacts list, if the list already has a filter pattern to reuse; otherwise the column only.
4. **Task edit:** edit title, due date and assignee of an open task (the same places tasks show today: contact page and My tasks); a timeline line on change. Priority, description, note edit/pin stay out (Later in ghl-gaps.md).
5. **Who may change:** the same members who may edit the contact or deal today (reuse the existing access check; staff limited to their clients). An owner must be a member who can reach that client; refuse anyone else in the database, not only in TypeScript.
6. **Funding/credit-repair:** owners carry no money data; no change to money access.

**Files:** find them (contact page, deal page, board, contacts list, tasks actions and components). Expected: `src/lib/actions/contacts.ts`, `src/lib/actions/opportunities.ts`, `src/lib/actions/tasks.ts`, the contact and deal pages and board card components, one migration only if the database does not already refuse a non-member owner (via `npx supabase migration new`), pgTAP, unit, e2e.

**Tests:** pgTAP: a non-member cannot be set as owner (contact, deal); staff without access to the client cannot change its owner. Unit: the owner and task-edit actions validate input (zod) and map refusals to plain words. E2E: set and clear a contact owner and see the timeline line; set a deal owner and see it on the board card; edit a task's due date and assignee.

**Usability acceptance:** pickers are labelled, keyboard-usable, and show the member's name; the board card owner has an accessible name; plain words everywhere.
