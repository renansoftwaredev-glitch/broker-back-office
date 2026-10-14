# Task 31b report: one run per review, and the review follow-ups (EN183)

**Status:** DONE_WITH_CONCERNS

**Commits (feat/automation-engine, on top of 625b44a):**
- 1884acf feat(db): a review is a run's subject, so each review gets its own run; a Google disconnect removes the locations; the purge clears stale ratings (Task 31b, EN183)
- dcfae2a feat(engine): each review gets its own run; the run log names the review, never the reviewer; a purged review's reply step ends skipped; one location's database failure no longer stops the others (Task 31b, EN183)

## What was built

**Migration `20261014041844_review_subject.sql`** (stamped after the branch's newest, 20261014034156). Each function was re-created from its newest body, found by grepping every migration. Grants are restated and there are no overloads.
- **Subject check:** `enrollments_subject_type_check` was dropped and added again with `review`.
- **`workflow_publish`:** from 20261011185029_workflow_trash_guards.sql. Its subject list gains `review`.
- **`engine_match_events`:** from 20261012191004_client_trash_runs.sql. Only one line changed: `v_table` maps `review` → `reviews`. A review subject must therefore be a review of the event's client, as a deal, invoice or appointment must. Everything else is unchanged:
  - The resume step still matches the review goal (Task 23) by contact.
  - The goal still ends its runs by contact as Task 31 built it. The integration goal test passes unchanged.
- **`reviews_record`:** from 20261014031601_reviews_fixes.sql. "Review received" now emits `subject_type 'review'`, `subject_id = reviews.id`. `vars.review_id` is kept.
- **`private.reviews_purge`:** from 20261014031600_reviews.sql. It also nulls `average_rating`/`total_reviews` where `polled_at < now() - 30 days` (M1). It stays revoked from every API role.
- **New `private.google_disconnected()` trigger (M1):** an after-delete trigger on `connections` for `provider = 'google'`. It deletes the client's `review_locations`, and the reviews cascade with them.
  - This is the same pattern as Twilio's `twilio_disconnected`. It covers `connection_disconnect` without re-creating that function.
  - `review_settings` (the owner's consent switch) is kept.

**TypeScript**
- **`registry.ts`:** `SUBJECT_TYPES` gains `"review"`.
- **`google/spec.ts`:**
  - `review.received` now has `subjects: ["review"]`.
  - New help text: "Each new review starts its own run, so reviews that come in together each get one."
  - `locationNote` reads `DB_<code>` as "The last check's reviews could not be saved. It tries again within 30 minutes."
- **`workflow-builder.tsx`:** the subject choice "Reviews".
- **`publish-check.ts`:**
  - SUBJECT_WORDS gains "a review".
  - A message step or a contact-only step in a review workflow is refused like one for the whole business: "…this workflow runs for reviews, which have no contact." This keeps the publish rule Task 31's client subject had.
- **`split.ts`:** splitNoun "review". A split is allowed, because a review is a record.
- **`executors.ts` `gbpReply`:**
  - The review id comes from the run's subject (`vars.review_id` for a run that started before this change).
  - A review purged since the run started ends the step `done`/`REVIEW_GONE` (skipped, nothing posted). A run with no review is still `NO_REVIEW`.
  - A kept Google reply that fails to save (DbError) is logged by code and ids only. The step ends `done`/`ALREADY_REPLIED`, not `unknown`.
- **`gbp.ts` `pollReviews`:** one location's DbError is now that location's note (`DB_<code>` through the existing `codeOf`). Its `next_poll_at` moves 30 minutes on and the poll continues with the next location. A failure to save the note still throws, and connection codes still go up.
- **`describe.ts`:**
  - `REVIEW_GONE` is added to DONE_SKIPPED with the words "the review is no longer kept (reviews are kept 30 days), so nothing was posted".
  - New `reviewSubject(review, zone)`: "Review from Oct 13, 2026, 5 of 5", or "A review no longer kept (reviews are kept 30 days)". It is never given the reviewer's name.
- **`load.ts` (run log):**
  - Runs and step results read `subject_type`/`subject_id`. The reviews they name are read as `id, reviewed_at, rating` only.
  - A review run's "Contact" cell and timeline title use `reviewSubject`.
  - The timeline gets `reviewLink` (`/clients/<id>/reviews`) while the review is kept.
- **Run log page:** "See the review on the Reviews page" link in the timeline.

## Tests

### New or changed tests
- **pgTAP `review_subject.test.sql` (16 tests, new):**
  - A workflow for reviews publishes and switches on. An unknown subject is still WF002 / 23514.
  - Two reviews in one `reviews_record` call emit two review-subject events, and the matcher starts two runs, each with its own review and no contact. Nothing is REENTRY_LIVE.
  - A failed run for review 1 does not stop review 3's run.
  - An event naming a review that is not the client's starts nothing.
  - The purge nulls a stale snapshot and keeps a fresh one. A purged review's run is left as it was.
  - A resend disconnect keeps the locations. A Google disconnect removes that client's locations and reviews only.
- **pgTAP `reviews.test.sql`:** the event assertion now expects subject `review` with the review's id.
- **Integration `connectors-gbp.test.ts`:**
  - `flow()` defaults to subject `review`.
  - The old "one run, second refused" test is replaced by five tests:
    - Two reviews in one poll → two completed runs, both replies posted, no blocked line.
    - A failed run for one review does not hold the next.
    - A purged review's run ends `completed` with the step `done`/`REVIEW_GONE`, nothing posted.
    - A Google reply that fails to save → `done`/`ALREADY_REPLIED`, with a log line of codes and ids only.
    - One location's DbError → `DB_P0001` note, `next_poll_at` moved, the other location polled, the connection untouched.
  - DB failures are injected with a temporary trigger, as in connectors-stripe-connect.
- **Unit:**
  - describe: `reviewSubject` wording and the REVIEW_GONE skip; every code has its words.
  - load: the run log names a review run and a purged one, plus the timeline link.
  - publish-check: a review workflow's message step is refused.
  - gbp: the DB_ location note.
  - registry: the subject and help text.

### Tests seen failing first
- **pgTAP:** review_subject failed at the first publish (WF002). reviews.test #5 got `client`.
- **Integration:** 7 of 13 failed before the TypeScript change.
- **Unit:** the describe tests failed (no `reviewSubject`, no REVIEW_GONE words).
- **Mutants**, each caught and then reverted:
  - Re-throwing a location DbError: the location test failed.
  - Removing the REVIEW_GONE return: the purge test failed.
  - Re-throwing the keepGoogleReply failure: the kept-reply test failed.
  - Run log using the contact name: the load test failed.
- **Not red first:** the publish-check and locationNote assertions were written after their code edits, so they passed at once. The registry test was updated after the spec change.

### Gate (each run once in this worktree)
- `npm run test:db`: PASS, 90 files, 4652 tests
- Unit (`npx vitest run`): 186 files, 4695 passed
- `npm run test:int`: 45 files, 448 passed
- typecheck: clean; lint: clean; `npm run build`: success
- `npm run gen:types`: no diff
- e2e reviews + connections + design: 53 passed; workflows: 39 passed
- `npm run demo:reset`: done

## Untested
- Real Google (mock only, as ruled).
- A "Review received" workflow published before this change with subject `client`. None exists outside local and lane-2 stacks: no template, pack or demo uses the trigger.
  - Such a workflow keeps running per client until it is edited. The builder's `fitSubject` then switches it to Reviews, and publish-check flags SUBJECT_MISMATCH on republish.
- No e2e covers the run log's review label or link. They are covered by unit tests only.

## Concerns
1. **Runs of a purged review are orphaned, not ended.** The purge does not touch runs. Only `gbp.reply` reads the review, and it skips with REVIEW_GONE; waits and other steps go on. The run log says "A review no longer kept". If a later step type reads the review (Task 33's AI draft), it needs the same skip.
2. **A review run can carry a contact.** The matcher gives non-client subjects the event's contact. `reviews_record` sets one only when the reviewer's name fits exactly one contact of a live run waiting for a review. A review run then has a contact_id, but sends are still refused at publish for review workflows. The run log names the review, not the contact.
3. **Formatting:** prettier reports style issues on many files repo-wide, untouched ones included (for example step.ts). It is not part of the gate, and I did not reformat.
4. **Re-review 1's help-text minor is now moot:** each review gets its own run, so no review waits behind another.
