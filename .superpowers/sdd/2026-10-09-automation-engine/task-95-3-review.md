# Task 95-3 review (lane 1): carries, 95i step picker, chip composer (EN203), 95j test on the flow, 95k publish dialog, 95l run log tab, 95m empty states

Base 1843235b, head 2a1ad15c (diff `task-95-3-1843235b..2a1ad15c.diff`; the chore(sdd) commits only touch the ledger). Read-only. I did not re-run any suite. I made one focused check of a specific doubt: a standalone Playwright Chromium page in my scratchpad, with no app, no stack and no ports. It ran `execCommand("insertText")` the way the composer's paste does, then read the result back with a copy of `readValueNodes`. Design was judged with `impeccable` against `direction.md`, the step-picker and builder mocks, and the 26 screenshots in `design\built\95-3`.

1. **Spec Compliance: ❌**. Acceptance tests 2, 3, 4, 7, 9, 11 and 13 are covered, and every carry is done. Two things fail what was ruled:
   - EN203 requires the stored `{{key}}` text to stay exact. The paste path breaks this (I1).
   - The m5 lane endings now disagree with the engine for Go back (I2).

   ⚠️ Could not verify:
   - What a real screen reader announces for the composer (NVDA, JAWS, VoiceOver).
   - IME on real devices: Android Gboard Enter, and Safari with a Japanese IME (Enter commits there with `isComposing` false).
   - Drag inside the composer (m6).
   - The hydration path that may open the picker on a phone (m5).
   - The implementer's test counts (not re-run).
   - Deviation 7's claim that `a2p.status_changed` fires inside the client itself.

2. **Strengths.**
   - **No engine, definition or stored-data change:**
     - There is no migration.
     - `definition.ts`, `step.ts` and `publish-check` are untouched.
     - `runWorkflowTest` only returns the id that `workflow_test_log` already gave.
     - The webhook `describe` change and `needsLines` are display only.
     - `data.needs` sends only the facts members already see: connection status, client name, zone, booking and review links, location phone and address. No secret goes to the browser.
   - **Publish dialog (95k):**
     - Only `canManage` sees Publish and the dialog.
     - "Publish and switch on" is offered only while the workflow is off. A workflow that is on gets a single "Publish".
     - `publish()` and its server checks are unchanged. A refusal closes the dialog and the existing summary takes focus.
     - A switch-on refusal says why ("Published version n, but it was not switched on: …").
     - The e2e covers "On, version 1", Publish only, and staff seeing neither.
   - **Step picker (95i):**
     - A real combobox (`aria-expanded`, `aria-controls`, `aria-activedescendant`) drives a listbox of labelled groups.
     - Each option is named by its title and described by its sentence and its need.
     - A polite live region gives the match count. Search lists title matches first. "Often next" comes from a static map.
     - Escape or Close returns focus to the "+". This is e2e-checked on desktop and at 375 px.
     - A split is still hidden for a whole-business workflow (EN74). The unit test makes sure every catalog action has words.
   - **Agency-only kinds (M4):**
     - Hidden from the step picker, the start page's trigger list, the builder's "What starts this workflow?" picker and the trigger select. The select keeps the kind already chosen.
     - "n more" per group moves focus to the first trigger it reveals.
     - Group icons are in.
   - **Chip composer (EN203), the parts that hold:**
     - Chips are made with `createElement` and `textContent`, and the editor redraws with `replaceChildren`. No `innerHTML` from user content anywhere.
     - Paste is `text/plain` only, `format*` input is refused, and drop is refused.
     - Copy and cut carry the stored form.
     - `isComposing` guards both Enter and the typed-value-to-chip conversion.
     - `valuePieces` and `readValueNodes` are unit-tested both ways over 11 shapes.
     - The e2e covers typing a whole value, Enter, Backspace over a chip, Ctrl+Z, copy and paste of a chip, reload and axe.
     - The textbox is named by its label (`role=textbox`, `aria-multiline`, `aria-labelledby`).
   - **Test on the flow (95j):**
     - `testOverlay` maps lanes onto the same slot names `ListRef` uses (`on_timeout`, `branch:i`, `else`, `path:i`, `on_fail`, null for the line going on). This is unit-tested.
     - Any edit clears the drawing, because the overlay is kept only while `tested.def === def`.
     - The e2e checks that the contact is not enrolled, the Test row and timeline are in the run log, and no contact name is in the URL.
   - **Run log (95l):**
     - The bulk bar is `canManage` only and shows only once a run is ticked.
     - The header tick covers this page only and shows a mixed state.
     - Fresh rows reset the selection. The server actions are unchanged.
     - Table roles are explicit and the rows stack under 768 px.
     - Times are relative, with the full time in each `<time title>`.
   - **Headers and links:**
     - The list, start page and run log use `PageHeader`; the builder uses its `BackLink`.
     - The palette and the checklist link to `/workflows/new`. The M11 e2e locators are fixed.
   - **Carries done:**
     - N1: `scroll-padding-block` on the panel and the sheet.
     - O1: scroll padding keyed on `[data-builder-head]`.
     - O2: the duplicate `--builder-head` is gone.
     - The phone bar's group is `max-md:hidden`, the menu button gets an unread dot with its count in the name, and the static `role="status"` is gone.
     - M5 needs line, M9 webhook names, m5 and m8 (but see I2), and m6 e2e.

3. **Issues.**

   **Critical:** none.

   **Important**
   - **I1. Pasting text with a blank line silently drops the blank line from the stored message.** `src/components/text-with-values.tsx` `onPaste` (`document.execCommand("insertText", …)`), with `src/lib/automation/flow.ts` `readValueNodes`.
     - **What I saw:** Chromium turns each `\n` of `insertText` into a paragraph `<div>`. My focused check pasted `", see you.\n\nThanks\nBye"`. The editor drew a blank line, as `<div><br></div><div>Thanks</div><div>Bye</div>`, but `readValueNodes` read it back as `"…, see you.\nThanks\nBye"`.
     - **Why it happens:** the empty `<div><br></div>` gives no `\n`. Its `<br>` is treated as filler, and the next block sees `out` already ending in `\n`.
     - **Why it matters:** the owner sees a blank line that is not saved, and it is gone after a reload. That breaks EN203's exact round trip on the paste path. Pasting a message drafted somewhere else, with paragraphs, is the common case.
     - **Same risk elsewhere:** an Android keyboard's Enter, which can come as `beforeinput insertParagraph` with no `keydown Enter`.
     - **Fix:**
       - Paste: build the new stored text yourself and redraw. The composer already has `caretIn` and `replace`: splice `shown.current` at the caret with the pasted text and call `replace(next, start + pasted.length)`. The DOM then holds only words, chips and `<br>`.
       - In `beforeinput`, turn `insertParagraph` into `insertLineBreak`.
       - Make `readValueNodes` count an empty block line (`<div><br></div>`) as a line.
       - Add unit cases for `a<div><br></div><div>b</div>` → `a\n\nb`, and an e2e paste of a two-paragraph message, checked against `data-value`.
   - **I2. A lane that ends in "Go back" is drawn as a dead end, but the engine goes on after the last repeat.** `src/components/flow.tsx` `Lanes`, the `last?.type === "go_to"` branch.
     - **What the engine does:**
       - `step.ts:377-379`: once `goto_counts` reaches `max`, the run continues to `nextNodeId`, so that lane does join the line below.
       - `step.ts:376`: in an approval's timeout lane, a go_to whose target is outside that lane ends the run (`APPROVAL_TIMEOUT`).
     - **What is drawn:** "Goes back to Step n", with no line rejoining below and no "up to n times". In the approval case the go_to branch also wins over `closes`.
     - **Why it matters:** the brief asked that lane endings match engine semantics. This was exactly m5's point, and the direction's own marker says "Go back to Send a text (up to 3 times)".
     - **Fix:**
       - Words: "Goes back to Step n, up to N times, then goes on".
       - Keep the `flow-fill` line under that marker.
       - For approval lanes, check `closes` before go_to unless the target is inside the same lane.
       - Add the case to the m5 e2e.

   **Minor** (m1–m9 are worth folding into the same fix round; each is small)
   - **m1. The picker promises a fallback that does not exist.** `src/lib/automation/step-picker.ts` `PICKS["action:send_sms"].does` says "It goes as an email until texting is set up."
     - The email fallback is optional: "Fill both email boxes…", `catalog.ts:150`.
     - The panel shows "If a text cannot go out: Nothing else is sent" (`chip-composer-panel-desktop.png`), and the test reads "Would fail … A task would be made".
     - The words came from the mock, but they misstate what happens to a customer's message.
     - Fix: "A text from your business number. Add an email to send when a text cannot go."
   - **m2. Publish dialog wording** (`workflow-builder.tsx` publish dialog):
     - "Publish and switch on" skips the old turn-on question, and its warning "It will send real messages to customers who match." is not said anywhere. Add it to the off case.
     - "Until then those steps wait, or go another way as each line says" is not what the test shows. Unconnected sends fail and make a task. Use "Until then those steps cannot send; each line says what happens instead."
     - `turn(true)` sets `error`, so a failed switch-on shows its sentence again the next time Turn on or Delete opens. Clear it in `publishAnd`.
   - **m3. Two buttons drop focus to the page** by unmounting themselves (WCAG 2.4.3):
     - Run log "Clear the selection" (`run-log.tsx`, the bulk bar). Fix: move focus to the header tick box.
     - Builder "Clear the test" (`workflow-builder.tsx`, the Test result strip). Fix: move focus to "Test with a contact" (`builder-test`).
   - **m4. Ticking the first run shifts the table about 62 px under the pointer.** Compare `run-log-desktop.png` and `run-log-ticked-desktop.png`: the bar is inserted above the table.
     - Mouse users ticking several rows lose their place.
     - Fix: reserve the bar's row, showing a quiet "Tick runs to retry, skip or remove them" line until one is ticked, or make the bar `sticky bottom-0` over the table.
   - **m5. The picker may open as an unrequested sheet on a phone.**
     - `useWide`'s server snapshot is `() => true` (`step-panel.tsx:29`). On a hard load (a reload, or a link opened in a new tab) of an empty workflow on a phone, the builder's one-time effect runs with the hydration value `wide === true`. It opens the picker, which turns into a modal sheet on the next render. Deviation 5 says this never happens.
     - Fix: read `window.matchMedia("(min-width: 1100px)").matches` inside the effect.
     - Reasoned from `useSyncExternalStore` hydration, not reproduced.
   - **m6. Dragging text inside the editor can delete it.**
     - Only `insertFromDrop` is cancelled. Moving selected text inside the composer fires `deleteByDrag` first, which is not cancelled. The text would be removed and nothing inserted, then auto-saved. Undo may bring it back.
     - The report says "drop = plain text", but drop is in fact refused.
     - Fix: cancel `deleteByDrag` too, or handle `drop` as plain text through the same splice-and-redraw as I1.
     - Not reproduced.
   - **m7. The agency's billing ready-made workflow is offered to every client** (report concern). "Recover a client's failed payment" (`agency_dunning`, trigger `agency.payment_failed`) shows in the gallery for a client that is not the agency's own. See `empty-list-desktop.png` (Bayview Plumbing).
     - It is the same M4 defect in the gallery. The empty list makes it more visible, and the workflow could never start there.
     - Fix: filter gallery templates whose trigger kinds are in `AGENCY_ONLY` unless `agencyOwn`. Both callers already load `agencyOwn`. One filter, one unit test.
   - **m8. A blank draft keeps the name "Started by hand" after its trigger is chosen.**
     - Seen in `blank-draft-choose-desktop.png`: the header still says "Started by hand" after "A new lead arrives" is picked.
     - Fix: in the `choose` view's `onPick`, if the name still equals `triggerWorkflowName(oldKind)`, set it to `triggerWorkflowName(kind)`.
   - **m9. The empty list still shows the list's controls.** Zero-count tabs, the search box and "Any trigger" sit above the start page (`empty-list-desktop.png`). With nothing to filter they are noise. Hide them when `total === 0` and the view is not Deleted.
   - **m10 (design nit). A failing test step is drawn in the same calm blue as a send.**
     - The words say "Would fail", so colour is not the only signal, but scanning suffers.
     - Use the warning tones for test lines that failed or were held. This needs `testOverlay` to keep the step's kind.
   - **Nits:**
     - On a phone, an ended run reads "Now: —" and "Next step: —". Hide those lines when the value is "—".
     - The test's wait line shows the zone id "America/Chicago". This is the existing test text.
     - The "124 characters" count under the composer counts the hidden `{{…}}` codes. It is pre-existing, but with chips it now reads high. Say "about" or count the preview.

   **Deviations judged:**
   - **1. Chips only in multi-line fields:** accepted. One-line fields keep the "Reads:" chips, which is the lower-risk choice.
   - **2. Undo after a chip is put in:** accepted. It is marked `ponytail:`. The e2e covers undo after Backspace only.
   - **3. Copy carries the `{{key}}` form:** accepted. It keeps the round trip.
   - **4. Card names keep the catalog labels:** accepted for now. "Send a text" in the picker and "Send text" on the card is a visible mismatch: carry to a copy pass.
   - **5. The picker opens by itself only at ≥1100 px:** accepted, with m5.
   - **6. The blank-draft card keeps "+" enabled:** accepted. "You start it" is a real choice.
   - **7. `a2p.status_changed` stays offered:** accepted on the catalog's subject (⚠️ not checked).
   - **8. Merged pairs not built:** accepted. "n more" meets M4.
   - **9. The test line shows what the test found:** accepted. Honest words are better than the mock's ideal.
   - **10. Run log h1 is the workflow name, and the phone rows drop two columns:** accepted. The timeline has them.
   - **11. No other Task 96 carries:** accepted.

   **Concerns judged:**
   - The stripe-connect and proposals timeouts: not this task.
   - The agency gallery template: fix now (m7).
   - `isAgencyOwnClient` reads under RLS: accepted as a safe default.
   - Undo after Personalize: accepted (deviation 2).
   - `partner-portal-spec.md`: not this task.

   **Visual fidelity** (`impeccable`, Operate mode):

   | Screenshot group | Fidelity | Notes |
   |---|---|---|
   | Picker: desktop, search, mobile | **Close** | Same structure as the mock: head with place line, brass-ringed search, "Often next" pills, grouped rows with icon tiles, warning need lines, key hints, bottom sheet on a phone. Group icons are an upgrade. Copy: m1. |
   | Chip composer: desktop, panel, mobile | **Close** | Chips sit in the line like words. The preview bubble and the pinned footer are as the direction says. |
   | Test on the flow: desktop, mobile | **Close** | The strip, the lines under cards and waits, and "Takes the … lane" read well. Failures in blue: m10. |
   | Publish dialog and published | **Close** | Clear hierarchy. Wording: m2. "Connect Twilio" and "A2P" come from the existing needs words (see below). |
   | Run log, ticked, mobile | **Partly off** | Header and tabs are good, and the mobile stack fits. The ticked layout shifts (m4), and the phone shows "Now: —". |
   | Empty states: list, builder, run log | **Close** | Wording is the direction's. The empty list's control clutter is m9. The empty run log's call to action is clear. |
   | Blank draft, choose | **Close** | The dashed brass card is calm and plain. The name is m8. |
   | List attention line (M5) | **Close** | One line that names the workflow, with a link. |
   | Start page, curated (M4) | **Close** | About 15 main triggers, "n more", group icons. It no longer runs past the gallery. |

4. **Assessment.**

   **Task quality:** Needs fixes

   **Reasoning:** The build is broad and mostly careful: the engine is untouched, publishing keeps every check, the roles are respected, and the picker, run log and composer semantics are sound. Two things break what was ruled:
   - Pasting a multi-paragraph message stores different text from what the editor shows (I1, verified in Chromium).
   - Go-back lane endings contradict the engine (I2).

   Both are small, testable fixes. Fold m1–m9 into the same round.

### Out-of-Scope Observations
- The needs words shown to owners in the attention line and the publish dialog include a tool name and jargon: "Connect Twilio to send texts", "Texts wait for A2P approval". They come from `needs.ts`, which predates this task, so they are not this task's. Carry to a copy pass: say "your texting provider" and "Texts wait until your texting registration is approved".
- The builder's Publish button stays enabled right after a publish with no changes. Pressing it would make an identical new version. This predates the task.
