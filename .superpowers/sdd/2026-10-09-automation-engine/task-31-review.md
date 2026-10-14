# Task 31 review: Google Business Profile reviews (lane 2, 2b2f2d9..5a1cd1a)

1. **Spec Compliance:** ✅ for the brief as changed by EN171–EN173, with one problem in the brief itself (I1).
   ⚠️ Could not verify:
   - The gate numbers in the report. No suites were re-run.
   - The e2e specs (not run).
   - The three mutant runs (taken from the report).
   - Google's real zero-quota error body (verify row 41 is an inference; no sandbox).

2. **Strengths.**
   - **EN171 is built exactly as ruled.**
     - `review_auto_reply_set` (migration:103-128) checks access, then role owner (CR007), then aal2. It audits each change with the owner as actor.
     - "Turned on/off by you/the owner on <date>" shows under the switch (reviews/page.tsx:169-171).
     - `gbp.reply` throws REVIEW_CONSENT while the switch is off (executors.ts:242).
     - `replyToReview` needs no switch.
   - **EN172 is mostly built as ruled.**
     - A daily cron `reviews-purge` deletes rows by `fetched_at` (migration:262-269), and `fetched_at` is refreshed on every upsert (:215).
     - `review_summary` was not built. Google's `averageRating`/`totalReviewCount` are stored per location and replaced on every poll (gbp.ts:198-202, 218-228).
     - "Review received" fires only for a row stored for the first time whose createTime is after the cursor (migration:217), so there are no tombstones. A review that was purged and later edited comes back without firing (its createTime is old).
   - **EN173 is met item by item:**
     - Byte limit: `replyProblem` (gbp.ts:263-268), plus a DB `octet_length` check (migration:61).
     - Lost outcome: a GET settles it, with at most 2 PUTs (gbp.ts:278-299).
     - `reply_state` is stored and shown in words (review-list.tsx:26-30).
     - 429 RESOURCE_EXHAUSTED and 403 SERVICE_DISABLED give `GBP_WAITING_APPROVAL`, with no retry loop (next try in 30 min, gbp.ts:254). Any other 403 gives `GBP_FORBIDDEN`. Both are on PERMANENT_CODES.
     - The v4 ref `accounts/{a}/locations/{l}` is built and checked against Google's own listing on save (connections.ts `saveGbpLocations`).
     - The poll reads page 1 with `updateTime desc`, pageSize 50, stops at the cursor, and does a daily full re-read.
     - ONE..FIVE map to 1..5. Anonymous reviewers are skipped in the match (migration:221).
   - **Goal ambiguity:** two or more matching contacts give no contact on the event, so no run ends. The owner gets one task (`review_match:<id>`, on conflict do nothing) and each owner and admin gets an alert.
   - **Polls are bounded.** At most 10 locations a poll, 4 pages (10 on the full read), 200 listed locations, 5×3 listing pages, and deadline checks on every page.
   - **Access and writes are sound.**
     - RLS: members select through `accessible_client_ids`. There are no write grants for `authenticated`. Every writing definer is service_role only, with `search_path=''`.
     - `requireClientAdmin` runs before every service-role use (reviews.ts, connections.ts). `gbp.ts` only takes a ScopedDb.
   - **Lane 2 rule kept.** The migration creates only new objects (no `create or replace`). It calls `notification_add` and `engine_owners_and_admins` as they are. The goal reuses the existing matcher through `contact_id`, so no engine function was changed.
   - **Logs and copy.**
     - Logs carry codes and ids only, and every integration test asserts that no token, name or review words reach them.
     - The rating is shown in words. The scrolling list is focusable and labelled, with live regions that outlive the form.
     - No AI or tool names appear in client copy.
   - **Tests are meaningful.**
     - pgTAP was written first, with RED evidence.
     - The TypeScript tests came after the code, but three targeted mutants (waiting mapping, consent check, GET settle) were each caught. The first integration run also found a real cursor bug. I accept this as evidence, with the gaps noted under M6.

3. **Issues**

**Critical:** none.

**Important**

- **I1. A client-subject "Review received" trigger loses reviews: one workflow takes one review at a time per client.** (Implementer concern on the failed run; the report understates it.)
  - **What happens:**
    - The trigger is `subjects: ["client"]` (spec.ts:128), as the brief asked.
    - The matcher keeps one live run per (workflow, subject): `on conflict (workflow_id, subject_type, subject_id) where status in ('active','paused','failed')` (20261012191004_client_trash_runs.sql:328).
    - With the default `after_end`, a second start is only logged as `REENTRY_LIVE` and dropped (:341-350). With `queue`, a single pending start is kept and the latest event's vars win (:331-339), so every review in between is lost.
  - **This happens without any failure.** reviews_record inserts one event per new review in the same poll, and the matcher handles them in one call. Two reviews within one 30-minute poll: the first starts a run, and the second finds that run `active` and starts nothing.
  - **The report's line "later reviews queue behind it" is wrong.** They are dropped, or collapsed into one.
  - **The failed-run case (concern) is worse in practice:**
    - The switch is off by default, so the first review on any client with a "Post a reply" workflow fails with REVIEW_CONSENT.
    - `stop` makes the run `failed` (step.ts:291).
    - That workflow then takes no review at all until a person deals with the run, even after the owner turns the switch on.
  - **The tests go around it instead of covering it:**
    - `flow()` defaults to `reentry: "queue"` (connectors-gbp.test.ts:85).
    - The EN171 test disables the held workflow and publishes a second one (:301).
    - No test sends two reviews to a "Review received" workflow in one poll.
  - **Why it matters:** the trigger exists to act on each review (the brief's "Used by", Task 33's AI reply), and it silently drops them.
  - **Fix needs a controller ruling.** The brief's "subject client" cannot give one run per review.
    - The real fix is a per-review subject: a `review` subject type. That touches the `enrollments.subject_type` check, `SUBJECT_TYPES`, and about 13 migrations' subject handling, so it is engine work on the main lane, not lane 2.
    - Until then, at minimum:
      - (a) Make REVIEW_CONSENT end the step as skipped, not a failed run, so the switch being off does not hold the workflow.
      - (b) Add a test with two reviews in one poll that states the outcome.
      - (c) Put the limit in the trigger's help text and fix the report line.
    - Carrying it to Task 33 is acceptable only if the ruling names it. Task 33 cannot work per review without it.

- **I2. Reviewer names are kept past 30 days outside `reviews` (EN172).**
  - **Where:** reviews_record writes the reviewer's name into `tasks.title` and `notifications` text: "Who left this review? <name> matches N customers" (migration:241, 246-251).
  - **The problem:** the purge deletes only `reviews` rows (:265), so the name stays in tasks and alerts with no limit.
  - **Why it matters:** EN172 says review content is kept at most 30 days, and the reviewer's name is Google Content.
  - **The brief's wording asked for the name.** The ruling came after that wording, so this is a required fix, not a fault of the implementer.
  - **Fix:** leave the name out of the stored text, e.g. "Who left this review? The reviewer's name matches 2 customers". The alert already links to the Reviews page, where the name shows for 30 days.
    - Or: have the purge delete `review_match:%` tasks and alerts of purged reviews.
    - Update the pgTAP and integration expectations to match.

**Minor**

- **M1. Location snapshots and titles outlive polling.**
  - **What:** `review_locations` (title, `average_rating`, `total_reviews`) are never purged.
  - **Effect:** after a Google disconnect (main lane Task 26's `connection_disconnect` deletes only the connection) or a lasting GBP_FORBIDDEN, the dashboard and Reviews page keep showing "Google rating 4.8 from 120 reviews" indefinitely. That is Google Content past 30 days, and it is stale.
  - **Fix at merge, in the main lane:** a Google disconnect deletes `review_locations` (reviews cascade). Also the purge nulls the snapshot where `polled_at < now() - 30 days`.

- **M2. Migration order against the main lane.**
  - **What:** `20261014020005_reviews.sql` sorts before the main lane's committed `20261014020653_connection_disconnect.sql` and `20261014020655_invoice_sweep.sql`.
  - **Effect:** a DB that already applied those two (the main lane's local stack, or staging if pushed) sees an out-of-order migration.
  - **Fix:** re-stamp it after `20261014020655` when bringing it onto feat/automation-engine. Nothing in it depends on the order.
  - **Expected text conflicts** (all simple to resolve; regenerate the types after the merge):
    - errors.ts PERMANENT_CODES
    - executors.ts EXECUTORS
    - google/spec.ts
    - connections.ts
    - admin-client-guard, registry, gallery, errors and describe tests
    - demo.test.ts
    - database.types.ts

- **M3. A real 429 after approval reads as "Waiting for Google's API approval".**
  - **What:** gbp.ts:50 maps every 429 RESOURCE_EXHAUSTED to waiting, as EN173 ruled.
  - **Effect:** a workflow reply that hits a genuine rate limit fails permanently instead of taking the rate_limit retry.
  - **Fix (optional):** when Google's detailed body carries ErrorInfo metadata `quota_limit_value`, treat waiting as only `"0"`. Otherwise leave it as ruled.

- **M4. A reviews failure costs Calendar its new cursor.**
  - **What:** `googlePoll` (polls.ts:44-46) throws the reviews part's failure after Calendar succeeded.
  - **Effect:** run.ts then keeps the old connection cursor, and the error code shows on the Google connection.
  - **Effect is bounded:** the sync is idempotent, so a repeated reviews DbError only makes Calendar re-read.
  - **Fix:** return Calendar's cursor and log a reviews-only DB failure, or accept it as is.

- **M5. The first PUT can replace a reply already on Google.**
  - **What:** `postReply` PUTs whenever our row has no reply, and Google's PUT creates or replaces.
  - **Effect:** a reply the business wrote directly on Google since the last poll (up to 30 min) is overwritten by the owner's or the workflow's reply. The settle step also re-PUTs when the GET shows a different reply.
  - **Fix:** one `reviews.get` before the first PUT. If a reply exists, store it and refuse ("This review already has a reply on Google").

- **M6. Gaps in the tests.**
  - The "GET shows no reply → second PUT" path is not tested.
  - The admin's alert in the two-match case is checked only in pgTAP (the integration fixture has no admin).
  - Nothing tests a full re-read stopped by the deadline. That case sets `full_read_at` anyway (gbp.ts:222). It is minor; set it only when the read reached the end.

- **M7. `v_emitted` overcounts.** It counts an event the `on conflict do nothing` skipped (migration:236-237). It is only a return value; use `GET DIAGNOSTICS` or drop it.

**Judging the implementer's concerns**

| Concern | Judgement |
|---|---|
| Release notes (API form, enabling the APIs, `business.manage` class) | Carry to Renan as written. |
| Lawyer packet | Carry. Add I2's names and M1's snapshot to the 30-day question. |
| Pub/Sub `NEW_REVIEW` | Carry as a later upgrade. Correct per verify rows 36-38. |
| Task 33 (`{{draft.reply}}` until drafts exist) | Carry. The consent guard is already in place. |
| Task 23 (`new_review_uri` stored, unused) | Carry. |
| Task 26 disconnect | Fix at merge in the main lane (M1). Lane 2 was right not to re-create `connection_disconnect`. |
| Failed review run holding later reviews | Not a help-text carry. It is I1 and is broader than reported. |
| Untested against real Google | Accept (no sandbox, verify row 48). Keep the three listed unknowns in the release notes. |
| "Who left this review?" task to the agency owner | Accept the deviation. `tasks` has one assignee and /tasks shows the viewer's own, so the owner gets the task and every owner and admin gets an alert. That meets "owners and admins" in substance. Only the stored wording is a problem (I2). |

4. **Assessment**

**Task quality:** Needs fixes

**Reasoning:** The connector, storage, consent switch, error handling and RLS are built as EN171–EN173 require. However, the "Review received" trigger as briefed (client subject) drops or collapses reviews whenever a workflow's run is live or failed, and the tests avoid that case (I1, which needs a ruling). Reviewer names also stay in tasks and alerts past EN172's 30 days (I2).
