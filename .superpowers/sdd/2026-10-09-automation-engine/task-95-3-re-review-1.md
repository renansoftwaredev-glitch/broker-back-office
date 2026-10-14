# Task 95-3 re-review 1 (fix round 1, EN208)

Scope: I1, I2 and m1–m10 from `task-95-3-review.md`, plus any breakage in the fix diff (`task-95-3-fix1-2a1ad15..00e5246.diff`, base 2a1ad15c, head 00e52463).

How it was checked:
- Read-only. No suite re-run.
- One focused check: a standalone Playwright Chromium page in my scratchpad, with no app, no stack and no ports. It ran the new `readValueNodes`, `draw`, `caretIn`, `placeCaret`, `splice`, the Enter handler and the cut handler, copied as written, against real key presses.
- I compared the refreshed screenshots in `design\built\95-3`.

### Finding Verdicts

- **I1 (paste lost blank lines): ADDRESSED.**
  - Paste now goes through the stored text:
    - `text-with-values.tsx` `splice` reads the field, splices at `caretIn` and redraws through `replace` (diff l.423-429).
    - `onPaste` calls `splice(…)` (l.482).
  - An Android Enter is handled: `beforeinput insertParagraph` becomes `splice("\n")`, guarded by `!event.isComposing` (l.450-453).
  - `readValueNodes` (`flow.ts`, diff l.717-750):
    - counts an empty `<div><br></div>` line;
    - skips the extra line after a `<br>` that comes just before a block (`broke`);
    - treats a trailing `\n` in the last text node as filler.
  - My check: typing "ab" then Enter stores `"ab\n"`; adding "c" gives `"ab\nc"`; Enter, Enter, "d" gives `"ab\nc\n\nd"`; two Backspaces give `"ab\nc\n"`.
  - My check: a drawn `x\n\nThanks\n` stays exact when "Z" and Enter are typed at the end.
  - e2e: paste of "x", a blank line and "Thanks" is stored exactly, also after a reload (spec diff l.151, l.165).
- **I2 (lane endings): ADDRESSED.**
  - `flow.ts` `laneEnd` (diff l.772-777) matches `step.ts`:
    - exit is "stop" (`step.ts:381-382`);
    - go_to in an approval's timeout lane, aimed outside it, is "stop" (`step.ts:376`);
    - any other go_to is "back" (`step.ts:377-379`).
  - `flow.tsx` (diff l.186-210):
    - "back" draws "Goes back to Step n, up to N times, then goes on" and keeps the `flow-fill` line;
    - "stop" draws "Stop here" before the approval check.
  - Unit-tested, with e2e on the words (spec diff l.269).
- **m1 (Send a text sentence): ADDRESSED.** `step-picker.ts` diff l.978: "Add an email to send when a text cannot go."
- **m2 (publish dialog wording): ADDRESSED.**
  - An off workflow's dialog says "Switched on, it will send real messages to customers who match." (`workflow-builder.tsx` diff l.665, e2e l.205).
  - The setup note was reworded (l.675).
  - `setError(null)` after a refused switch-on (l.640-643).
- **m3 (focus after Clear): ADDRESSED.**
  - Run log: "Clear the selection" moves focus to the page's tick, or on a phone to the first run's tick (`run-log.tsx` diff l.281-288; e2e l.72).
  - Builder: "Clear the test" moves focus to `builder-test` (`workflow-builder.tsx` diff l.612-616; e2e l.197).
- **m4 (table moving under the pointer): ADDRESSED on desktop.**
  - A `min-h-12` row says "Tick runs to retry, skip or remove them." until a run is ticked (`run-log.tsx` diff l.252-257).
  - `run-log-desktop.png` and `run-log-ticked-desktop.png` now put the table at the same height (y≈531).
  - The bar's growth on a phone is accepted as the report's deviation: touch users tick one row at a time.
- **m5 (unrequested sheet on a phone): ADDRESSED.** The one-time effect reads `matchMedia("(min-width: 1100px)")` (`workflow-builder.tsx` diff l.553-554). e2e: a phone reload opens no dialog (spec diff l.96-100).
- **m6 (drag inside the editor): ADDRESSED.** `deleteByDrag` is refused, along with `insertFromDrop` (diff l.449), and so are `onDragStart` and `onDrop` (l.484-485). e2e: a drag changes nothing (spec diff l.152-156).
- **m7 (agency billing template for other clients): ADDRESSED.**
  - `gallery.ts` `agencyOnly` checks the trigger or any action in `AGENCY_ONLY` (diff l.866-867).
  - `loadReadyMade` filters with `agencyOwn || !agencyOnly(t)` (`load.ts` diff l.951), where `agencyOwn` comes from `isAgencyOwnClient`.
  - The agency's own client still gets the template.
  - `empty-list-desktop.png` (Bayview) no longer shows it; e2e at spec diff l.19.
- **m8 (blank draft name): ADDRESSED.** The name is replaced only while it still equals the old trigger's default (`workflow-builder.tsx` diff l.577-578). e2e "Started by hand" → "When a new lead arrives".
- **m9 (empty list controls): ADDRESSED.**
  - `filters` is null while the start page is shown (`workflows/page.tsx` diff l.39).
  - The "See deleted workflows" link is accepted: without it, workflows that are all in Deleted could not be reached.
- **m10 (test failures in calm blue): ADDRESSED.**
  - `testOverlay` returns `warn` for a step's first line when it is failed, step_failed, held, blocked or paused (`flow.ts` diff l.798-807).
  - Those lines use `[data-warn]` with the warning tones and the `CircleAlert` icon.
  - Visible in `test-on-flow-desktop.png`.
- **Nit (phone run row): ADDRESSED.** `data-none` hides "Now: —" and "Next step: —" (`run-log.tsx` diff l.340-344, `globals.css` l.61). Visible in `run-log-mobile.png`.

### New Breakage in the Fix Diff

- **Minor: cutting a whole line and pasting it loses the line's break.**
  - Copy and cut now read the selection with the editor's filler rule, so a trailing `<br>` is dropped (`text-with-values.tsx` diff l.493 and l.501; formerly `{ filler: false }`).
  - A selection made with Shift+↓ (a whole line) ends with that line's `<br>`:
    - cut deletes `line1\n` but puts only `"line1"` on the clipboard;
    - pasting it back joins two lines.
  - My check: `"line1\nline2\nline3"`, Shift+↓, Ctrl+X → `"line2\nline3"` with clip `"line1"`; paste at the end → `"line2\nline3line1"`.
  - A native textarea carries `"line1\n"`. The same applies to copy then paste over the same selection.
  - It is visible on screen and the owner can fix it, so this is Minor, not silent.
  - **Fix:** use the filler rule only when the selection reaches the end of the field (`range.endContainer === el && range.endOffset === el.childNodes.length`, or the end is the last `<br>`), and keep `{ filler: false }` otherwise. Add one e2e: Shift+↓, Ctrl+X, Ctrl+V keeps `data-value`.
- **Checked, no breakage found:**
  - **Caret after paste and Enter:** `splice` puts the caret at `start + words.length` through `placeCaret`, and the e2e and my check type on after it correctly. A caret placed past a trailing filler is clamped to the end.
  - **IME:** `insertParagraph` is skipped while composing. The Enter keydown guard and the typed-value-to-chip `isComposing` guard are unchanged.
  - **No lost characters** in typing, Enter in the middle or at the end, Backspace, or pasting over a selection. The only case found is the cut and copy one above.
  - **The end-of-field Enter fix:** Chromium writes `"ab\n\n"` for "ab" plus Enter in a pre-wrap field. The filler rule stores `"ab\n"`, and later typing reads back exactly.
  - **The `beforeinput` effect** is now re-attached on every render. That is cheap, and it calls the current `splice` and `onChange`.
  - **Focus targets** exist on both layouts: the header tick on wide screens, the first row's tick when that header is hidden, and `builder-test` in the header or the phone's pinned bar.
  - **`laneEnd`** uses `inApprovalTimeout` from `definition.ts`, the same helper `step.ts:376` uses, so it cannot drift from it.
  - **The agency filter** is correct for the agency's own client. A staff member who cannot read the agency row will not see the template even there. That is the safe default already accepted.
- **Nits:**
  - **Approval timeout lane with "back":** in that lane, a go_to whose target is inside the lane draws "…, then goes on" followed by the approval's "End". After the limit the lane's end ends the run, so "then goes on" reads oddly there. Say "then stops" when `closes`. This case is rare, because approvals cannot be added from the picker.
  - **List count off by one:** `countNotAdded` (the list's "n more ready-made workflows") still counts `agency_dunning` for a client on the ai-agency pack that is not the agency's own. The start page now hides that template. Only that pack has it (`packs/overlays/ai-agency.json`).

### Out-of-Scope Observations

- `test-on-flow-desktop.png` is a full-page capture, so the sticky builder header and the sidebar are drawn halfway down the image. This is a capture artifact, not a layout bug: the earlier capture and the other screenshots show the header in place.
- Undo after a paste or a phone's Enter is now the browser's own, and may skip that step because the editor redraws. This is the reported concern, the same class as deviation 2, and acceptable.
- The copy-pass carries are unchanged by EN208: picker vs card step names, "Connect Twilio" and "A2P approval", and Publish being enabled after a publish with no changes.

### Verdict

**Approved.** I1, I2 and m1–m10 are addressed, each with code and e2e evidence. I1's typing and paste paths hold up in a real Chromium check, and `laneEnd` follows `step.ts` line for line.

One new Minor issue remains: cutting or copying a whole line drops its line break. It is visible on screen, and the fix is small. Carry it into the next commit that touches `text-with-values.tsx` (Task 97 shares these files), or fix it now if a round is open anyway. The two nits can carry with it.
