# Task 86 review (lane 2, feat/lane2 ac3ee7c..fae996d)

1. **Spec Compliance:** ✅ (all six scope items are built: contact and deal Owner pickers, the owner on board cards and in the list view, the contacts-list Owner column and filter, task edit on the contact, deal and My tasks pages, and the CR038 database guard. The catalog has no owner-changed event, and none was invented.)
   ⚠️ Not verified by me: I re-ran no suites, and I trust the gate counts in the report. I did not drive the UI by keyboard or with a screen reader; I judged that from the markup. The timeline noise in I1 is read from the code, not reproduced.

2. **Strengths**
- The database guard is placed correctly. `private.owner_guard` (migration :15–40) checks `private.client_ids_of` only for member sessions, using the `role` setting, which a definer function still reads. Unchanged values pass, so an owner who has left does not block an unrelated edit. I grepped every writer of `owner_user_id` and `assignee_user_id`:
  - Engine `assign_owner` (contact_dnd_fixes.sql:385/391) runs only through `engine_effect`. That is revoked from every role and driven by the service-role worker (run.ts:168), so it is not guarded and does not break.
  - Offers, checklists (upsert with ignoreDuplicates, which is an insert), funding templates and SQL definers only *insert* tasks, and task inserts are not guarded.
  - `programs.ts:129` sets the member themself as owner.
  - The edit forms never send `owner_user_id`, so `changes()` drops it.
  - Result: the engine, offer and checklist paths are intact.
- Staff are limited to their own clients by RLS, which the guard does not touch. pgTAP proves that a staff update on an unassigned client's contact changes nothing (owners.test.sql, the "kB" lines).
- `search_contacts` was re-created from its newest and only body (20261008062854). I diffed the two bodies: the only differences are the two new arguments, the two WHERE lines, and the extra `owner_user_id` column. The old signature is dropped, so there is no overload. Grants are restated as before (revoke public/anon, grant authenticated), it stays security invoker with `search_path=''`, and old four-argument callers still resolve.
- No money data: owners are emails only, and no money table or grant is touched.
- The pgTAP tests are meaningful: non-member, other-agency and new-contact owners are refused, as are deal owners and task assignees; the timeline text and actor are checked; a done task writes no line; the filter and "outside a session" cases are covered. The unit tests cover zod checks, the payload shape and the CR038/CR020/not-found wording. The e2e tests cover all three brief flows, including the board card's sr-only "Owner: …".
- WCAG:
  - The pickers are native labelled `<select>`s with a `role="status"` result line.
  - The board card shows the initials `aria-hidden`, with an sr-only "Owner: <email>" (board-card.tsx:49–52).
  - The edit form's field ids carry the task id.
  - The disclosure returns focus to its summary on save.

3. **Issues**

**Critical:** none.

**Important**
- **I1. `task_timeline` writes "Task edited" for rule-driven retitles in the active funding flow.** migration :97–100 fires on any update of title, due date or assignee of an open task. `private.document_link_reminder_sync` (newest body offer_choice.sql:241, update at :272–275) retitles the "Documents still missing: N of M" task. It is fired after document_requests insert, delete and status update (document_link_review_reminder.sql:249, offer_choice.sql:282/285). So every stip added, every client upload through a link, and every review that changes the count writes "Task edited: Documents still missing: 2 of 5 (title)" on the contact's timeline. When the count reaches 0, the same statement also completes the task, which writes "Task edited: … 0 of 5 (title)". Nobody edited anything, so the line is untrue and plain-words-misleading, and it appears in the funding-only demo. The paused tradeline rule (tradeline_report_source_and_removal.sql:62) behaves the same way.
  - **Fix now:** a new migration (`npx supabase migration new`) that re-creates `private.task_timeline` (this task's own function, shared with no other lane) from its body here, returning early when `pg_trigger_depth() > 1`. That skips writes made by another trigger and keeps direct edits from a member or the API.
  - Add one pgTAP case: changing a document request's status writes no "Task edited" line.
  - This also removes a small side risk: a legacy task title holding a sensitive-looking string, copied into `activities.body` (which `reject_sensitive` checks as new text), could fail that trigger-driven update with CR020.

**Minor**
- **M1 (implementer concern 1).** contact-sections.tsx:208: on a contact's timeline, "Deal owner changed to …" does not name the deal, which is ambiguous when the contact has several deals. Fix now and cheaply in Timeline: for a `system` line with an `opportunity_id` whose text starts with "Deal owner", prefix `dealNames.get(id)` the way stage changes do. Do not put the deal name into the stored body, because deal names are not sensitive-guarded.
- **M2.** contact-sections.tsx:87 and tasks/page.tsx:85: every open task's disclosure is named "Edit", so a screen reader's list of controls shows many identical "Edit"s. WCAG 2.4.6 suggests a distinct name. `Collapsible` takes a string, so `title={`Edit ${task.title}`}`, or an sr-only suffix, would do. Can carry.
- **M3.** board-card.tsx:49: the email shows on hover through `title` only. Sighted keyboard users see just the initials. This is acceptable, because the list view and the deal page name the owner. No change needed.

**The implementer's concerns**

| # | Concern | Verdict |
|---|---|---|
| 1 | The deal-owner line does not name the deal | Real. Fix now (M1). |
| 2 | Timeline lines for engine and rule changes | Split. Keep the round-robin owner lines: they are true, attributed, one per record, and GHL logs assignment too. The rule-driven task lines are wrong. Fix now (I1). |
| 3 | `search_contacts` signature | Safe. The main lane head 28bb584 has no migration or code touching `search_contacts`. |
| 4 | CR038 | Safe. Not used anywhere on the main lane. |
| 5 | step-card.tsx conflict | Safe. Neither step-card.tsx nor src/lib/time.ts changed on the main lane since ac3ee7c, so it applies cleanly. |
| 6 | New-task assignee not checked in the database; member sessions only | Accept both. The brief requires the database refusal for owners; offers and checklists insert tasks for a deal owner who may have left; service-role and engine paths check reach themselves (EN001). Carry as is. |

**Cherry-pick onto feat/automation-engine** (main head 28bb584; 8 commits since base ac3ee7c, all Task 25 Stripe plus sdd):
- No CR038, no `search_contacts`, no triggers or functions on contacts, opportunities, tasks or activities, and no `owner_user_id`/`assignee_user_id` writes on the main lane.
- Migration order is fine: main's 20261014000707 comes before lane 2's 20261014001528.
- Only `src/lib/database.types.ts` overlaps. The hunks are separate (main: client_billing ~331, billing/stripe RPCs ~2175/2727; lane 2: search_contacts ~2613), so expect an auto-merge, then run `npm run gen:types` to confirm.
- describe.test.ts was not touched on the main lane; main's new engine error codes are in errors.ts, not CR codes.

4. **Assessment**

**Task quality:** Needs fixes

**Reasoning:** The owner guard, staff isolation, the `search_contacts` re-creation and the UI meet the brief and keep the engine, offer and checklist paths intact. However, `task_timeline` writes untrue "Task edited" lines on every document-reminder recount in the active funding flow (I1), and the deal-owner line should name its deal (M1); both are small fixes.
