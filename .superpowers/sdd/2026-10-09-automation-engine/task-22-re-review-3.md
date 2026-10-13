# Task 22 re-review 3 (fix round c29cae2..09dbb12)

I read the fix diff (`task-22-fix3-c29cae2..09dbb12.diff`, one commit, 5 files) and the "Fix round 3" report section. The report names the covering tests and shows RED (definition.test + step.test: 4 failed / 162 passed; fitSubject ×3 "not a function", N2 edge ×1 stopped with WAIT_PASSED) and GREEN (166 in the two files, unit 4237, int 219, typecheck and lint clean, workflows.spec 37). I did not re-run anything. Line numbers are at 09dbb12.

### Finding Verdicts

- **EN110 (all-appointment triggers → "Who it runs for" = Appointment): ADDRESSED.**
  - The rule (`src/lib/automation/definition.ts:371-381`): a `contact` subject becomes `appointment` when the new trigger list is all `appointment.*` and the previous list was not. Otherwise the original shared-subjects rule applies unchanged.
  - The wiring (`src/components/workflow-builder.tsx:126`): `setTriggers` passes `current` as `previous`. Its three uses are change kind (:196), remove (:200) and add (:214). "Who it runs for" is set through `setSettings`, which never calls `fitSubject`, so a later manual Contact pick sticks.
  - Tests (definition.test.ts:715-737): all-appointment from empty and from `contact.created` gives appointment; mixed triggers stay contact; schedule gives client; a manual Contact pick survives a later all-appointment edit. The definition default stays `contact`.
- **N2 edge (until == set ≤ now must go on): ADDRESSED.**
  - `src/lib/automation/step.ts:458`: an early claim past its time follows `passed()` only when `until < set` (moved earlier). An unchanged time (`until == set`) goes to the next node.
  - If `set < until ≤ now`, it re-arms once in the past and goes on at the next claim, unchanged from earlier rounds.
  - Test: step.test "claimed early by the database's clock but after its time by ours, an unchanged appointment goes on, whatever if_passed says" (if_passed `exit`: apply to next, no stop). The round-2 moved-earlier test (WAIT_PASSED) is kept.

### New Breakage in the Fix Diff

- **None.**
- **Callers keep their behaviour.** `git grep fitSubject` at 09dbb12 shows one caller, `workflow-builder.tsx:126`, plus the tests. For any list that is not all-appointment, the function body is the old one, moved verbatim. `definition.ts` already imported `triggerSpec` (:6) and `SUBJECT_TYPES` (:8), so the move adds no new import or cycle.
- **Saved subjects are not rewritten on load.** `fitSubject` runs only inside `setTriggers`. `parseDefinition`, the builder's initial `useState`, and publish do not call it. An existing contact workflow on appointment triggers keeps `contact` until someone edits its triggers, and even then only when the edit turns a not-all-appointment list into an all-appointment one.
- **Templates are unaffected.** No gallery, pack or apply path calls `fitSubject`, and template definitions carry their own `settings.subject`.
- **Acceptable by the ruling's wording:** a person who picked Contact, then made the triggers mixed, then made them all-appointment again gets Appointment again. That is the change into all-appointment that EN110 names.
- **Thin coverage:** no e2e covers the builder's switch. The wiring is one line and the logic is unit-tested.

### Out-of-Scope Observations

- Unchanged from re-review 2, and accepted by EN110: existing contact-subject workflows, and ones a person deliberately sets to Contact, still read "the contact's next booked or confirmed appointment". An after-visit wait there exits NO_APPOINTMENT. EN110 makes Appointment the default; a person's deliberate choice is respected.
- M1, M4, M5 and M7 remain deferred; M6 is recorded only.

### Verdict — **Fix round:** All findings addressed, no new Critical/Important breakage

EN110 and the N2 edge are both fixed with named tests. The moved `fitSubject` keeps its one caller's behaviour outside the new all-appointment case, saved subjects and templates are untouched, and I1, I2, M2, M3, N1 and N3 still hold (none of their lines change in this diff).
