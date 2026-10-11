# Task 73 carries (binding, on top of task-73-brief.md)

Read `task-1-report.md`, `task-3-report.md`, `task-6-report.md`, `task-9-report.md`, `task-14-report.md`, `task-17-report.md` (EN51) with fix rounds.

1. **Ruling EN69 (m8, GHL parity):** a contact CREATED with tags (by hand, a form, a webhook lead, the API-like actions) emits one `tag_added` event per tag, as GoHighLevel users expect a "Tag added" workflow to fire for a new contact that arrives tagged; bulk imports (`engine.bulk`, EN35) still emit nothing. Change the event capture (re-create from its NEWEST body, new migration) and test: create-with-tag fires; import-with-tag does not; a workflow listening to both "Contact created" and "Tag added" for the same new contact follows the re-entry rules (one live run in after_end; say what queue mode does).
2. **Conditions agree with segments:** the condition evaluator uses the same operator rules as `segmentFilterSchema` and ruling 26 (an empty string is missing); the agreement test compares against `contacts_in_segment` (newest body, E1's one-contact form). Money compares in cents; dates in the client's zone.
3. **"Workflow trigger is / is not":** keyed on the trigger id stored on the run (`enrollments.trigger_id`); for runs started by EN51's shared event (contact.created matching a created lead), say which trigger id is recorded and test the branch.
4. **Status-only clients (EN10):** a condition may read invoice status but never copies invoice amounts or pay links into run vars or step detail for funding/credit-repair clients.
5. **Test runs:** `simulateRun` evaluates the same conditions with the same facts (no divergence between test and live); the 600-step cap still holds.
6. **Builder:** the condition editor is keyboard-usable, labelled, plain words ("deal", not "opportunity"); AND/OR groups readable; the fixed "none" branch always present.
7. Rules: dispatch-common.md; migrations only via `npx supabase migration new <name>`; definers `search_path=''`; grants restated; EN13. After any test that runs the matcher, `npm run demo:reset`.
