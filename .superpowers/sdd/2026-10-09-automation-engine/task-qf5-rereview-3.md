VERDICT: CHANGES REQUIRED

# Task QF-5 re-review 3: fix round 3 (lane 2, `feat/lane2-qf5`, `70c91c5b..4f6d3dce`)

Same reviewer as the three earlier reviews. Read-only in the repo. Line numbers are `src/components/document-writer.tsx` at `4f6d3dce`.

The guard works: when a list command removes a value it undoes the command, in Chromium (one line and three lines) and in WebKit (three
lines). It never fires falsely, and it leaves the undo history as it was before the click. N2's skip is safe.

One thing blocks:

- **T1.** The guard's note opens under the toolbar, in the page's normal flow. The toolbar sticks to the top of the screen; the note
  does not. A person working past roughly the first dozen lines presses Bulleted list, the guard undoes it, and the note appears above
  the top of the screen. To them the list button simply does nothing. The "Insert a value" and "Add a signing box" panels have the same
  layout and the same problem; that part is older than QF-5.

I also found, in the real app, that WebKit's list commands corrupt the document when a list is turned off, or changed from bulleted to
numbered, on lines that end with values. That is older than QF-5, the guard cannot see it, and it has no small fix. It goes to a new carry
item.

How I checked:

- **Test pages.** The guard is copied verbatim from `4f6d3dce` (`command()`), with values drawn as the writer draws them and inserted
  outside the undo history as `insertValue` does. Each case runs on a fresh page in Chromium, Firefox and WebKit.
- **One short spec run against lane 2's real writer, WebKit only:** 2 passed in 1.2 minutes. It ran through the implementer's scratch
  config (`tests/e2e/.auth/qf5.config.ts`, gitignored). I put my spec in that gitignored folder, ran it, and deleted it; lane 2 has no
  tracked change.
- **A layout page** for the note and the panels.

Scripts and output are in
`C:\Users\Renan\AppData\Local\Temp\claude\27cd7bf7944ab9e4\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\qf5-rereview2\`:
`guard.cjs` with `guard.txt`, `off*.cjs` with `off.txt`, `panel.cjs`, and `app\run.txt` (the app run). The app spec itself is
`app\review-off.spec.ts`.

## Important

**T1. The guard's note can open off-screen, so the list button looks dead** (`:831-834`, the note; `:777`, the toolbar is
`sticky top-14`).
- Measured on a page with the writer's layout at 1440 × 900: a header that sticks, the toolbar that sticks, the note and the panels in
  normal flow, then a Letter-tall page. With the caret on a line low on the page, the note's top is about 170 px above the screen in
  Chromium, Firefox and WebKit.
- The guard is meant for lines like "Client: [First name]" and "Phone: [Business phone]". Those usually sit near the end of a contract,
  just before the signing box, which is exactly where the person will have scrolled.
- Before this round, Chromium deleted the value, visibly. Now nothing visible happens. A screen reader hears the note; a sighted person
  does not see it.
- **The same layout fault, older than QF-5.** The "Insert a value" panel opens in the same place (`:836`; `:853` for the box panel). On
  the same page its top is about 415 px above the screen in all three browsers. Opening it does not move focus, so nothing scrolls. A
  person typing a few paragraphs down presses Insert a value and sees no panel. The e2e never sees this, because Playwright scrolls to
  each element before it clicks.
- Fix (small):
  - Put the toolbar, the note and both panels in one sticky wrapper: move `sticky top-14 z-10 md:top-16 -mx-2 sm:-mx-6` from the toolbar
    to the wrapper.
  - Give the panels `max-h-[60dvh] overflow-y-auto`, so the box panel fits on a phone.
  - The order of the page does not change, so the tab order, Escape and the toolbar's single tab stop do not change either.
- e2e (three browsers): type about 25 lines. In the last line, end it with a value, press Bulleted list and
  `expect(note).toBeInViewport()`. Then press Insert a value and `expect(panel).toBeInViewport()`. The same for Add a signing box.
- If the controller scopes the panels out, the note alone still has to move. It is this round's new code.

## Minor

**T2. Redo right after the guard puts the loss back** (`:507-521`). The guard's `execCommand("undo")` moves the list command onto the
browser's redo stack.
- Measured in Chromium: guard, then Ctrl+Z (which undoes the typing before it), then two redos, and the value is gone again
  (`guard.txt` G1). A redo pressed straight after the guard does the same.
- In WebKit, Ctrl+Shift+Z after the guard brings back the three-line loss (G2).
- Typing anything clears the redo stack (G5), and the note tells the person to type, so the risk is low.
- Fix if wanted: a native `beforeinput` listener on the section that cancels `historyRedo` until the next input after a guard, or the
  same count check after an `input` whose `inputType` is `historyRedo`.

**T3. N2 skips an empty block without closing the loose words before it** (`:191`).
- Words typed straight into the section, then a block with no child nodes, then more loose words, would read as one line where the page
  shows two. I could not make this happen: the empty copies only ever come first in the moved part.
- Fix: `{ close(); continue; }`.

## Carry (new): WebKit corrupts lines that end with values when a list is turned off or changed

Older than QF-5: the same with values `inline-block`, as in round 0. The guard cannot see it, because the number of values stays the same
or grows. Seen in lane 2's real writer in WebKit (`app\run.txt`). Two bullets, `Client: [First name]` and `Phone: [Business phone]`:

| What the person does | What WebKit leaves | What gets saved and printed |
| --- | --- | --- |
| Ctrl+A, then Bulleted list (turn off) | First name loses its hidden words, and they become a **visible bullet** "(filled in from the record)", styled like a value | a bullet that reads "(filled in from the record)" |
| Ctrl+A, then Numbered list (change kind) | the same visible item, and Business phone **twice** (three values) | the item and a duplicated phone |
| One bullet `Client: [v]`, list off, then Ctrl+Z | the value **twice** | a duplicated value |

- WebKit's own undo duplicates the values as well (off2, O1, O6, O7), so undo cannot repair this case, unlike Chromium's.
- Redrawing the section from a copy taken before the command would edit the page outside the undo history; that is what broke undo in
  round 1.
- The real fix is a value without a child element for its hidden words, or values that WebKit's list code leaves whole. That is not
  small.
- Firefox and Chromium are fine here. Chromium with Ctrl+A only turns off or changes the first item, but loses nothing.
- **Test note.** The e2e's "a list turned off on lines that end with values" step passes in WebKit over this corruption: it checks the
  number of values and their order, and its `[\s\S]*` lets the stray item through. That is honest about what it checks, but it must not
  be read as "turning a list off is safe in Safari". When the carry is fixed, add
  `expect(sheet.getByText("(filled in from the record)", { exact: false }).filter({ hasNot: sheet.locator("[data-merge]") })).toHaveCount(0)`
  or an equivalent check.

## The coordinator's checks

1. **The guard.**

   | Case | Result |
   | --- | --- |
   | Chromium, one line | restored |
   | Chromium, three lines | restored |
   | WebKit, three lines | restored |
   | WebKit, one line | not fired: nothing is lost, the value moves out of the bullet (C508) |
   | List off, Chromium | loses nothing, so the guard is not needed |
   | List off, WebKit | loses nothing, but corrupts (the carry above), and the guard cannot see it |

   - It never fires falsely: two lines with words after their values, Ctrl+A, Numbered list keeps every value with no note in all three
     browsers (G4).
   - Bold right after a guard works and clears the note (G6).
   - The undo history after a guard is exactly as before the click.
   - Ctrl+Z after a guarded undo does not bring the loss back. It undoes the person's previous edit (G1, G2, G5).
   - Redo does bring it back (T2).
   - In WebKit, that previous edit can be the typing of the line the value sits in, so Ctrl+Z removes the line together with its value
     (G2). This is not the guard's doing: `insertValue` puts values in outside the undo history, as since Task 88. I suggest adding it
     to C507.
2. **N2 skips only blocks with no child nodes at all.** A line a person leaves empty holds a `<br>` in all three browsers (every run in
   these reviews). A block with no children has no line box, so the page shows no line there either. Nothing a person can see is
   skipped. Nit: T3.
3. **Regressions from earlier rounds.**
   - None in the code: undo after a list, boxes, breaks and the style menu in nested lists, `placeToSign`, the value handlers, copy,
     the tab stop, Escape, the live notes and saved documents are unchanged this round.
   - The e2e reader's no-break space was a literal NBSP character in every round. `String.fromCharCode(0xa0)` only makes it readable.
   - T1's panel half is old.
4. **The C508 rewording** is accurate for its three cases, which I checked earlier: the empty bullet below the line, WebKit moving a value
   out of its bullet, and a leading value left out in all three browsers. Each loses nothing and is visible. It does not cover WebKit's
   list off and change of kind, which add text and duplicate values. That goes in the new carry above, or in C508 with these words.

## What I ran

- One WebKit spec against lane 2's real writer: 2 passed (logs only).
- Test pages in three browsers.
- Lane 2 at `4f6d3dce`: `npx vitest run tests/unit/signing` passed 104 of 104 tests in 15 files, and `npx tsc --noEmit` is clean.
- Lane 2 is clean afterwards: the scratch spec is deleted and no tracked file changed.

## What I did not run

- Lint and the whole unit suite.
- Any spec in Chromium or Firefox against the app.
- T1 is from a page with the writer's layout, not the app. The `toBeInViewport()` steps above confirm it there.
