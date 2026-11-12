VERDICT: CHANGES REQUIRED

# Task QF-5 review: the signing document writer (lane 2, `feat/lane2-qf5`, `6496b1cd..7aeb69fa`)

Fresh reviewer, read-only. Line numbers are `src/components/document-writer.tsx` at `7aeb69fa` unless another file is named.

RC1 (the page) is fixed at its source. Values now get a space or text beside them when inserted. The test work is honest. Three problems
remain that a person meets in normal writing, in Chromium and WebKit, and one of them in all three browsers:

- RC3 is fixed only where the writer reads the document. The nesting itself is still there, so signing boxes and page breaks land in
  the wrong place.
- End jumps to just after a value, because values are `inline-block`.
- The new click handler on a value throws away the selection on a right-click or a Shift+click.

Each fix is small.

How I checked the caret behaviour: a static test page holding the writer's value handlers, copied verbatim from `7aeb69fa` (`outOfValue`,
`besideValue`, `leaveValue`, the selectionchange move and its no-loop guard), the value's DOM from `chip()` and CSS equal to `CHIP`.
Playwright's real keyboard and mouse drove it in Chromium, Firefox and WebKit. A second page checked what the list commands make. These
are not the app; the steps to add to the e2e are given with each finding. Scripts:
`C:\Users\Renan\AppData\Local\Temp\claude\27cd7bf7944ab9e4\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\qf5-review\` (`harness.cjs`,
`e-probe*.cjs`, `lists*.cjs`).

## Important

**I1. RC3 is fixed in `read()` only; the nested lists still put signing boxes and page breaks in the wrong place (Chromium, WebKit).**
`document-writer.tsx:195-198` (read), `:539-546` (`addItem`'s split), `:457-460` (the style select).
- What the list commands make. Intro, Enter, Bulleted list, two bullets, Enter twice, Numbered list, one step, Enter twice, then "After
  the lists" gives this in Chromium and WebKit:
  `<p>Intro</p><p><ul>…</ul><p><ol>…</ol><p>After the lists</p></p></p>`.
  Everything typed after the first list sits inside one top-level `<p>`. Firefox keeps it flat.
- What goes wrong. `addItem` splits after the top-level child that holds the caret (`:542`). With the caret in a bullet, in the numbered
  list or in any paragraph after them, "Add it after this paragraph" and "Page break" put the box or break after everything typed after
  the first list, not after the paragraph or list the person is in.
- Example: a contract with an intro, a bullet list, then "Terms…" and "Payment…". With the caret in "Terms", Page break lands after
  "Payment".
- Same cause, second symptom: the style select reads the top-level node (`:457-460`). A line after a list made a Heading still shows
  "Text" in Chromium and WebKit (checked: the top-level node is `P`).
- Why the e2e passes: it adds the box at the end of the section and the page break before the lists (`signing-writer.spec.ts:159-165`),
  the two places this cannot show.
- Fix at the source: flatten the section after the list commands. In `command()` (`:481-486`), after `insertUnorderedList` or
  `insertOrderedList`, keep the selection's `anchorNode`/`anchorOffset`. While a top-level block has block children, replace it with its
  children, wrapping loose inline runs in a `<p>`. Then collapse the selection back. This also makes `walk`'s nested branch a fallback.
  A smaller alternative: split after the innermost `ul`/`ol` or block that holds the caret (`closest("ul,ol")`, else the nearest
  `p`/`h3`/`h4`), and read the style from the innermost block.
- e2e to add (three browsers):
  - type a paragraph after the lists, put the caret in "Second bullet", add a signing box, and check the box sits between the list and
    that paragraph;
  - make the line after a list a Heading and check the select shows Heading.

**I2. End from the start of a line that begins with a value stops right after the first value, in all three browsers.**
`document-writer.tsx:51` (`CHIP` is `inline-block`).
- An `inline-block` value has a line box of its own. From a caret before a value at a line's start, End goes to the end of the value's
  own line. The move-out (`:228-240`, `:298-302`) then puts the caret after the value.
- Measured on the test page:
  - `[First name], welcome.`: End, then `X`, gives `[First name]X, welcome.`
  - `[First name] [Business phone]` as the writer inserts it: End, then `X`, gives `[First name]X [Business phone]`.
  - Same result in Chromium, Firefox and WebKit, for lines written in this session and for reopened ones.
- How a person gets there: Home on that line, or a click in the left margin of a line like the after-screenshot's
  `[Business name] [Business phone]`, or an address block that starts with values, then End to add words. The words go between the
  values: the brief's "use Home and End beside a value" and symptom 1, "the cursor jumps".
- Fix: make `CHIP` `inline whitespace-nowrap` instead of `inline-block`. On the test page that makes End reach the line's end in all
  three browsers. Arrows across a value, Backspace on a value, a click on either half of a value and Home all still behave as before.
- e2e to add:
  - on a line that starts with a value, press Home, then End, type, and check the words land at the line's end;
  - the same after reload.

**I3. The new click handler on a value throws away the selection on a right-click or a Shift+click (all three browsers).**
`document-writer.tsx:287-295`.
- `besideValue` cancels every mousedown on a value and collapses the selection, whatever the button or modifier.
- On the test page: Select All, then a right-click on a value leaves the selection collapsed, so the context menu's Copy has nothing to
  copy. A Shift+click on a value collapses the selection instead of extending it. Without the handler, both keep or extend the selection.
- This is new in QF-5 and touches the copy rules (92-11, C142) for people who copy with the mouse.
- Fix: at the top of `besideValue`, `if (event.button !== 0 || event.shiftKey) return;`. Then add an e2e step: select a line holding a
  value with Shift+End, right-click the value, and check the selection is unchanged.

## Minor

**M1. After save and reopen, Home does nothing in Firefox on a line that ends with a value.**
`document-writer.tsx:133` and `:88`, `signing-writer.spec.ts:57,72`.
- `insertValue` puts a no-break space after a value at a line's end. `readLines` saves it as a plain `" "` (`:133`), and `draw` writes
  it back as a plain space (`:88`). At the end of a line that space collapses.
- In Firefox, Home from the end of `Hi [First name] ` (reopened) types at the line's end. A click at the line's end followed by Home does
  the same. Chromium and WebKit go to the start. Lines written in this session, with the no-break space, are fine in Firefox.
- The e2e's `written()` turns no-break spaces into spaces and trims line ends (`:57`, `:72`), so "opens again exactly as written" cannot
  see the difference.
- Fix: in `draw`'s `runs`, write a whitespace-only run that comes right after a value as `"\u00a0"`.
- Related: documents saved before QF-5 with two values touching still trap Firefox's ArrowLeft (it skips both values). Staging has 0
  saved templates, so it can wait.

**M2. The no-break space after a value shows as a stray space when someone types later at the line's end.**
`document-writer.tsx:525`, `signing-writer.spec.ts:225-227`.
- Ctrl+End or a click at the end of `Dear [First name]`, then `,`, gives `Dear [First name] ,`. The phone test builds this in as
  `[business.phone] X`.
- It is visible on screen, so a person can fix it, and the report lists it. It can wait. If it is ever fixed: drop the no-break space
  when the first character typed right after it is punctuation.

**M3. The three-browser run is not committed.**
`playwright.config.ts` has no `projects`, so the merge gate runs `signing-writer.spec.ts` in Chromium only. The three-browser config the
report used (`tests/e2e/.auth/qf5.config.ts`) is gitignored. This task exists because the writer was only ever tested in Chromium.
- Fix: commit a small config that reuses the main one, with chromium, firefox and webkit projects and `testMatch` limited to
  `signing-writer.spec.ts`. Add an npm script for it and add that script to the gate.

**M4. The missing-signature-box message (symptom 3) is visible, but it does not lead to the control that fixes it.**
`src/components/signing-field-editor.tsx:280`, `:338`, `:497`.
- What works: the message sits in the footer card directly above "Save template" (`:343`). It is red with an icon and has
  `role="alert"`. A person who presses Save sees it as a refusal with a reason, not a crash, so it is not easy to miss.
- Weakness 1: it says "Add a signature box", while the control is "Add a signing box" (`document-writer.tsx:772-775`) and "Signature"
  is a kind inside its panel.
- Weakness 2: QF-5's Letter-height page puts that toolbar about 1,000 px above the message at 1440, and further on a phone. Nothing
  points there or moves focus there.
- Fix: say "Add a signing box of the kind Signature for signer 1 (Client): use Add a signing box above the page." Optionally add a button
  in the message that focuses the toolbar's Add a signing box button. Update `signing-writer.spec.ts:246` with the new words.

**M5. The panels are wider than the page.**
`document-writer.tsx:788`, `:805`: `max-w-[51rem]`. Make them `max-w-[44rem]` to match the page (`:842`).

## Rulings on the report's concerns

| Concern | Ruling |
| --- | --- |
| 5 Firefox/WebKit failures in `signing-fields.spec.ts:122`, `signing.spec.ts:140`, `signing-write.spec.ts:68` | Pre-existing and unrelated to the writer. I read the three tests: two are a `page.goto` that the app's own navigation interrupts (after "Turn on" on the workflows page; after the send on the deal page). `signing.spec:140` uses the typed-text form, not the writer, and `signing-fields:122` is the PDF field flow. The third is Firefox ignoring `clipboardData` on a constructed `ClipboardEvent`. The report reran each on `6496b1cd`'s writer; I did not rerun them. **Can wait**: open a follow-up to fix the specs (wait for the navigation; copy by keyboard). Until then they stay Chromium-only, and Firefox has no automated check of the 92-11 copy rule. |
| Bold or italic coming back after Enter | The browsers' typing style, not caused by QF-5. By the code, the toolbar's pressed state follows the caret (`:461`), so the Bold or Italic button shows pressed on the new line and a person can see it and turn it off. **Can wait**: a follow-up after `insertParagraph`, if Renan hits it. |
| Value and signing-box panels wider than the page | Cosmetic. **Can wait**, or fold it into the fix round as M5 (one class each). |
| Focus on BODY once after "Add it after this paragraph" | Same family as I1 (the nested `<p>`). Flattening at the source removes the case. |
| `happy-dom` 21.0.4 | **Keep.** Exact pin, in `devDependencies`. Every lockfile entry it adds is `"dev": true` (happy-dom, entities, whatwg-mimetype, ws, @types/ws, @types/whatwg-mimetype, buffer-image-size). Nothing in `src` imports it. It is used only by the docblock in `tests/unit/signing/document-writer.test.ts:1`. |
| Backup branch | `origin/feat/lane2-qf5` already equals `7aeb69fa`, so someone has pushed it since the report. |

## What I checked

- **Root causes:**
  - RC1 is real and fixed at the source: the page is Letter-tall, the margins are part of the text, the last section grows to the
    page's foot, and a click outside the text goes to the nearest part (`:646-660`, `:219-224`).
  - RC2: the bare insert is fixed at the source (`:518-526`). The move-out of a value is a fallback that works, but `inline-block` is
    part of RC2 (I2).
  - RC3: fixed for reading only (I1).
- **The person's list from the brief, by code and on the test page:**
  - Works in all three browsers: click anywhere and type; a value in the middle of a word; two values in a row; Backspace and Delete
    take a value whole; ArrowLeft and ArrowRight across a value and between two values; a click on either half of a value (the 35 % click
    goes before it); Home before a leading value.
  - Fails: End from a line's start (I2); Home on a reopened line in Firefox (M1); boxes and breaks after a list (I1).
  - Lists, bold and italic, a box, a break, the logo, the preview, and save then reopen: covered by the e2e in three browsers (per the
    report), with I1's gap.
- **Old saved documents:**
  - `draw` is unchanged. `read`'s new branch fires only on a block inside a block, which `draw` never makes, so an old `WrittenDocument`
    opens and reads back exactly. The unit round trip covers every block kind.
  - The schema keeps whitespace-only runs (`src/lib/signing/document.ts:22`).
- **Toolbar and accessibility:** the single tab stop, arrows, Escape on both panels, the live regions and the pressed states are
  unchanged in code. The copy and paste handlers are unchanged; I3 is the regression beside them.
- **Commits `07ba5d3b` and `7aeb69fa`:** `git diff d7f4b516 7aeb69fa -- src` is empty, so the net code is `d7f4b516`'s. Only the phone
  test's click at 35 % of a value's width (`signing-writer.spec.ts:236`) needs the handler. Without it, `leaveValue` reads the caret's
  mid offset as "after", so the report's 3 of 3 red mutant is what I expect. The handler is needed; it only needs the I3 guard.
- **Test honesty:**
  - The e2e uses no `fill` and sets no HTML. `evaluate` only scrolls, measures letters and reads the DOM. The logo goes through the
    file chooser.
  - "6 of 6 red on `10a48aac`" is the first assertion (the page size) in 2 tests × 3 browsers. The later steps' power rests on the
    report's mutants, which I find sound.
  - The unit file's `// @vitest-environment happy-dom` is per file. The config's default stays `node` and isolation is on. The new
    file plus the other 13 signing unit files passed together, 98 of 98.
- **Ran in lane 2:** `npx vitest run tests/unit/signing/document-writer.test.ts` (5 of 5),
  `npx vitest run tests/unit/signing` (98 of 98), `npx tsc --noEmit` (clean).
- **Screenshots:** before and after at 1440 and 390. The page is now a real Letter page, values sit inside it at 390, and the reopened
  page matches.

## What I did not check

- The app itself in a browser, any Playwright spec, lint, the whole unit suite, a production build, the CSP, and staging. The lock was
  held by lane 1; lane 2's app was not running.
- The caret findings come from a test page with the writer's handlers and value CSS copied exactly, not from the app. I2 and I3 should
  be confirmed by the e2e steps above, which would fail on `7aeb69fa`.
- Touch screens, Android or Japanese input methods (the move-out during composition), and screen readers.
- Phase 3 (the whole send-and-sign walk). I relied on the report's account and did not repeat it.
