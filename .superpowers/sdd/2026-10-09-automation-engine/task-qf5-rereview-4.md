VERDICT: APPROVED

# Task QF-5 re-review 4: fix round 4 (lane 2, `feat/lane2-qf5`, `4f6d3dce..c1488e49`)

Same reviewer as the four earlier reviews. Read-only in the repo. Only this round is judged. Line numbers are
`src/components/document-writer.tsx` at `c1488e49`.

T1 and T3 are fixed, and `c1488e49` holds the whole fix. The two panels and the note now stay with the toolbar, so they open in sight.
The page text is never covered at the caret's line in the cases measured, and the keyboard path is unchanged. Two minor notes follow;
neither blocks.

How I checked: one short spec run against lane 2's real writer at `c1488e49`, in Chromium, Firefox and WebKit, at 390 × 844 and
1440 × 900: 6 passed in 2.2 minutes, logs only.
- **Steps:** type 24 lines and "Client: ", open each panel, insert a value, type, press Bulleted list, then the keyboard path.
- **Measured at each step:** where the sticky wrapper sits on the screen, where the caret's line sits, whether the wrapper covers that
  line, and where focus is.
- **How it ran:** through the implementer's gitignored scratch config. I put my spec in that gitignored folder for the run and deleted
  it; lane 2 has no tracked change and port 3200 is free.
- **Files:** the spec is
  `C:\Users\Renan\AppData\Local\Temp\claude\27cd7bf7944ab9e4\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\qf5-rereview2\app\review-sticky.pw.ts`,
  and its log is `app\run4.txt` in the same folder.

## The coordinator's checks

1. **The note and the panels are in view with the caret low on a long page.**
   - The wrapper (`:777` to just before the page at `:900`) holds the toolbar, the note and both panels.
   - In my run, with the caret's line near the bottom of the screen, each open panel sat right under the toolbar, inside the screen, in
     all three browsers at both widths. At 390 the wrapper ran 56 to 533 px with the box panel open and 56 to 664 px with the value
     panel. At 1440 it ran 64 to 337 and 64 to 320.
   - The note sits in the same wrapper, directly under the toolbar.
   - The new e2e asserts at least 95 % in view for both panels in three browsers, and for the note in Chromium where the guard fires.
     The report has it 6 of 6 red on `4f6d3dce` (Insert a value 0 % in view in Chromium) and the note-outside-the-wrapper mutant killed.
   - My own run did not trip the guard: my line had held typed words after the value, which keeps it in Chromium. So the note's place
     rests on the e2e and on the layout, not on my run.
2. **Tab order, the single tab stop and Escape**, measured with real keys in all three browsers at both widths:
   - Tab from the toolbar's stop goes to "Document text, part 1". The note and closed panels are not stops.
   - Five Right arrows from Text style reach "Insert a value".
   - Enter opens the panel, and Tab goes to its first value, "First name".
   - Escape closes it and puts focus back on "Insert a value", with exactly one `tabindex="0"` in the toolbar.
   - The DOM order is unchanged, the toolbar keeps its `ref`, and `onToolbarKey`, `rove` and `closeMenu` are unchanged.
3. **Overlap.** The caret's line was never under the wrapper at any step, in any browser or width.
   - At 390 with a panel open, 180 px (value panel) or 311 px (box panel) of the page stays visible below the wrapper.
   - Minor M1 below covers the one way the wrapper can sit over text.
4. **T3.** The empty block now ends the loose words first: `{ close(); continue; }` (`:191-194`, `close()` at `:192`). The new unit test reads
   "Loose one", an empty block, then "Loose two" as two paragraphs.
5. **No regression; `c1488e49` holds the whole fix.**
   - `git diff 4f6d3dce..c1488e49 -- src` is exactly the sticky wrapper, the inner `px-2 sm:px-6`, the moved margins, the panels'
     `max-h-[60dvh] overflow-y-auto`, and T3's `close()`. Nothing else changed in `src`, so round 3's revert-and-reapply slip left
     nothing behind.
   - Lane 2 at `c1488e49`: the signing unit tests passed 105 of 105 in 15 files, and the typecheck is clean.
   - The e2e's earlier steps all stay green per the report's gate: the I1 test's panel width is still the page's 704 px, and the
     list, undo, guard and value steps.

## Minor (no change needed for this task)

**M1. An open panel can sit over the caret's line when that line is in the upper part of the screen** (Chromium; Firefox at 390).
- Those browsers keep the page still when a panel opens. A line that was within the top ~600 px at 390 (~300 px at 1440) is under the
  panel until it closes. WebKit and Firefox at 1440 push the page down instead (in my run the caret's line moved from 576 to 1055 px at
  390 in WebKit, and from 875 to 1099 px at 1440 in Firefox), so the line can drop below the screen while the panel is open.
- In every case the line is back in place the moment the panel closes, and the insert goes to the right place.
- It is the usual cost of a panel that floats over the page. It is better than round 3, where the panel opened out of sight.
- If it ever matters: `scroll-margin-top` or a `scrollIntoView({ block: "nearest" })` of the caret's line on close, or a narrower
  panel cap at phone width.

**M2. Not checked: a phone's on-screen keyboard.**
- On a real phone, tapping "Label under it" in the box panel opens the keyboard. `60dvh` does not shrink for it on iOS. The panel scrolls
  inside, so its Add button stays reachable by scrolling. Emulated 390 does not show this.

## What I ran

- **The app run:** one spec run in lane 2 against the real writer, three browsers, two widths (6 passed).
- **In lane 2 at `c1488e49`:** `npx vitest run tests/unit/signing` passed 105 of 105, and `npx tsc --noEmit` is clean.

## What I did not run

- Lint, the whole unit suite and the production build.
- The report's own gate: 21 of 21 writer e2e on dev and on a production build, 26 of 26 other signing specs, and the CSP. I took it as
  reported.
- A real phone.
