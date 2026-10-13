### Finding Verdicts

The fix diff (`task-23-fix2-687cf61..5d0c276.diff`) was read in full. Suites were not re-run, so the gate counts in the report are unverified.

- **Re-review 1 Minor (the 5-minute margin could run an "N minutes before" step after the visit starts when N < 5): ADDRESSED.**
  - **Evidence:** in `src/lib/automation/step.ts` `runRecordWait`, the on-arrival branch now computes `margin = w.offset_minutes < 0 ? Math.min(ON_TIME_MS, -w.offset_minutes * MINUTE) : ON_TIME_MS`. The test is `until >= ctx.now - margin` (diff hunk @@ -452, new lines 462-464).
  - **Why it works:** for a negative offset, `until = start + offset` and `margin ≤ -offset`. So `until >= now - margin` implies `start >= now`: the step runs at the start at the latest, never after it.
  - **Covering test:** `tests/unit/automation/step.test.ts` (new test after line 582), "a wait a minute before the visit reached 3 minutes late follows if_passed":
    - Offset −1, start = NOW − 2 min, so until = NOW − 3 min and the margin is 1 min.
    - The run follows `if_passed: skip` to `n_after001`.
  - **RED/GREEN:** reported as 1 failed / 96 passed, then 97 passed. The test fails against the old code, because a 5-minute margin would go on to `n_remind01`.

### New Breakage in the Fix Diff

None.
- **Offsets ≤ −5 min:** `Math.min(5 min, ≥ 5 min)` = 5 min, the same as before. The existing −120 test (2 h minus 30 s goes on; 1 h late follows if_passed) is unchanged and still covers this.
- **Offset 0 and positive offsets:** margin = `ON_TIME_MS`, the same as before.
- **Armed waits and every other wait kind:** untouched. Only the one on-arrival line changed.
- **SQL:** no change.

### Out-of-Scope Observations

1. An offset-0 wait ("when the appointment starts") still gets the full 5-minute margin after the start. That is unchanged and fits a step meant for the start itself. No shipped template uses it.

### Verdict

**Fix round:** All findings addressed, no new Critical/Important breakage.
