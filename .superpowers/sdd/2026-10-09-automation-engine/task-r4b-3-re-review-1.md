# Task R4b-3 re-review 1: fix round 1

**Verdict: Needs fixes.** 0 Critical, 2 Important, 5 Minor. Three of the Minor items go into fix round 2.

**What I reviewed:**
- commits 146db403, 83e7188d and 40a67701 on adbbf504 (task-r4b-3-fix-1-package.diff, migration 20261018184723);
- task-r4b-3-fix-1-report.md;
- Rulings EN325 to EN328 in progress.md;
- the items of task-r4b-3-review.md.

**Tests run:** none. `e2e.lock` was held by "lane 2 Task 101 implementer, Task 101 full gate" from 15:28:53. The counts below are the report's: test:db 6786, unit 5661, int 775, e2e 71/71.

## Item by item

| Item | Result | Notes |
|---|---|---|
| I-1 sweep | **Partly.** Starvation found (R-1). | **Scoped per client:** after the one cross-client list (ruling 53), each row runs on `scopedDb` with the client's own credentials.<br>**No double store:** `receiveTranscript` stores only `where status='requested'`, and only the request that stored the text summarizes.<br>**Capped:** 10 transcripts and 3 summaries a tick. It starts nothing it cannot finish by 50 s of the 60 s `maxDuration`.<br>**Failure isolated:** each row has its own try, `summarizeCall` never throws, and the route catches the sweep.<br>**Double summary still possible** when ticks overlap (R-3). |
| I-2 masking | **OK.** | **Removed:** runs of 8+ digits (single space, dash or dot between them) and runs of 8+ number words.<br>**Kept:** `8 and 10`, `$1,500`, a 7-digit `555-0111` and slashed dates; the unit cases pin them.<br>The shared `stripSensitive` and its SQL twin are untouched.<br>Gaps noted in R-4. |
| I-3 refresh | **Partly.** No back-off, one timer per card (R-2). | The interval is cleared on unmount and when `settled` (`useEffect` cleanup). The e2e test proves the update without a reload. |
| EN325, EN326, EN328 switch | **OK.** | **`number_calls_set`:** dropped and re-created from its newest body, `20261014131505_call_recording.sql`. I diffed the two: the only change is the trailing argument and its `coalesce`. One signature (pgTAP: "no overload is left"). Grants restated: revoked from public, anon and authenticated; the service role keeps it.<br>**`private.pack_hipaa`** uses the same `compliance_flags ? 'hipaa'` test as `ai_step_facts`. Execute is revoked from every role; the trigger is a definer.<br>**Defaults:** on by default, off on insert for hipaa, and existing hipaa numbers backfilled off. EN328 confirms deviation 2.<br>**Off really asks nothing:** `requestTranscript` reads the call's own number first. Off, or no number, returns before the insert, the Service lookup and the Transcript POST (integration: no Service, no Transcript, no row). Calls out carry `phone_number_id` (`call_start`). |
| M-1 | OK | Only failed, canceled or error is stored as failed. Anything else stays requested for the sweep. |
| M-2 | OK | Webhook URL, method, AutoTranscribe and AutoRedaction are compared, and all four are sent. The mock now applies them. |
| M-3 | OK | The parent leg is channel 1, or 0 when any sentence carries 0. The unit test covers "only the team spoke". |
| M-4 | OK | The voice route's `maxDuration` is 60. |
| M-5 | OK | Each card is named by its call's time. |
| M-6 | OK | `try`/`await` around `writeText`. |
| M-9 (with EN327) | OK | "Still being written" until 24 h; then "did not arrive" with what to do instead. "Could not be made" carries the same next step. |
| Go-live entry | OK | §12 (c) covers checks (a) to (e), the hipaa BAA, PCI, retention on Twilio's side and the 60 s limit. None of them is a gate, which is correct now that the sweep exists. |

## Important

**R-1. Rows that can never finish starve the sweep: the oldest 10 rows are picked every tick, whatever happened to them.**
- **Where:** `src/lib/calls/transcripts.ts:239-251`, with the same pattern for summaries at `:266-279`.
- **What happens:** query (a) orders by `created_at` and takes the first 10. Three kinds of row are taken again on every tick and occupy those 10 places for up to 24 hours:
  - a row of a client in Deleted: `continue` at :251 skips it, but only after it was selected;
  - a row of a client whose Twilio is disconnected: `twilioCredentials` at :254 throws, the error is caught and logged, and the row is left as it was;
  - a transcript Twilio keeps `queued` or `in-progress` (M-1 now leaves those requested).
- **Failure scenario:** a client with a dozen recorded calls in its last day is deleted, or disconnects Twilio. For the next 24 h every other client's lost callbacks are never swept. In a world where webhooks are refused (concern 1), that means no transcripts at all for anyone, in exactly the case the sweep was built for. Query (b) has the same problem with Deleted clients at 3 rows.
- **Fix:**
  1. Filter Deleted clients in the query, with inner embeds (`calls!inner(direction, clients!inner(pack_key, deleted_at))` plus `.is("calls.clients.deleted_at", null)`), so they never take a place.
  2. Rotate (a): order by `updated_at`. Whenever a row was looked at and is still requested (still queued at Twilio, credentials missing, or a Twilio error), touch it, for example `update … set status = status where call_id = … and status = 'requested'`; `set_updated_at` moves it to the back. The requested view reads `created_at`, so nothing on screen changes.
- **Test:** an integration test with 10 or more stuck rows, either from a Deleted client or from a client with no Twilio connection, plus one recoverable row. The recoverable row is stored on the first or second sweep.

**R-2. The refresh never backs off, ignores hidden tabs, and runs one timer per card (rules on report concern 1).**
- **Where:** `src/components/call-notes.tsx:20`, `src/lib/calls/words.ts:141` and `:183`.
- **What happens:** an open thread or contact page with an unsettled call re-renders the whole page on the server every 20 s for up to 24 h. That is about 4,300 full renders, each with its queries, per tab per day. A thread with N unsettled calls starts N timers, so N refreshes every 20 s. Refreshes also run in background tabs.
- **Failure scenario:** the case R-1 and concern 1 are about. Callbacks are refused, so every call waits at least 15 minutes for the sweep. Five staff leave the inbox open on threads with three recent calls each, which comes to 45 server renders a minute, all day.
- **Ruling on concern 1: back off.**
  - Refresh every **20 s [A]** only while the notes are in their "writing out … a minute or two" phase (the first 30 minutes), or while the summary is in its first 10 minutes.
  - After that, until 24 h (transcript) or 60 minutes (summary), every **5 minutes [A]**.
  - Never refresh while `document.hidden` is true. Refresh once when the tab becomes visible again, if the notes are still unsettled.
- **One timer per page, not per card:**
  - simplest: a module-level shared interval with a reference count inside `refreshWhile`;
  - each card registers its wanted interval, and the shortest one wins;
  - the last card to unregister clears it.
- **Tests:**
  - unit, with fake timers: three cards give one refresh per period;
  - a late view refreshes at 5 minutes;
  - a hidden document gives no refresh;
  - visibility back gives one refresh.
- Give `TranscriptView` a `late` flag, or derive it the same way in `transcriptView`, so the component does not re-parse the words.

## Minor

- **R-3 (fix round 2) Overlapping ticks can write the same lost summary twice.**
  - **Where:** `src/lib/calls/transcripts.ts:266-280`. pg_cron fires the tick every 30 s and a tick can run to 50 s or more, so two sweeps can read the same row from query (b). Both run `summarizeCall`, which takes `usage_take` and calls the AI, and only one write lands.
  - **Cost:** one Haiku call and one counted written reply, per row, per overlap.
  - **Fix:** claim the row before summarizing with a conditional touch (`update … set updated_at = now() where call_id = … and updated_at = <the value read> returning call_id`), and skip it when nothing comes back. Bound (b) by `created_at` within 24 h [A], so a row that keeps failing on a database error is not retried for ever.
  - It is the same pattern as R-1's rotation.
- **R-4 (go-live note only) Masking gaps that depend on how Twilio writes spoken numbers.**
  - a number said as a cardinal comes back comma-grouped (`71,000,013`) and is kept, because commas are what keep `$1,500`;
  - tens words (`ninety three`) are not in the word list;
  - runs that mix digits and words are not caught.
  - Add to go-live check (d): read how a real Twilio transcript writes a spoken account number. If it uses any of the forms above, widen the masking then. No code now.
- **R-5 (fix round 2, copy) A hipaa client sees the switch off with no reason.**
  - **Where:** `src/components/phone-number-settings.tsx:116-121`.
  - **Fix:** for a hipaa pack, add to the hint: "Healthcare: turn this on only once your agreement with Twilio (a BAA) covers call transcripts."
  - Show it only where the pack carries hipaa. The page already knows the pack.
- **R-6 (accept)** `twilioCall` deadlines are 5 s per request and are not capped by the tick's deadline. `NEEDS_MS.transcript` (15 s) covers the usual two requests; only a transcript of more than 5,000 sentences could run past 60 s. A cut there leaves the row requested, and the next sweep takes it.
- **R-7 (accept)** The sweep runs only after `runEngine` succeeds. A tick whose engine throws skips it, and the next tick runs it.

## Rulings on the fix report

- **Deviations 1 to 4: Accept.**
  1. a new migration instead of an edit;
  2. the default on whatever the recording setting, confirmed by EN328;
  3. EN326 on insert plus the backfill (EN328);
  4. the label formats.
- **Concern 1 (refresh cost):** ruled in R-2. Back off, skip hidden tabs, one timer per page.
- **Concern 2 (order numbers lost): Accept.** It is the stated cost of I-2.
- **Concern 3 (a request cut before its GT id is saved cannot be swept): Accept.** M-4 makes it rare. The row says "did not arrive" after 24 h, and the recording still plays.
- **Concern 4 (go-live checks open): Accept.** R-4 adds to check (d).
- **Untested M-6 clipboard path: Accept.** It is a small try/catch.

## Fix round 2 list

1. **R-1:** filter Deleted clients in both sweep queries (inner embeds); rotate query (a) by `updated_at`, touching rows that stay requested; add the starvation integration test.
2. **R-2:** back-off (20 s for the first 30 or 10 minutes, then 5 minutes [A]), no refresh while hidden plus one on return, and one shared timer per page; add the unit tests.
3. **R-3:** claim a query (b) row with a conditional touch before summarizing, and bound (b) to 24 h of `created_at`; add an integration test where two sweeps on one row make one AI call.
4. **R-5:** the hipaa line in the switch's hint (unit test for the card).
5. **Go-live §12 (c) (d):** add R-4's check of how Twilio writes spoken numbers.

Then the gate under the lock, as before.
