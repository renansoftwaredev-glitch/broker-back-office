# Task F1-11 report (lane 2)

The implementer's harness refused the report file, so the controller saved the implementer's hand-back here unchanged in substance.

## Part A (EN760): DONE

Part A is done and the gate is green, with one load flake in `funding-portal.spec.ts`. All four part A items are met.
- Head: `f9d1ee67`, pushed as a new branch to `origin/feat/lane2-f1-11`. Nothing went to feat, main or staging.
- Package: `LEDGER\task-f1-11-package.diff` (`4970eb18..f9d1ee67`, 18 files, +328 −390).
- Screenshots: `LEDGER\design\built\f1-11\` (6).

### Commits
| Commit | Subject |
|---|---|
| 35441fbe | test(funding): F1-11 part A failing first: no deadline on either HQ, BOXES reloads step 5, a condition behind a catalogue request asked, history closes never after now |
| f9d1ee67 | feat(funding): F1-11 part A: no deadline on either HQ, BOXES reloads step 5, a condition behind a catalogue request asked, history closes never after now |

### Each item
- **(a) C482, the deadlines off both HQs: met.**
  - Funding HQ no longer reads `state_deadlines_due` or `state_deadlines_skipped`. Needs you has no deadline lines, no Mark as done or Does not apply buttons, no official-source links and no "Not applying" list.
  - Its empty text is now "Nothing needs you today: no file is stuck." With the lender hub it ends "…and no lender needs upkeep."
  - Agency HQ no longer reads `state_deadlines_due` and has no "Open deadlines" line.
  - In `attention.ts`, `DeadlineNeed`, the `deadline` kind and its place in the order are gone. The call is now `needsYou(clients, stuck)`.
  - In `attention-list.tsx`, the deadline icon is gone, along with the props only deadlines used.
  - `components/funding/deadlines.tsx` is deleted. `lib/funding/deadlines.ts` is kept.
  - No screen links to `#needs` for a deadline. The anchor stays for the documents tile.
  - `deadlines.spec.ts` keeps three checks: the install words, the registrations page's "Deadline marked done" and the manifest.
  - A new check covers both HQs, also at 390 px. It uses a client with deadlines due, one marked not applying and one marked done.
  - `funding-hq.spec.ts` gained a check. `hq.spec.ts` is unchanged, because its agency has no funding client.
- **(b) C478, step 5 reloads on BOXES: met.**
  - A pure `signRefusal(code, message)` in `sign-step.tsx` reloads on both CHANGED and BOXES.
  - The e2e adds a fee terms box after the page loads. Sign and send is refused with BOXES and nothing is written. The box then shows unticked with its fee words, and the third press signs.
- **(c) C480, lane 2's band part: met.**
  - A live Requested lender condition now goes in the lenders' press while a catalogue request makes the item read asked. The card keeps its Remind.
  - `stipItem` now counts live conditions only.
  - The e2e uses a co-owner deal with "Photo ID, owner 2 of 2" open. The band offers "Ask Dana for a photo ID for each owner". Send marks the condition `asked_of_client` and queues 4 stip emails on one link.
  - Remind's template is left for part B.
- **(d) C483: met.**
  - Each history file gets a `fundedAt`: 11:00 on the funding day, or now if that is earlier. The seed writes it for the close and the move to Funded.
  - The date-plan unit gains a Jan 1 08:00 New York clock.
  - The demo e2e's order query now flags any record dated after now.

### Failing first (35441fbe, against 4970eb18's code)
- Unit: 4 files, 7 failed and 179 passed.
- e2e, each file alone:
  - deadlines: 1 failed. Agency HQ showed "Texas: register… Open deadlines".
  - funding-hq: 1 failed. It showed "State deadline Texas… Mark as done".
  - funding-deal (C480): 1 failed. The press button was absent.
  - funding-apply (BOXES): 1 failed. The fee box never appeared.
- C483's after-now line cannot fail on Nov 10. It was proven in a rolled-back transaction instead, by moving one close and one move into the future.
- Mutants: 10 of 10 killed (`scratchpad\f1-11\mutants.txt`).

### Gate
- Lock: held 16:59:14Z to 17:32:39Z, with no gap.
- Whole unit: 443 files, 10,230 of 10,230.
- Typecheck: clean. Lint: 0 errors, plus the 2 known warnings.
- `demo:seed` ×2: both refused "already exists" before any write. `demo:reset` ×2: both passed.
- e2e run 1 (9 specs, `--workers=1`): 80 passed, 1 failed, 6 did not run.
  - Clean in run 1: deadlines 2, demo-funding 10, document-link 9, funding-apply 5, funding-deal 19, funding-hq 9, hq 12, navigation 11.
- Flake: `funding-portal.spec.ts` failed twice, on different tests.
  - Run 1: `:204` waited 5 s for the closed heading.
  - First alone run: `:319` hit the 30 s timeout.
  - Second alone run: 10/10. Settled as a load flake; neither test touches the changed code. CPU was 57%.
- C420: 71 screenshots restored, none committed.

### Concerns
1. Two stale comments remain: `lib/funding/hq.ts:208`, and the header of `lib/funding/deadlines.ts`. F1-2j fix round 2 fixed the latter on lane 1.
2. `markDeadlineDone`, `setDeadlineSkip`, `deadlineLine` and `skippedLine` have no screen caller left. A later task drops them.
3. Step 5's BOXES words, "If a box is missing, open the page again", are now slightly stale, since the page reloads itself.
4. Until F1-2j merges and part B fixes the template, Remind on the co-owner item sends the stip email and is refused FN010.
5. No `.superpowers` file was committed by lane 2. The controller commits the report, the package and the screenshots.
6. Not checked: C483's after-now check inside its real window (Jan 1 to 3, before 11:00 New York).
