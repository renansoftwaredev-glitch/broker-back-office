# Task 31b review: one run per review, and the review follow-ups (EN183; 625b44a..dcfae2a)

1. **Spec Compliance:** ✅
   ⚠️ Could not verify:
   - The gate numbers, the e2e runs and the four mutants. These come from the report; no suites were re-run and no focused test was needed.
   - Whether a lane-2 or local stack holds a "Review received" workflow published with the business subject. Staging cannot hold one: R1, which carries Tasks 26, 31 and 86, has not been released (progress.md, EN177).
   - The prettier claim. Prettier is not part of the gate.

2. **Strengths.**
   - **Every re-created function was copied from its newest body.** I extracted each body and diffed it against its previous newest definition:
     - `engine_match_events` (newest before this: 20261012191004): one line changed (`v_table` adds `'review' → 'reviews'`), plus its comment.
     - `workflow_publish` (20261011185029): one line (`review` added to the subject list).
     - `reviews_record` (20261014031601): one line (`'review', v_id` replaces `'client', p_client_id`). `v_id` is the upserted `reviews.id`.
     - `private.reviews_purge` (20261014031600): the snapshot `update` was added.
     - For all four, the signatures are the same, so there are no overloads. The revokes and grants match the previous ones exactly. `reviews_purge` is still revoked from every API role.
   - **The `review` subject works end to end.**
     - The check constraint was dropped and added again with `review`. `SUBJECT_TYPES`, the builder's words, publish-check's words and `splitNoun` all include it.
     - The matcher only starts a review run when `e.subject_type = 'review'` and the review row is the event's client's (`v_subject_ok` through `public.reviews`). pgTAP shows an event naming another client's review starts nothing.
     - The one-live-run index `(workflow_id, subject_type, subject_id)` now keys on the review. So two reviews in one poll give two runs, and a failed run holds only its own review. This is shown in both pgTAP and integration, with `after_end` and no `REENTRY_LIVE` line.
   - **Task 23's goal still matches by contact.** The resume step matches `r.contact_id = v_contact`, and the event's contact is still set by `reviews_record` exactly as Task 31 built it.
   - **Run log naming.**
     - `load.ts` reads `reviews` as `id, reviewed_at, rating` only, scoped to the client.
     - `reviewSubject` names a review run "Review from Oct 13, 2026, 4 of 5" in the client's zone, or "A review no longer kept (reviews are kept 30 days)". The reviewer's name is never used, in the runs table, in the step results or in the timeline title.
     - The link "See the review on the Reviews page" is descriptive and shows only while the review is kept.
   - **A purged review's step is skipped, not failed.** `gbpReply` takes the id from the run's subject. A missing review on a review run gives `done`/`REVIEW_GONE`, with words in `DONE_SKIPPED`/`REASON_TEXT`. Integration shows the run completing with nothing posted. I grepped placeholders, conditions and step.ts: nothing else reads a review, so no other step can crash on a purged one.
   - **M1, a Google disconnect.**
     - `private.google_disconnected` is an after-delete trigger on `connections` for `provider = 'google'`, the same pattern as `twilio_disconnected`. It is a definer revoked from every role, with `search_path=''`.
     - The only paths that delete a `connections` row are `connection_disconnect` and the Twilio variant. So a reconnect never wipes the locations.
     - pgTAP shows that a resend disconnect keeps the locations, and a Google disconnect removes only that client's locations and reviews.
   - **M1, the purge.** It nulls the snapshot only where `polled_at < now() - 30 days`. `polled_at` is set only by a successful check, so a location Google keeps refusing loses its stale numbers. pgTAP tests both the fresh and the stale case.
   - **ALREADY_REPLIED.** A `keepGoogleReply` DbError is caught, logged by code and ids only, and the step ends `done`/`ALREADY_REPLIED`. A non-DbError still goes up. Integration covers it with an injected refusal.
   - **One location's DbError is bounded.**
     - The location is noted `DB_<code>`, its `next_poll_at` moves 30 minutes on, and its cursor is not advanced, so no review is lost. The poll then goes on to the next location.
     - If saving the note also fails, the error still goes up, and connection codes still go up.
     - Integration orders the failing location first and shows that the second one is polled.
   - **Publish refusal.** A message step, and any step on the needsContact list, is refused in a review workflow with plain words (SEND_NEEDS_CONTACT / STEP_NEEDS_CONTACT). The unit test also shows a client-subject "Review received" draft now gets SUBJECT_MISMATCH.
   - **Delete and restore.** `client_delete`/`client_restore` handle runs without regard to subject type (they pause the active runs, and Restore leaves them paused), so review runs are covered. A run paused across a purge and then retried skips with REVIEW_GONE.
   - **Lane 2.** Task 89's migrations re-create none of these functions, so nothing can lose a newest body when the lanes merge.

3. **Issues**

**Critical:** none.

**Important:** none.

**Minor**

- **M1. The report's line on workflows published before this change is wrong (concern 3).**
  - **The report says:** such a workflow "keeps running per client until it is edited". It does not.
  - **What happens:**
    - `review.received` now has `subjects: ["review"]`, so a version with `settings.subject = "client"` fails SUBJECT_MISMATCH.
    - SUBJECT_MISMATCH is in `RUN_CHECKS` (publish-check.ts:20).
    - `readVersion` therefore returns null (run.ts:71), and every run of that version fails `INVALID_DEFINITION` at its next step (run.ts:118-121). That covers runs already active and new ones.
    - With `after_end`, that failed run then holds the workflow for the client (the I1 shape), so later reviews log REENTRY_LIVE until someone republishes.
  - **Effect:** it fails closed, and nothing is posted. No template, pack or demo uses the trigger, and staging has not had Task 31.
  - **Fix:**
    - Correct the report line.
    - Add one release-note line for local and lane-2 stacks only: republish any "Review received" workflow made before Task 31b (the builder's `fitSubject` switches it to Reviews).
    - No migration is needed.

- **M2. A review run can carry a contact (concern 2).**
  - **What:** the matcher sets `contact_id = v_contact` for every subject except `client` (review_subject.sql, the `insert into public.enrollments … case when v_subject <> 'client'` line). `reviews_record` gives the event a contact when the reviewer's name fits exactly one contact in a live review-request run, so that review's run carries the contact.
  - **Effects, small but inconsistent with "reviews, which have no contact":**
    - The timeline shows "Mark replied" for it (load.ts `replyContact`).
    - Contact steps that are not on publish-check's needsContact list (tags, fields) work on that contact in one run but fail NO_CONTACT in another.
    - Deleting the contact deletes the review's run with it. `enrollments (client_id, contact_id)` is `on delete cascade` (20261011050731_engine_tables.sql:101).
  - **Fix:** `case when v_subject not in ('client', 'review') then v_contact end`. The goal is unaffected, because it resumes by the event's contact, not the new run's.
  - **Carry:** to the next task that re-creates `engine_match_events`, named in progress.md. Re-creating the 260-line function again for this alone is not worth a round, and no send is possible (publish refuses it).

- **M3. A DbError with no code is noted as Google not answering.**
  - **Why:** `codeOf` gives `DB_unknown` (gbp.ts:63). That fails `/^[A-Z0-9_]{1,64}$/` (gbp.ts:565), so it becomes `UNEXPECTED`, and `locationNote` reads it as "Google did not answer the last check".
  - **Fix:** `DB_${error.code ?? "UNKNOWN"}`. Fix it with M4, or carry it.

- **M4. The run log calls a review "Contact".**
  - **Where:** the runs table and the step results header "Contact" (run-log.tsx:140, runs/page.tsx:187).
  - **What:** for a review workflow the cell reads "Review from Oct 13, 2026, 5 of 5", and "Find a contact's runs" offers a search that finds none of its runs.
  - **Fix (plain words):** when the workflow runs for reviews, label the column "Review" and hide or reword the contact search.
  - **Carry:** to the next run-log task, or Task 33.

- **M5. Test gaps (from the report, accepted).**
  - No e2e covers the review label or the link. Unit tests cover both.
  - The publish-check and `locationNote` assertions were not red first. They are small and read directly against the code.

**Judging the implementer's concerns**

| Concern | Judgement |
|---|---|
| 1. A purged review's runs are orphaned, not ended | **Accept, carry to Task 33.** EN183 allows "ends or orphans its runs cleanly". Only `gbp.reply` reads a review, and it skips with REVIEW_GONE. The run log says the review is no longer kept. Waits are bounded by `max_days`, so such runs complete. Task 33's AI draft step (and any later step that reads a review) must return the same REVIEW_GONE skip on a review run. Name this in Task 33's carries. Ending runs from the purge would mean a trigger or a re-created engine path for no user-visible gain. |
| 2. A review run can carry a contact | Minor M2. Carry to the next `engine_match_events` re-creation. |
| 3. Workflows published before the change (report "Untested") | Minor M1. The report's description is wrong (they fail closed, they do not keep running per client). Fix the report line and add a local/lane-2 release-note line. Nothing is needed for staging. |
| Prettier issues repo-wide | Accept. Not in the gate; typecheck, lint and build are reported clean. |
| Re-review 1's help-text minor is moot | Agree. The new help text "Each new review starts its own run, so reviews that come in together each get one." is accurate and plain. |

4. **Assessment**

**Task quality:** Approved

**Reasoning:** The `review` subject is built end to end. Every engine function was re-created from its newest body with a one-line change and the same grants, and two reviews, a failed run, a purged review, a disconnect and a location DbError each behave as EN183 requires, with tests that check the behaviour. The remaining items are minor: a wrong report line about pre-change workflows (they fail closed), a contact sometimes carried on review runs, a DB-code note edge, and the "Contact" column label. Each can be fixed when convenient or carried as named.
