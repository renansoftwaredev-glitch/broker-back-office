# Task QF-5 report: the signing document writer (lane 2)

**Status: DONE.** The writer and my tests are green in three browsers, on `next dev` and on a production build. Five Firefox and
WebKit failures in other signing specs are red alone and also red on the base writer, so they were there before QF-5 (see Gate).

Branch `feat/lane2-qf5` from `6496b1cd` in `Worktrees\lane2`. Commits:

- `10a48aac` test(qf5): the signing writer, failing first, by hand in three browsers
- `d7f4b516` fix(signing): QF-5 the document writer types where a person clicks, values never touch or swallow keys, lists survive, a real page
- `07ba5d3b` fix(signing): QF-5 drop the value click handler: the move before each key already types on the side clicked
- `7aeb69fa` fix(signing): QF-5 bring back the value click handler: a click on a value's words takes the side clicked (07ba5d3b was
  based on a weak mutant run; the net code is d7f4b516's, the e2e now clicks a value's words)

Package: `LEDGER\task-qf5-package.diff` (`git diff 6496b1cd..HEAD`, without `.superpowers` and `.claude`).

## Root causes

All line numbers are `src/components/document-writer.tsx` at `6496b1cd` (the same file as `origin/main`, so the same as Release 8 on staging).
Reproduced by a Playwright script that only clicks and types (`page.mouse.click`, `page.keyboard.type`), logging the editor's DOM, the
selection, the console and every `securitypolicyviolation` event after each of the brief's eight steps: Chromium, Firefox and WebKit, at
1440 and 390, on `next dev` and on a production build (`next start -p 3200`): 24 runs. Dev and production behaved the same.

**RC1: the page is a short box and only its first line takes the caret (symptoms 1 "can't type" and 4).** The white page (`:754`) has
padding but no height of its own, and the only editable thing on it is the first text section, `min-h-8` (`:294`), a 32 px line. Evidence:
on a new template the page box is 816 x 160 px at 1440 and 306 x 80 px at 390, the textbox 672 x 32 and 274 x 32. A click in the middle of
the page focuses nothing (`document.activeElement` is BODY in Chromium and WebKit, an INPUT in Firefox) and `keyboard.type("Hello there.")`
leaves the section `<p><br></p>`, in all three browsers, both builds, both widths. The page was also not the preview's page: 816 px with
0.75 in margins against the preview's 704 px column with 1 in (72 of 612 points) margins.

**RC2: a value is a `contenteditable=false` chip inserted bare (symptoms 1 "the cursor jumps", 2).** `chip()` (`:68-77`, class `:51`
`inline-block`) holds its label as its own text, and `insertValue` (`:443-462`) inserts it with nothing around it and the caret after it
(`:457`). Two in a row touch: after Insert First name, Insert Business phone the paragraph is `[contact.first_name][business.phone]<br>`
(all three browsers), which is Renan's screenshot. Where no text is beside a value, the browsers put the caret inside the value's own
text, where the value refuses every key:
- a click on a value: the selection is `#text"Business phone"` offset 14 and the typed `D` is lost (Chromium, Firefox, WebKit);
- Home before a value at the start of a line in Firefox: `#text"Contact first name"` offset 0, `C` lost;
- Ctrl+End at 390 in Chromium and WebKit: `#text"Business phone"` offset 1, and `A`, `B`, `C` typed after arrows and Home all lost;
- Firefox's arrows cannot cross two adjacent values: `ArrowLeft` three times from the end, then `B`, lands after both values (`[..][..]BA`).

**RC3: lists become plain lines in Chromium and WebKit (symptom 3, "a saved template opens again exactly as written" fails).** The list
commands (`execCommand("insertUnorderedList")` with `defaultParagraphSeparator` "p", `:422`) nest the list in the paragraph:
`<p><ul><li>First bullet</li><li>Second bullet</li></ul><p><ol><li>Step one</li></ol></p></p>` (5b and 5c logs, Chromium and WebKit;
Firefox puts them at the top level). `read()` takes every top-level block tag but UL and OL as one paragraph (`:189-193`), so both lists
become `<p><em>First bullet</em><br><em>Second bullet</em><br><em>Step one</em></p>` as soon as a signing box or page break splits the
section (6b log), and the same on preview and save: the preview showed three plain lines, and the reloaded template had no list.

**Symptom 3, save or preview failing: not reproduced as a failure locally.** Save and Preview pages succeeded in all 24 runs whenever the
document had a signature box (`?saved=1`, "Saved the template.", the preview's pages drawn). Renan's document (two values, nothing else)
gets the plain refusal "Add a signature box for signer 1 (Client)." under the writer, and an empty page (RC1) gets "Write something first"
on Preview: both are refusals the app shows without logging, which fits the controller's facts (no runtime error, 0 rows on staging).
What I tried: Renan's exact path (a click on the page, two values, Preview, Save) in three browsers, both builds, both widths; the full
eight steps with a logo, a signing box and a page break. If Renan saw something else, the controller should compare against staging.

**The CSP is not a cause.** No `securitypolicyviolation` event and no CSP console message in any run, on this branch's per-request CSP
(QF-4, nonce plus 'strict-dynamic'); the logo is a `data:` image (`img-src data:` in both policies). Release 8's policy (`origin/main`
`next.config.ts`) is looser for scripts ('unsafe-inline') and the same for styles, images and workers. `csp.ts` is not changed.

**Why our tests missed all of it.** `tests/e2e/signing-write.spec.ts` types with the keyboard, but: it clicks the 32 px textbox itself
(`text.click()`), never the page; it inserts a value only after typed text and types right after it (the caret `insertValue` placed),
never two values in a row, never at a line's start or end, never clicks a value or uses Home, End or arrows beside one; it never uses the
list buttons; it never measures the page; it copies and pastes through `page.evaluate` with synthetic ClipboardEvents; and it runs in
Chromium only, on `next dev`. The writer had no unit test.

## Fixes (`d7f4b516`, all in `document-writer.tsx`)

- **The page (RC1).** `#writer-page` is the preview's page: `max-w-[44rem]` (the preview's column), a container whose inner wrapper has
  `p-[11.7647cqw]` (72 of 612 points) and `min-h-[129.4118cqw]` (a Letter page's height for its width). The text sections reach across the
  side margins (`-mx`/`px` of the same size), so a click there is a click in the text; the last section grows to the page's foot; a click on
  the page outside any text (top or bottom margin, between boxes) puts the caret at the start or end of the nearest part (`onPage`,
  `edgeOf`).
- **Values (RC2).** `insertValue` adds a normal space between a value and a value before it, and a text node after the value when none
  follows (a no-break space, which `readLines` already reads as a normal space); the caret lands right after the value. A caret inside a
  value moves out of it (`outOfValue`): before it from its very start, else after it. That runs on a click on a value (`besideValue`,
  mousedown: the side of the value that was clicked, since the browser's offset inside the value says nothing about it), before every key
  (`leaveValue`, keydown: the selectionchange alone came after the first key in Chromium), and on selectionchange (for the toolbar's saved
  place; it never moves the same caret twice in a row, so it cannot loop).
- **Lists (RC3).** `read()` reads a block that holds blocks as its parts (`walk`), so `<p><ul>…</ul></p>` gives a list.
- Kept: the toolbar's single tab stop, arrows, Escape, the live notes, the pressed states, the plain-text paste, the copy without the
  hidden words, `aria-label`s. No change to the template page, its actions or the CSP.

## Tests

- `tests/e2e/signing-writer.spec.ts` (new): mouse and keyboard only. At 1440: the page's width (704) and Letter shape; a click in the
  middle of the page and typing; a value in the middle of a word, typing after it, Backspace takes the letter then the value whole; a value
  at a line's end and typing after it; two values in a row never touch; Home and typing before them; a click on a value and typing beside
  it; both lists; bold and italic with the pressed state; a signing box, a page break, a logo (file chooser); the preview (2 pages, the
  box); save, reload, and the whole document (every part in order, values, marks, lists, box, break, the logo's bytes) the same. At 390:
  the page's shape; values inside the page; Ctrl+End and typing after values; a click in the top margin types at the start; no sideways
  scroll; the preview; a missing signature box said plainly.
- `tests/unit/signing/document-writer.test.ts` (new, happy-dom): the real writer is given a document with every block kind (heading,
  small heading, paragraph with bold, italic and both runs and two lines, values with text on both sides, both lists with a value in an
  item, a signing box with a label, a page break, a text box for signer 2 not required, a date box) and a logo, and `read()` gives exactly
  that back; lists nested in a paragraph read as lists; two values inserted never touch and the caret lands after the last; `outOfValue`;
  `edgeOf`.
- **Failing first:** e2e 6 of 6 red on `10a48aac` (page 816 px wide, not 704; 80 px tall at 390, not 395 or more), the later steps red in
  the phase 1 logs above; unit 4 of 5 red (lists read as one paragraph; values touching; `outOfValue` and `edgeOf` missing; the round trip
  of top-level blocks was already right). Green on `d7f4b516`: e2e 12 of 12 on `next dev` (`--repeat-each=2`, three browsers), unit 5 of 5. On
  `7aeb69fa` (the same code, the e2e's stronger click): 6 of 6 on `next dev` and 6 of 6 on the production build, three browsers.
- **Mutants, each killed:** no space between values (unit); an empty text after a value instead of a space (unit); nested blocks read as
  one (unit); `outOfValue` always "after" (unit); `edgeOf` after the line's closing br (unit); no page-margin click (e2e at 390, "Hi " not
  typed); no keydown move (e2e at 1440, Chromium lost "Call ", 2 of 2 runs); no click handler on a value (e2e at 390, a click at 35 %
  of a value typed "+" after it, not before, in Chromium, Firefox and WebKit, 3 of 3).

## Gate

I ran this under the e2e lock (taken 06:48:44Z, released after the reruns). The machine was otherwise quiet: Roblox Studio and
Player were open and idle.

- **Unit suite:** 452 files, 10,354 tests passed.
- **Production build:** the first `next build` failed while fetching the root layout's Google font (Turbopack: "next/font/google
  queries have exactly one entry", `petrona`, `src/app/layout.tsx`). The retry passed. QF-5 does not touch this, and it looks like a
  network blip.
- **The writer on the production build** (`next start -p 3200`, with this branch's per-request CSP): `signing-writer.spec.ts` passed
  6 of 6 in Chromium, Firefox and WebKit. I also reran the phase 1 script on the build: 12 runs and 141 logged steps, with a
  `securitypolicyviolation` listener. It found **no CSP refusal, no console error and no page error**. 11 of the 12 runs finished. One
  Firefox run of that scratch script timed out on a click that landed on a line under the sticky toolbar: the script does not scroll
  first, the spec does.
- **All signing e2e specs on `next dev`, in three browsers** (signing, signing-fields, signing-handoff, signing-signer,
  signing-signers, signing-write and signing-writer): 84 tests. 71 passed, 5 failed and 8 did not run because they follow a failed
  test in a serial spec. Chromium passed 28 of 28. I reran each of the 5 alone (EN688) and each failed alone. I then put back
  `6496b1cd`'s `document-writer.tsx` and ran them again: each failed the same way, so QF-5 did not cause them:
  - Firefox and WebKit, `signing-fields.spec.ts:122` "a client signs, then the countersigner signs": the `page.goto` to the deal is
    interrupted by the navigation that the workflow switch's "Turn on" starts (Firefox: `NS_BINDING_ABORTED`; WebKit: "interrupted
    by another navigation to /workflows").
  - Firefox and WebKit, `signing.spec.ts:140` "a request that was not emailed": the `page.goto` to the documents list is interrupted
    by the deal page's own navigation after the send.
  - Firefox, `signing-write.spec.ts:68`: the copy check, which dispatches a synthetic ClipboardEvent, gets "". Firefox ignores
    `clipboardData` on a constructed event. WebKit passes this check.
  These specs had only ever run in Chromium. The fix belongs in the specs (wait for the page's own navigation before `goto`, or skip
  the synthetic copy in Firefox), which is outside QF-5's scope.
- **Typecheck and lint on `7aeb69fa`, with `.next` cleared first:** typecheck is clean. Lint shows 0 errors and 2 warnings, both in
  untracked `.superpowers` mock scripts.
- No run changed a tracked file, so there was nothing to restore under C420. No `gen:types` change.

## Phase 3: the whole signing flow on the local production build

I walked it with a scratch Playwright script that uses only the mouse and the keyboard, `tests/e2e/.auth/qf5-walk.pw.ts`
(gitignored), in Chromium at 1440:

1. I wrote a template in the writer: a click on the page, then "Dear [First name], this agreement is with [Business name], for [Deal
   name].", a bulleted list of two items and a signature box. It saved (`?saved=1`).
2. I sent it for signature from the deal to its contact, through the Resend stand-in: "Sent for signature."
3. On the signer's link the page said "Filled in from the record: Contact first name, page 1: Casey", and the same for the business
   and deal names. I ticked the agreement, typed the name and pressed Sign and agree: "Thank you. You signed this document."
4. The deal shows Signed. The document page's History lists Link made, Email sent, Signing page opened, Agreed to electronic records
   and Signed. The signed copy downloads after a fresh code. It is a 2-page PDF: page 1 has the text, **both bullets** ("• The work
   starts on signing. • Payment is due in 30 days."), the stamped values Casey, E2E QF5 Walk and QF5 Walk deal, and the signature;
   page 2 is the signing certificate. The contact's history shows "Document signed: Walk service agreement".

The walk passed on `next dev`. On the production build the send stopped at step 2 with "Saved, but the email has not gone yet...".
That is by design: a production build refuses the test-only `RESEND_BASE_URL` stand-in, and the server says so at start. So I walked
the email part on `next dev`. One more thing I saw, and it is correct: with Business phone in the template and no phone on the client,
the send refuses in words ("This document fills in the business phone from the record, and the record has none..."). Nothing on the
path needed a fix. The screenshots and the signed PDF are in
`C:\Users\Renan\AppData\Local\Temp\claude\27cd7bf7944ab9e4\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\qf5-walk\`.

## Screenshots

`LEDGER\design\built\qf-5\`: `before-` and `after-` `writer`, `preview` and `reopened`, each at 1440 and 390 (Chromium, `next dev`).

## Concerns (not changed)

- Italic or bold turned off at the end of a line comes back after Enter in all three browsers (the browsers' own typing style: `<i>`
  continues into the next paragraph or list item). Seen in the phase 1 logs; not one of the four symptoms.
- The Insert a value and Add a signing box panels are still `max-w-[51rem]`, now wider than the 44rem page above which they open.
- In Chromium, after Add it after this paragraph, the focus was on BODY once in the phase 1 logs (the caret was in a list nested in a
  paragraph); with RC3 fixed the new e2e sees the box focused in all three browsers.
- `signing-write.spec.ts` fails in Firefox at its synthetic-ClipboardEvent copy check (`Received: ""`), and its 4 later serial tests do
  not run there. The same failure on the base writer (`6496b1cd`, run alone): Firefox does not take `clipboardData` from a constructed
  ClipboardEvent. It was a Chromium-only spec; not changed.
- New dev dependency `happy-dom` 21.0.4 (exact) for the writer's unit test: the unit suite had no DOM.
- Text typed after a value at the end of a line keeps the value's trailing space (`Dear [First name], welcome. ` is saved with one space
  at the end), which prints as nothing.
- Not checked against staging: symptom 3 as Renan saw it (see above). Staging was not opened.

## Decisions for the controller

- Keep `happy-dom` as a dev dependency (or say how the unit suite should get a DOM).
- The 5 Firefox and WebKit failures that predate QF-5, in the `signing-fields`, `signing` and `signing-write` specs: open a follow-up
  task, or keep those specs Chromium-only.
- I did **not** push the backup branch `origin/feat/lane2-qf5`: a push needs Renan's yes, and this task never got one. Push it
  (fast-forward only) if he has approved backups.
- Symptom 3 as Renan saw it on staging does not reproduce locally (see Root causes). Compare against staging if he can say what the
  page showed.

## Fix round 1 (EN794)

**Status: DONE.** All three Important findings and all five Minor ones are fixed. Each has a test that failed first or a mutant run
that fails without the fix, using only the mouse and the keyboard in Chromium, Firefox and WebKit. The backup
`origin/feat/lane2-qf5` is pushed (fast-forward, `7aeb69fa..60c098f6`), which supersedes the "not pushed" line above.

Commits:

- `719076b6` test(qf5): fix round 1 failing first: lists flattened, End past a leading value, Shift and right clicks on a value, no
  stray space, three browsers committed
- `60c098f6` fix(signing): QF-5 fix round 1: lists flattened where they are made, values inline, plain left clicks only, no stray
  space, a way to the box

### What changed

- **I1, lists nested in one paragraph.** `command()` now calls `flatten(root)` right after `insertUnorderedList` and
  `insertOrderedList`. Each top-level block that holds blocks is replaced by its parts, and loose words and values go in a block of the
  same kind. The caret stays where it was: same text node and offset, or "before the same child" when it sat on an element. A box,
  a page break and the style menu now act on the line the caret is in. The e2e also found a second cause of the style menu working on
  the wrong line: clicking into another section clears the kept caret on focus, and the selectionchange that sets it again had not
  arrived yet when the menu was used, so the command went to the first section. `restore()` now also takes the caret from the live
  selection.
- **I2, End stops after a leading value.** `CHIP` is now `inline whitespace-nowrap` instead of `inline-block`.
- **I3, a click on a value lost the selection.** `besideValue` now handles the left button only, so a right-click keeps the
  selection. Shift+click now extends the selection (`selection.extend`) to the side of the value clicked. Without the handler,
  Chromium collapsed the selection, Firefox extended it to the middle of the value's own text, and WebKit extended it from the wrong
  place.
- **M1, Home after reopening (Firefox).** `draw` writes the spaces after a value at the end of a line as no-break spaces. A space
  between two values stays plain, so the line can still break between them.
- **M2, a stray space.** `insertValue` no longer adds anything after a value. It adds a space only next to another value, before or
  after it, and the caret lands right after the value. With values `inline`, the caret has a place there in all three browsers.
  Probe (`scratchpad\qf5-r1\probe.cjs`, results in `results.txt`): a value at the end of a line with nothing after it passes
  "type ', welcome'", "Home, End, X", "reopened: End, ',', Home, Z", "a click past the line's end", Backspace, clicks on either half,
  and the arrows, in all three browsers. With `inline-block`, End stopped after the value. With a no-break space after the value, the
  stray space showed.
- **M3, the three-browser run.** `playwright.writer.config.ts` (committed) reuses `playwright.config.ts` and runs only
  `signing-writer.spec.ts`, as chromium, firefox and webkit projects. The npm script is `npm run test:e2e:writer`. The rest of the
  suite stays Chromium.
- **M4, the missing-box message.** It now reads "Add a signing box of the kind Signature for signer 1 (Client)." A "Go to Add a
  signing box" button under it focuses the toolbar's Add a signing box button, using the toolbar's single tab stop, through the new
  `WriterApi.goToBoxes`. The PDF path keeps "Add a signature field for …".
- **M5, panel width.** Both panels are now `max-w-[44rem]`.

### Tests

- **e2e `signing-writer.spec.ts`, 3 tests:**
  - New test, "a box and a page break land after the list or paragraph the caret is in, and the style menu shows a heading after a
    list" (I1, M5): intro, a bulleted list, then three paragraphs. A box with the caret in "Second bullet" lands after the list. A
    page break with the caret in "Terms" lands after that paragraph. Making "Payment is due." a heading, by keyboard on the style menu,
    shows Heading again when the caret comes back. Both panels measure the page's 704 px.
  - The 1440 test adds:
    - I2: a line that starts with a value, then Home, End and X; the same again after reload.
    - M1: a line that ends with a value and a typed space; after reload, a click at the line's end, then Home and Z.
  - The 390 test adds:
    - M2: Ctrl+End, then X, lands right after the value.
    - I3: Home, then Shift+click on a value; then Ctrl+A and a right-click on a value.
    - M4: the new words, then the button focuses Add a signing box.
- **Unit (7):** `flatten` (structure and caret), the no-break space drawn after a value at a line's end (and a plain space between
  two values), no space after an inserted value, and a space after a value inserted before another.
- **Failing first on `7aeb69fa`:** e2e 9 of 9 red in three browsers. In the 1440 test, End put X before ", welcome back.". In the I1
  test, the panel was 816 px, not 704. In the 390 test, there was a stray space before X. Unit: 3 of 7 red.
- **Mutants, each killed (next dev, one test, one browser):**

  | Mutant | Browser | Result |
  | --- | --- | --- |
  | No `flatten` | Chromium | The box landed after the paragraphs, not after the list |
  | No live-selection fallback in `restore()` | Chromium | The heading went to "Intro" |
  | No left-button guard | Chromium | A right-click emptied the selection |
  | No Shift extend | Chromium | Shift+click left an empty selection |
  | No no-break space in `draw` | Firefox | Z landed at the end after Home on the reopened line |
  | No "Go to" button | Chromium | No button |

  The source was clean after the mutants.

### Gate

Under the e2e lock, 08:44:48Z to 09:10:00Z. Roblox Studio and Player were open and measured at about 7% CPU together.

- **Unit suite:** 452 files, 10,356 tests passed.
- **`signing-writer.spec.ts`, three browsers:**
  - `next dev`, via `npm run test:e2e:writer`: 9 of 9.
  - Production build (`next start -p 3200`): 9 of 9.
- **Every other signing spec alone, Chromium, `next dev`:** 26 tests, all passed.
  - signing: 6 of 6
  - signing-fields: 3 of 3
  - signing-handoff: 3 of 3
  - signing-signer: 4 of 4
  - signing-signers: 5 of 5
  - signing-write: 5 of 5
- **CSP on the production build:** the phase 1 script ran again with a `securitypolicyviolation` listener: 12 runs, 141 logged
  steps. No CSP refusal, no console error, no page error. One Firefox run of that scratch script timed out, on a click that landed on
  the sticky toolbar. That script does not scroll first; the spec does.
- **Production build:** passed first time this round.
- **Typecheck and lint, `.next` cleared first:** typecheck is clean. Lint shows 0 errors. Its 2 warnings are in untracked
  `.superpowers` mock scripts; 4 more came from a scratch debug file of mine, which is deleted now.
- No tracked file changed by a run. `npm run test:e2e:writer` writes `test-results/`, which is gitignored.

### Screenshots

The `after-` files in `LEDGER\design\built\qf-5\` were taken again on `60c098f6`'s code before the gate. They show inline values and
the page-width panels.

### Carried, not in this round

- C505: bold or italic coming back after Enter.
- C504: the 5 older Firefox/WebKit failures in other signing specs.
- From the review, can wait: documents saved before QF-5 with two touching values still trap Firefox's ArrowLeft. Staging has 0
  written templates.

## Fix round 2 (EN795)

**Status: DONE.** R1, R2 and R3 are fixed. R4 is carried as C508 (see below). The backup `origin/feat/lane2-qf5` is pushed,
fast-forward, `60c098f6..70c91c5b`.

Commits:

- `f725f2a2` test(qf5): fix round 2 failing first: Ctrl+Z after a list gives the words back, two lines stay selected, a box after a
  nested list, plain words
- `70c91c5b` fix(signing): QF-5 fix round 2: no list flattening, so Ctrl+Z keeps the words; boxes, breaks and styles find the caret's
  own line; plain words

### What changed

- **R1, Ctrl+Z after a list command.** `flatten` and its call in `command()` are gone. The browsers' own nesting now stays, which is
  what their undo history expects.
  - `addItem` splits after the innermost list that holds the caret, or else the innermost block (`blockAt`). Words typed straight
    into a section still use the section's top-level node.
  - The selectionchange handler reads the style menu's value from the caret's innermost block.
  - `walk` already reads the nesting. Round 1's live-selection fallback in `restore()` is kept.
- **R3, a two-line selection.** It now stays selected through a list command, because nothing touches the selection any more.
- **R2, the words.** `placeToSign` in `src/lib/signing/signers.ts` builds the message from the real signers:
  - one signer: "Signer 1 (Client) needs a place to sign. Use Add a signing box and choose Signature."
  - more than one: "Signer 1 (Client) and signer 2 (Owner) need a place to sign. Use Add a signing box and choose Signature for
    each."
  - three or more: names joined with commas and a final "and".
  - The "Go to Add a signing box" button stays. The PDF path keeps "Add a signature field for …".
- **R4 is carried as C508.** I tested two ways to make the line take its value into the bullet, on a probe page
  (`scratchpad\qf5-r2\r4.cjs`) in all three browsers:
  - Moving the caret before the value, then running the list command: Chromium bulleted "Dear" and **dropped the value**, and
    WebKit left the value outside the bullet.
  - Selecting the whole line, then running the list command: Chromium deleted the value, and WebKit again left it outside.
  - Only a zero-width character after the value kept it in the bullet. That character would have to be removed from reading,
    copying and the unprintable-character check, so the fix is not small. I took the R4 steps out of the new e2e test, and the code
    has no R4 change. Firefox already takes the line in. Nothing is lost in any browser as the code stands; the person sees a new
    empty bullet under the line.

### Tests

- **e2e, new test "a list can be undone with Ctrl+Z and keeps a selection of two lines" (1440, three browsers):**
  - Words on a line, then Bulleted list, then Ctrl+Z: the words come back as a paragraph.
  - The same with Numbered list.
  - Ctrl+A over two lines, then Numbered list: both lines stay selected, and Ctrl+Z gives both lines back.
  - The 390 test checks the new words. Round 1's I1 test (box, break and style after a list) still passes in the three browsers.
- **Unit:**
  - With the nesting Chromium and WebKit make (built node by node), a page break with the caret in "Terms" and a box with the caret
    in "Second" each land right after that line or list.
  - The style menu shows Heading on an `h3` nested after a list, and Text on the next line.
  - `placeToSign` for one, two and three signers.
  - The `flatten` unit test went with `flatten`.
- **Failing first on `60c098f6`:**
  - e2e 6 of 6 red. In Chromium and WebKit, only "Intro" was left after Ctrl+Z. In Firefox, the two-line selection collapsed. In all
    three, the 390 test still showed the old words.
  - Unit 3 of 12 red: the break landed after the whole paragraph, the style menu showed Text on a heading, and `placeToSign` did not
    exist.
- **Mutants, killed:**
  - The split at the section's top level again: the unit box-and-break test fails.
  - The style read from the top level again: the unit style test fails.
  - Undo with `flatten` back in is the red run above.

### Gate

Under the e2e lock, 09:29:48Z to 09:47:36Z. Roblox Studio and Player measured about 3% CPU together.

- **Unit suite:** 452 files, 10,358 tests passed.
- **`npm run test:e2e:writer`** (4 tests, three browsers): 12 of 12 on `next dev`, and 12 of 12 on the production build
  (`next start -p 3200`, same projects).
- **The other signing specs alone, Chromium:** 26 of 26.
  - signing: 6 of 6
  - signing-fields: 3 of 3
  - signing-handoff: 3 of 3
  - signing-signer: 4 of 4
  - signing-signers: 5 of 5
  - signing-write: 5 of 5
- **CSP on the production build:** the phase 1 script with its `securitypolicyviolation` listener, 12 runs and 141 logged steps:
  0 CSP refusals, 0 console errors and 0 page errors. As in round 1, one Firefox run of that scratch script timed out on a click that
  landed on the sticky toolbar.
- **Production build:** passed.
- **Typecheck and lint, `.next` cleared first:** typecheck is clean. Lint shows 0 errors and 2 warnings, both in untracked
  `.superpowers` mock scripts.
- No tracked file changed by a run. QA-3's `release-1` worktree and its app on 3300 were not touched.

### Carried

- C507: undo after adding a box or a page break.
- C508: Bulleted list right after a value at a line's end (R4, above).
- C505: bold or italic coming back after Enter.
- C504: the 5 older Firefox/WebKit failures in other signing specs.
- From the re-review: the controller should add `npm run test:e2e:writer` to the QF merge gate, because nothing else runs it in three
  browsers.

## Fix round 3 (EN796)

**Status: DONE.** N1 and N2 are fixed. C508 is reworded. The backup `origin/feat/lane2-qf5` is pushed, fast-forward,
`70c91c5b..4f6d3dce`.

**Correction to round 2:** the claim that "nothing is lost in any browser as the code stands" was wrong. It held for the caret right
after the value. It did not hold for a click in the line's words (N1).

Commits:

- `01029990` test(qf5): fix round 3 failing first: a list never takes a value away, and no empty line after a box under a bulleted
  middle line
- `4f6d3dce` fix(signing): QF-5 fix round 3: a list command that takes a value away is undone with a note; no empty line after a split

### What changed

- **N1, a list command took a value away (older than QF-5).** On lines that end with a value, Chromium's list commands deleted the
  value and WebKit's could delete the whole line.
  - `command()` now counts the section's values (`[data-merge]`) before a list command, turning a list on or off.
  - If there are fewer after it, it runs the browser's own `document.execCommand("undo")` at once.
  - It then shows a note under the toolbar: "That would remove a value. Type a word or a full stop after the value, then try
    again." The note is a polite live region that is always there, and typing clears it.
  - When words follow the value, the browsers keep it, so the advice works. Firefox never trips the guard.
- **N2, an empty line after a split (from round 2).** `walk` skips a block with no child nodes. That block is the empty copy of the
  outer paragraph that a split leaves when the browser nested the caret's list as that paragraph's last child. An empty line the
  person typed always holds a `<br>`, and `draw` never makes an empty block, so nothing real is skipped.
- **C508, reworded:** with the caret right after a value at a line's end, a list command makes an empty bullet below the line. WebKit
  also moves a value out of its new bullet, and a value at a line's start is left out of the bullet in all three browsers. In each of
  these, nothing is lost and the person can see it. Carried.

### Tests

- **e2e, new test "a list never takes a value away" (1440, three browsers).** Every value and word must survive each step:
  - "Dear [First name]", then a click in "Dear", then Bulleted list. The note must show in Chromium.
  - Three lines, "Client: [First name]", "Business: [Business name]" and "Phone: [Business phone]", then Ctrl+A, then Bulleted
    list. In Chromium and WebKit the note shows and the three lines are back as they were. In Firefox they become three bullets.
  - "Phone: [Business phone]." with a full stop after the value, then Bulleted list: one bullet with its value, and no note, in all
    three browsers.
  - Two bullets that end with values, turned off with Ctrl+A and Bulleted list. This step reads the words and values whatever blocks
    hold them, because Firefox leaves them loose in the section.
  - The e2e text reader now writes the no-break space as a char code. An earlier edit had turned it into a raw character.
- **Unit:**
  - A, then a bulleted B nested the way the browsers do it, then C. With the caret in B, add a box: the blocks after the box are just
    C.
  - With the browser's command stood in for: a list command that takes a value away is undone at once and the note is set. One that
    keeps the values is left alone, with no note.
- **Failing first on `70c91c5b`:**
  - e2e 3 of 3 red:
    - Chromium: the value was deleted from "Dear".
    - WebKit: one of the three lines was deleted, leaving 2 values.
    - Firefox: the list-off step read no lines. That was the reader's fault, not a lost value, and it was fixed before the test
      commit.
  - Unit 2 of 10 red: an empty paragraph after the box, and no undo after a list command that dropped a value.

### Gate

Under the e2e lock, 10:05:59Z to 10:24:47Z. Roblox measured 3.8% CPU.

- **Unit suite:** 452 files, 10,360 tests passed.
- **`npm run test:e2e:writer`** (5 tests, three browsers): 15 of 15 on `next dev` and 15 of 15 on the production build.
- **The other signing specs alone, Chromium:** 26 of 26.
  - signing: 6 of 6
  - signing-fields: 3 of 3
  - signing-handoff: 3 of 3
  - signing-signer: 4 of 4
  - signing-signers: 5 of 5
  - signing-write: 5 of 5
- **CSP on the production build:** the phase 1 script, 12 runs and 141 logged steps: **0 CSP refusals**.
  - WebKit at 390 logged 5 "due to access control checks" page errors. They are the HQ page's link prefetches, aborted when the
    script left `/hq` right after signing in (`/agency/offer`, `/hq?show=…`, `/clients…`). They come before the template page, and
    none is a CSP refusal.
  - As in earlier rounds, one Firefox run of the scratch script timed out on a click that landed on the sticky toolbar.
- **Production build:** passed.
- **Typecheck and lint, `.next` cleared first:** typecheck is clean. Lint shows 0 errors and 2 warnings, both in untracked
  `.superpowers` mock scripts.
- No tracked file changed by a run. `release-1` and the app on 3300 were not touched.

### Carried

- C504: the 5 older Firefox/WebKit failures in other signing specs.
- C505: bold or italic coming back after Enter.
- C507: undo after adding a box or a page break.
- C508: as reworded above.
- From re-review 2 (N3, no change): `blockAt`'s `closest("ul, ol")` could find a list outside the section; the `root.contains` check
  then falls back to the top level. The writer has no list ancestor, so this is harmless.

## Fix round 4 (EN797)

**Status: DONE.** T1 and T3 are fixed. T2 is accepted as it stands: typing clears the redo stack. The backup `origin/feat/lane2-qf5`
is pushed, fast-forward, `4f6d3dce..c1488e49`.

Commits:

- `a76e4e48` test(qf5): fix round 4 failing first: the note and both panels open in sight with the caret low on a long page; T3
- `c1488e49` fix(signing): QF-5 fix round 4: the toolbar, the guard's note and both panels stick together, so they open in sight; T3

### What changed

- **T1: the note and the panels opened off-screen.**
  - **The problem.** The guard's note and the "Insert a value" and "Add a signing box" panels sat in the page's flow, under the
    toolbar that sticks to the top. With the caret low on a long page they opened far above the screen, so the buttons seemed to
    do nothing. The panels' part of this is older than QF-5.
  - **The fix.** One sticky wrapper now holds the toolbar, the note and both panels. It takes over the toolbar's
    `sticky top-14 md:top-16 z-10`, its negative margins and its blurred background. The note and the panels sit in an inner
    `px-2 sm:px-6`, so they line up with the page as before. Both panels are capped at `max-h-[60dvh]` and scroll inside, so the box
    panel fits at 390.
  - **What stays the same.** The DOM order is unchanged (toolbar, note, value panel, box panel, then the page). The tab order, the
    toolbar's single tab stop and Escape are unchanged too.
- **T3: an empty block between loose words.** `walk`'s skip of an empty block now also ends the loose words before it (`close()`).

### Tests

- **e2e: new test "the note and the panels open in sight with the caret low on a long page"**, at 1440 and at 390, in three
  browsers.
  - Type 24 lines, then "Client: " on the 25th.
  - Open each panel from the toolbar. It must be at least 95% in view (`toBeInViewport({ ratio: 0.95 })`), and the toolbar button
    closes it again.
  - Then the line ends with a value, a click goes in its words, and Bulleted list is pressed. In Chromium, where the guard fires,
    the note must be at least 95% in view. Every value must survive.
- **Unit (T3):** words, an empty block, then words read as two lines.
- **Failing first on `4f6d3dce`:**
  - e2e: 6 of 6 red. The Insert a value panel was 0% in view in Chromium, 59% in Firefox at 1440, and 29% in WebKit at 390.
  - Unit: 1 of 11 red. It read one line, "Loose oneLoose two".
- **Mutant:** the note moved back outside the sticky wrapper is 0% in view in Chromium at 1440 and at 390. Killed.
- **A slip of mine, repaired:** restoring the file after that mutant also reverted my uncommitted fix for a moment. I re-applied the
  same fix script before committing. The gate below ran on the committed `c1488e49`.

### Gate

Under the e2e lock, 10:49:08Z to 11:09:16Z. Roblox measured 3.8% CPU.

- **Unit suite:** 452 files, 10,361 tests passed.
- **`npm run test:e2e:writer`** (7 tests, three browsers): 21 of 21 on `next dev`, and 21 of 21 on the production build.
- **The other signing specs alone, Chromium:** 26 of 26.
  - signing: 6 of 6
  - signing-fields: 3 of 3
  - signing-handoff: 3 of 3
  - signing-signer: 4 of 4
  - signing-signers: 5 of 5
  - signing-write: 5 of 5
- **CSP on the production build:** the phase 1 script, 12 runs and 141 logged steps: **0 CSP refusals, 0 console errors, 0 page
  errors**. As in earlier rounds, one Firefox run of that scratch script timed out on a click that does not scroll first.
- **Production build:** passed.
- **Typecheck and lint, `.next` cleared first:** typecheck is clean. Lint shows 0 errors and 2 warnings, both in untracked
  `.superpowers` mock scripts.
- No tracked file changed by a run. `release-1` and the app on 3300 were not touched.

### Carried

- C504: the 5 older Firefox/WebKit failures in other signing specs.
- C505: bold or italic coming back after Enter.
- C507: undo after adding a box or a page break. In WebKit it also covers Ctrl+Z after inserting a value removing the whole line.
- C508: as reworded in round 3.
- C509, new: in WebKit, turning a list off, or switching bulleted to numbered, on lines that end with values corrupts the line. A
  value's hidden words become a visible bullet, or a value is doubled. The guard does not see it, and WebKit's own undo cannot repair
  it. The e2e list-off step passes in WebKit over this, because it checks only the values' count and order. When C509 is fixed, add
  the re-review's check that no "(filled in from the record)" stands outside a value.
- T2, accepted: a redo pressed right after the guard re-applies the list that lost the value. Typing clears it.
- The controller is taking the bigger question, a proven editor engine, to Renan.
