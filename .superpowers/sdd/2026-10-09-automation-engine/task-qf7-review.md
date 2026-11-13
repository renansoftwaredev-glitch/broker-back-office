# Task QF-7 review (fresh reviewer, 2026-11-13)

Lane 2, `feat/lane2-qf7`, head 8f595ec9 (= `origin/feat/lane2-qf7`), base cd3c3b0a. Read: the brief, the report, the package diff, progress.md
(QF-7, EN805, C503, C504, C506), ranked.md section 6, the QA-3 findings rows for the ported items, and the code at head. Ran:
`npx vitest run tests/unit/editor-specs.test.ts` (35/35); a scratch probe that feeds 14 samples through `scriptedInput()` (2 controls
caught, 12 cheats missed); one pure SQL computation on the lane 2 database for C503. No e2e, no db reset, no git writes.

## Verdict: Changes required (small, tests only)

Two Important items, both test-side: the booking grid spec fails in the last week of every month (first on 2026-11-24), and the
real-input check lets several one-line cheats through. Everything else meets its bar. A scoped re-review of I1 and I2 (and any Minor
taken) is enough.

Counts: Critical 0, Important 2, Minor 11.

## Important

**I1. `tests/e2e/booking.editor.spec.ts:68-72`: PUB-001's grid-keys test fails whenever the first open day is in the month's last 7 days.**
- The test starts on the grid's tab stop, `openDays[0]` (`booking-flow.tsx:65,159`). The ternary at :70 handles ArrowDown not moving
  when a week down leaves the month. ArrowUp then runs anyway. `onGridKey` (`booking-flow.tsx:160-169`) only refuses moves out of the
  month, so ArrowUp moves to `from - 7`, and :72 `expect(...).toBe(from)` fails.
- Failing scenario: run on 2026-11-24 before 6 pm Chicago. `from` = 2026-11-24, ArrowDown stays (Dec 1 is out of the month), ArrowUp
  goes to 2026-11-17, and the test fails. That happens in all three browsers, on about 7 days of every month. Every later merge gate
  runs `test:e2e:editors`.
- Fix: pick the direction that fits, then come back:
  `const [there, back, step] = week.slice(0, 7) === from.slice(0, 7) ? ["ArrowDown", "ArrowUp", 7] : ["ArrowUp", "ArrowDown", -7];`
  Press `there` and expect `plusDays(from, step)`, then press `back` and expect `from`. (`from - 7` is always in the month when
  `from + 7` is not.)

**I2. `tests/unit/editor-specs.test.ts`: the check is a deny list, and several one-line cheats pass it.**
- The planted `fill` plus `innerHTML` spec does fail it: confirmed by reading (`editorSpecs()` scans every `tests/e2e/**/*.editor.spec.ts`,
  :118-125) and by the probe's controls.
- The probe found these all pass with no finding:
  - `box["fill"]("Pat")`: the main walk returns at :90 unless the callee is a property access.
  - `page.evaluate("document.querySelector('#send').click()")`: `IN_PAGE_SOURCE` (:31) has no `click`.
  - A template page script with a `${}`: neither a string literal nor a function, so :71 returns.
  - In-page `Object.assign(el, { value })`, `el.append("Pat")` and `textNode.data = "Pat"`: VALUE_PROPS and VALUE_CALLS (:26-27)
    list only some of the ways to put text in.
  - `page.addScriptTag({ content })`: not in IN_PAGE (:29).
  - `box.evaluate(scripts.setHtml)`: a page script held in a property is skipped (:66-71).
  - `new window.InputEvent(...)`, `el["dispatchEvent"](...)` and `new UIEvent(...)`: SYNTHETIC (:24) matches bare names only, from a
    short list.
  - **A helper imported from `./helpers` or `./users` that types into the editor with `fill`.** Only the spec file is read. helpers.ts
    already has UI helpers that `fill` (helpers.ts:45-47, :97-98). Of all the gaps, this one is the easiest to fall into, for example
    when QF-6 moves a shared step into helpers.ts.
- No current spec cheats: their page scripts only read (`booking.editor.spec.ts:23,31`, `crm.editor.spec.ts:47`), and they import only
  sign-in, `hydrated`, constants and database seeders.
- Fix (fail closed, each with a rule case):
  - (a) In the main walk, resolve a string-literal element access the way `name()` already does.
  - (b) Let a page script through only when it reads. That means no assignment, no `new`, and calls only from a short read list
    (`getAttribute`, `closest`, `querySelector(All)`, `matches`, `contains`, `getBoundingClientRect`, `trim`). Always flag string or
    template page scripts and `addScriptTag`.
  - (c) Flag any `new` whose last name ends in `Event`, plus `DataTransfer` and `document.createEvent`.
  - (d) Every name an editor spec imports from a relative path must be on a short list in the check. A new one is added by hand, where
    a reviewer sees it.

## Minor

1. **`crm.editor.spec.ts:186-188`: CRM-032 accepts "menu or an item" focused in every browser.** If Chromium or Firefox stopped putting
   focus on the first item, the test would still pass. Fix: on Chromium and Firefox, expect focus on an item; accept the menu itself only
   in WebKit, with the report's concern 3 as a carry for a fix round.
2. **`automate.editor.spec.ts:75-80`: AUT-023 never checks that the typed words chose the step.** The test takes whatever option is active
   after one ArrowDown. If the search ignored the words, the first step in the full list would be added and the test would pass. Fix:
   `expect(title).toMatch(/wait/i)`.
3. **`automate.editor.spec.ts:128-137`: AUT-026's paste comes from the Subject, a plain input.** A plain-text source always pastes as
   plain text, so this shows that paste works, not that rich text comes in plain (`text-with-values.tsx:221`). Fix: copy styled words
   from the page, for example a bold heading, with the keys, and paste those.
4. **`booking.editor.spec.ts:62-75`: the PUB-001 port drops Home and End.** Phase B checked them and the brief says "grid keys". Add them,
   allowing for the month-edge clamp (`booking-flow.tsx:162,165`).
5. **`signing-fields.spec.ts:129-132` and `:172`: the same C504 risk remains.**
   - `refreshed()` waits for `r.finished()`, the call that hung for 30 s at signing.spec.ts:137 in Chromium.
   - :172 is a same-tab `goto` after the deal page's refresh from Send at :140, the case 8f595ec9 moved to a new tab.
   - Both passed alone (9/9). Under a full run they can go red.
   - Fix: open the deal in a new tab at :135 and again at :172, then delete `refreshed()` from helpers.ts, since nothing else uses it.
   - The open question behind this (deal page, inbox and deals board refreshes streaming for more than 30 s on next dev) needs a carry
     to check on a production build. It may be an app fault (report concern 4).
6. **AUT-026's Firefox flake (`automate.editor.spec.ts:108-110`).** The state the report gives, `data-value="Hi "`, means `put()` never
   ran (`text-with-values.tsx:163-169`), so the click on the menu item never reached the item. It was not a focus race after the
   insert. "Wait for the menu" may not help: Playwright's click already waits for the item to be stable. Add
   `trace: "retain-on-failure"` to the editors config so the next failure shows why. Then decide between a test wait and an app carry
   (a real user's quick click on a menu that just opened being ignored).
7. **The C506 fault also lives in three other specs.** `outreach-replies.spec.ts:26/49`, `outreach-sending.spec.ts:29/47` and
   `hq.spec.ts:368/375` start with `let ... = null` and always restore in afterAll. One early beforeAll failure clears the platform owner
   there too. This is outside C506 as briefed; open a new carry.
8. **`playwright.c504.config.ts` (untracked).** Delete it, do not commit it. Once it is gone, nothing committed runs signing-fields,
   signing or signing-write in Firefox or WebKit. signing-write's Firefox-only branches (`signing-write.spec.ts:100`, :106-115) would
   then never run anywhere, and the C504 fixes could break unseen. If they should stay guarded, add the three specs to
   `playwright.writer.config.ts`'s testMatch (every merge gate already runs it). If not, record that in the ledger.
9. **`uploads.editor.spec.ts:115-116`: FUN-062 accepts any `source`.** Pin the value a staff upload stores, as PUB-024 pins `"link"`.
10. **`signature-pad.editor.spec.ts:8` claims "the signature is kept as drawn", but :51 checks only the method `drawn`.** Fix the comment,
    or check the signed copy (phase B checked a 4-page signed PDF).
11. **The check lets `locator.focus()` through, and specs use it to land on controls** (`crm.editor.spec.ts:183,207`,
    `pipeline-stages.editor.spec.ts:40`, `signing-field-drag.editor.spec.ts:58,103`, `uploads.editor.spec.ts:28`). That is fine for these
    findings, which are about keys once focus is in place, but it skips Tab order. Say so in the check's header, so a finding about
    reaching a control uses Tab.

## Flow (EN802), test-only

The specs follow the person's real path where the finding was a flow:
- PUB-001: link to booked, then a reload and the database row.
- CRM-082: from a free time to a booked appointment on the grid after a reload.
- PUB-024 and FUN-062: picked in the file chooser, sealed, shown after a reload, and the database rows.
- PUB-038, PAY-054, SET-016, CRM-006 and CRM-032: each change is shown again after a reload or in a new tab.

Not followed to where the result lands for the business:
- CRM-060's mention: no check that the staff member is told.
- PUB-001: no check of the owner's calendar or notice.
- PUB-024: no check of the staff view of the client's uploads.

These are notes for QA-4, not QF-7 faults.

## Checked and fine

- **Config:** `playwright.editors.config.ts` copies the writer config: base spread, three projects, `testMatch: /\.editor\.spec\.ts$/`.
  `npm run test:e2e:editors` is present. The main config has no testMatch and no projects, so its default match runs `*.editor.spec.ts`
  in Chromium. Its empty project name only adds a stray space to two typed names, and Playwright normalizes whitespace in role names.
- **The check:** it runs green (35/35, 23 + 1 + 10 rule cases + the scan). The planted-spec claim agrees with the code. The tree has no
  plant left. All current editor specs pass it honestly.
- **Scope:** `git diff cd3c3b0a..HEAD -- src supabase/migrations` is empty. There are 9 commits, as reported, and the head equals the
  backup. No `fixme`, `skip` or `only` in any new or changed spec.
- **WebKit drags:** both drag specs use the keyboard path in WebKit, with the comment the brief asks for
  (`pipeline-stages.editor.spec.ts:38-39`, `signing-field-drag.editor.spec.ts:56-57`).
- **Real input:** every ported spec is driven by the mouse, `page.keyboard`, locator click and press, and the file chooser. Uploads go
  through `filechooser` (`uploads.editor.spec.ts:23`, `signing-field-drag.editor.spec.ts:47`).
- **Waits:**
  - `savedNow()` cannot pass early: `use-auto-save.ts:22-24` flips the status to "Saving…" on each edit.
  - SET-016's order check waits for the saved order, since `useReorder` awaits the save before the list changes.
  - The booking reload branch still has its database check when the day is closed.
- **C503:** the root cause is confirmed on the lane 2 database. `now() - 109 days` at 2026-11-12 04:58Z lands on local day -108 in a UTC
  session and -109 in a New York session, and still -109 at 00:00:30 and in March. The HQ functions use explicit zones
  (`(x.submitted_at at time zone c.timezone)::date`), and their one session-zone `date_trunc` round-trips. So the pin hides no app
  fault. `set local` sits inside the file's transaction. The "5 minutes" comments are fixed.
- **C504:**
  - signing-write's copy checks now use a real Ctrl+C, read after the app's handler. That is stronger than the old synthetic event.
  - The writer's copy handler sets `text/html` (`document-writer.tsx:299`), so Firefox's real paste of bold words does test that HTML
    comes in plain. Chromium and WebKit keep the `<img onerror>` paste.
  - `hydrated()` before the signer clicks.
  - signing.spec.ts:137 in a new tab of the same session tests the same rows, the same Send again and the same focus. Only how the page
    is reached changed.
- **C506:** the three prospecting specs set `before` only from `makePlatformOwner`'s return and skip the restore when it is still
  `undefined`. That matches the brief.
- **No existing spec got weaker:** the signing, prospecting, HQ pgTAP and statement changes keep every assertion. The Firefox-only
  branches swap Ctrl+B for the toolbar's Bold and the synthetic paste for a real one, with the reason in a comment.

Not checked: no e2e run, so the gate's pass counts are taken from the report. The deal page refresh that streams for more than 30 s was
not traced in app code.
