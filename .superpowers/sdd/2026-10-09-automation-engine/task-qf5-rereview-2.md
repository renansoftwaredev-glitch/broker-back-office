VERDICT: CHANGES REQUIRED

# Task QF-5 re-review 2: fix round 2 (lane 2, `feat/lane2-qf5`, `60c098f6..70c91c5b`)

Same reviewer as `task-qf5-review.md` and `task-qf5-rereview.md`. Read-only. Line numbers are `src/components/document-writer.tsx` at
`70c91c5b` unless another file is named.

R1, R2 and R3 are fixed. Ctrl+Z after a list keeps the words, and boxes, breaks and the style menu act on the caret's own line inside
deep nesting. The R2 words are plain.

Two things stop approval:

- **N1 (blocks).** The report carries R4 on the reason that "nothing is lost in any browser as the code stands". That is not true.
  Making a list of lines that end with a value deletes the values in Chromium, and in WebKit it can delete a whole line. This existed
  before QF-5 (since Task 88), so it is not a regression. But a small, safe guard exists, which meets EN795's own test for doing it
  now.
- **N2 (small).** The new split leaves an empty line after a box or page break in one common case, in Chromium and WebKit. This is a
  regression from round 1, and it needs one line.

How I checked: test pages with the code copied verbatim from `70c91c5b`:
- `addItem`'s split with `blockAt`;
- the style read;
- `read`/`walk`/`readLines`/`tidy`;
- values as the writer draws them.

Each page is driven by Playwright's real keyboard and mouse in Chromium, Firefox and WebKit, on the DOM the browsers' own list commands
make. They are not the app; each finding gives the e2e step that shows it there. Scripts and output:
`C:\Users\Renan\AppData\Local\Temp\claude\27cd7bf7944ab9e4\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\qf5-rereview2\`
(`page.html` + `split.cjs` → `split.txt`; `r4.cjs` → `r4.txt`; `r4b.cjs` → `r4b.txt`; `r4c.cjs`).

## Important

**N1. A list made from lines that end with a value deletes the values (Chromium) or a whole line (WebKit).**
`document-writer.tsx:505-510` (`command()`, the list commands); the value is `chip()`, `contenteditable=false`.

| What the person does | Chromium | WebKit | Firefox |
| --- | --- | --- | --- |
| `Dear [First name]`, a click in "Dear", Bulleted list | `<ul><li>Dear </li></ul>`: the value is **deleted** | the bullet is "Dear", the value is pushed out after the list | `Dear [value]` bulleted |
| Three lines `Client: [v]`, `Business: [v]`, `Phone: [v]`, Ctrl+A, Bulleted list | all three values **deleted** | the line `Client: [v]` is **deleted**, `Business: [v]` stays plain, the `Phone:` value is pushed out | all three bulleted, values kept |
| A value at a line's start, `[First name] agrees`, caret in "agrees" | the value is left out of the bullet | the same | the same |
| R4: the caret right after a value at a line's end | a new empty bullet under the line | the same | the line bulleted |

- The same happens with values `inline-block` (round 0), so it is not caused by QF-5.
- A label followed by a value ("Phone: [Business phone]") is an everyday contract line. In Chromium, a person who bullets a block of
  them gets a list of labels with the values gone. In a long document they may not notice before sending.
- **The report's reasons for carrying R4.** They hold for R4 itself: the caret right after the value loses nothing, and a real fix is
  not small. I confirmed it is not small: making the values editable during the command splits each value's hidden words into list
  items of their own (`r4c.cjs`). But the claim that nothing is lost is wrong for the next case over: a click anywhere in that line's
  words.
- **Fix (small and safe).** In `command()`, for `insertUnorderedList` and `insertOrderedList`:
  - count the section's `[data-merge]` before the command;
  - if there are fewer after it, run `document.execCommand("undo")` and show a visible note, for example: "A list here would drop a
    value from the record. Type a word or a full stop after the value at the end of the line, then try again."
  - `restore()` already returns the section.
  - Measured on the test page: `execCommand("undo")` gives back every value and line, in Chromium (one line and three lines) and in
    WebKit (the three-line case). Firefox never trips it. With text after the value, Chromium keeps the value in the bullet, so the
    note's advice works.
- **e2e (three browsers):** lines `Client: [First name]` and `Phone: [Business phone]`, Ctrl+A, then Bulleted list. Every value must
  still be there, and either the list is made (Firefox) or the note shows. Also check that a list made after "Phone: [Business phone]."
  (with a full stop) keeps the value.
- **What can stay carried as C508:** R4 itself, and a value pushed out of its line (WebKit; a value at a line's start in all three
  browsers). Nothing is lost there; the person sees it. Rewrite C508 to say so.
- Not checked: turning a list off (pressing the list button again) on lines that end with values. The same guard covers it, because it
  runs on both commands.

## Minor

**N2. An empty line appears after the box or page break when the caret's list is the last thing in the paragraph the browser nested it
in (Chromium, WebKit).** `document-writer.tsx:224-228` (`blockAt`), `:567-574` (the split), `:202` (`walk`).
- Example: `<p>A</p><p>B</p><p>C</p>`. Make "B" a bullet, which Chromium and WebKit nest as `<p><ul><li>B</li></ul></p>`. Then, with the
  caret in B, add a box or page break.
- `extractContents` starts after the `ul`, inside the outer `<p>`, so it copies that `<p>` as an empty clone. The moved part is
  `<p></p><p>C</p>`, and `read` gives an empty paragraph and then "C" (`split.txt` S1, S2, S6).
- The person sees a blank line under the box. The saved PDF has a blank paragraph after the box, or at the top of the page after the
  break.
- Round 1's top-level split did not do this; Firefox does not either.
- Fix: in `walk`, skip a block element with no child nodes at all: `else if (BLOCK_TAGS.has(tag) && !child.hasChildNodes()) continue;`
  before `:202`. Empty lines the person typed always hold a `<br>`, and `draw` never makes a childless block, so nothing real is lost.
- Unit test: build `<p>A</p><p><ul><li>B</li></ul></p><p>C</p>` node by node, caret in "B", add a box. The blocks after the box must be
  just "C". The e2e's `written()` drops empty parts, so it cannot see this.

**N3 (note, no change needed).** `blockAt`'s `closest("ul, ol")` (`:226`) can find a list outside the section. The `root.contains`
check then returns null and the split falls back to the section's top level. The writer has no list ancestor today, so this is harmless.
`closest(...)` limited to the section would remove the trap.

## The coordinator's checks

1. **Ctrl+Z after a list.**
   - Fixed: with no flattening, Chromium and WebKit undo the list back to the paragraph (my round-1 runs without `flatten`). The new e2e
     covers both buttons and a two-line selection.
   - The report says it failed 6 of 6 on `60c098f6`, which fits: `flatten` on gives "Intro" alone.
   - R3: the selection is no longer touched, so two lines stay selected.
2. **Boxes, breaks and the style menu inside nested lists** (`split.txt`):
   - Deep nesting typed by hand: Intro, a bullet list, Terms, a numbered list, then After. With the caret in Step, Terms or After, the
     box lands after that list or line, and everything above stays in order, in all three browsers.
   - The style menu reads Heading on a nested `h3` and Text on the lines around it (S7).
   - Caret on a value: `blockAt` and the style read start from the value's parent, so they find the value's line. Normally the kept caret
     is moved out of a value first anyway.
   - A list inside a paragraph inside a list cannot be made in this editor (there is no indent command). If one were pasted in, the same
     empty-clone effect as N2 would leave an empty bullet.
   - Gap: N2.
3. **`placeToSign`** (`src/lib/signing/signers.ts:10`):
   - one signer: "Signer 1 (Client) needs a place to sign. Use Add a signing box and choose Signature."
   - two: "Signer 1 (Client) and signer 2 (Owner) need a place to sign. Use Add a signing box and choose Signature for each."
   - three or more: commas and a final "and".
   - It says why, names the button and the panel's option word for word, and is capitalised. Unit-tested for 1, 2 and 3.
   - The PDF path keeps its own words.
   - Good.
4. **No regression from round 1 or earlier:**
   - Copy, the single tab stop, Escape, the live notes, `draw` and `read` for saved documents are untouched this round.
   - Round 1's I2, I3, M1 to M5 and the live-selection fix in `restore()` are unchanged.
   - Gap: N2, from the new split.
5. **The reasons for carrying R4:** they hold for R4 itself. "Nothing is lost" is wrong for the neighbouring case (N1).

## What I ran

- Lane 2 at `70c91c5b`:
  - `npx vitest run tests/unit/signing`: 15 files, 102 tests passed.
  - `npx tsc --noEmit`: clean.
- The test pages above, three browsers.

## What I did not run

- The app, any Playwright spec, lint and the whole unit suite.
- N1 and N2 come from test pages with the writer's code and the browsers' own commands; the e2e steps above confirm them in the app.
- The report's gate (12 of 12 in three browsers on dev and on a production build, 26 of 26 other signing specs, the CSP) I took as
  reported.
