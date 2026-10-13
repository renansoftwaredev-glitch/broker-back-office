### Finding Verdicts

I read the fix diff with `git diff f65312a 6879d31`, covering packs, src and tests. Line numbers are at 6879d31. I re-ran no suites.

- **EN146, the sending-hours gap: ADDRESSED.**
  - `step.ts:886-890`: when `opens` is at or after the start of a visit still ahead, the step is skipped with `VISIT_STARTS_FIRST` and the run goes to the next node, instead of taking the `SEND_WINDOW` hold.
  - The check is shared as `visitStartsFirst` (`step.ts:957-963`) and is used by the gate-hold branch too (`:972`).
  - `test-run.ts:186-190` mirrors it, at `:226` (window) and `:249` (gate).
  - Covered by a unit test that failed first (`step.test.ts`, the sending-hours case) and by a test-run case.
- **N1: ADDRESSED.**
  - `step.ts:962`: `start > ctx.now && until >= start`. A text after the visit, in an appointment run, holds again like any text.
  - test-run uses its own clock: `start > now`.
  - Covered by the unit case "a visit that has passed, with a quiet-hours hold, still holds", which failed first.
- **N2: ADDRESSED.**
  - `packs/shared/workflows.json:82-97`: `n_ahead001` (if_else) goes on only for (booked or confirmed) and `starts_at` ≥ now. Anything else goes to `n_ended001` (exit) before `n_confirm1`.
  - Integration test "moving a cancelled, completed or past visit sends nothing": a cancelled visit moved, a completed visit moved and a past visit moved send nothing, and no run is left active.
  - The case "a booked visit ahead moved after R starts one fresh run" still passes through the guard (round-1 C/R test).
  - Side benefit: a visit booked in the past (logged after the fact) also no longer gets "is booked for".

Implementer's notes:
- **The condition value `"now"` (`conditions.ts:213`) is sound.**
  - It is compared before `instantOf`, so it never reaches date parsing.
  - It cannot be mistaken for a stored date: `instantOf` reads only `YYYY-MM-DD` or ISO strings, and a record's dates are ISO.
  - It resolves to `facts.now`, the engine's clock, so tests that move `now` stay consistent.
  - No publish check validates date values, so the template publishes as shipped.
  - One builder caveat is listed under Out-of-Scope Observations.
- **Skipping on sending hours for email steps about a visit is right.** The skip applies only while the visit is still ahead and the hours open at or after its start, so the message is a pre-visit one and would arrive late. An email sent after the start is as useless as a text. Emails after the visit are not touched (N1's `start > now`). The same reasoning made the text's email fallback skip too, since it meets the same hours.

### New Breakage in the Fix Diff

None found. Checked:
- **No double send.** The window skip writes only a `skipped` line and `apply` to the next node. Nothing was begun, and `stepAt` is checked before the window branch, so a resumed step never reaches it.
- **Gate path unchanged** apart from the shared check. The `channel === "sms"` guard stays, so an email fallback's own `CLOSED_DAY` hold behaves as accepted in re-review 1.
- **The if_else with an empty first branch falls through to `n_confirm1`.** The C/R, EN146 and EN147 integration tests all run through it.
- **`visitStartsFirst` costs at most one more appointment read per held or windowed send.** It applies only to appointment-class steps or appointment runs, and a read failure throws `DbError` like the other reads.

### Out-of-Scope Observations

- **Minor:**
  - Where: `src/components/step-card.tsx:745-746`.
  - What: if an owner opens the reminders template in the builder, the date input renders `value="now"` as an empty date box.
    - An owner who "fills it in" replaces `now` with a fixed date. Every visit after that date then passes the guard forever, and N2 silently returns once the date is past.
    - Leaving it untouched keeps `now`.
  - Fix later: show a fixed "now" choice, or a read-only "Now" chip, for a date condition whose value is `"now"`.
- Each move of a cancelled or past visit now leaves one `exited` run row ("Ended at an End step"). This is harmless: HQ counts only failed runs.

### Verdict

**Task quality:** Approved

**Reasoning:** The sending-hours gap, N1 and N2 are fixed in the shared check and the template, with tests that failed first. No new breakage was found. The one leftover, how the builder shows the template-only `"now"` value, is a Minor for later.
