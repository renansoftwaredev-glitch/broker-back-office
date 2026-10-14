### Task 31b: One run per review, and review follow-ups (Rulings EN183; main lane, after Task 26)

**Renan first:** nothing.

**Why:** Task 31's "Review received" trigger uses the client as its subject, and the engine keeps one live run per (workflow, subject): a second review while a run is active, paused or failed is dropped (after_end) or collapsed (queue). Reviews must each get their own run (Task 31 review I1; re-review notes).

**Depends on:** Task 31 being on feat/automation-engine (lane-2 rebase; its migrations re-stamped). Start from the main lane head that includes Task 31's commits; if they are not there yet, stop and report BLOCKED.

**Scope:**
1. **Subject type `review`:** add `review` to the engine's subject types (the `enrollments.subject_type` check, `SUBJECT_TYPES`, the matcher's subject handling, history/describe, run log links to the Reviews page, the delete-client and purge paths: a purged review ends or orphans its runs cleanly). Re-create every engine function involved from its NEWEST body, grants restated, no overloads (grep the newest definition of each). "Review received" emits subject `review` (subject id = reviews.id). A run for a review whose row was purged after 30 days must still complete or end with a plain reason (no crash).
2. **Goal match:** the review-request goal (Task 23) still matches by contact as Task 31 built it.
3. **Follow-ups:**
   - M1: a Google disconnect deletes that client's `review_locations` (reviews cascade); the daily purge nulls `average_rating`/`total_reviews` where `polled_at < now() - 30 days`.
   - A kept Google reply that fails to save ends the step `done`/`ALREADY_REPLIED` (logged), not `unknown`.
   - Help text on the trigger updated: each review gets its own run.
   - One location's DbError in a poll stores `note_code DB_<code>`, moves its `next_poll_at` on, and continues with the next location.
4. **Migration order:** stamp after the newest migration on the branch.

**Tests:** pgTAP (subject check, matcher starts two runs for two reviews in one poll, purge/disconnect cleanup); integration (two reviews in one poll → two runs, both post replies; a failed run for one review does not block the next; a purged review's run ends cleanly; location DbError does not starve others); unit (describe/run log wording).

**Usability acceptance:** the run log names the review ("Review from <date>, <n> of 5"), never the reviewer's name after 30 days.
