VERDICT: CHANGES REQUIRED

# Task QF-5 re-review: fix round 1 (lane 2, `feat/lane2-qf5`, `7aeb69fa..60c098f6`)

Same reviewer as `task-qf5-review.md`. Read-only. Line numbers are `src/components/document-writer.tsx` at `60c098f6` unless another
file is named.

I2, I3 and M1 to M5 are fixed as asked, each with a test that fails first or a killed mutant. I1 is fixed for boxes, breaks and the style
menu, but its new list flattening breaks undo: in Chromium and WebKit, Ctrl+Z after Bulleted list or Numbered list deletes the line's
words. That blocks. M4's new words need one more pass (below).

How I checked: a static test page holding `flatten` and `command()`'s list path, copied verbatim from `60c098f6`, driven by Playwright's
real keyboard and mouse in Chromium, Firefox and WebKit, each run with and without `flatten` to compare. A second page holds the value
handlers with `CHIP` now `inline whitespace-nowrap` and nothing inserted after a value. These are not the app; the e2e step to add is
given with the finding. Scripts and output:
`C:\Users\Renan\AppData\Local\Temp\claude\27cd7bf7944ab9e4\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\qf5-rereview\`
(`undo.cjs` with `undo.txt`, `nest.cjs`, `m2.cjs`).

## Important

**R1. Undo after a list command deletes the line's words (Chromium, WebKit).** `document-writer.tsx:530` (`flatten` after the list
commands), `:224-248` (`flatten`).
- `flatten` moves the new list out of its paragraph and removes the paragraph, outside the browser's undo history. Ctrl+Z then replays
  the list command's own steps backwards into a paragraph that is no longer in the document.
- Measured, `<p>Intro</p><p>Some text</p>`, caret in "Some text", Bulleted list, then Ctrl+Z:

  | Browser | Without `flatten` | With `flatten` (`60c098f6`) |
  | --- | --- | --- |
  | Chromium | `<p>Intro</p><p>Some text</p>` | `<p>Intro</p><ul></ul>`: "Some text" is gone; Ctrl+Y brings it back as a list |
  | WebKit | `<p>Intro</p><p>Some text</p>` | `<p>Intro</p>`: "Some text" is gone |
  | Firefox | restored | restored (`flatten` has nothing to do there) |

- What a person sees: they turn a paragraph into a list, change their mind, press Ctrl+Z, and the paragraph disappears. If they save,
  `read()` gets an empty list and the words are not in the template.
- The same cause, smaller: undoing an empty new list leaves an empty `<ol></ol>` in Chromium, and in WebKit the empty line vanishes
  (`undo.txt`, U2 and U8).
- The nesting cannot be avoided at the command. Chromium and WebKit nest the list with `defaultParagraphSeparator` "p" or "div", and with
  `<p>` or `<div>` lines (`nest.cjs`).
- Fix: drop `flatten` from `command()` and leave the browser's nesting in place, where undo understands it.
  - `walk` already reads nested lists correctly.
  - In `addItem` (`:588`), split after the innermost `ul`/`ol` that holds the caret, else the innermost `p`/`h3`/`h4`/`div`, not the
    top-level child. `extractContents` from there to the section's end splits the outer `<p>` by itself, and `read(holder)` handles
    the partial copy through `walk`.
  - In the selectionchange handler (`:495`), read the style from the innermost block, not the top-level node.
  - Keep `restore()`'s live-selection fallback; it is a separate cause and is right.
- e2e to add, three browsers:
  - type words on a line, press Bulleted list, then Ctrl+Z, and check the words are back as a paragraph;
  - the same with Numbered list.

  The existing I1 test (the box after the list, the break after "Terms", Heading shown after a list) must still pass.

## Minor

**R2. M4's words: "of the kind Signature" is not plain English** (`src/components/signing-field-editor.tsx:283`,
`tests/e2e/signing-writer.spec.ts:353`).
- I agree with the controller. "Of the kind" is how a form describes a record, not how a person says what to do.
- Proposed words. They say why, name the button word for word, and name the option exactly as the panel shows it (legend "Kind of box",
  choice "Signature"):
  - one signer: "Signer 1 (Client) needs a place to sign. Use Add a signing box and choose Signature."
  - more than one: "Signer 1 (Client) and signer 2 (Owner) need a place to sign. Use Add a signing box and choose Signature for each."
- In code: capitalise the first `signerWords`; use "needs" or "need" by count; add " for each" when more than one.
- "Go to Add a signing box" (`:346`) can stay; it matches "Use Add a signing box" in the message.

**R3. A list command no longer keeps a selection of more than one line** (`:224-248`). `flatten` saves only the selection's start and
collapses to it. Select two lines, then Numbered list, and the selection becomes a caret. No text is lost. This goes away with R1's fix.

**R4. Bulleted list right after a value at a line's end starts a new empty bullet in Chromium and WebKit, instead of turning the line
into one** (`undo.txt`, U4).
- Since M2, the caret after a value at a line's end is a place in the paragraph, not in a text node (`:572`). `Dear [First name]`, then
  Bulleted list, gives the line unchanged and an empty bullet below it.
- Firefox bullets the line. Nothing is lost, and the person can see it. Note it for C505's follow-up; it does not block.

## Each item from the review

| Item | Fixed as asked | Test that fails on `7aeb69fa` | Notes |
| --- | --- | --- | --- |
| I1 boxes, breaks, style menu after a list | Yes, by `flatten` and `restore()`'s fallback | Yes: mutants "no flatten" and "no live-selection fallback" killed (the run that failed first stopped at the M5 width) | R1: the way it is fixed breaks undo |
| I2 End past a leading value | Yes, `CHIP` inline and nowrap (`:52`) | Yes, the 1440 test, before and after reload | On my test page, with nothing after a value: End, Home, typing, a click past the line's end, ArrowLeft, Backspace and two values in a row all work in the three browsers |
| I3 right-click and Shift+click | Yes: the left button only, no Ctrl, Meta or Alt; Shift extends (`:319-331`) | Yes, mutants killed | Ctrl+click on a Mac (a right-click there) is covered by the Ctrl guard |
| M1 Firefox Home after reopen | Yes, `draw` writes the spaces after a value at a line's end as no-break spaces (`:90-92`); `read` turns them back, so the saved data is the same | Yes, Firefox mutant | |
| M2 stray space | Yes, nothing added after a value (`:567-572`) | Yes, the 390 test | |
| M3 three browsers committed | Yes, `playwright.writer.config.ts`, `npm run test:e2e:writer` | n/a | See point 4 below |
| M4 message and a way to the box | The button works through the toolbar's single tab stop (`goToBoxes` uses `rove`) | Yes | R2: the words |
| M5 panel width | Yes, `max-w-[44rem]` (`:842`, `:859`) | Yes, the I1 test measures both | |

## The coordinator's checks

1. **Each item fixed, with a failing test:** see the table. The only gap is R1, a fault the I1 fix introduced.
2. **The flattening, caret and undo:**
   - It keeps the caret: same text node and offset, or before the same child. It keeps text order; the unit test and my runs agree.
   - It drops only whitespace-only text between blocks, which prints as nothing.
   - Undo loses text (R1).
   - A list inside a heading: Chromium and WebKit make a plain bullet ("Title" kept, no longer a heading); Firefox puts the heading
     inside the item and `read` gives the same bullet. No text lost.
   - A list after a value: R4.
3. **No regression:**
   - The copy handlers are unchanged. A right-click now keeps the selection (I3).
   - The toolbar's single tab stop holds: the new button moves it with `rove`.
   - Escape and the live notes are unchanged.
   - Old saved documents: `draw`'s only change is the no-break space after a value at a line's end, and `read` turns it back into the
     same data (unit round trip).
   - Values as `inline`: the copy pattern allows an optional space before the hidden words, so it holds either way.
4. **The three-browser config:**
   - `playwright.config.ts` is not touched; the new config spreads it and adds only `testMatch` and three projects.
   - `npm run test:e2e` still loads the default config, Chromium only, and still includes `signing-writer.spec.ts`.
   - The repo has no `.github/workflows`, so there is no CI to change.
   - The controller should add `npm run test:e2e:writer` to the QF merge gate. Nothing runs it otherwise.
5. **M4's words:** R2.

## What I ran

- Lane 2 at `60c098f6`:
  - `npx vitest run tests/unit/signing`: 15 files, 100 tests passed.
  - `npx tsc --noEmit`: clean.
- The test pages above, three browsers.

## What I did not run

- The app, any Playwright spec, lint and the whole unit suite.
- R1 comes from the test page with `flatten` and the list command copied exactly; the e2e step above confirms it in the app.
- The report's own gate (9 of 9 in three browsers on dev and on a production build, the other signing specs, the CSP) I took as
  reported.
- Undo after adding a box or a page break: `addItem` has always changed the page outside the undo history, since Task 88. Not checked
  here.
