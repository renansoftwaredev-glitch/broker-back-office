# Task 95-3 report (lane 1): carries, 95i step picker, inline chip composer, 95j test on the flow, 95k publish dialog, 95l run log tab, 95m empty states

**Status: DONE_WITH_CONCERNS**

Branch feat/automation-engine, not pushed. Base 51dc8431 (the controller's 1843235b and 41863282 chore commits sit in between).

## Commits
| Hash | Part | Subject |
|---|---|---|
| 9c7bc85c | 0 | fix(workflows): focus clears the panel's sticky head and footer; the phone bar draws right before hydration (95-2 N1, O1, O2; Task 96 carries) |
| 5a9bd7f5 | 1 | feat(workflows): the step picker, and a curated list of what starts a workflow (Task 95i; 95-1 M4) |
| a8289b06 | 2 | feat(workflows): message fields show values as chips while typing; the stored text stays {{key}} (EN203) |
| 870ea12e | 3 | feat(workflows): a test run is drawn on the flow (Task 95j) |
| 28af6422 | 1 | fix(workflows): the step picker lists a title match first |
| e8b90ecc | 4 | feat(workflows): Publish asks once, lists what is still to set up, and switches on with it (Task 95k) |
| d64ae95c | 5 | feat(workflows): the run log as a tab of the workflow, and every workflows page under one page header (Task 95l; Task 96 M11) |
| 2d21d1a7 | 6 | feat(workflows): empty states, a line for workflows that are on but need setup, webhook names in what starts them (Task 95m; 95-1 M5, M9) |
| 4d0126f5 | 7 | fix(workflows): lanes that end the run or jump back say so; a task's title shows whole on its card (95-2 review m5, m8) |
| 29465551 | 5/2 | fix(workflows): a run on a phone shows all its lines; a chip never breaks across lines; the + whose picker is open stays marked |
| 2a1ad15c | 5 | test(workflows): wait for the run log's address before reading its header |

Part 7's m6 (acceptance 3 by keyboard, back/forward ?tab=) is in e8b90ecc's spec changes; m5 has its own e2e in 4d0126f5.

## Files, by part
- **0 Carries.** `globals.css`: `.flow-panel` and the sheet `<dialog>` get `scroll-padding-block: 5rem 4.5rem` (N1); the builder's scroll padding is keyed on `html:has([data-builder-head])`, so Settings and Versions get it (O1); the `headHeight` state and inline `--builder-head` are gone, the panel reads it from `<html>` (O2). `top-bar.tsx`: the wide-only group is `max-md:hidden` (no pre-hydration flash at 390 px); the phone menu button shows a dot and says "Open navigation, n unread alerts" (`NotificationBell` gained `onUnread`). `pipelines/page.tsx`: the static `role="status"` is a plain `<p>`.
- **1 Step picker (95i) + M4.** New `src/lib/automation/step-picker.ts` (titles, `does` sentences, groups by job, synonyms, `AGENCY_ONLY`, `missingWords` from the old `missing()` conditions, `oftenNext` static map, search with title matches first) and `src/components/step-picker.tsx` (`Picker`: combobox with `aria-activedescendant` driving a listbox of grouped options, Often next buttons, ↑/↓/Enter, match count live region, key hints on desktop). `step-card.tsx`: `AddStep` is now only the "+" (`aria-expanded`, `aria-haspopup="dialog"` as a sheet) calling `builder.pick`; `newStep` exported; the old select/FLOW/missing code removed. `workflow-builder.tsx`: views `pick` and `choose` in the side panel (a sheet under 1100 px); Escape/Close return focus to the "+"; an inserted step closes the sheet on a phone; an empty workflow made from the start page (`?start=1`) opens with the picker; a blank draft (no steps, only "You start it", never chosen) shows a dashed "Choose what starts this workflow" card that opens the same picker over the triggers, then the trigger's fields. M4: `trigger-picker.ts` marks 15 main triggers `top`, hides `agency.payment_failed` unless `agencyOwn`; `trigger-picker.tsx` shows each group's main triggers, "n more" per group (focus goes to the first revealed), group icons (`GroupIcon` in `workflow-icons.tsx`); the builder's trigger select hides the agency-only trigger too. `load.ts`: `isAgencyOwnClient` (agencies.alert_client_id through RLS; unreadable = not) used by `loadWorkflow` and the start page.
- **2 Chip composer (EN203).** `text-with-values.tsx`: `ValueComposer`, a `contenteditable` `role="textbox" aria-multiline` named by its label (`aria-labelledby`), for multi-line message fields. Chips are `contenteditable=false` spans carrying the value exactly as stored (`data-value`), read by screen readers as their words in the sentence. Enter = `insertLineBreak`; paste/drop = plain text; `format*` input types blocked; copy/cut put the stored form on the clipboard (a paste here makes chips again); a value typed whole becomes a chip; Personalize inserts at the saved caret and puts the caret after it. `flow.ts`: `valuePieces`, `piecesText`, `readValueNodes` (pure, unit-tested both ways). One-line fields (subject, task title) stay native inputs with the "Reads:" chip line.
- **3 Test on the flow (95j).** `flow.ts` `testOverlay(steps)` (first visit per step; "Would send: …" for a sent message; the lane taken from WAIT_TIMEOUT / CONDITION_WAIT / branch / split / on_fail). `actions/workflows.ts` `runWorkflowTest` returns `run` (the id `workflow_test_log` already returned; no stored data change). `test-run.tsx`: `onResult`, "Open in run log". `flow.tsx`: each card/wait shows its test line (or "Not reached in this test") in its description; the taken lane says "Takes the … lane". The builder shows a "Test result" strip (Open in run log, Clear the test); any edit clears the drawing.
- **4 Publish dialog (95k).** `workflow-builder.tsx`: Publish opens "Publish version n?" with what publishing does, "Still to set up" (the list's `workflowNeeds` computed for the current draft from `data.needs`, added by `loadWorkflow`), and "Publish and switch on" / "Publish only" for an off workflow ("Publish" when on). `publish()` and its checks are unchanged; a switch-on refusal says why; the header then reads "On, version n".
- **5 Run log tab (95l) + headers.** `runs/page.tsx`: `PageHeader` (back "Workflows", the workflow's name, one sentence) and the Build/Settings/Run log/Versions tabs. `run-log.tsx`: a header tick selects the page; the bulk bar (count, Retry, Skip this step, Remove, Clear) shows only once a run is ticked; explicit table roles; `<time title="full time">5 minutes ago</time>`; `globals.css` `.run-table` stacks each run under 768 px (contact + status, "Now: …", next step, started). `load.ts` RunRow: relative words plus `…Full`; a due next step reads "Due now". `format.ts` `relativeTime`. List and start pages use `PageHeader`; the builder uses its `BackLink` (new export of `page-header.tsx`). Palette "New workflow" and Home's "Choose a workflow" → `/workflows/new`. M11: the e2e menu locators read `/^Workflows/` (workflows and design specs).
- **6 Empty states (95m) + M5, M9.** List with no workflow: the start page inline under "Nothing runs on its own yet. Pick what should." (`workflows/page.tsx`, `WorkflowList` `empty` prop). Builder with no steps: "Add the first step. Most businesses start with a text." and (wide) the picker open with Send a text highlighted. Run log with no run: "No one has gone through this workflow yet. Test it with a contact to see what would happen." + Test with a contact (`?test=1` opens the builder on the test). Gallery filtered to nothing: the 95-1 sentence stays. M5: `problems.ts` `needsLines` adds "[Name] is on, but still needs …" lines to the banner (display only). M9: `DescribeNames.endpoint`, the webhook triggers name their webhook; `loadWorkflows` and the builder pass endpoint names.
- **7 95-2 carries.** m5: a lane ending in End the workflow draws "Stop here", one ending in Go back draws "Goes back to Step n" (`EndMarker` takes words). m6: acceptance 3 by keyboard alone + back/forward `?tab=` e2e. m8: a Create a task card reads its title whole.

## Tests (exact counts, final runs)
- `npm run test:db`: PASS, 102 files, 5004 tests.
- Unit (`vitest run`): 206 files, 4974 passed.
- `npm run test:int`: 52 files, 515 tests: 513 passed, 2 failed (`connectors-stripe-connect.test.ts`, 30 s timeouts; not touched by this task). The file alone: first rerun 16/17 (same timeout), second rerun 17/17. Timing flake under load, not proven.
- typecheck clean; lint 0 errors, 1 warning in `.superpowers/.../mock-src/partners.mjs` (not this task's); build compiled; `gen:types` no diff.
- e2e `workflows.spec.ts`: 46/46 (gate run 1); gate run 2 (second server start, warm `.next`) 11 passed, 1 failed, 34 did not run: my new assertion read the builder's identical h1 before the run log loaded (a race in the test). Fixed with a URL wait (last commit); the whole-suite run after it passed every workflows test.
- e2e design + approvals + navigation: 52/52.
- Whole e2e suite once: 324 passed, 1 failed, 15 did not run (30.3 min). The failure: `proposals.spec.ts:48` "owner sets plan prices…" timed out at 30 s (this task does not touch proposals); the 15 are the rest of that serial file. `proposals.spec.ts` alone: 16/16.
- impeccable detector over the changed UI files: `[]`.
- `npm run demo:reset`: done.

**Seen failing first:** `trigger-picker.test` (curation, 1 failed); `value-composer.test` (whole file, functions missing); `test-overlay.test` and `format.test` relativeTime (tsc: missing exports); `actions/workflows.test` run id (1 failed with the action stashed); `checklist.test` + `palette.test` (2 failed before the links moved); `problems.test` needsLines and `describe.test` webhook names (4 failed). That run also caught a real regression from part 2: the engine's code scan read `"DIV"` in `flow.ts` as an undocumented code; fixed in 2d21d1a7. `step-picker.test` was written with its module and passed at once. E2E failures on the way, all fixed: the 375 px test met the picker opened at desktop width (Escape added); "email" matched Send a text's sentence first (search ranks titles first); the keyboard test typed before the picker's search had focus; it then hit the publish check on the message kind (radios set by keyboard); `Run log` link name became ambiguous with "Open in run log" (exact). One 375 px axe run reported `color-contrast` once and passed on rerun and in every later run (transition timing; not reproduced).

**Acceptance tests covered (workflows.spec.ts):** 2 (picker part: open after the trigger, Send a text highlighted, focus in search), 3 (the mockup's example by keys only: Send a text with Personalize, Wait up to 1 day for a reply, Send an email and Create a task in "No reply after 1 day"; card names, labelled lanes, focus on each added card), 4 ("sms", "label", missing-connection sentence, Escape → "+", ↓/Enter), 7 (Publish and switch on → "On, version 1"; Publish only → "Off, version 1" in the existing tests; staff see neither), 9 (the test drawn on the flow, the lane taken, nothing sent, Test entry and timeline in the run log), 11 (the run log at /runs as a tab), 13 (existing specs pass with moved selectors). Plus: chip editor (typing a value whole, Enter, Backspace over a chip, Ctrl+Z, copy/paste of chips, reload keeps `{{key}}`, card chip), back/forward between tabs, lanes ending in exit/go_to.

## Screenshots (`LEDGER\design\built\95-3\`, 1440 and 390)
picker-desktop, picker-search-desktop, picker-mobile; chip-composer-desktop, chip-composer-panel-desktop, chip-composer-mobile; test-on-flow-desktop, test-on-flow-mobile; publish-dialog-desktop, publish-dialog-mobile, published-on-desktop; run-log-desktop, run-log-ticked-desktop, run-log-mobile; empty-list-desktop/-mobile, empty-builder-desktop/-mobile, empty-run-log-desktop/-mobile, blank-draft-desktop, blank-draft-choose-desktop, blank-draft-mobile; list-attention-desktop/-mobile (M5 line); start-curated-desktop (M4). Not shot: the gallery filtered to nothing (unchanged since 95-1; its sentence is the direction's). Taken by a temporary spec with its own owner and clients, deleted afterwards and never staged. The round "N" at the bottom left is Next's dev indicator.

## Deviations, with reasons
1. **Chip composer only for multi-line message fields** (text body, email body, notify message, note, email fallback body). One-line fields (email subject, task title, deal name, set-field value) stay native inputs with chips read back under them: a single-line contenteditable adds risk (Enter, IME, autofill-like behaviour) for little gain. The composer is fully inline; I judged it accessible enough to ship (role textbox, label, chips read as words, all editing by keyboard, e2e axe clean), so no fallback was needed.
2. **Undo after a chip is put in** (Personalize, a typed value turning into a chip) is the browser's own; it may skip that step because the editor redraws. Plain typing undoes normally (e2e checks Ctrl+Z after Backspace). Marked `ponytail:` in the code.
3. **Copy puts the stored form (`{{contact.first_name}}`) on the clipboard**, so pasting into another app shows the code; pasting back here gives chips. Keeps the round trip exact.
4. **Card names keep the catalog's labels** ("Send text"), while the picker uses its own titles ("Send a text"). Changing labels would ripple into run log words, publish summaries and many tests.
5. **The picker opens by itself only beside the flow (≥1100 px).** On a phone a sheet the owner did not ask for would cover the page; the "+" and "Add the first step…" show instead.
6. **The blank-draft card keeps "+" enabled** and is shown only while the trigger was never chosen (no `?start=1`) and the only trigger is "You start it". "You start it" is a real choice the start page offers; disabling the "+" would block it. The card's name is "Trigger 1: Choose what starts this workflow" (label in name).
7. **"Texting registration changes" (a2p.status_changed) stays offered.** The 95-1 review called it agency-only, but the catalog says its event also fires in the client itself (subject the client). Only `agency.payment_failed` and `stripe.invoice_pay_link` are hidden outside the agency's own client.
8. **Merged pairs not built** (e.g. "A tag is added or removed"): picking a merged row would need a second choice. M4 is met by collapsing each group to its main triggers with "n more".
9. **The test line shows what the test found.** In the e2e client (no texting, no email sender) the text card honestly reads "Would fail: nothing is connected…", not "Would send: …"; the "Would send:" wording is unit-tested and shows where sending works. The acceptance e2e accepts either.
10. **Run log h1 is the workflow's name** (tabs show Run log), as on the builder; old e2e lines expecting "Run log: …" were updated. On a phone the run row leaves out "why it started" and "last update" (the timeline has them).
11. **No "4 of 6 set up" or other Task 96 carries beyond the three named.**

## Concerns
- `connectors-stripe-connect.test.ts` and `proposals.spec.ts:48` timed out once each under load and pass alone; neither is this task's.
- The empty list shows the gallery including "Recover a client's failed payment" for a client that is not the agency's own (the gallery's own filter, not the trigger list); worth the same agency-only rule in a later pass.
- `isAgencyOwnClient` reads `agencies` through the member's RLS; a staff member who cannot read the agency row will not see the agency-only step/trigger even in the agency's own client (safe default).
- Undo after Personalize (deviation 2).
- `.superpowers/.../partner-portal-spec.md` shows as modified in the worktree; not this task's (left alone).


## Fix round 1 (review I1, I2, m1–m10)

**Status: DONE**

Ruling EN208. Branch feat/automation-engine, not pushed.

### Commits
| Hash | Covers |
|---|---|
| 51a5d0d5 | I1, m6: the message editor keeps blank lines from a paste or a phone's Enter, and refuses drags |
| 5997ba9e | I2: a lane that goes back says how often and joins the line again, as the engine runs it |
| cd136fb2 | m1–m5, m7–m10 (and the phone run-row nit) |
| 21901e78 | tests: the 375 px axe wait, 13 templates for a no-pack client (m7), a first-visit compile wait |
| 00e52463 | the Test result strip keeps its sentence readable on a phone (seen in the refreshed screenshot) |

### Fixes
- **I1 (message editor).**
  - Paste goes through the stored text (`splice`: the text at the caret, then redrawn through `replace`), so the editor holds only words, chips and `<br>`.
  - `beforeinput insertParagraph` (an Android keyboard's Enter, no keydown) is turned into a line break the same way.
  - `readValueNodes`:
    - an empty `<div><br></div>` line counts as a line;
    - a `<br>` just before a `<div>` line adds no extra line;
    - the extra `\n` a browser writes at the very end of a pre-wrap field is filler, like the last `<br>`.
  - Found while testing: Chromium's Enter in a pre-wrap contenteditable writes `\n` text, not `<br>`. A message ending in Enter used to store an extra line break; the filler rule fixes it.
  - Copy now leaves out the line break a selection to the end of a line picks up, as a native field does.
- **m6 (drag).** `dragstart`, `drop`, `insertFromDrop` and `deleteByDrag` are refused.
- **I2 (lane endings).** New `laneEnd` in `flow.ts`, unit-tested, follows `step.ts`:
  - End the workflow: "Stop here".
  - Go back: "Goes back to Step n, up to N times, then goes on", and the lane keeps its line into the flow below.
  - In an approval's "no one approves" lane, going back to a step outside it ends the run: "Stop here".
- **m1.** Send a text in the picker reads "A text from your business number. Add an email to send when a text cannot go."
- **m2 (publish dialog).**
  - An off workflow's dialog says "Switched on, it will send real messages to customers who match."
  - The setup note reads "Until then those steps cannot send; each line says what happens instead."
  - A refused switch-on clears its error, so the next Turn on or Delete question starts clean.
- **m3 (focus).**
  - Clear the selection moves focus to the page's tick (on a phone, which hides it, to the first run's tick).
  - Clear the test moves focus to Test with a contact.
- **m4.** The bulk bar's row is kept: "Tick runs to retry, skip or remove them." shows at the same height until a run is ticked.
- **m5.** The first-load picker reads `matchMedia("(min-width: 1100px)")` itself, not the hydration value.
- **m7.** New `agencyOnly(template)` in `gallery.ts` (a trigger or a step in `AGENCY_ONLY`). `loadReadyMade` leaves those templates out unless the client is the agency's own.
- **m8.** A blank draft whose name is still the old trigger's default ("Started by hand") takes the chosen trigger's name ("When a new lead arrives").
- **m9.** The empty list renders no views, search or trigger select. A "See deleted workflows" link stays in the start-page intro.
- **m10.** `testOverlay` returns `warn` for steps whose first test line is failed, step_failed, held, blocked or paused. Those lines use the warning tone and a warning icon.
- **Nit.** On a phone, a run row hides a "Now: —" or "Next step: —" line.

### Tests
- **Unit:** 206 files, 4977 passed.
- **Typecheck:** clean.
- **Lint:** 0 errors, 1 warning, in `.superpowers/.../partners.mjs` (not mine).
- **Build:** compiled.
- **gen:types:** no diff.
- **e2e workflows.spec.ts:**
  - final run 47/47;
  - then a second run on the warm `.next` cache, 47/47.
- **e2e design + approvals:** 43/43.
- **demo:reset:** done.
- **Earlier e2e runs in this round:**
  - Fixed in the specs:
    - the 375 px axe check (2 of 5 repeats). Proved to be a menu item caught half way through its fade-out: axe read `#fbfbfb` on white, 1.03:1. The test now waits for the menu to be gone; it then passed 14 of 15 repeats, and the one failed repeat's cause was not captured;
    - the no-pack start page now expects 13 templates, because m7 hides the agency's billing one;
    - the keyboard test now tabs forward to Publish, since Clear the test leaves focus before it.
  - First-visit compile timeouts under heavy machine load: CPU was 79% from other processes. The run log assertion now allows 15 s.
- **Seen failing first:**
  - `value-composer.test`: the new blank-line and `<div>` cases;
  - `test-overlay.test`: `warn`;
  - `gallery.test`: `agencyOnly`;
  - e2e: the paste case failed on an extra trailing `\n`. That exposed the pre-wrap filler issue, now fixed.
  - `laneEnd`'s unit test was written after the code and passed at once.
  - The m2, m3, m4, m5, m8, m9 and m10 e2e checks were written with their fixes.
- **New e2e checks:**
  - paste of "x", a blank line, "Thanks": stored exactly, and drawn as `x<br><br>Thanks` after a reload;
  - a drag inside the field changes nothing;
  - "…up to 3 times, then goes on" with the lane's line kept;
  - the approval-lane case is covered by the unit test only (approvals cannot be added from the picker);
  - publish dialog warning, focus after both Clear buttons, the kept bar row, the warning tone;
  - a phone reload of an empty workflow opens no sheet;
  - a blank draft renamed after its chosen trigger;
  - the empty list has no search or views and no agency billing template.
- **Not re-run after 00e52463** (class-only change to the strip's paragraph): the e2e specs.

### Screenshots refreshed (`LEDGER\design\built\95-3\`)
- `run-log-desktop.png`, `run-log-ticked-desktop.png`, `run-log-mobile.png`;
- `test-on-flow-desktop.png`, `test-on-flow-mobile.png`;
- `publish-dialog-desktop.png`, `publish-dialog-mobile.png`;
- `empty-list-desktop.png`, `empty-list-mobile.png`.

They were taken by temporary specs, which were deleted and never staged.

### Deviations
- m9: the empty list keeps a "See deleted workflows" link. Without the views a client whose workflows are all in Deleted could not reach them.
- m4: on a phone the bar wraps to two lines once a run is ticked, so it can still grow there. The kept row covers desktop, where the pointer ticks rows.

### Concerns
- **Undo:** a paste or a phone's Enter now redraws the editor, so the browser's undo may skip that step. Plain typing and a desktop Enter still undo natively.
- **Heavy machine load:** the gate ran with the PC near 80% CPU from other processes. First-visit compile timeouts may come back on a cold server.
- **Not this round (carried by EN208 to a copy pass):** picker vs card step names, the older setup words ("Connect Twilio", "A2P approval"), and Publish being enabled after a no-change publish.
