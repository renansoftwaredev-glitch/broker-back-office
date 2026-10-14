# Task 95-2 review (base e0cae01, head 79eb951)

1. **Spec Compliance:** ✅ for scope, with one Important defect (I1) in the side panel under 1100 px.
   ⚠️ Not verified:
   - I1 was not run. It rests on code: the two menus in the panel portal to `<body>` (`ui/dropdown-menu.tsx:29`, no `container`), and the panel under 1100 px is a `showModal()` `<dialog>`. `app-sidebar.tsx:106` already notes that a menu in a modal sheet "has to open inside it to be seen". No e2e opens either menu in the sheet.
   - Back and forward across `?tab=` (pushState). The implementer says the same.
   - Dark-mode screenshots, and the 768–1099 px layout (the panel is a sheet there).
   - "On, version 1" after switching on (95k).
   - Suite counts are the implementer's. I re-ran nothing.

2. **Strengths.**
   - **The engine is untouched.** No file under `definition.ts`, `step.ts`, `publish-check.ts`, migrations or RLS is in the diff. `load.ts` only adds reads: the live version's definition (through RLS) and `client.name`.
   - **"Lanes rejoin" (deviation 1) matches the engine.**
     - `definition.ts:302-316` `entries`: at the end of a branch, an on_fail path or a wait's timeout list, `next` is the node after the parent. An approval's timeout list gets `null` and `closed`.
     - `step.ts:438/593`: a wait that times out goes to `on_timeout[0] ?? next`.
     - `flow.tsx` `Lanes` draws exactly this, with End only under an approval's lane.
   - **Value chips keep `{{key}}` exactly.**
     - `insertValue` writes `{{${key}}}` at the caret.
     - `valueParts` and `previewText` only read.
     - The e2e checks that the stored body is `Hi {{contact.first_name}}, …` and that focus is back in the field.
   - **The panel edits the right node.** `StepPanel` is keyed `${node.id}-${revision}` and `StepFields` writes through `builder.update(node.id)`. Move and Delete use `findPlace`. If the step shown is deleted, the panel closes and focus goes to the "+" before it.
   - **Focus.**
     - A card opens the panel and the heading takes focus.
     - Close or Escape (aside keydown, or the dialog's `close` event) hands focus back to the card, the trigger, `builder-test` or `builder-more`.
     - Alt+↑/↓ keeps focus on the moved card.
     - Cards are buttons named "Step n: …", described by their sentence, count and error.
     - Lanes are `role="group"` with names such as "No reply after 1 day, 2 steps". The "+" names say where they add.
   - **Publish:**
     - `publish()` and the server checks are unchanged.
     - "N things to fix" focuses the summary.
     - Summary links switch to Build, open the card's fields and focus the card.
     - Cards and triggers carry `data-error` and their sentence.
   - **Roles:**
     - Publish, the switch (disabled with "Publish first to switch it on"), Duplicate and Delete are `canManage` only. Delete only shows while the workflow is off.
     - The e2e checks that staff see no Publish and no switch.
   - **Tabs keep edits.** `data-stay` passes `guardLinks` and the editor stays mounted. The e2e fills a field, goes Settings → Build, sees no leave question, and the edit saves. Run log is still a real link and stays guarded.
   - **"With changes not published":** both sides go through `parseDefinition(…, "draft")` and are compared ignoring key order, so filled defaults cause no false "changed".
   - **EN202 fixes, all correct:**
     - **M1:** the goals sentence adds "then text the caller back".
     - **M2:** "Added · On/Off", with the tone following `enabled`.
     - **M3:** `countNotAdded` reads one pack row (`order version desc limit 1`) plus keys. It is null on no pack or any error (try/catch), and the page drops `loadReadyMade`.
     - **M6:** explicit table, rowgroup, row, columnheader, rowheader and cell roles.
     - **M7:** `aria-disabled` plus an `if (busy) return` guard.
     - **M8:** the cap is inside `withWaitTimeout`, and the test expects the capped value.
     - **M10:** `scroll-padding-bottom: 5rem` under 48rem, through `data-pinned-bar`.

3. **Issues**

   **Critical:** none.

   **Important:**
   - **I1 (fix now)** `src/components/step-panel.tsx` `SidePanel` (modal `<dialog>` under 1100 px), `PanelHead` / `StepPanel` ⋮ menu, and `src/components/text-with-values.tsx` Personalize menu.
     - **What:** both `DropdownMenuContent`s portal to `<body>`. A `showModal()` dialog makes everything outside it inert and puts itself in the top layer.
     - **Effect:** in the sheet, Personalize and the panel's Move up / Move down / Delete menu open behind the dialog, where they cannot be seen or used.
     - **Why it matters:** this covers every phone and tablet, and laptops under 1100 px.
       - Personalize is 95h's feature.
       - The ⋮ menu is the only way left to move a step by touch or screen reader. Today's Move up/Move down buttons were removed, and Alt+↑/↓ needs a keyboard.
       - That breaks "full use by keyboard and screen reader at 375 px" in the build plan's "What stays".
     - **Fix:** the pattern `app-sidebar.tsx` already uses. Give the sheet's element to the panel (a small context or prop) and pass `container={dialogRef}` to both `DropdownMenuContent`s when not wide.
     - **Test:** add a 375 px e2e that opens a text step's sheet, puts in a value with Personalize, sees `{{contact.first_name}}` in the field, then moves the step with the ⋮ menu.

   **Minor:**
   - **m1 (fix now)** Focus can sit fully under the sticky builder header (WCAG 2.4.11).
     - The header is `sticky top-0`: about 128 px on desktop, about 195 px at 390 px.
     - Only `.flow-card` and `.flow-wait` have `scroll-margin-block: 10rem`. The 28 px "+" (`.flow-add`) and the trigger buttons have none, and `html` has no `scroll-padding-top` on this page.
     - A "+" already under the header counts as in view, so the browser does not scroll it into sight. That happens after scrolling with the wheel and then pressing Tab.
     - On a phone the 160 px card margin is also less than the header, so the top of a focused card is covered.
     - Fix: `html:has(.flow-canvas) { scroll-padding-top: calc(var(--builder-head) + 1rem) }`, with the measured height set on `<html>`, or `scroll-margin-top` on `.flow-add` and `.flow-trigger-pick` sized from `--builder-head`.
   - **m2** `workflow-builder.tsx` `goTo` under 1100 px:
     - The summary link opens the sheet, then focuses the card behind it, which is inert. Focus stays wherever `showModal` put it (the ⋮ button), not on the panel heading.
     - Fix: when not wide, set `focusPanel.current = true` instead of `focusNext`.
     - Also, under 1100 px, mark cards `aria-haspopup="dialog"`.
   - **m3** `globals.css` `.flow-trigger-pick:hover { background: var(--card) }`:
     - On touch devices the hover sticks after a tap. That is the white band across the brass card in `builder-empty-mobile.png`.
     - Fix: wrap it in `@media (hover: hover)`.
   - **m4** `step-panel.tsx` `StepPanel` footer:
     - `mt-auto` in a scrolling aside does not pin it. At a 900 px viewport, "Last 30 days … · Delete" is below the fold of the panel, which is why it is missing from `builder-example-panel-desktop.png`. The mock keeps it visible.
     - Fix: `sticky bottom-0 bg-card` on the footer.
   - **m5 (carry → 95-3)** `flow.tsx` `Lanes`: a lane whose last step is `exit` or `go_to` still draws a line that rejoins below.
     - The engine stops there (exit) or jumps (go_to), so the drawing says more than happens.
     - Direction §2.3 asks for "Stop here" and "Go back to … (up to n times)" end markers. Draw an `EndMarker` (or "Goes back to Step n") instead of `.flow-fill` when a lane ends in one of these.
   - **m6 (carry → 95-3)** Acceptance test 3 (the mockup example built by keyboard, with Personalize) is not in `workflows.spec.ts`. Add it with 95i's picker. Add a back/forward `?tab=` check at the same time (deviation 9).
   - **m7** `load.ts` `loadWorkflow`: the live-version read runs on its own after `olderRuns`. Fold it into the versions select or the existing `Promise.all` (one round trip per builder load).
   - **m8 (carry → 95-3 copy pass)** The "Create a task" card reads `Create the task "Call [First name]: no reply af…"`.
     - `describe` clips inside the quotes, and the card already clamps to two lines.
     - Show the title whole, as message cards do, and let the clamp cut it.

   **Deviations judged (the report lists 14):**
   - **1:** accepted. It was checked against `definition.ts` and `step.ts` (see Strengths). m5 covers exit and go_to.
   - **2:** accepted. It matches `walkNodes` numbering in the summary, run log and test.
   - **3:** accepted until 95i's `does` words.
   - **4:** accepted. "Reached" is what the data counts.
   - **5:** accepted. The build plan names "textarea + chip mirror".
     - The cost shows: the message field reads `{{contact.first_name}}` in raw form, the most visible gap from the mock.
     - The preview carries readability.
     - Revisit only if Renan wants the inline composer.
   - **6:** accepted. No contact data reaches the builder, and the preview is labelled "sample".
   - **7:** accepted.
   - **8:** accepted. Owners can switch on a phone.
   - **9:** accepted. Route segments would remount the editor. Test back and forward (m6).
   - **10:** accepted. The mock hides the panel under 1100 px. I1 is what this threshold exposes.
   - **11:** accepted. Focus is not pulled into a modal.
   - **12, 13:** accepted. They are 95j and 95k.
   - **14:** accepted (M2).

   **Concerns judged:**
   - No acceptance-3 e2e: carry to 95-3 (m6).
   - M3 footer without a number for clients with no pack, and a possible count difference for refused templates: accepted. The sentence stays true, and the page can no longer fail for it.
   - `worker.test.ts` flake: not this task's. Leave it with the controller.
   - pushState vs refresh: accepted with the Versions refresh. Covered by the m6 test.
   - Run log header: 95l.

   **Visual fidelity (against `mock-workflow-builder-*.png`):**
   - **`builder-example-desktop.png`: close.**
     - These match: the header (back link, Petrona name, pencil, status chip, Saved, Test with a contact, Publish, switch, ⋮); the Build/Settings/Run log/Versions tabs with the brass underline; the brass trigger card with Change; one-line cards with icon tile, name, count and value chips; the dashed wait pill; green and amber lane labels with brackets; "+" on every gap; End.
     - Differences:
       - The empty "They replied" lane is a long bare line down the left, where the mock has "Stop here" (deviation 1).
       - "Send text" vs "Send a text", and "0 reached" vs "3 sent".
       - The trigger line is "For everyone", without "From any source".
       - The task sentence is clipped mid-word (m8).
       - The app breadcrumb sits above the header (96's).
   - **`builder-example-panel-desktop.png`: close in structure, partly in content.**
     - The panel matches the mock row for row: tile, name, "Step 1 of 4", ⋮, close, Message, Personalize, character count, preview bubble, two radio cards, two collapsed rows.
     - Differences:
       - The message shows raw `{{…}}` tokens instead of inline chips (deviation 5).
       - The heading reads "Preview with sample values", not a named contact.
       - The footer is scrolled out of view (m4).
       - There is an extra consent line under the radios.
   - **`builder-example-mobile.png`: close.**
     - Matches: the stacked lanes with a left rule, full-width cards, "+" gaps, End, and the pinned Test/Publish bar.
     - Differences:
       - The switch and ⋮ take a row of their own (deviation 8).
       - The bar says "Test with a contact" (mock: "Test").
       - "They replied" has no "Stop here".
       - The bar sits mid-page only because the shot is full-page.
   - **`builder-panel-mobile.png`: close.** It is a bottom sheet with a rounded top, a dimmed page behind and the same fields. The raw tokens show as on desktop. Its two menus are the I1 defect, which the shot cannot show.
   - **`builder-publish-error-desktop.png` / `-mobile.png`: close to direction §2.3.** They show "1 thing to fix" in red in the header, the summary banner with a "Step 1: Send text" link, and a red-ringed card with "Not filled in yet" and its sentence. The mock has no error state to compare.
   - **`builder-empty-desktop.png` / `-mobile.png`: partly.**
     - Trigger card, one "+" and End.
     - Direction wants the step picker already open (95i/95m, carried).
     - The mobile shot shows the m3 white band across the trigger card.

4. **Assessment**
   **Task quality:** Needs fixes
   **Reasoning:**
   - The builder shell, flow, side panel and value chips meet the brief:
     - the engine and stored format are untouched
     - lanes match engine semantics
     - publish checks, roles, focus and the EN202 fixes are correct
     - the visual fidelity is close
   - One fix is needed before approval: I1. Under 1100 px the sheet's two menus open behind the modal, so Personalize and moving a step do not work on phones and tablets.
   - Fix m1–m4 with it. They are small.
   - Carry m5, m6 and m8 to 95-3. m7 can go with either.
