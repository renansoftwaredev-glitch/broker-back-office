# Task C152 review: steady Conversations e2e under load (lane 2)

**Verdict: Approved.** Commit cee30189 on 74f617a4 (`feat/lane2v`), 2 files, +26/-8. Read-only review: no test runs (the lock was held by another lane). Static reading of the diff, `composer.tsx` in full, the two tests, and `text-with-values.tsx`.

## Root cause: confirmed real

The cause is in `src/components/conversations/composer.tsx:187-200` at 74f617a4. `insert()` called `setBox` and `setPicker` inside the keydown or mousedown handler. React commits that discrete update before the next key task, and it writes a new `value` to the textarea, which puts the caret at the end. The `requestAnimationFrame` then called `setSelectionRange(end, end)`, using an `end` worked out before any later key.

Any key that arrives between the commit and that frame goes in at the end. The late frame then pulls the caret back in front of it, so the keys after it land in the wrong place. Both gate symptoms follow from this:
- Note test: "…bout the rattle, pleasea".
- `/` test: the "/" lands before the space, so `slashAt` (`(^|\s)\/`, :86) never matches and the picker shows 0 options.

A person on a slow phone hits the same thing, so this is a product bug, not only a test problem. The deterministic red run reproduces the gate's exact string and the "Received: 0", and the green run passes on the fixed code. That is the decisive evidence.

## The fix: correct, no new problems found

`composer.tsx:194-199`: `flushSync` around `setBox` and `setPicker`, then `focus()` and `setSelectionRange` run straight away.

- **flushSync is safe here.** `insert` has only two callers, both React event handlers: `onKeyDown` Enter at :212 and the option's `onMouseDown` at :412. Neither runs during render or commit. React's "flushSync was called from inside a lifecycle method" warning only fires in Render or Commit context, so it cannot fire here. There is no nested render. The callback holds only state setters plus the localStorage draft write in `change`/`changeNote` (:125-133), which is safe in a callback. The repo already uses the same pattern in event handlers: `offer-form.tsx:146,155,228`, `proposal-editor.tsx:106`, `proposal-link.tsx:64`.
- **Caret.** `caret` is read (:189) before the flush, so `text` and `end` are the same as before. The caret is now set in the same task as the value write. No key task can come in between, which closes the race for both an insert at the end and one in the middle.
- **Combobox and listbox (WCAG).** The picker closes in the same flush, so `aria-expanded` turns false and `aria-activedescendant` is removed (:381-382) before focus moves. The listbox is `hidden` (:400). A screen reader is never pointed at an option id that has been removed. Roles, names and the option ids are unchanged. `focus()` does nothing when the box already has focus (keyboard path). On the mouse path, `preventDefault` on mousedown (:411) still keeps focus in the box. `onBlur` (:393) is not triggered.
- **Mobile keyboards.** Equal or better. iOS Safari only raises the keyboard for a `focus()` made inside the user's gesture. The old frame-delayed `focus()` was outside the gesture, and the new one is inside the mousedown. On Android IMEs, the value change and the caret change now arrive together instead of a frame apart.
- **IME and composition.** No change from before. The value was already written during the same event; only the caret move is earlier now. See m1 for an older gap.
- **Undo.** No change. React's programmatic `value` write was never a native undoable step, before or after.

## The e2e helpers: they reproduce the race, and mask nothing

`tests/e2e/conversations.spec.ts`:
- **`lateFrames` (:56).** Each frame callback runs 300 ms after the real frame. React's scheduler does not use frames (it uses MessageChannel), so only the app's own frame code is slowed. That is exactly the code under test.
- **`nextFrame` (:62).** Its frame is requested after `insert`'s frame and goes through the same delay. Timers with the same delay fire in the order they were set, so it resolves only after any earlier frame has run. That is what makes the red run deterministic.
- **The `/` test (:381, :393).** Typing " " then waiting a frame then typing "/" is the minimal sequence that fails on the old code. The test still expects 5 options and still checks ArrowDown and `aria-activedescendant` (:395-396).
- **The note test (:666, :677-679).** It types "a", waits a frame, then types the rest. The test is strict:
  - The final exact-value check (:679) replaces the old intermediate check, and it still asserts the full mention text.
  - The old check was also an accidental sync point, which hid the race.
- **No timeout was raised.** The diff has no timeout edits, and `playwright.config` is untouched. A failure in a later step still shows up as a failure: the frame delay can only make things slower, never hide an error.

## Findings

None blocking.

- **n1 (nit, test hygiene).** `conversations.spec.ts:56`: the patched `requestAnimationFrame` stays until the page navigates.
  - What it affects in each test: the steps after the picker. In the `/` test that is the counter, drafts and row clicks, until `page.reload()`. In the note test it is Edit/Save/Delete. Each of those frames is 300 ms late, which adds a little to the risk of hitting a budget under load. In these two tests the only app frame code is `inbox-list.tsx:251` (bulk actions, a different test), so the real impact is near zero.
  - Also: `cancelAnimationFrame` cannot cancel a callback whose real frame has already fired.
  - Fix: save the original function and put it back once the picker steps are done. Optional.
- **m1 (minor, older than this task, not caused by it).** `composer.tsx:202-214`: `onKeyDown` does not ignore `event.nativeEvent.isComposing`.
  - Effect: with a picker open, the Enter that confirms an IME candidate (Chrome sends key "Enter" with `isComposing` true) inserts the option instead of confirming the word.
  - `text-with-values.tsx:265` already guards this.
  - Follow-up: one line, `if (event.nativeEvent.isComposing) return;` at the top. It is out of scope for C152 (the rule was no behaviour change beyond the race).
- **m2 (minor, about the evidence).** At the 3-thread load, the race did not appear before the fix either (before2: 0 race failures in 10). So "after3 0/10" alone does not prove the fix. The deterministic red-to-green run and the 2 race failures in before6 do. The report's conclusion stands; just do not cite after3 alone as the proof.

## Concern 3: text-with-values.tsx

Not the same race. Someone could still hit a milder, different issue there.

- `put` at :274-277 (one-line field) and `ValueComposer.put` at :165-169 run from a Personalize menu item (:309). When they run, focus is on the menu, then back on the Personalize trigger. It is not in the field.
  - So a key typed before the frame never reaches the field, and nothing can be reordered in it.
  - In `ValueComposer`, `replace` redraws from text worked out at `put` time. That would only drop a key that had reached the field, which cannot happen while focus is on the menu.
- What someone can hit on a slow device: picking a value and typing at once loses the first key or keys, because they go to the trigger. A Space or Enter there would open the menu again.
- `put`'s frame is also only loosely ordered against the menu's own timer that returns focus to the trigger. If the menu's timer runs second, focus ends on the trigger and not in the field.
- Ruling: no change in C152. Log it as a low-priority follow-up: flushSync the value change, and focus the field from the menu's close-focus hook instead of a frame. Do it if an owner or a flake reports it.

## Concern 2: the 42501 log

It is in the source. The literal grep missed it because the label is passed separately from the "could not load" prefix:
- `src/lib/conversations/inbox.ts:162`: `contact_texts_stopped` RPC.
- `src/lib/conversations/inbox.ts:169`: `rows(stopped, "load the STOP in force")`.
- The same pair is in `src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx:106/131`.

The RPC is defined in `supabase/migrations/20261013053455_contact_dnd_fixes.sql`. Hand this to C142: under saturation, `readComposer` sees a 42501 from that RPC, most likely because its access check found no session yet. It is not a C152 issue.

## Ruling on concern 1 (timeout-only failures at ≥99% CPU count as load)

**Accepted, with conditions.** A Playwright failure counts as load, not a regression, only when all of these hold:

1. It is a timeout: the test budget, or an expect's budget. For an expect timeout, the "Received" value must be the state before the change (empty, the old text, the element missing). It must never be a different value.
2. The CPU sampler shows an average of 99% or more during that run, and the report records it.
3. The same test, re-run alone under the lock at normal load with `--repeat-each=3`, gives 0 failures. The report records that re-run.
4. If the same test step times out in two gates in a row at normal load (under 99%), treat it as a real slowdown and investigate it.

A wrong value, a wrong order, a wrong count, or an axe violation is never load, whatever the CPU. No timeout may be raised to make a gate pass.

Conditions 3 and 4 answer the cost the report names: a real slowdown cannot hide behind the load rule for long.

## Gate (from the report, not re-run here)

| Check | Result |
|---|---|
| typecheck | clean |
| lint | 0 errors, 2 old warnings |
| unit | 247 files, 5619 passed |
| conversations spec, whole, under the lock | 16 passed |
| race failures, deterministic | red before the fix, green after |
| at 3 extra threads | 0/10 after the fix |
| `demo:reset` | done |

Approved to cherry-pick. n1 and m1 are optional follow-ups.
