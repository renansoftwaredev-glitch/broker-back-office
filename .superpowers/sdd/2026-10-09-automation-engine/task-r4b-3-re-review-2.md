# Task R4b-3 re-review 2: fix round 2

**Verdict: Approved, with one one-line fix (n1) to land before the merge.** n1 needs no re-review: a controller check of the diff is enough.

**What I reviewed:**
- task-r4b-3-fix-2-package.diff (6838402b..8de0d2d4) and task-r4b-3-fix-2-report.md;
- the rebased code on feat/automation-engine: 696fe870 (server) and 0c2c38e3 (screens) on 9955905e. HEAD is 4b706e51.

**Tests run** (`e2e.lock` was free; HEAD 4b706e51):

| Run | Result |
|---|---|
| unit `calls/transcript`, `calls/call-notes`, `connectors/twilio-card` | **31/31 passed** |
| integration `call-transcripts.test.ts` | **10/10 passed** |

No e2e and no full suites; the report's gate is test:db 6786, unit 5682, int 777, e2e 70/70 on the rebased head.

## The rebase

- **Pre-rebase and rebased code are the same.** `git diff 8de0d2d4 0c2c38e3` over every R4b-3 path is empty: `src/lib/calls`, call-notes, phone-number-settings, connections-panel, the connections page, `src/app/api`, the migrations, and the transcript integration and unit tests.
- **C152, C154 and C158 are intact.**
  - `git diff 9955905e 0c2c38e3` leaves these files identical to feat: `src/components/conversations/composer.tsx`, `src/lib/monitoring/scrub.ts`, `tests/e2e/helpers.ts` and `supabase/tests/conversation_composer.test.sql`.
  - `tests/e2e/users.ts` differs from feat only by the two seed-window lines (`>= 12`, adbbf504, now b794b1f7) and `seedRecordingNumber`.
  - Under `src/components/conversations` only `thread.tsx` differs, and only by R4b-3's lines.
- **Migrations:** 20261018172436 and 20261018184723 still sort after feat's newest (20261018012623), so no re-stamp is needed.

## Items

**R-1 (starvation): closed.**
- **Deleted clients:**
  - both queries embed `calls!inner(…, clients!inner(pack_key, deleted_at))` with `.is("calls.clients.deleted_at", null)`, so a Deleted client's row is never selected and never takes a place;
  - the integration test proves it: 11 old rows of a Deleted client, and that account is never asked.
- **Rotation:**
  - (a) orders by `updated_at`, and every row it looked at that is still `requested` is touched (`status = 'requested' where status = 'requested'`), so `set_updated_at` sends it to the back;
  - a newly eligible row (its `updated_at` is about 15 minutes old) is always older than a row touched in the last few minutes, so it is picked first;
  - when there are more than about 300 stuck rows, new rows wait at most one cycle (20 rows a minute at two ticks a minute);
  - the test has 11 stuck rows plus 1 ready row: the ready one is stored on the second sweep and the stuck ones stay requested.
- **The touch has no side effects:**
  - `call_transcripts` has only the `set_updated_at` trigger, is not in a Realtime publication, and has no audit trigger;
  - the requested view reads `created_at`;
  - the transcript route checks `status`, not `updated_at`;
  - after a store, a failure, or a race lost to the route, the touch matches nothing (the status is no longer `requested`).

**R-2 (refresh): closed.**
- **One timer per page:** each unsettled card registers in a module-level map. The shortest period wins, and each period gives one `router.refresh()`.
  - The interval is restarted only when the period changes. When a card flips to `late`, the effect's cleanup re-registers it under the new period.
  - The last card to stop clears both the interval and the `visibilitychange` listener (unit test: no listener left).
- **Back-off:**
  - pending: 20 s for the first 30 minutes, then 5 minutes until 24 h;
  - summary being written: 20 s for the first 10 minutes, then 5 minutes until 60 minutes;
  - failed or settled: no timer.
- **Hidden tabs:** `look` does nothing while `document.hidden`, and `onVisible` refreshes once on return (unit-tested).
- **Server side:** the effect runs only on the client, and the `typeof document` guards make the module safe there.
- **Worst case:** about 288 refreshes per visible page per day for a transcript that never comes (it was 4,300).

**R-3 (claim): closed.**
- **Race-safe:** the claim is `update … set status = 'done' where call_id = … and updated_at = <the value read> and summary is null and summary_skip is null returning call_id`. Under READ COMMITTED a second updater waits on the row lock, then re-checks its WHERE against the new row version. The first claim's trigger has moved `updated_at`, so the second matches 0 rows and skips.
  - **Timestamp equality:** PostgREST returns microseconds, and the integration test's claim succeeds, so the comparison works.
  - **Integration test:** two sweeps at once with a slow AI give 1 AI call and the summary stored.
- **24 h bound:** right. Each claim pushes `updated_at` forward, so `created_at > now - 24 h` is now what bounds retries.
  - **Test:** a 25-hour-old row gets no call.
- **Route's own summary:** no conflict. Query (b) waits 10 minutes after the text is stored, and the route's `after()` is over within 60 s. A row stored by the sweep's own (a) branch is summarized without a claim, but only the request that stored it summarizes it.

**R-4 (go-live note): closed.** Check (d) now asks how Twilio writes a spoken account number and names the three forms that are kept.

**R-5 (hipaa hint): closed.**
- The line shows only where the pack's `compliance_flags` hold `hipaa`, which is the same test as `ai_step_facts` and `pack_hipaa`.
- `packs` is readable by members.
- A failed read hides the line, which is safe for a hint.
- Unit tests: present on hipaa, absent otherwise.

## Open items

- **n1 (Minor; fix before the merge, one line):** a summary of three maximum-length lines can never be stored, and with the R-3 bound it is retried for a day.
  - **Where:** `src/lib/ai/step.ts` sets `CALL_LINE_MAX = 300`, and the table check in `20261018172436_call_transcripts.sql` is `char_length(summary) <= 900`. Three lines of 300 plus two line breaks make 902.
  - **What happens:** the store fails with 23514, a DbError and not an AiError. `summarizeCall` logs it and stores no skip code, so the I-1 (b) sweep claims the row again every 10 minutes until `created_at` is 24 h old.
  - **Cost:** up to about 140 attempts, each taking `usage_take` (a written reply on a counted plan) and a Haiku call, while the thread says "Writing the AI summary."
  - **Likelihood:** low (the prompt asks for one short sentence per line), but every attempt costs.
  - **Fix:** `CALL_LINE_MAX = 298` (3 × 298 + 2 = 896). No migration is needed.
  - **Test:** a unit case where three 298-character lines pass and a 299-character line is refused.
- **n2 (accept):** a client whose Twilio is disconnected logs one "call transcript sweep: not read" line per stuck row per tick, at most 20 a minute, for up to 24 h. The lines hold codes and ids only, and rotation keeps the rows from blocking anything.
- **n3 (accept):** the hipaa hint's pack read ignores its error and hides the line.

The rulings on fix round 2's deviations 1 and 2 are both **Accept**: the touch moves stuck rows back, and the shared timer refreshes through the first registered card. The carries from the earlier reviews stand: R-6, R-7, M-7, M-8, R4c and 103d. Go-live checks (a) to (e) remain for the first real call.
