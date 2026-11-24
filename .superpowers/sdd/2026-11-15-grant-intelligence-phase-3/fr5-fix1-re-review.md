# FR-5 fix round 1 re-review (commit bc8c130b3)

Read only. I ran throwaway `npx tsx` probes from the scratchpad (deleted afterwards) and no suites. `git status` shows only the two
changes that were there before I started (`progress.md`, `tests/grants/evals/v1/recorded/live-2026-11-24/`).

### Verdicts

| # | Verdict | Evidence |
| --- | --- | --- |
| F-1 | ADDRESSED | All 26 `removed` rows of `strip-cases.json` match `grantSafe` exactly; all 20 `kept` rows are unchanged. All 12 review leak rows are in `removed`. New variants removed: `ssn-123-45-6789`, `ein: 12 3456789`, `SSN : 123-45-6789`, `SSN :-123-45-6789`, `IBAN GB29 NWBK 6016 1331 9268 19`, `iban gb29nwbk60161331926819`, `SS# 123456789`, `SS#123-45-6789`, `Tax ID No. 12-3456789`, `tax id no. 12-3456789`, `Social-123-45-6789`, `Acct-0001234567`, `Account: ACCT-0001234567`, `Routing: ABA-021000021`, `CARD-4111111111111111`, `Member-123456789`, `Bank acct x-0001234567`, `CHK-0001234567`. In every case `grantSafe` equals `fundingSafe`. |
| F-2 | ADDRESSED | Removed: `Date of Birth\n07/04/1969`, `DOB:\n 07/04/1969`, `Date of birth:\r\n07/04/1969`, `Birth (age 55): 07/04/1969`, `Born (age 55) on July 4, 1969`, a 40-dot and a 64-dot leader. A blank line between label and date is not crossed (see New leaks). |
| F-3 | ADDRESSED | The 3 reviewer removed rows are removed. All 6 kept rows, plus the 2 applicant/member rows, stay. `Owner: Jane Doe, 07/04/1969; incorporated 03/15/2004` removes only the first date. Founding, registration, incorporation, formed, opened, since and appointed dates with their word stay, also when a role word is in the line. Two small over-removals are listed below; they fail closed. |
| F-4 | ADDRESSED | `Project period 2024-01-01 - 2024-12-31` becomes `2024-01-01-2024-12-31`; `Fiscal year 07-01-2024 - 06-30-2025`, `07/01/2024-06/30/2025`, `Start 2024-03-15 2025-03-14`, a three-date column, a comma list, `Period: 01/01/2024 to 12/31/2024`, `Award 2019-67017-29112` and `Grant No. 2012-2003041` all stay with their digits. |
| F-5 | ADDRESSED | `REMOVED_MARKER = /\[\s*removed\s*\]/i` (`quote-check.ts:31`) is used at `quote-check.ts:152` (claim, quote, raw value, typed value) and `check-brief.ts:185` (`text`, `needed_other`). No `includes("[removed]")` is left in either place. |
| F-6 | ADDRESSED, with two gaps (New findings N-1, N-2) | `last_code` is the newest run's `error_code`, counted only when `retried_at` is null or older than the run. The `.order("id")` plus `Map` keeps the newest run per document. An `AI_OFF` run is written with that code (`extract-document.ts:148`). RLS is unchanged: the query goes through the user's client, and `grant_ai_runs_select` still applies. |
| Kind gating | PASS | `fundingSafe` path: `mask`, `LABELLED_DATE` and `ANY_DATE` are the origin's code and are unchanged. The diff removes no line of `funding-input.test.ts` (7 added lines). `birthYear` gains an `age` parameter before `now` (default 15, so `fundingSafe`'s call `birthYear(date)` behaves as before). Origin lines the diff touched in `funding-input.ts`: the `birthYear` line, the header comment of the KEPT_RUN block (my range counts the `keptRun` and `KEPT_RUN` lines, which are FR-aw's), and the two shared lines in `strip` (`labelled` and the `return`), now branched on `grant`. `step.ts` is untouched. |

### New leaks found

None that reaches the model under the ruling's accepted gaps, except these two split-label cases (low risk, same family as F-2):
- `Date of birth\n\n07/04/1969` (blank line between label and date; `\r\n\r\n` too). `fundingSafe` removes it, `grantSafe` does not.
- `Birth\n(age 55)\n07/04/1969` (label, age and date on three lines).

Both come from the gap rule `\n(?!\s*\n)`, which refuses a blank line. A form with a blank row between label and value is rare but real.

### New findings (not leaks)

- **N-1 Important (dead end): a document that failed on AI off keeps no Try again after AI is turned back on.** `documentView` shows
  `AI_OFF_WORDS` with `actions: []` whenever the newest run is `AI_OFF` or `AI_JOB_OFF_*`, and nothing looks at the switch's current state.
  `last_code` stays set until a newer run or a retry, and a retry is the only thing that makes a run. I found nothing in `src/lib/grants`
  that re-queues a document when AI comes back on. So after an owner turns AI on, the row still says "turn it back on" and offers no button;
  staff can only enter the facts by hand. Fix: keep `retry` in `actions` and change only the words (the retry fails once if the switch is
  still off, and says why); or pass the current switch state into `documentView`.
- **N-2 Minor: the F-6 words reach only owners and admins with a second factor.** `grant_ai_runs_select` (`20261124000026_grants_security.sql:95`,
  L1) uses `private.admin_client_ids()` (owner or admin, `aal2`). For anyone else the query returns no rows, `last_code` is null, and the
  panel shows the old "Try again" text. The page `documents/page.tsx` is open to other staff. This is the old behavior, not a leak, but the
  people who most need the words cannot see them. The words say "an owner or admin can turn it back on", which is the message that non-admin
  staff need. Fix: read the code through a definer function or a view, or accept and record it.
- **N-3 Minor over-removal (fails closed):** `Owner Jane Doe, est. 03/15/2004` (the stem list has "establish", not "est."), and
  `Principal place of business 03/15/2004` ("principal" is read as a person). `Owner information 03/15/1975` is also removed (the date is a
  working-age birth year; "information" is not an event). Add `est\b` to the event list, or drop "principal" from the roles.

### Verdict

**Changes needed, but none of the six findings is open.** F-1 to F-5 are closed with the strings checked, and F-6 works as written. The new open
item is N-1, a dead end that the F-6 change creates; it needs a one-line fix. N-2, N-3 and the two blank-line split labels are minor and can be
accepted by ruling.

Open: 0 Critical, 1 Important (N-1), 3 Minor (N-2, N-3, blank-line split labels).
