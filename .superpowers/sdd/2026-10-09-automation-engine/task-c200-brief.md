### Task C200 + C198: Change links in the booking emails, and the form method clean-up (LANE 2; Rulings EN408, EN410)

**Branch.** In `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, run `git fetch origin && git switch -c feat/lane2-c200 origin/feat/automation-engine`. The base is a628175d, or newer if feat has moved; the controller gives the sha.

**C200 (EN408):**
- The packs' "Appointment reminders" EMAIL templates carry the reschedule and cancel links: the confirmation and the 3-day reminder, with `{{appointment.reschedule_link}}` and `{{appointment.cancel_link}}`.
  - The sentence is dropped whenever no change is open for that appointment: no calendar (Calendly, Google, staff-made), both switches off, or past the "until how long before" window. Do this the way the pay link's sentence is dropped today; find that pattern first.
  - Texts keep "Reply R" unchanged.
- When "Confirm new bookers" is ticked: send an email confirmation as well as the text. The email may go during quiet hours (quiet hours are for texts), and the text still waits for the morning (m3 from the R5b-3 review).
- Every template change passes Task 100's template lint and `claimProblems`, with no AI or tool names. Bump each pack you change one past feat's version, and update the pins.
- Update `allowRescheduleHint` (lane 1's R5b-3 reworded it per EN408) to say the confirmation and reminder emails carry the links, but only if R5b-3 has landed on feat by your gate. Otherwise leave a note in the report.
- Tests: the template renders with the links when a change is open and without the sentence otherwise (each closed case); the email plus the held text; the lint passes.

**C198:** remove `method="post"` from forms that use a function action, where React sets the method: the partner portal's forms that gave the hydration warning, and `/b/confirm` (R5b-2). Check every page in `src/app` with a function action plus `method=`. Run the affected e2e specs, and check the dev server log for the hydration warning, before and after.

**Rules:**
- Never `git add -A`. Never stage `supabase/config.toml`, `tests/unit/scripts/demo-safety.test.ts` or `.superpowers/`.
- Migrations only via `npx supabase migration new <name> </dev/null`, if any are needed.
- EN292: every full suite and every Playwright run takes `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`.
- Under load, sample the CPU, run each failed file alone once, and report.

**Gate, run each once:**
- test:db
- unit
- int (verbose to a file)
- typecheck
- lint
- build
- gen:types
- the e2e specs for booking-after, booking-page, partners and templates (if one exists), plus the WHOLE e2e suite once
- demo:reset

**Report:** LEDGER\task-c200-report.md. Push feat/lane2-c200 when green.
