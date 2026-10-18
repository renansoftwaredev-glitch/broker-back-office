# Task R4b-3 fix round 2 report (lane 1)

**Status: DONE.**
- **Fixed:** items 1–5 of the re-review's "Fix round 2 list".
- **Gate before the rebase:** green.
- **Rebased:** onto origin/feat/automation-engine 9955905e (Task C158).
- **Gate on the rebased head:** green.
- **Not pushed.** Staged by path. Nothing under `.superpowers/` was staged.

## Rebased head

- **Head:** `0682a755`. That is the controller's ledger commit "chore(sdd): Task 101 built, EN329, EN330", which came in during the wait.
- **The last code commit:** `0c2c38e3`.
- **How:** `git rebase --onto origin/feat/automation-engine edb52264`, 15 commits, with no conflicts. edb52264 was already on feat.
- **The uncommitted ledger edit** (`task-101-report.md`, not mine) was set aside with a tagged stash and put back with `stash apply <sha>`. The stash was then dropped by its tag.
- **Kept:** adbbf504 (the seed window starting at 12), now `b794b1f7`.
- **Migrations:** not re-stamped. feat's newest is `20261018012623_calls_browser.sql`; mine are `20261018172436` and `20261018184723`, which sort after it.

## Commits, rebased shas (this round: 696fe870 and 0c2c38e3)

| Rebased | Before the rebase | What |
|---|---|---|
| e52b76fa | bbb92f79 | data |
| 2c5387f2 | 1caba35e | server |
| d2812dcf | ab8e8318 | screens |
| c3618666 | 4dbb465c | e2e |
| b794b1f7 | adbbf504 | seed window |
| fb641006 | 146db403 | fix 1 data |
| fa376ddb | 83e7188d | fix 1 server |
| 2f99c2af | 40a67701 | fix 1 screens |
| **696fe870** | 6838402b | **fix 2 server:** R-1, R-3 |
| **0c2c38e3** | 8de0d2d4 | **fix 2 screens:** R-2, R-5, R-4 |

The controller's chore(sdd) commits were rebased with them.

## What changed

### R-1: starvation (`src/lib/calls/transcripts.ts` `sweepTranscripts`)

- **Both queries use inner embeds** (`calls!inner(…, clients!inner(pack_key, deleted_at))`) with `.is("calls.clients.deleted_at", null)`. A Deleted client's row is never selected.
- **Query (a) takes the rows looked at longest ago,** ordered by `updated_at`.
- **Every row it looked at that is still `requested`** (still queued or in progress at Twilio, no credentials, or a Twilio or database error) is touched with `update … set status = 'requested' where status = 'requested'`. `set_updated_at` then moves it to the back. The thread reads `created_at`, so nothing on screen changes.

### R-2: refresh back-off (`src/lib/calls/words.ts`, `call-notes.tsx`)

**Timing:**
- `TranscriptView` gains `late`:
  - a transcript is late after 30 minutes;
  - a summary that is still being written is late after 10 minutes.
- Refresh runs every **20 s [A]** early and every **5 minutes [A]** once late.

**One timer per page:** `refreshWhile(refresh, late)`.
- Every unsettled card registers its wanted period in a module-level map, and the shortest wins.
- Each period refreshes once (`router.refresh()`), however many cards wait.
- The interval is restarted only when the period changes.
- The last card to stop clears the timer and the `visibilitychange` listener.

**Hidden tabs:** while `document.hidden`, nothing refreshes. When the tab is shown again, it refreshes once.

### R-3: claim before summarizing

- **The claim:** each query (b) row is claimed with `update … set status = 'done' where call_id = … and updated_at = <the value read> and summary is null and summary_skip is null returning call_id`. Only the sweep that gets the row back writes the summary.
- **The bound:** query (b) also requires `created_at` within the last 24 h [A], so a summary that keeps failing on a database error is not retried for ever.

### R-5: hipaa hint (`phone-number-settings.tsx`, `connections-panel.tsx`, the connections page)

- **The line:** "Healthcare: turn this on only once your agreement with Twilio (a BAA) covers call transcripts." It is added to the switch's hint only where the client's pack carries the `hipaa` compliance flag.
- **How the page knows:** it reads `packs.definition->compliance_flags` for the client's pack version, the same test as `ai_step_facts` and `pack_hipaa`.

### R-4: go-live §12 (c) (d)

Check (d) now also asks for a real transcript of a spoken account number. The current masking keeps three forms:
- a comma-grouped number (`71,000,013`);
- tens words ("ninety three");
- runs that mix digits and words.

If Twilio writes any of these, widen the masking then.

## Tests

### Seen failing first

| Test | Failures |
|---|---|
| unit `calls/transcript.test.ts` | 5 failed: the two view tests with `late`, then three cards one refresh, late 5 minutes and early joining, hidden none plus visible once. |
| unit `connectors/twilio-card.test.ts` | 1 failed: the hipaa line. |
| integration `call-transcripts.test.ts` | 2 failed. R-1: "expected 'requested' to be 'done'" (the ready row was never reached behind 11 stuck rows plus a Deleted client's 11). R-3: "called 2 times" (two sweeps at once). |

### New tests

- **Unit:** 3 shared-timer tests (with a stubbed `document`), the `late` cases, and the hipaa hint test on the card.
- **Integration (2):**
  - **R-1:** a Deleted client with 11 old stuck rows (its Twilio account never asked), and a live client with 11 rows Twilio keeps in progress plus one ready row. The ready row is stored on the second sweep, and the stuck rows stay requested.
  - **R-3:** two sweeps at once with a slow fake AI give 1 AI call and the summary stored. A summary row stored 25 h ago is not tried.

### Gate before the rebase (one lock "R4b-3 fix 2 full gate (pre-rebase)", 17:46:02 to 18:15:08)

I waited about 2 h 15 min for lane 2's lock to be released before this run.

| Step | Result |
|---|---|
| test:db | 6786 / 138 files, PASS |
| unit | 5664 / 252 files |
| int | 777 / 77 files |
| typecheck | 0 errors |
| lint | 0 errors, 2 older ledger-mock warnings |
| build | compiled |
| gen:types | no diff |
| e2e calls, calls-out, calls-browser, calls-transcripts, conversations, design | **70/70** (6.0 min), CPU average 66.8%, no flakes |
| demo:reset | done |

### Gate on the rebased head 0682a755 (one lock "R4b-3 fix 2 full gate (rebased)", 18:24:39 to 18:54:38)

| Step | Result |
|---|---|
| db reset + seed:packs + demo:seed | OK |
| test:db | **6786 / 138 files, PASS** |
| unit | **5682 / 252 files** (C158's unit tests now included) |
| int | **777 / 77 files** |
| typecheck | 0 errors |
| lint | 0 errors, 2 older ledger-mock warnings |
| build | compiled |
| gen:types | no content diff. Line endings only (`--ignore-cr-at-eol` empty); the file was restored. |
| e2e calls, calls-out, calls-browser, calls-transcripts, conversations, design | **70/70** (5.9 min), CPU average 66.8%, no flakes |
| demo:reset | done |

**Screenshots:** none retaken. Nothing visible changed except the hipaa-only hint line, which no fixture pack shows. The r4b-3 set from fix round 1 stands.

## Deviations

1. **R-1's touch** moves stuck rows back by one tick's worth of order. A Deleted client's rows are never touched (they are not selected).
2. **R-2's one shared timer** refreshes through the first registered card's refresh function. Every card's function is the same `router.refresh()`.

## Concerns

None new. The re-review's accepted items stand:
- R-6: the Twilio deadlines are not capped by the tick;
- R-7: the sweep runs only after a successful `runEngine`;
- R-4's go-live check.

Go-live checks (a) to (e) remain for the first real call.
