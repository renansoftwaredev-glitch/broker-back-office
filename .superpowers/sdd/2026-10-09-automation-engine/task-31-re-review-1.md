# Task 31 re-review 1 (lane 2, fix 5a1cd1a..97b43b8; EN183)

I read the fix diff, the "## Fix round 1" report section, and the code around it in lane 2. No suites were re-run and no focused test was needed. The gate numbers are the report's and are not verified.

### Finding Verdicts

- **I1 interim: ADDRESSED.** All four parts are in.
  - **REVIEW_CONSENT now skips.** It returns `{ status: "done", code: "REVIEW_CONSENT" }` (executors.ts:243) instead of throwing. It is added to `DONE_SKIPPED` (describe.ts:10) with the reason "…so nothing was posted" (describe.ts:234). This matches the existing `ALREADY_REPLIED` / `ALREADY_IN_CALENDAR` done-with-code pattern, so the run completes and no longer holds the workflow.
  - **The EN171 test now uses the same workflow.** It shows: switch off → run `completed`, step `done`/`REVIEW_CONSENT`; switch on → the same workflow's next run posts (connectors-gbp.test.ts EN171 test). The old work-around of a second workflow is gone.
  - **There is a two-reviews test, with the default `after_end`** (`flow()` default changed at test:85). It shows 2 events, 1 active run carrying the newest review's id, and exactly one `blocked`/`REENTRY_LIVE` line.
  - **Help text:** `TriggerSpec.help` (registry.ts:154-155) is set on `review.received` (spec.ts:131-132) and shown under the trigger in the builder (workflow-builder.tsx:384).
  - **The report line is corrected.**

- **I2: ADDRESSED.**
  - `reviews_record` builds the title as "Who left this review? The reviewer's name matches N customers" (20261014024745_reviews_fixes.sql:446). The same text goes to the task and the alerts (:451-456).
  - pgTAP checks the new title, and that no alert holds the name. Integration checks the task and one alert each for the owner and an admin.

- **M3: ADDRESSED.**
  - `gbpError` returns waiting for a 429 only when the status is RESOURCE_EXHAUSTED and an ErrorInfo has `metadata.quota_limit_value === "0"` (gbp.ts:263).
  - Any other 429 falls through to `GBP_HTTP_429`. `classify` makes that `rate_limit` (errors.ts:81), so a step takes the ladder.
  - Words exist for a location note (spec.ts:144), the owner's reply (reviews.ts:32) and the run log (describe.ts:243).
  - Integration covers a 429 with quota 300 → `GBP_HTTP_429`.
  - The report rightly carries a residual: if Google's pre-approval 429 has no `quota_limit_value`, it will read as "slow down".

- **M4: ADDRESSED.**
  - `googlePoll` logs a reviews-part `DbError` by code and ids only, and returns Calendar's new cursor (polls.ts:46-49).
  - Any other reviews failure still goes up. `pollReviews` only lets a `DbError` or a CONNECTION_CODES failure escape (gbp.ts:251), so a token or permission failure still reaches run.ts's `auth` path and `SCOPE_FAILURES`.
  - The unit test covers all three branches.

- **M5: ADDRESSED.**
  - **Read before the PUT.** `postReply` reads the review once first (gbp.ts:314-322). A failure of that read is re-thrown with `reached=false`, which is correct because nothing was sent. `classify` then treats it as `transient`, or `rate_limit`/`permanent` by its code.
  - **An existing reply is kept.** If a reply is already on Google, the result is `{ posted: false, existing }` and nothing is sent. `keepGoogleReply` stores it through scopedDb (gbp.ts:347-350). `replyToReview` refuses in words (reviews.ts:86-93), and the executor ends `done`/`ALREADY_REPLIED` (executors.ts:265-268).
  - **No double post.**
    - Google's PUT replaces the one reply.
    - The settling read accepts only the same words.
    - A different reply found while settling gives `GBP_REPLY_UNKNOWN` and is never overwritten (gbp.ts:340).
    - No reply found gives at most one more PUT.
  - Integration covers both the refusal path (no PUT, the reply stored as APPROVED) and the second-PUT path.

- **M6: ADDRESSED.**
  - The second-PUT path is tested (r3: the settling read shows no reply, the same PUT goes once more, and Google holds one reply).
  - The two-match admin alert is now in integration.
  - `full_read_at` is set only when `ended` (gbp.ts:271, 280, 290), with a 501-review test showing a cut-short read stays due.

- **M7: ADDRESSED.**
  - `get diagnostics v_added = row_count` (fixes.sql:441-442).
  - pgTAP: a re-stored review whose event already exists returns 0.

- **Carried, as ruled (not judged here):** I1's real fix and M1 go to Task 31b. M2 now covers both lane-2 migrations, 020005 and 024745; re-stamp them in that order after 20261014020655.

### New Breakage in the Fix Diff

- **`reviews_record` re-creation: correct.**
  - It is `create or replace` with the identical signature `(bigint, text, jsonb, timestamptz) returns integer`, so there is no overload.
  - The body is the only body (20261014020005), changed only in the title and the row-count lines.
  - It keeps `security definer`, `search_path=''`, and the revoke and grant (fixes.sql:462-463).
  - 20261014020005 was not edited. The main lane has no function of that name.
- **Skipped-step semantics: consistent with the engine.**
  - A `done` result with a code is the existing skip shape, and `describe` reads it as "Skipped: …".
  - The consent check runs before the review is read, so nothing is posted and `step.sent` stays unset.
  - Later steps in the workflow now run after a consent skip (for example a "we replied" notice). That is the ruled interim behaviour, and the run log says "nothing was posted".
- **Pre-read and double-posting: no new path to two replies.**
  - The first PUT is reached only after a successful read that showed no reply. The PUTs are still capped at 2.
  - Residual race, acceptable: Google gets a reply between our read and our PUT. Google's PUT would then replace it. That window is now seconds instead of up to 30 minutes.
- **M4 still surfaces connection-level failures.** Only `DbError` is swallowed. ProviderErrors from CONNECTION_CODES (GOOGLE_*, GBP_SCOPE_MISSING, GBP_HTTP_401) and Calendar's own failures are still thrown (polls.ts:46-49), and the unit tests show it.
- **Trigger-menu wording: correct.**
  - `" (add a webhook first)"` was hard-coded for every unconnected connector. It is now `CONNECTOR_SUFFIX[t.connector]` (workflow-builder.tsx:379), so Google triggers read "(connect Google first)".
  - `CONNECTOR_SUFFIX` is exported unchanged from step-card.tsx:106.
  - The main lane's `ConnectorKey` and `CONNECTOR_SUFFIX` are the same shape (webhooks, google), so the change merges cleanly and typechecks there.
- **Minor, new: a kept Google reply that fails to save is recorded as "unknown".** In the executor, a `keepGoogleReply` DbError (executors.ts:267) is a non-ProviderError. For `at_most_once`, `classify` returns `unknown` (errors.ts:77), although nothing was posted.
  - Effect: a misleading step outcome only. Nothing is re-sent.
  - Fix (optional): catch it there and return `done`/`ALREADY_REPLIED` after logging, as `replyToReview` already does (reviews.ts:87-91).
- **Minor, new: the help text is narrower than the behaviour.**
  - What it misses:
    - A `paused` or `failed` run blocks a review too, not only one "still running".
    - With re-entry `queue`, one later review is kept (the latest) instead of none.
  - Fix (optional), e.g.: "…while this workflow has a run for an earlier review (running, paused or failed) does not start it; with 'queue', only the latest one waits."

### Out-of-Scope Observations

- **One location's database failure can still stall the others (pre-existing; my first review missed it).**
  - **Why:** a `DbError` in `pollLocation` (gbp.ts:251) leaves the rest of that tick's locations unpolled, and does not move the failing location's `next_poll_at`.
  - **Effect:** it stays first in `order by next_poll_at` (gbp.ts:242), so a lasting DB error for one location starves the others every poll. Since M4 that is visible only in logs, where before the connection card showed it.
  - **Risk is low:** `mapReview` normalises every value to the table's checks.
  - **Suggestion for Task 31b:** on a location's `DbError`, store `note_code DB_<code>`, move `next_poll_at` on, and continue to the next location.
- **Expected text conflicts when cherry-picking onto feat** (no logic clash): describe.ts (`DONE_SKIPPED` / `REASON_TEXT`), errors.ts, executors.ts and registry.ts against the main lane's Task 25/26 edits. Regenerate `database.types.ts` after the merge.

### Verdict

**Task quality:** Approved

**Reasoning:** Every item ruled in by EN183 (I1 interim, I2, M3–M7) is addressed with code and tests that check the behaviour. The `reviews_record` re-creation is from its only body with the same signature and grants restated, and the fix adds no double-post or failure-hiding path for connection-level failures. The two new minors (an "unknown" outcome when a kept Google reply fails to save, and help text that is too narrow) can be fixed when convenient or carried to Task 31b with I1's real fix.
