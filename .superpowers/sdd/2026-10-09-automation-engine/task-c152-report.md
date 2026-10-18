# Task C152 report: steady Conversations e2e under load (lane 2)

**Status: DONE_WITH_CONCERNS.** Branch `feat/lane2v` (base 74f617a4), commit **cee30189**, not pushed.

## Root cause: one product race behind both flakes

Both flakes come from the same product bug, in `insert()` in `src/components/conversations/composer.tsx`. That function is shared by the `/` saved-replies picker and the `@` mention picker.

On Enter (or a click on an option), `insert()` put the new words into state, so React rewrote the textarea's value. Setting a value moves the caret to the end. `insert()` then moved the caret to "after the insert" in a `requestAnimationFrame`. On a busy PC or a slow phone, that frame can come after the next keys. Those keys land at the end, then the late frame pulls the caret back in front of them, and the keys after that go in at the wrong place. A person typing fast on a slow phone hits the same thing.

- **:647 (the @mention note test).** The gate showed "…@…staff@example.com bout the rattle, pleasea". The "a" typed right after Enter went in first. The late frame then put the caret back in front of it, so "bout the rattle, please" went in before the "a".
- **:349 (the `/` picker shows 0 options).** After a reply is inserted at the end, the test types " /". The space goes in, then the late frame puts the caret back in front of it. The "/" then lands right after "soon." with no space before it. `slashAt` only opens the picker for a "/" at the start of a word (`(^|\s)\/`), so the picker stays closed and the listbox has 0 options. This is exactly the symptom the R4b-2 and Merge 98-4 gates saw ("after a reply is inserted, ' /' showed 0 saved replies").

So this was a real product race, not only the test.

**Evidence:**
1. Under load before the fix: two runs of the original test failed with the exact gate string (below).
2. A deterministic reproduction on the unfixed code: animation frames made 300 ms late, with typing that spans one frame.
   - `:349` failed with "Expected: 5, Received: 0" at the `toHaveCount(5)` after " /".
   - The note test failed with `Received: "Call her back after 3 @e2e-conversations-team-staff@example.com bout the rattle, pleasea"`, the gate's exact string.
3. With the fix, the same strict tests pass.

## The fix (cee30189)

**`composer.tsx`, `insert()`:** the state change now runs inside `flushSync` (already used in `offer-form.tsx`, `proposal-editor.tsx` and `proposal-link.tsx`). The new words are on the page when it returns. The caret is then set right away, inside the same key or mouse handler, with no `requestAnimationFrame`. No key can come in between.
- No other behaviour changed: same text, same caret position, picker closes, focus stays in the box.
- WCAG is unchanged: the combobox, the listbox and `aria-activedescendant` are as they were.

**`tests/e2e/conversations.spec.ts`:** the tests stay strict and now catch this race every time, with no sleeps and no longer timeouts.
- `lateFrames(page)` makes each animation frame 300 ms late (a slow phone).
- `nextFrame(page)` waits for one frame through that same late path, so any earlier frame has run.
- The `/` test types " ", waits a frame, then types "/", and still expects 5 replies.
- The note test types "a", waits a frame, types "bout the rattle, please", and checks the box holds the exact words. It used to check only the inserted mention before typing.

## Before and after (`--repeat-each=5`, both tests, under the e2e lock, CPU sampled every 15 s)

The PC was already near 100% before my burner. TextInputHost, Discord, Docker, Codex runtimes, and lane 1's dev server and suites were all running. The burner is `node` with N busy worker threads.

| Run | Code | Burner | CPU avg (samples) | `/` test (:349/:358) | note test (:647/:659) |
|---|---|---|---|---|---|
| before | 74f617a4 | 6 threads | 99.97% (62) | **3/5 failed**: 30 s timeouts (twice on the Cara radio at :411, once in axe at :378), not the race | **5/5 failed**: **2 the race** ("bout the rattle, pleasea"), 2 "Note added." not shown within 5 s, 1 whole-test timeout |
| before2 | 74f617a4 | 3 threads | 100% (20) | 0/5 | 1/5 failed: whole-test 30 s timeout at `other.close()` |
| red (late frames, no burner) | test only | 0 | — | **failed: 0 options** | **failed: "bout the rattle, pleasea"** |
| green (late frames, no burner) | cee30189 | 0 | — | pass | pass |
| **after3** | cee30189 | 3 threads | 99.5% (22) | **0/5** | **0/5** |
| after6 | cee30189 | 6 threads | 99.98% (49) | 5/5 failed, all 30 s timeouts (Cara radio at :423 three times, `page.goto`, one bare timeout), none the race | 5/5 failed, all slowness: "Note added." 5 s twice, Edit-the-note click and Save-close timeouts, a page title wait. Each one is after the new strict value check, which passed |

**Summary:**
- Race failures went from 2 seen under load (plus every run with late frames) to **0**.
- At the load level the gates saw (3 extra threads, 99.5–100%), the result is **0/10 after**.
- At 6 extra threads, the PC is so saturated that page loads and server replies miss Playwright's 30 s and 5 s budgets. This happened both before (6 of 8 failures) and after (10/10).
  - Those failures are slowness, not ordering. In every after6 run that reached the pickers, the strict keystroke checks passed.
  - I did not raise any timeout (brief: "no longer timeouts as the fix").

## Gate (lane-2 checkout, cee30189)

- `npm run typecheck`: clean.
- `npm run lint`: 0 errors, 2 warnings (the old ledger mock sources, as before).
- `npm test` (unit, under the lock): **247 files, 5619 passed**.
- `tests/e2e/conversations.spec.ts` whole, under the lock: **16 passed** (2.5 min, CPU avg 78.6%).
- `npm run demo:reset`: done after the last e2e (exit 0).
- test:db and int were not run: no SQL or server code changed.

## Concerns

1. **Saturation timeouts (not this race).** With 6 extra busy threads on a PC already at ~100%, both tests miss the 30 s test budget and the 5 s expect budget, before and after the fix. A gate at that load can still fail these two long tests, and others, on timing.
   - Ruling proposal: treat a failure that is only a timeout at ≥99% CPU as load, by the EN267/EN291/EN306 evidence pattern. A wrong value or wrong order is never treated as load.
   - Cost: a real slowdown could hide behind it.
2. **`[WebServer] could not load the STOP in force { code: '42501' }`.** This server log appeared twice in each 6-thread run, before and after the fix, and in no lighter run. It is a permission refusal under saturation (probably a request whose session had not loaded). Not traced; I did not find the string in `src` by a literal grep. Worth a look in C142.
3. **The same `requestAnimationFrame` caret pattern exists in `src/components/text-with-values.tsx`** (`put`, lines ~168 and ~274). There a value is inserted from a menu, and focus comes back to the field only in that frame, so keys typed before it do not go to the field. That is a different case, and I did not change it. It is a candidate for the same `flushSync` treatment if a flake shows up there.
4. **Lane 1 shared the PC throughout** (its R4b-2 fix round 1 gate: test:db, int, calls-browser e2e). Every one of my Playwright runs and the unit run waited for the lock and held it. My burner and samplers are stopped, and no dev server of mine is left on port 3200.

Ruling proposals (unnumbered): the one in concern 1.
