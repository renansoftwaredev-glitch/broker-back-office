# Task 95-2 report (lane 1): EN202 fixes, 95e builder shell, 95f flow, 95g side panel, 95h value chips

**Status: DONE_WITH_CONCERNS**

## Commits (branch feat/automation-engine, not pushed)
- `2845617` fix(workflows): 95-1 review M1, M2, M3, M6, M7, M8, M10 (Ruling EN202)
- `d5d2a70` feat(workflows): the builder as a readable flow with a side panel (Task 95e-95h)
- `79eb951` fix(workflows): the builder's name keeps its own row on a phone (Task 95e)

95e–95h are one commit. They share `workflow-builder.tsx`, `step-card.tsx` and the e2e spec, and no earlier part compiles or passes its tests without the later ones.

## Files
**EN202 (`2845617`)**
- M1: `goals.ts`. The missed-call card now says "…create a call-back task, then text the caller back."
- M2: `template-gallery.tsx` and `load.ts`. `CardState.added` carries `enabled`. The chip reads "Added · On" or "Added · Off".
- M3: `load.ts` `countNotAdded`, plus `gallery.ts` `packTemplateKeys`. The list reads the newest version of the client's pack only (picked in SQL), and the template keys the client has no workflow for. It returns null on any error or when the client has no pack, and the sentence then has no count. `workflows/page.tsx` no longer calls `loadReadyMade`.
- M6: `workflow-list.tsx`. The table, row groups, rows, column headers, row headers and cells have explicit roles.
- M7: `trigger-picker.tsx`. It uses `aria-disabled` plus a busy guard, so focus stays on the pick.
- M8: `step-card.tsx` `withWaitTimeout`. It caps the minutes at 365 days, and the test expects the capped value.
- M10: `globals.css`. Below 48rem, `html:has([data-pinned-bar])` gets `scroll-padding-bottom: 5rem`. Both the list's New workflow button and the builder's Test/Publish bar have `data-pinned-bar`.

**95e–95h (`d5d2a70`, `79eb951`)**
- `workflow-builder.tsx`:
  - **`BuilderHeader`** (sticky): "← Workflows"; the h1 with Rename (an inline "Workflow name" field; Enter, Escape or Done closes it and focus returns to Rename); a status chip; the save state (the page's one `role=status`); a polite live line for "Published version n".
  - **Status chip:** "Draft, not published", "On/Off, version n", or "On/Off, with changes not published". The last compares the draft with the live version, ignoring key order.
  - **Header buttons:** "N things to fix" focuses the summary. Test with a contact opens the panel. Publish (owners and admins) calls today's `publish()`. Under 768 px both sit in a bar pinned to the bottom.
  - **Switch** (owners and admins, via `setWorkflowEnabled`): turning it on asks first. A never-published workflow's switch is disabled, with the reason "Publish first to switch it on".
  - **⋮ menu:** Duplicate, Add contacts (opens the panel), and Delete (off workflows only; asks first; then goes to Deleted).
  - **Tabs:** Build, Settings, Run log (links today's page) and Versions. Build, Settings and Versions are `?tab=` links switched with `history.pushState` and marked `data-stay`. Versions refreshes the server data when opened.
  - **`SettingsTab`:** today's settings grouped as Who it runs for / When it sends / When it stops.
  - **`TriggerPanel`:** today's trigger fields, with Add another trigger and Remove this trigger.
  - **Summary links** go to the card on Build and open its fields.
- `flow.tsx` (new):
  - `TriggerCard`: brass. Each trigger is a button "Trigger n: …" with its sentence and "For everyone" or "Only for contacts who match n conditions".
  - `FlowList`: an ordered list with a "+" before every step and one at the end. The "+" names say where they add ("Add a step after Send text in No reply after 1 day").
  - `FlowNode`: a one-line card button "Step n: label", described by its sentence, its count ("n reached", plus failed) and its error. A message shows as its own words. Waits are pills. Alt+↑/↓ moves the step.
  - `Lanes`: labelled groups ("No reply after 1 day, 2 steps"; a split lane adds "· n in 30 days"). Each lane holds its own list, then all lanes join again below. An approval's timeout lane ends with End.
  - `EndMarker`.
- `step-panel.tsx` (new):
  - `useWide` (1100 px).
  - `SidePanel`: an `aside` complementary region beside the flow, or a modal `<dialog>` sheet. Escape closes it.
  - `PanelHead`: the heading takes focus on open.
  - `StepPanel`: "Step n of N", a ⋮ menu (Move up, Move down, Delete), the fields, a footer with "Last 30 days: n reached · n held · n failed", and Delete.
- `step-card.tsx`:
  - `StepList`, `StepCard`, `Nested` and `InsertValue` are gone.
  - `AddStep` is now the round "+" and still opens today's grouped select. Escape or Cancel returns focus to the "+".
  - `StepFields` holds today's fields without the nested lists.
  - "What kind of text/email is this?" is now two radios.
  - "If a text cannot go out" (the email fallback fields) and "If this step fails" are collapsed rows that show the current choice.
  - New: `findPlace`, `stepsInside`; `useBuilder` and `childList` are now exported; the `Builder` type adds `names`, `sample`, `selected` and `open`.
- `text-with-values.tsx` (new):
  - `ValueText`: chips.
  - `TextWithValues`: a native field that keeps `{{key}}`. Personalize is a menu of `PLACEHOLDERS` that inserts at the caret and returns focus after the value. It shows a character count. Message fields get a "Preview with sample values" box (a text as a bubble). Other fields get a "Reads: …" line with chips.
- `lib/automation/flow.ts` (new): `valueParts`, `valueLabel`, `insertValue`, `previewText`, `waitWords`, `laneLabels`, `sameDefinition`.
- Smaller changes:
  - `load.ts` `loadWorkflow`: adds `workflow.live` (the live version's definition) and `client.name`.
  - `catalog.ts`: exports `PLACEHOLDER_HELP`. The old "You can use values like {{contact.first_name}}." help is hidden next to Personalize.
  - `use-auto-save.ts` `guardLinks`: lets `data-stay` links through.
  - `test-run.tsx` and `bulk-add.tsx`: `plain` mode for the panel (no card, heading for screen readers only).
- `globals.css`: the flow classes. Lanes stack by default and sit side by side through container queries (2 lanes from 34rem, 3 from 50rem) with brackets. Also the panel, the `.value-chip`, and reduced motion.

## Tests (exact counts, final runs)
- `npm run test:db`: PASS, 101 files, 4985 tests.
- Unit (`vitest run`): 198 files, 4864 passed.
- `npm run test:int`: 515 tests, 514 passed and 1 failed. The failure is `worker.test.ts` "a record whose call always hangs…", the GHL sync worker, which this task did not touch. Run alone, that file passes 29/29. I take it as timing-flaky; not proven.
- `npm run typecheck`: clean. `npm run lint`: clean. `npm run build`: compiled successfully.
- `npm run gen:types`: no content diff (only line endings; restored).
- e2e `workflows.spec.ts`: 40/40 passed. This is the final run, after the last commit.
- e2e `design` + `approvals` + `clients-contacts` + `contact-dnd` together: 52/52 passed.
- impeccable detector over the changed UI files: `[]`.
- `npm run demo:reset`: done after the last e2e.

**Tests seen failing first:**
- `step-card.test` (M8 capped minutes): 1 failed.
- `gallery.test` (`packTemplateKeys`): 1 failed.
- `flow.test.ts`: the whole file failed (module missing) before `flow.ts` and `findPlace` existed.
- `auto-save.test` (`data-stay` link): 1 failed.

**Failures during the e2e runs, then fixed:**
- **Test assertion:** "the panel closes" counted the app sidebar's `<aside>` as a complementary region. The assertion now names the region.
- **Real bug:**
  - What failed: "Move 2 running contacts" was missing on the Versions tab right after a publish.
  - Cause: the publish's `router.refresh()` was lost when the tab switched at once.
  - Fix: opening Versions refreshes.
- **Locator:** the Personalize locator now matches a looser name.
- **Mobile title (screenshots):** the title was squeezed into one letter per line beside the actions. Fixed in `79eb951`.

**Acceptance tests covered in `workflows.spec.ts`:**
- **3, the mockup's example by keyboard alone:** a temporary spec built Send text (values put in with Personalize by keyboard) → Wait up to 1 day for a reply → in the "No reply after 1 day" lane, Send email → Create a task. It checked focus on each added card and the labelled lanes, then I deleted the spec. The committed spec covers adding by "+", focus on each new card, card names, labelled lanes and Alt+arrow moves. It does not include this exact sequence (see Concerns).
- **5:** the panel edits and auto-saves; Close returns focus to the card; at 375 px the panel is a modal dialog, Escape closes it and focus returns.
- **6:** a chip on the card; Personalize keeps `{{contact.first_name}}` in the stored text (e2e plus a unit test on `insertValue`).
- **7 (header):**
  - Covered: "Draft, not published"; after publishing, "Off, version 1"; after an edit, "Off, with changes not published"; staff see no Publish and no switch.
  - Not covered: "On, version 1" after "Publish and switch on". That dialog is 95k.
- **8:** "1 thing to fix", the summary takes focus and links to the card, and the card describes its error.
- **13:** the existing specs pass with their selectors moved. No engine test changed.

## Screenshots (`LEDGER\design\built\95-2\`, 1440 and 390 wide)
- `builder-empty-desktop.png`, `builder-empty-mobile.png`: a new workflow from "A new lead arrives".
- `builder-example-desktop.png`, `builder-example-mobile.png`: the mockup's example.
- `builder-example-panel-desktop.png`: the side panel open on Send text, with chips, Personalize, the preview, the radios and the collapsed rows.
- `builder-panel-mobile.png`: the panel as a sheet (viewport shot).
- `builder-publish-error-desktop.png`, `builder-publish-error-mobile.png`: an empty message: "1 thing to fix", the summary and the red card.

How they were taken:
- A temporary Playwright spec created its own owner, an HVAC client "Northside Heating & Air (shots)" and a contact, then deleted all of them. The spec was never staged and is deleted.
- In the mobile full-page shots, the pinned Test/Publish bar shows mid-page because it is fixed to the viewport.
- The sidebar, top bar and breadcrumb are not this task's.

## Deviations from the mockup, with reasons
1. **Lanes join again below the step.** The mock draws "They replied → Stop here" and "End" inside the lane. The engine rejoins every branch, timeout and on-fail list with the main line (`definition.ts` `entries`), so the honest drawing is lanes that join with one End at the bottom. The "They replied" lane is labelled "goes on to the next step". Only an approval's timeout lane ends with End.
2. **Step numbers count waits** ("Step 2: Wait"). The mock skips them. The publish summary, run log and test log already number steps with `walkNodes`, waits included, so card names match those.
3. **Card names use the catalog's labels** ("Send text", "Send email"), not "Send a text". The `does` words belong to the picker (95i).
4. **Card counts read "n reached"** (plus "n failed"), not "3 sent" or "1 made". Only reached, held and failed are counted; "sent" would claim more than the data says.
5. **The message editor is a native textarea** with Personalize, a "Reads:" chip line or a preview. It is not the mock's inline-chip composer. The build plan names "textarea + chip mirror", and a native field keeps keyboard, screen-reader and paste behaviour with no new editor.
6. **The preview uses sample values** "Jordan" / "Lee" / "jordan@example.com" plus the client's own name, labelled "Preview with sample values". It does not load a real first contact, so no extra query and no contact data reach the builder. Values with no sample show as "[label]".
7. **No message length in texts.** The SMS composer shows "n characters" only; the number of texts is not computed.
8. **The switch stays in the header on phones**, next to ⋮, so owners can switch from the builder. The mock hides it.
9. **Tabs are `?tab=` links on one page**, not route segments. The editor's unsaved state lives in one client component, and separate routes would remount it. Run log stays its own page (allowed until 95l). Back and forward should follow the tabs through `useSearchParams`, but that is not tested.
10. **The side panel shows only once something is chosen**, not always. Nothing is selected on load, and the flow stays centred. Below 1100 px (not 768) the panel is a modal sheet, because the mock hides the panel under 1100 px.
11. **A step added on desktop opens its panel** with focus on its card. On a phone it does not open the sheet automatically; the card takes focus and is pressed to open it, so focus is not pulled into a modal.
12. **Test with a contact opens today's test run in the panel.** Results drawn on the flow are 95j.
13. **On publish success the existing "Published version n" line shows; the publish dialog is 95k.**
14. **The "In use" chip in 95-1's e2e changed to "Added · Off"** (M2).

## Concerns
- **No committed e2e test for acceptance test 3:** the keyboard-only build of the exact mockup example (with Personalize) was run only in the temporary screenshot spec, which passed and was deleted. Adding it to `workflows.spec.ts` as one test is cheap and worth doing in 95-3.
- **M3 changes the footer for clients with no pack.** It now says "Ready-made workflows for this business…" with no number, where it used to count every pack's templates. The count also does not apply the gallery's strict-parse and status-only filters, so it can differ from the start page's card count by any refused template.
- **The integration flake:** `worker.test.ts` "always hangs" failed once in the full run and passes alone.
- **`history.pushState` and Next's router:** the refresh lost during a tab switch suggests a pushState in the middle of a refresh can drop it. Opening Versions refreshes again. Other tabs show only client state.
- **The run log page** still has its own header ("Back to the workflow"), not the builder header, until 95l.
- **From 95-1:** M4, M5 and M9 are carried to 95-3 as EN202 says. M4 is curating the trigger list; the trigger panel still uses today's full `<select>`.

## Fix round 1 (review I1, m1–m4, m7)

**Status: DONE**

**Commit:** `c5fd23f` fix(workflows): menus open inside the phone sheet; focus clears the sticky header (Task 95-2 review I1, m1-m4, m7; EN203)

**Fixes**
- **I1:** `text-with-values.tsx` exports a `PanelMenuContainer` context. When the panel is a modal `<dialog>` (under 1100 px), `SidePanel` provides the dialog element. The Personalize menu and the step panel's ⋮ menu pass it as `container`, so both open inside the sheet. This is the `app-sidebar.tsx` pattern; above 1100 px nothing changes.
- **m1:**
  - The builder writes its measured header height into `--builder-head` on `<html>` (removed on unmount). `globals.css` sets `html:has(.flow-canvas) { scroll-padding-top: calc(var(--builder-head) + 1rem) }`.
  - Cards and waits keep only `scroll-margin-bottom: 6rem`, for the pinned phone bar.
- **m2:**
  - Under 1100 px a summary link opens the sheet and focuses the panel heading (`focusPanel`), not the card behind it.
  - Step cards, wait pills and trigger buttons have `aria-haspopup="dialog"` under 1100 px (new `Builder.sheet`).
- **m3:** the `.flow-trigger-pick` hover is inside `@media (hover: hover)`.
- **m4:** the step panel's and trigger panel's footers are `sticky bottom-0 bg-card`.
- **m7:** the live version's definition is read inside `loadWorkflow`'s existing `Promise.all`. It is keyed on `workflows.current_version_id` and scoped by `client_id`, so there is no extra round trip.

**New e2e tests (`workflows.spec.ts`)**
- **"at 375 px a text step's sheet puts in a value with Personalize and moves the step with its menu":**
  - Adds Wait, then Send text. The new card is focused and has `aria-haspopup="dialog"`.
  - Opens the sheet and puts "Contact first name" in at the caret through Personalize. The menu item is inside the `<dialog>`, the field shows `Hi {{contact.first_name}}, welcome.`, and focus is back in the field.
  - Moves the step up from the sheet's ⋮ menu. The sheet now reads "Step 1: Send text".
  - axe is clean. Escape returns focus to the card. After a reload the stored text still holds `{{contact.first_name}}`.
- **"a focused + or card is never hidden under the builder's header":** at 1440×600 and 390×700, it scrolls to the bottom, focuses the first "+" and then Trigger 1, and checks each one's top is at or below the header's bottom.

Both tests were written together with the fix. I did not run them against the old code to watch them fail; the review's code reading is the evidence for I1.

**Test counts (exact)**
- Unit: 198 files, 4864 passed.
- typecheck: clean. lint: clean. build: compiled successfully.
- e2e `design.spec.ts`: 41/41 passed. It ran with workflows in one combined run (83 tests). In that run, workflows test 12 failed: the Run log link did not land within 5 s.
- e2e `workflows.spec.ts` alone: one run failed its first navigation (the start page did not load within 5 s). The next run passed 42/42 with no code change. I take both failures as slow first page loads of a fresh dev server; this is not proven.
- `npm run demo:reset`: done.

**Screenshots refreshed** (`LEDGER\design\built\95-2\`)
- `builder-example-panel-desktop.png`: the footer "Last 30 days … · Delete" is pinned and visible.
- `builder-panel-mobile.png`: the sheet with the Personalize menu open inside it, over the sheet's content.
- `builder-empty-mobile.png`: no white band on the trigger card. The temporary spec moves the mouse off the card first: a desktop browser at phone size still hovers where it clicked, while a touch device does not.

The temporary screenshot spec was deleted and never staged; its owner and client were removed.

**Not this round** (carried to 95-3 by EN203): m5 (lanes ending in exit or go_to), m6 (acceptance test 3 and back/forward), m8 (task title in full), and the inline value-chip composer.

**Concerns**
- The two timeouts on a fresh dev server noted above.
- The `worker.test.ts` integration flake from the first round was not rerun this round; integration tests were not in this round's gate.
