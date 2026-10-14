# Task 32 re-review 1 (fix round 1, 9320027..ca3954e; ruling EN199)

### Finding Verdicts

- **I1 (a stale page decides a later visit): ADDRESSED.**
  - `supabase/migrations/20261014130224_approvals_since.sql:11-13` drops `enrollment_approve(bigint, text, boolean, jsonb)` and creates the 5-parameter one with `p_since timestamptz`.
  - `:31` raises AP001 when `(r.wait ->> 'since')::timestamptz is distinct from p_since`.
  - `since` travels as the raw ISO string from `approvals_waiting` through the page (`page.tsx`, `since: a.since`), `Approval.since`, the card's `input`, and `decideApproval`, which checks it with zod `z.iso.datetime({ offset: true })` and passes `p_since`.
  - The card now sends every draft it shows (`approval-card.tsx`, `edits = Object.fromEntries(approval.drafts.map(...))`), so the approved text is the text on screen.
  - Tests: pgTAP "a decision for an earlier visit is refused" (AP001) and integration "a page left open from an earlier wait decides nothing" (AP001, no `vars.approved`).
  - The signature change against the brief is recorded in the report as an EN199 deviation.
- **M2 (escalation task unassigned): ADDRESSED.**
  - `step.ts` timeout path: `engine_client_owner` names the agency's earliest owner (`approvals_since.sql:116-126`; none for a client in Deleted), and the task gets `assignee_user_id: owner` when there is one.
  - Every owner and admin (`engine_owners_and_admins`) gets `notification_add` with key `approval-timeout:<run>:<visit>:<user>` and a `/clients/<id>/workflows/<wf>/runs?run=<id>` link.
  - The link passes notification_add's own-client prefix check, and `private.notification_keys` dedupes a repeat after a lost lease.
  - Integration checks the task's assignee and exactly one alert.
- **M5 (named approver who left, untested): ADDRESSED.** pgTAP "a named approver who left the client cannot" (42501, after the assignment is deleted).
- **M6 (`null as unknown as number` cast): ADDRESSED.**
  - `approvals_waiting(p_client_id bigint default null)` (`approvals_since.sql:91-113`); the types now read `p_client_id?: number`.
  - `layout.tsx:37` calls it with `{}`.
- **M7 ("open Approvals" link for people who cannot decide): ADDRESSED.**
  - `load.ts:611-616` reads `approvals_waiting(clientId)` only when a run waits for an approval, and links only the runs in that set.
  - e2e: staff see no link; the owner sees it with the right href.
- **Carried, not judged here:** M1 and M4 (Task 92), M3 (Task 33).

### New Breakage in the Fix Diff

None found.
- `enrollment_approve`:
  - The body matches the 20261014121639 one line for line, except the `since` condition and `v_edited`, which counts edits whose text differs from the run's draft.
  - History and audit hold the count only, no text.
  - Grants are restated for the new signature (`:85-86`; revoked from public and anon, granted to authenticated).
  - The old 4-parameter function is dropped, so there is no overload. No caller of the old signature is left in `src/` or `tests/` (grep).
- `approvals_waiting`:
  - Dropped and re-created from its newest body; the only change is `default null`.
  - Grants restated (`:112-113`).
  - Callers checked: page, layout and load.ts.
- `engine_client_owner`:
  - Definer, `search_path=''`, and service role only (`:128-129` revokes it from public, anon and authenticated, then grants it to service_role).
  - Called through scopedDb, which injects `p_client_id`.
  - It filters out a client in Deleted.
- Timeout path ordering: the alerts and the owner lookup run before `apply`. A STALE retry repeats them safely, because the alert keys and the task's engine_key are per run and visit (and per user for alerts).
- send_gate, call_record and engine_match_events are untouched. The migration is new; 20261014121639 is unedited.
- Commits 7516167 and 717836b in the range are the controller's `.superpowers` chore commits ("drop before merge"). ca3954e itself stages no `.superpowers` path.

### Out-of-Scope Observations

- **For Task 33.** The card now always sends every shown draft, so each draft must pass the edit rules even when unchanged: 1 to 1,600 characters, no control character except line feed (zod in `decideApproval`, AP004 in SQL). An `ai_draft` longer than 1,600 characters, or one with a tab or CR, cannot be approved as written, only after editing. A tab shows as a form-level AP004 message, not a field error. Task 33 should cap and clean what `ai_draft` writes to this rule.
- **Minor.** Trimming in zod means a draft with leading or trailing spaces counts as "edited" and is approved trimmed. This is harmless and needs no action.

### Verdict

**Approved.** I1, M2, M5, M6 and M7 are addressed, with evidence and tests, and the fix diff shows no new breakage. The full integration suite does not need a re-run: the changes are limited to the two approval functions, a new service-role helper, the approval timeout path in `step.ts` and the contact-runs read in `load.ts`. All of these are covered by the approvals pgTAP, integration and e2e files the report lists as passing. I did not re-run any suite; the pass counts are the report's.
