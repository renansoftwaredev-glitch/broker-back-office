1. **Spec Compliance:** ✅

All four templates match the brief exactly: triggers, subjects, goals, nodes, the [A] waits, `content_class: "appointment"` on every send step of `appointment_reminders` and `no_show_rebook`, none on `review_request`, marketing purpose, and Off on install. `digest.send` builds the fixed sentence from `client_daily_digest` only. `client_daily_digest` is service-role only, uses the client's local day and returns no row for a Deleted client. `contact_mark_replied` is a definer with `search_path=''`, checks aal2 and `client_ids_of`, emits one `message.replied` (source user) per press and is audited. "Mark replied" is one click on the contact page and in the run log. Every test the brief names exists. Both controller rulings are applied: every pack moves to v3, and the funding summary carries won dollar amounts only in an internal email to owners and admins.

⚠️ Could not verify:
- The gate counts (suites were not re-run, per the rules).
- That the whole e2e passed.
- A real screen reader's announcement of the new live region.
- That "Mark replied" resumes the reminders' event wait. Verified by reading the matcher code only; no test covers it.
- The staging `seed:packs` step.

The diff was read in three passes (lines 1–700, 700–1400, 1400–2749).

**Focused checks outside the diff (each risk, then the check):**
- **Risk:** `message.replied` and `link.clicked` miss runs whose subject is an appointment or a deal. **Check:** `20261012191004_client_trash_runs.sql:202-204`. The matcher matches on `r.contact_id = v_contact`, the goal on kind, and the stop on `stop_on_reply`. OK.
- **Risk:** the digest RPC is called without `p_client_id`. **Check:** `src/lib/sync/scoped-db.ts:60`. `scopedDb.rpc` injects it. OK.
- **Risk:** a funding guard refuses a digest body that contains money. **Check:** `20261009102656_sensitive_guard.sql:74-82`. The guards cover activities, task titles and custom values, not message bodies. OK.
- **Risk:** what `if_passed: skip` actually does. **Check:** `src/lib/automation/step.ts:517-526`. It skips the step after the wait. This led to Minor 1.
- **Risk:** the contact page's `open` flag misses runs. **Check:** `src/lib/automation/load.ts:572`. The flag is computed from the 20 newest runs only. This led to Minor 4.

2. **Strengths.**
- **The SQL is tight.**
  - It re-creates no existing function.
  - Grants are revoked from public, anon, authenticated and service_role before the narrow grant.
  - A missing contact gets the same 42501 as one out of reach.
  - `client_daily_digest` is security invoker and callable by the service role only.
  - Local midnights come from `(p_day)::timestamp at time zone cl.timezone`, so daylight-saving changes are handled.
- **The pgTAP file (30 tests) checks real edges:** 00:01 and 23:59 at the midnights, imported contacts, lost, open and future-won deals, done tasks, tasks with no due time, Deleted and missing clients, unassigned staff, aal1, another agency's owner, and the same instants read in Los Angeles.
- **`digest.send` reuses Task 21's path cleanly:** `ownersAndAdmins` and `sendToTeam` are extracted, and `internal_notice` behaves as before. A skipped summary shows "Skipped: <reason>" through the existing `ALREADY_IN_CALENDAR` pattern, with reason words added to `REASON_TEXT`.
- **The −2 h wait's `if_passed: skip` deviation is correct.** Because skip drops the step after the wait (step.ts:521), a late chain never sends "see you soon" after the visit. `max_days: 365` keeps far-out bookings alive.
- **The integration tests drive real paths:**
  - a real appointment update and a Google Calendar mock poll for moves;
  - a real `/r/` click for the review goal;
  - the exact sentence and `purpose: internal`, `contact_id: null` for the summary;
  - "Mark replied" through the member's RPC, ending with `REPLIED` and no nudge.
- **The UI is small and consistent:** a hint linked by `aria-describedby`, a status line, `FormError`, an offline message shared with `startManualRun`, and no "Mark replied" on test runs.
- **The pack v3 bump follows EN64.** The e2e fixes are expectation-only.

3. **Issues:**

**Critical:** none.

**Important:** none.

**Minor:**

1. **Bookings made less than about 22 h before the visit lose the 2-hour reminder, and those under 20 h get a "Call to confirm" task after the visit.**
   - **Where:** `packs/shared/workflows.json:102-121` (`n_reply001`, then `n_wait2h01`).
   - **What:**
     - When the −24 h point has already passed, the reminder is skipped (correct), but the run still enters the 20 h `message.replied` wait.
     - That wait times out at booking + 20 h. For a booking 2–22 h out, this is past the −2 h point, so the last reminder is skipped too.
     - For a booking under 20 h out, the on_timeout task "Call {{contact.first_name}} to confirm" is created after the appointment.
     - No customer email goes out after the visit, because the −2 h `if_passed: skip` deviation prevents it.
   - **Why it matters:** same-day and next-day bookings are common for HVAC and plumbing. They get only the confirmation, and staff get a stale task.
   - **Fix:** this comes from the brief's fixed node list, not from the implementer. It needs a controller ruling: either bound the reply wait by the appointment (e.g. let the event wait's timeout re-read the appointment), or add a branch on time-to-start. Record it as a carry if it is deferred.

2. **No-show rebook has no goal for a new booking.**
   - **Where:** `packs/shared/workflows.json:148` (`"goals": []`).
   - **What:** a customer who rebooks after the first email still gets "Choose a new time…" two days later, and staff get "Call to rebook".
   - **Fix:** the brief lists no goals, so this needs a controller ruling on adding `appointment.booked → exit`.

3. **The live region is hidden when empty.**
   - **Where:** `src/components/contact-automations.tsx:45`.
   - **What:** `role="status" className="text-sm empty:hidden"` gives the region `display:none` until text arrives. Some screen readers do not announce a live region that enters the accessibility tree together with its content. The file's existing `aria-live` line (111) uses the same pattern. Other forms keep the region rendered (`contact-forms.tsx:183`, `min-h-5`).
   - **Fix:** use `min-h-5`, or `sr-only` when empty, instead of `empty:hidden`.

4. **"Mark replied" can be hidden for a contact with many runs.**
   - **Where:** `src/lib/automation/load.ts:572` and the new `open` flag (around line 593).
   - **What:** `open` is computed from the 20 newest runs only. A contact whose active run (e.g. a long reminders chain) is older than 20 newer runs gets no "Mark replied" on the contact page. It is still available in the run log.
   - **Fix:** if this edge matters, compute `open` with a separate `head`/count query on `status = 'active'`.

5. **A header comment now sits above the wrong declaration.**
   - **Where:** `src/lib/automation/describe.ts:766-771`.
   - **What:** `DONE_SKIPPED` was inserted between `REASON_TEXT`'s header comment ("Every reason code the engine can write…") and the object, so that comment now reads as if it describes the Set.
   - **Fix:** move `DONE_SKIPPED` above the comment or below `REASON_TEXT`.

6. **The Mark replied e2e test depends on its position in the suite.**
   - **Where:** `tests/e2e/workflows.spec.ts:1775`.
   - **What:** it fires a whole engine tick against the shared e2e database. It is safe only while it stays the last test of the last spec file (the implementer says so). A spec added later or reordered could make it step unrelated due runs or exceed its 35 s budget.
   - **Fix:** no change needed now. Keep the comment, and consider a client-scoped tick helper later.

**Concerns from the implementer's report, judged:**
- **`p_day` = the sending day ("Today"):** the simplest reading of a sentence that names both days. Accepted.
- **`skip_if_empty` defaults to false:** matches the single tick in the builder. Accepted.
- **Mark replied stops every reply-stopping run of the contact:** matches how the matcher treats any reply (contact-scoped). Accepted.
- **A schedule fired after midnight reports the next day:** low risk. Accepted.
- **Funding won amounts in the summary:** covered by the controller ruling; no fix.

4. **Assessment:**

**Task quality:** Approved

**Reasoning:** Everything the brief asks for is built as specified, correctly locked down and tested on real paths, and both controller rulings are applied. The remaining items are brief-level template gaps for the controller to rule on (short-lead reminders, no rebook goal) and small UI and code polish.
