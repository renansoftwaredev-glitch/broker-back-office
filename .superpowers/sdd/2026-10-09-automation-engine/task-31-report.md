# Task 31 report: Google Business Profile reviews (lane 2)

Status: DONE_WITH_CONCERNS (everything is built and the full gate is green; the concerns are hand-offs and decisions, listed below).
Checkout `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch feat/lane2, base 2b2f2d9. Staged by path only. Nothing under .superpowers/, .claude/, supabase/config.toml, tests/unit/scripts/demo-safety.test.ts, docs/ or scripts/walkthrough/ was staged. Not pushed.

Commit: **5a1cd1a** feat(gbp): reviews polled every 30 minutes, review goal, dashboard numbers

No engine function, payments, Stripe or connection-disconnect function was re-created. The migration only adds new tables and functions. reviews_record calls the existing public.notification_add and public.engine_owners_and_admins, and inserts into private.automation_events the way call_record does.

## Gate (lane 2, after 5a1cd1a; db reset first)

| Step | Result |
|---|---|
| `npx supabase db reset`, then `npm run seed:packs` and `npm run demo:seed` | 0 / "Seeded 13 new pack(s)" / 0 |
| `npm run test:db` | 86 files, 4548 tests, PASS |
| `npm test` (4 GB) | 183 files, 4655 passed |
| `npm run test:int` (4 GB) | 43 files, 414 passed |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npm run build` | success (`ƒ /clients/[clientId]/reviews`) |
| `npm run gen:types` after the reset | no diff |
| e2e: reviews, design (dashboard), connections, workflows specs in one run | 92 passed (6.0 m). The dev-server React "key" warning comes from WorkflowList, which this task did not touch, and it was already there. |
| `npm run demo:reset` | exit 0 |

Unit and e2e never ran at the same time. Ports 3200 and 4798 were free at the end.

## Built, file by file

### SQL: `supabase/migrations/20261014020005_reviews.sql` (made with `migration new`)
- **`public.review_locations`**: the locations an owner or admin chose. `location_ref` is the full v4 parent `accounts/{a}/locations/{l}` (verify row 28). Each row also holds:
  - title and `new_review_uri` (kept for Task 23)
  - its own `poll_cursor` (Google's updateTime of the newest review seen), `next_poll_at`, `full_read_at`, `polled_at` and `note_code`
  - Google's own `average_rating` and `total_reviews` from the latest list call (EN172)
  - Unique (client_id, location_ref). Members select; the service role writes.
- **`public.reviews`**:
  - Columns: the brief's, plus `anonymous`, `review_updated_at`, `reply_state` (PENDING / REJECTED / APPROVED, EN173) and `fetched_at` (EN172).
  - `review_ref` is Google's resource name, pattern-checked.
  - `reply_text` is limited to 1–4096 bytes.
  - Unique (client_id, review_ref). FK (client_id, location_ref) → review_locations on delete cascade, so un-choosing a location removes its reviews.
  - Indexes: the FK, (client_id, reviewed_at desc) and fetched_at. Members select; the service role writes.
- **`public.review_settings`**: client_id, auto_reply (default false), changed_by and changed_at. Members select.
- **`review_auto_reply_set(p_client_id, p_on)`** (EN171): a definer for authenticated callers.
  - Checks require_client_access, then that the caller is the agency's **owner** (otherwise CR007 "Only the owner can change this."), then aal2.
  - Upserts the switch and audits `review.auto_reply_on` / `review.auto_reply_off` with the owner as actor.
- **`review_locations_set(p_client_id, p_locations, p_actor)`**: service role only, at most 50 locations.
  - Deletes the locations not chosen, which cascades their reviews.
  - Upserts the chosen ones; a kept location keeps its cursor.
  - Audits `review.locations_chosen` with `{locations: n}` and the member.
- **`review_replied(p_client_id, p_review_id, p_text, p_state, p_actor)`**: service role only.
  - Stores the reply, replied_at and state; another client's review gives P0002.
  - Audits `review.replied` with ids only and p_actor: the member, or null when a workflow posted it.
- **`reviews_record(p_client_id, p_location_ref, p_reviews, p_after)`**: service role, the poll's page of at most 50 reviews.
  - Each review is upserted and refreshes fetched_at; Google's reply replaces ours.
  - A review **stored for the first time** that was written after `p_after` (the cursor) inserts one `review.received` event: source `google`, external id `review:<ref>`, subject client, `payload.vars = {review_id}`.
  - The event's `contact_id` is set only when exactly one contact matches. The match looks at the contacts of live, non-test runs that wait for a review (a goal on review.received, or an event wait for it) whose full name equals the reviewer's name, ignoring case and spacing. Anonymous reviewers are never matched.
  - With that contact set, the existing matcher ends that contact's runs on their goal. **No engine function was changed.**
  - Two or more matches: no contact on the event, so no run ends. The agency owner gets one task "Who left this review? <name> matches N customers" (`engine_key review_match:<review id>`), and each owner and admin gets an in-app alert linking to the Reviews page.
  - `p_after` null (the first read) starts nothing.
- **`private.reviews_purge()`** + cron `reviews-purge` at `59 3 * * *`: deletes reviews whose `fetched_at` is more than 30 days old (EN172). No API role can run it.
- `review_summary` was **not** built (EN172).

### TypeScript
- **`src/lib/connectors/google/gbp.ts`** (new, server-only):
  - `gbpError`: 429 RESOURCE_EXHAUSTED and 403 with ErrorInfo SERVICE_DISABLED → `GBP_WAITING_APPROVAL`; any other 403 → `GBP_FORBIDDEN`; 404 → `GBP_NOT_FOUND`. Every call sends `X-GOOG-API-FORMAT-VERSION: 2`.
  - Access check: the Google connection must be connected and hold the business.manage scope (otherwise `GBP_SCOPE_MISSING`, 401).
  - `listGbpLocations`: Account Management accounts (pageSize 20, at most 5 pages), then Business Information `/v1/{account}/locations` with readMask (pageSize 100, at most 3 pages), capped at 200. It builds the v4 ref, keeps `newReviewUri`, and marks `verified` from `hasVoiceOfMerchant`.
  - `mapReview`: ONE..FIVE → 1..5 and UNSPECIFIED → null. An anonymous reviewer keeps no name. Name and comment go through stripSensitive. A reply is cut to 4096 bytes on whole code points.
  - `pollLocation`, which follows `orderBy=updateTime desc&pageSize=50`:
    - It stops at the cursor, or after 4 pages (FULL_PAGES 10 for the daily full re-read; `ponytail` notes the ceiling).
    - It moves the cursor only once a review at or before the old cursor was reached, or the list ended. A first read that finds nothing sets the cursor to now.
    - It stores Google's averageRating and totalReviewCount, clears the note, and sets next_poll_at to now + 30 min.
  - `pollReviews`: up to 10 due locations per poll.
    - Token and permission failures (`GOOGLE_*`, `GBP_SCOPE_MISSING`, `GBP_HTTP_401`) go up to the connection's poll.
    - Database errors go up too.
    - Anything else becomes the location's `note_code`, with the next try in 30 minutes and no retry loop.
  - `replyProblem`: a reply must be 1–4096 UTF-8 bytes after trimming.
  - `postReply`: one PUT. A lost answer (reached, and either a 5xx or no status) is settled with a GET: if the reply is there with the same words, it is done. If not, the PUT goes once more (at most 2 PUTs). Still unknown → `GBP_REPLY_UNKNOWN`.
- **`spec.ts`**:
  - Trigger `review.received` "Review received" (subject client, vars `review_id`).
  - Action `gbp.reply` "Post a reply to the review" (connector google, at_most_once, textFields `text`, stop).
  - `LOCATION_NOTES` / `locationNote` ("Waiting for Google's API approval", …) and `ratingWords` ("5 of 5").
  - INVALID_WORDS and SCOPE_FAILURES entries for `GBP_HTTP_401` / `GBP_SCOPE_MISSING`, so these failures remove only the business.manage scope and the connection stays on.
- **`polls.ts`**: `googlePoll` replaces `googleCalendarPoll` in POLLS. It is one spec for the provider "google" that runs the Calendar part (the connection's own cursor) and then the reviews part. One part failing does not stop the other; the first failure is the one the poll reports.
- **`executors.ts`**: the `gbp.reply` executor.
  - Refuses with `REVIEW_CONSENT` (400) while the owner's switch is off.
  - Reads `review_id` from the run's vars (`NO_REVIEW` if missing).
  - A review that already has a reply is done with `ALREADY_REPLIED`.
  - Checks the bytes (`REPLY_INVALID`), then posts. Once Google accepts the reply, the step is marked sent, so a failed save afterwards is "unknown" and the reply is never posted again.
  - `step.connection = "google"`.
- **`errors.ts`**: PERMANENT_CODES gains `GBP_WAITING_APPROVAL` and `GBP_FORBIDDEN`, so they are never treated as auth failures and never retried.
- **`describe.ts`**: words for every new code; `ALREADY_REPLIED` reads as "Skipped: …".
- **`src/lib/actions/reviews.ts`** (new; on the admin-client allow-list):
  - `replyToReview({review_id, text})`: zod with the byte check; reads the review with the member's own session (RLS); `requireClientAdmin`; refuses if the review already has a reply; then `scopedDb(createAdminSupabase(), client)` for `postReply` and `review_replied` with `p_actor` = the member. Every failure is shown in words, including the lost answer: "Not sure it was posted: check Google before trying again".
  - `setReviewAutoReply({client_id, on})`: the member's own session calls `review_auto_reply_set`.
- **`connections.ts`**:
  - `findGbpLocations` (requireClientAdmin first).
  - `saveGbpLocations`: lists from Google again and keeps only locations Google listed (anything else is refused), then calls `review_locations_set` with the member as actor.
- **UI**
  - `src/components/business-profile.tsx`: a "Google Business Profile reviews" section on the Connections page.
    - Shows each chosen location with its status in words.
    - "Connect Business Profile" calls `startGoogleConnect` with `["gbp"]`; include_granted_scopes keeps the scopes granted before.
    - Owners and admins choose locations with checkboxes; staff only read.
  - `src/components/review-list.tsx`: one scrolling, keyboard-focusable card, newest first, showing the rating in words, the reviewer, the date in the client's zone, the words, and the reply with Google's moderation state ("Waiting for Google to approve the reply" / rejected / shown).
    - Owners and admins post a reply in 2 steps; its confirmation goes to a live region that stays on the page after the form is gone.
    - The `AutoReplySwitch` is owner-only, with "Turned on by you / the owner on <date>".
  - `src/app/(app)/clients/[clientId]/reviews/page.tsx` (new):
    - Header line "New reviews (last 30 days): N · Google rating 4.8 from 120 reviews".
    - Location notes in a status list, then empty states, the list (newest 200), and the switch.
- **Dashboard**
  - `summary.ts`: `REVIEW_DAYS` and `googleRatings` (Google's own numbers, one decimal, named per location when there are several).
  - `load.ts`: reads the locations and counts reviews written in the last 30 days.
  - `dashboard-panels.tsx`: a sixth cell "New reviews (last 30 days)" with value N and Google's rating, linking to the reviews ("Open the reviews"). It appears only when locations are chosen; the grid becomes 3 columns from 1280 px with 6 cells.
- `src/lib/database.types.ts` regenerated.

### Tests
- pgTAP:
  - `supabase/tests/reviews.test.sql` (new, 45): reviews_record (first read is quiet; emitted once; source, subject and vars; an edited old review is refreshed and starts nothing; full-name match with case and spacing ignored; anonymous never matched; two matches → no contact, one task for the owner, alerts for owner and admin; only live runs count; another client's location refused; a name that is not Google's refused), review_locations_set (saved, keeps or drops reviews, audit, 22023), review_replied (saved, P0002, audit, 4096 bytes), the switch (owner only, CR007 for admin and staff, 42501 without MFA or from another agency, audit, who and when), RLS reads, the purge plus its cron, definers and grants.
  - `rls`, `schema` and `access` tests: fixture rows for A, B and C, and the three tables added to the SELECT-only policy list and the grant matrix.
- Unit:
  - `tests/unit/connectors/gbp.test.ts` (new, 14): mapReview, gbpError, replyProblem, the words.
  - `summary.test.ts` (+2): googleRatings.
  - `admin-client-guard.test.ts` (+1, and reviews.ts on ALLOWED): the member's read and role check come before the service role; gbp.ts never reaches it.
  - Registry, gallery, errors and describe tests updated for the new trigger, action, permanent codes and Google value literals.
- Integration:
  - `tests/integration/connectors-gbp.test.ts` (new, 7), with the brief's four by name: "a new review is stored once and emits review.received", "a review request run whose contact matches the reviewer ends on the goal", "a reviewer name that fits two contacts makes a … task and ends no run", "zero quota before approval reads as waiting, not failed".
  - Plus: the owner's reply (once; lost answer checked by GET and not resent; unknown → words; byte limit; staff refused), the workflow reply only while the owner allows it (EN171), and only a location Google lists can be chosen.
  - Every test checks the logs hold no token, reviewer name or review words.
  - `tests/integration/mocks/gbp.ts` (new): built on `mocks/google.ts`'s `route` (carry 7). It serves accounts, locations (readMask required), reviews list/get and reply PUT, zero quota, failNext, a lost reply and a dropped reply.
  - `demo.test.ts`: EXECUTOR_SAMPLES gains `gbp.reply`.
- E2E: `tests/e2e/reviews.spec.ts` (new, 2), each with axe.
  - "the dashboard shows new reviews this month": the cell's accessible name is "New reviews (last 30 days) 4, Google rating 4.8 from 120 reviews. Open the reviews"; clicking it opens the list.
  - "an owner replies to a review from the reviews list and the reply is posted once": Connect Business Profile on the mock, choose the location, type and "Post reply"; Google gets exactly one PUT; the switch says "Turned on by you".
  - `tests/e2e/users.ts`: `seedReviews`.

## TDD evidence (honest order)
- **pgTAP was written first.**
  - Before the migration: "planned 44 but ran 0".
  - The first apply found a Postgres regex limit (`{1,512}` repetition). I fixed it in the not-yet-committed migration and patched the live DB the same way; a later `db reset` applied the file from scratch.
  - rls, schema and access ran RED before their fixtures (rls 3 failed, schema 1, access 4), then went green.
- **The TypeScript tests were written after the implementation**, not first. To show they catch failures, I ran three mutants against the integration file, each restored afterwards; each was caught:
  - Removing the 429 → waiting mapping failed "zero quota …".
  - Removing the consent check failed "a workflow posts a reply only while the owner allows it".
  - Removing the GET settle on a lost answer failed the reply test.
- The first integration run found a real bug: a first read of an empty location left the cursor null, so the first real review was treated as a quiet first read. Three tests failed; the fix sets the cursor to now.
- The first e2e runs failed on two spec mistakes: the scope string carries "openid email", and the success status sat inside the form that unmounts. That second one led to the live region moving up to the list.

## Deviations (and why)
1. **Combined Google poll.** pollSpec allows one spec per provider, so the reviews part runs inside the Google connection's 5-minute poll, and each location keeps its own 30-minute `next_poll_at` and cursor in `review_locations` (the connection's `poll_cursor` stays Calendar's).
2. **Event contact for the goal.** The brief says "subject client", and it is. Setting `contact_id` only on a unique name match lets the existing matcher end that contact's runs on their goal without changing any engine function.
3. **"Owners and admins get one task".** /tasks lists only tasks assigned to the viewer, so the one task (`engine_key review_match:<id>`) goes to the agency owner, and each owner and admin also gets an in-app alert linking to the Reviews page.
4. **Location choice UI on the Connections page.** The OAuth callback always returns there. The Reviews page links to it, and the Business Profile section links back with "Open the reviews". No sidebar item was added, to avoid churn in the design specs. The page is reached from the dashboard cell and the Connections page.
5. **Dashboard wording.** EN172 changes the brief's line to "New reviews (last 30 days): N" with Google's rating ("Google rating 4.8 from 120 reviews"). The cell shows only when locations are chosen, so a dashboard without them keeps its 5 cells.
6. **Reply limit.** 1–4096 UTF-8 bytes (EN173), not 1,600 characters. The action's zod also caps 4096 characters as a first bound.
7. **Lost reply.** Settled by GET and resent at most once (EN173), not "never retried". The message "Not sure it was posted: check Google before trying again" shows only when it is still unknown.
8. **The switch.** Owner only, by the agency role (`review_auto_reply_set` checks role 'owner'). "Who" is shown as "you" or "the owner", since member names need the auth admin API.
9. **Files beyond the brief's list:** gbp.ts, spec.ts, errors.ts, describe.ts, executors.ts, business-profile.tsx, the Connections page, the dashboard page and load.ts, the mocks, demo.test.ts, users.ts, and the unit tests named above.

## Concerns for later tasks and for Renan
- **Release notes for Renan (carry 4):**
  - Apply for Business Profile API access with the GBP API contact form, "Application for Basic API Access". It needs a profile verified and active for 60+ days, with a website, and an owner or manager email on that profile. Google reviews requests within 14 days. Until then every location reads "Waiting for Google's API approval".
  - After approval, enable the GBP APIs, at least the Google My Business API (v4, the reviews), Account Management and Business Information. The verify file lists seven (row 7).
  - Read the class of `business.manage` on the Cloud console's Data Access page, and keep it out of the live consent request until Google approves it. If it is sensitive, the review needs a justification and a demo video.
- **Lawyer packet (carry 5):**
  - The 30-day storage reading; "cannot be aggregated" against our 30-day count.
  - The consent wording for automated replies: the switch text says "Google requires the business's consent before replies are posted automatically".
  - Agencies acting for end clients (policy row 47).
- **Pub/Sub `NEW_REVIEW`** is Google's preferred route and stays a later upgrade. It needs a Trifecta Cloud topic, a publish grant to `mybusiness-api-pubsub@system.gserviceaccount.com`, and one notification setting per Business Profile account.
- **Task 33 (AI review reply):** `gbp.reply`'s text is `{{draft.reply}}` in templates. `placeholderContext` still passes `drafts: {}`, so until Task 33 a workflow must type its own words. The REVIEW_CONSENT switch already guards automated posting.
- **Task 23:** `review_locations.new_review_uri` is stored for a review link from Google itself; nothing uses it yet.
- **Task 26 (disconnect):** disconnecting Google does not delete `review_locations` or `reviews`. Polling stops, and the reviews go within 30 days through the purge. If immediate removal is wanted, Task 26 can delete them in its disconnect path (I did not touch that function).
- **A client-subject "Review received" workflow:** one live, paused or failed run blocks any new start of its workflow for the business (the existing re-entry rule). Later reviews do **not** queue behind it. With `after_end` (the default) they are dropped, and the run log shows REENTRY_LIVE. With `queue`, they collapse into one pending start that carries the latest review's values. *(Corrected in fix round 1: this line first said "queue behind it", which was wrong; review I1. The interim fix and the per-review runs of Task 31b are in fix round 1 below.)*
- **Untested against the real Google** (no sandbox, verify row 48):
  - the exact zero-quota error body (row 41: inferred)
  - whether a reply counts toward "10 edits per minute" (row 31)
  - the real shape of Google's ids beyond `[A-Za-z0-9_.~-]` (others are skipped, not stored)
- **The connections.spec staff test** still passes: staff see "Business Profile is not connected. An owner or admin connects it." and no buttons in that section.

## Fix round 1 (review I1 interim, I2, M3–M7)

Status: DONE_WITH_CONCERNS. Every item ruled in EN183 is fixed. The remaining concerns are carries already ruled (I1's real fix in Task 31b; M1, M2) and two notes below.
Commit on feat/lane2: **97b43b8** fix(gbp): consent-off reply skips; no reviewer name kept; waiting only at zero quota; Calendar keeps its cursor; never replace a Google reply (Task 31 review I1 interim, I2, M3-M7; EN183). Staged by path; not pushed.
New migration `supabase/migrations/20261014024745_reviews_fixes.sql`, made with `migration new`. 20261014020005 was not edited. The new migration re-creates only this task's own `reviews_record`, from its only body, with the same signature, and restates revoke and grant. No engine subject type or engine function was changed.

### Per item
- **I1 interim:**
  - The `gbp.reply` executor now ends the step as done with `REVIEW_CONSENT` while the owner's switch is off. It no longer throws. `REVIEW_CONSENT` is in DONE_SKIPPED, so the run log reads "Skipped: the client's owner has not let workflows post review replies (Reviews page), so nothing was posted". The run goes on and completes, so the workflow takes the next review.
  - `TriggerSpec` gains an optional `help`. `review.received` says: "One workflow handles one review at a time for the business: a review that comes in while this workflow is still running for an earlier one does not start it (the run log says so)." The builder's trigger card shows it under the sentence.
  - While there, I fixed a wrong suffix: the builder's trigger menu said "(add a webhook first)" for every unconnected connector, and the Google trigger made that visible. It now uses step-card's `CONNECTOR_SUFFIX` (exported), which gives "(connect Google first)".
  - New integration test "two reviews in one poll start one run of a Review received workflow; the second is refused while it runs (until per-review runs)". It uses the default `after_end` and a wait step, and shows:
    - two `review.received` events
    - one active run, carrying the newest review's id (Google lists newest first)
    - one `blocked` / `REENTRY_LIVE` line in the run log
  - The test file's `flow()` default is now `after_end` (it was `queue`). The EN171 test no longer works around a held workflow: switch off → run completed with the step skipped (done, REVIEW_CONSENT); switch on → the same workflow's next run posts.
  - The report line about "queue behind it" is corrected above.
- **I2:**
  - `reviews_record` now writes "Who left this review? The reviewer's name matches N customers" to the task and the alerts. The name is no longer stored outside `reviews`.
  - pgTAP: the expectation changed, and a new test checks that no alert holds the name.
  - Integration: the expectation changed, and the two-match test now adds an admin, so it checks one alert each for the owner and the admin (review M6 gap).
- **M3:**
  - `gbpError` returns `GBP_WAITING_APPROVAL` for a 429 only when status is RESOURCE_EXHAUSTED and an ErrorInfo's `metadata.quota_limit_value` is `"0"`.
  - Any other 429 becomes `GBP_HTTP_429`: rate_limit for a step (the ladder), a location note "Google asked to slow down. It tries again within 30 minutes." for a poll, and "Google asked to slow down, so nothing was posted. Try again in a minute." for an owner's reply.
  - The mock's zero quota now carries `quota_limit_value "0"`.
  - Tests:
    - unit: zero quota → waiting; 300, missing metadata or no details → null; classify gives GBP_HTTP_429 → rate_limit and GBP_WAITING_APPROVAL → permanent.
    - integration: a plain 429 → note GBP_HTTP_429, not waiting.
- **M4:**
  - `googlePoll` keeps Calendar's new cursor when the reviews part fails with a `DbError`. It logs `engine: the reviews part of a Google poll failed` with the code, connection id and client id only.
  - A reviews failure that is the connection's (a token or permission Google stopped) still goes up, so run.ts marks the connection (or removes only the business.manage permission, through SCOPE_FAILURES). Calendar's own failure stays the poll's.
  - New unit test `tests/unit/automation/google-poll.test.ts` (3 tests): DB failure → cursor "new" and the log line; GOOGLE_AUTH_REVOKED goes up; Calendar's failure goes up.
- **M5:**
  - `postReply` reads the review once before the first PUT. A failure of that read sent nothing, so it is not "reached".
  - If Google already has a reply, it returns `{ posted: false, existing }` and nothing is posted. The new `keepGoogleReply` stores the reply's words, time and state through scopedDb (no `review.replied` audit, since nobody here wrote it).
  - `replyToReview` then refuses with "This review already has a reply on Google. It shows here now." The workflow step ends done with `ALREADY_REPLIED`.
  - While settling a lost answer, a different reply found on Google is never overwritten: `GBP_REPLY_UNKNOWN`.
  - Integration test: a reply written on Google after the poll → refused, no PUT, the reply stored with state APPROVED.
- **M6:**
  - New test of the path where the settling read shows no reply, so the same PUT goes once more and Google holds one reply. It runs inside the owner's reply test, using the mock's `dropNextReply` and the new `failGetsAfter`.
  - `full_read_at` is set only when the full read reached the end of Google's list. New integration test "a full re-read cut short by its page limit is done again on the next poll": with 501 reviews, 10 pages are read and `full_read_at` stays null; with 3 reviews, 1 page is read and it is set.
- **M7:** `reviews_record` counts events with `get diagnostics v_added = row_count`. pgTAP: a review stored again after a purge, whose event already exists, returns 0.

### TDD (order)
1. pgTAP was edited first and ran RED (3 failed: I2 ×2, M7).
2. Then the migration; then 47/47.
3. Unit and integration were edited next and ran RED before the code:
   - unit: 2 failed (M3 classify/429, M4 cursor)
   - integration: 5 failed (zero quota/429, the reply test with the pre-read and the second PUT, EN171 skip, two reviews, full re-read)
   - The two-match test already passed on the I2 SQL, which was applied first.
4. After the code, one test needed a fix: "two reviews in one poll" placed the first review before the cursor the empty first read had set, so it was never new. The fix wrote both reviews after that read.

### Gate (lane 2, after 97b43b8)
| Step | Result |
|---|---|
| `npx supabase migration up --local` | applied 20261014024745_reviews_fixes.sql |
| `npm run test:db` | 86 files, 4550 tests, PASS |
| `npm test` (4 GB) | 184 files, 4659 passed |
| `npm run test:int` (4 GB) | 43 files, 416 passed (connectors-gbp 9) |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npm run build` | success |
| `npm run gen:types` | no diff |
| e2e: reviews, design, connections, workflows specs | 92 passed (6.5 m). The dev-server line "The destination stream errored while writing data" appeared twice, as seen since Task 13; no test failed on it. |
| `npm run demo:reset` | exit 0 |

Unit and e2e did not run at the same time. Ports 3200 and 4798 were free at the end.

### Concerns
- **I1's real fix is Task 31b (main lane):** a `review` subject type, so each review gets its own run. Until then the trigger's help text says one review at a time.
- **M1 is carried to Task 31b:**
  - A Google disconnect should delete `review_locations`.
  - The purge should null snapshots not polled for 30 days.
- **M2:** re-stamp both lane-2 migrations, 20261014020005_reviews.sql and 20261014024745_reviews_fixes.sql, after 20261014020655 when they come onto feat. The second must stay after the first.
- **Untested against real Google:**
  - Google's real zero-quota body is still inferred (verify row 41). If Google's 429 before approval carries no `quota_limit_value`, it now reads as a rate limit ("Google asked to slow down") instead of "Waiting for Google's API approval". Worth checking the real body once the app is set up and before approval.
