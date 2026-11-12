# QA-3 phase B, area 3: Automate

Run 2026-11-12 on release-1 at `137a094c`, `next start` on http://localhost:3300, every vendor on a dead port.

**Members:** `qa3-automate-admin@example.com` (admin) and `qa3-automate-staff@example.com` (staff on Trifecta (Demo) and the QA3 client), both made with the template's helpers and deleted at the end (0 left).

**How it was driven:**
- Real input only: mouse clicks, `page.keyboard.type`/`press`, and real `page.mouse` drags for folders and rows.
- Native selects were focused and moved with the arrow keys. Firefox and WebKit never needed the `selectOption` fallback.
- Time fields were typed from the hour segment. Date and date-time fields were typed from the month segment.
- No `fill`, no `evaluate` writes, no action called directly.
- The outside system for JOB-AUT-2 is Zapier, so its lead was sent the way Zapier sends one: an HTTP POST with the key shown on screen. The contact's review-link click was a browser visit.

**Browsers and widths:**
- Chromium at 1440 and 390 for every item.
- The EDITOR items (AUT-005, 006, 010, 023, 026, 028), plus the waits (AUT-027) and the split (AUT-029), also in Firefox and WebKit at 1440.

**Console:** Chromium and WebKit were clean on every page. Firefox logged one warning at sign-in on `/hq`: "Loading failed for the <script> … chunks/2qybo69z7c3e9.js". It did not repeat.

**Records:**
- **QA3 automate HVAC** (client 50, HVAC pack, put on the starter plan by SQL for Win-back) is kept for phase C.
- **Made in client 50 through the UI:**
  - workflows named `QA3 automate B1…B11 <width> <stamp>`;
  - drafts added from the start page ("A2P status on the onboarding deal", "Contract signed: deal won", "When an estimate is opened", "Daily summary (copy)");
  - the Win-back copy;
  - a Zapier lead source.
- **Made in client 50 by SQL, as preconditions the UI cannot make:**
  - "QA3 automate runs" and "QA3 automate failing 1440/390" (published workflows with failed, waiting and completed runs), plus two step-result lines;
  - approval waits (seedApprovalWait, renamed "QA3 automate reply with approval");
  - a live run on version 1 for AUT-038;
  - the "QA3 automate list <width>" saved list of 5 contacts;
  - win-back contacts with a completed visit 19 months ago, one of them agreeing to marketing email;
  - `paused_reason` for AUT-008, cleared after;
  - `review_url` for JOB-AUT-4, set back to null after;
  - "Rita Replies" (seedReplyWait). That helper switches Speed to lead on; it was switched off again.
- **Cleanup:**
  - every workflow in client 50 switched off;
  - folders removed;
  - 21 waiting runs ended by SQL;
  - bulk adds marked cancelled (the done Win-back job too).
- No demo record was changed.

**Engine:** the tick does not run on this stack. But the inbound-lead hook and Start win-back each kick the engine once, so some runs did move. Ana's approved reply was recorded as `demo` with her edited words, and the Win-back run went on to its wait.

**Main-task clicks:**
- Build and switch on a workflow by hand: 7 (New workflow, You start it, +, the step by typing and Enter, Publish, Publish only, the switch and Turn on), plus typing.
- Turn one on from the list: 2.
- Start a win-back: 3.
- Approve a message: 1.

## 1. Results

C is Chromium, F is Firefox, W is WebKit. 1440 and 390 are the widths.

| ID | Result | Run | Note |
|---|---|---|---|
| AUT-001 | PASS | C 1440/390; F, W 1440 | All six views give the right rows and mark themselves current. Typed "MISSED cal" finds "Answer a missed call"; no match says "No workflows match.". The search sits in the URL (`?q=`) by design, so the map's "never in the URL" is wrong here. The Trigger filter by keys applies on Enter (C66) and gave "Invoice chaser" |
| AUT-002 | PASS | C 1440/390 | "Turn on Referral ask? It will send real messages to customers who match." → On, still On after reload; turned off again |
| AUT-003 | PASS | C 1440/390 | Row ⋮ (Run log, Duplicate, Move to…, Delete) → Duplicate opens "Daily summary (copy)": Draft, Not published, switch disabled with "Publish to switch it on" |
| AUT-004 | PASS | C 1440/390 | Asks "Delete …? You can restore it for 90 days." → Deleted view "Deleted Nov 12 · removed for good Feb 10" → Restore brings it back |
| AUT-005 | PASS | C 1440/390; F, W 1440 | New folder typed; the same name in other case gets "A folder with this name is already there."; New folder inside, Rename, Move folder…, tree keys (↓ ← ← Enter); "Move them up and delete the folder" says what moves where and deletes no workflow. 390: a Folder select and the Folder actions menu stand in for the tree |
| AUT-006 | PASS (W DEFERRED) | C 1440; F 1440; W 1440 | A mouse drag of a row onto a folder gives "Moved "Payment receipt" to QA3 Leads …", saved after reload; a folder dragged onto a folder moves too. W: the drag never started (Playwright WebKit on Windows, as CRM-031). 390 offers no drag, by design |
| AUT-007 | PASS | C 1440/390; F, W 1440 | Two ticked → "2 selected" → Move to… → New folder here typed → "Moved 2 workflows to …"; Select every workflow shown; Include subfolders on and off. The bar holds only Move to… and Clear the selection: the map's bulk turn on and delete do not exist |
| AUT-008 | PASS | C 1440/390 | "Workflows are paused for this client: …"; "1 workflow has failed runs: <link>. Retry, skip or remove them in the run log." (the link opens the run log on Failed); "… is on, but still needs this: Choose an email sender…"; the setup chip lists what is missing |
| AUT-009 | PASS | C 1440/390; F, W 1440 | Show by goal filters; "Open it" opens an added one; "Use this" from other industries opens a draft ("Added as a draft. Read it, test it, then publish") and the card then says "Added · Off". AUT-F15 (a template renamed "A2P status…") |
| AUT-010 | PASS | C 1440/390; F, W 1440 | Typed "estimate vi" → one match; Tab, Enter → "When an estimate is opened" draft on that trigger |
| AUT-011 | PASS | C 1440/390 | `/workflows/templates` lands on `/workflows/new` |
| AUT-020 | PASS | C 1440/390 | Rename typed + Enter, shown in the list. Escape keeps the typed name: AUT-F09 |
| AUT-021 | PASS | C 1440/390 | Saved after reload. Leaving with an unsaved edit asks "Leave this page? Your last change is not saved yet."; Stay keeps the page; Leave still saves the edit |
| AUT-022 | FAIL | C 1440/390 | Tabs and in-builder Back/Forward work, but Back from the run log to `?tab=versions` hangs on the skeleton: **AUT-F01** |
| AUT-023 | PASS | C 1440/390; F, W 1440 | Typed "wai", ArrowDown, Enter adds the step; "Nothing matches. Try another word…"; Escape returns focus to the +. 390: the step is added and the new card takes focus (no sheet opens) |
| AUT-024 | PASS | C 1440/390; F, W 1440 | Trigger 1 Tag added "qa3-vip" + Trigger 2 Deal has not moved 14 days in a pipeline and stage; both after reload |
| AUT-025 | PASS | C 1440/390 | All 18 action kinds filled by keys and read back after reload. AUT-F04 (raw keys on three cards), AUT-F06 (value in cents). "Add to another workflow" offers only workflows that are on |
| AUT-026 | PASS | C 1440/390; F, W 1440 | Personalize at the caret, Enter, `{{contact.first_name}}` typed in full becomes a chip, Backspace takes a chip as one, arrows across a chip, Shift+arrows replace, Ctrl+B adds nothing, Ctrl+Z, plain-text paste, copy into a second message brings chips back, a text drag is refused, the sample preview ("Hi Jordan, …"), the counter, all the same after reload. W: copying out of the message editor copied nothing (not confirmed: needs a check in real Safari) |
| AUT-027 | FAIL | C 1440/390; F, W 1440 | Duration, business days, event with a timeout, Tue+Thu 9 AM, month days and conditions all read back. "Until a date and time": **AUT-F02** (C stores 1906; F types it correctly; W's plain text box cannot be changed). AUT-F05 (codes in "Until") |
| AUT-028 | PASS | C 1440/390; F, W 1440 | Two sets and two paths by keys: "Deal value is at least $5,000.00 and contact created more than 30 days ago and last service … Mar 9, 2025, or tags include "vip""; the typed date is 2025-03-09 in all browsers; lanes match. AUT-F14 |
| AUT-029 | PASS | C 1440/390; F, W 1440 | Path names typed; 60/50 says "Total: 110% The paths must add up to 100%."; Add a path shares 34/33/33; Remove; 67/33 saved |
| AUT-030 | PASS | C 1440/390; F, W 1440 | "Goes back to Step 1: Create a task, at most 2 times" in its lane; End the workflow in the other lane |
| AUT-031 | PASS (UI); AI run BLOCKED | C 1440/390 | Panels show "AI this month $0.00 of $20.00"; 500 hours → "Use a whole number of hours from 1 to 168"; the test run says "A test never uses the AI". A real AI step is blocked (engine tick, model on a dead port). AUT-F07 |
| AUT-032 | PASS | C 1440/390; F, W 1440 | "No stage change for 14 days in Service and install · New Lead"; Calculate: "Add 6 months to Last service" |
| AUT-033 | PASS | C 1440/390 | Step ⋮ Move up/Move down/Delete; the order holds after reload; Escape closes the panel and focus returns to the card. AUT-F10 |
| AUT-034 | PASS | C 1440/390 | Runs again, zone, Mon–Fri, typed hours ("Choose an end time after the start time." then "Sends Mon–Fri 8:30 AM–5:30 PM"), From name, a bad reply-to gets "Enter one email address.", Stop when they reply; schedule "On day 15 of every month at 7:45 AM"; all after reload |
| AUT-035 | PASS | C 1440/390 | An empty task: "Fix 1 step before publishing. Step 1: Create a task: Enter a title" on the card and in a banner; fixed → "Published version 1". AUT-F11 |
| AUT-036 | PASS | C 1440/390 | "Turn on …? It will send real messages to customers who match." → On after reload; ⋮ then has no Delete; off again |
| AUT-037 | PASS | C 1440/390 | Duplicate opens "(copy)", Draft; Delete asks "…You can restore it from Deleted for 90 days. Contacts still in it are removed." |
| AUT-038 | PASS | C 1440/390 | Restore version 1 into the draft (asks) brings back the v1 text; "Move 1 running contact to this version" asks, then "Moved 1 running contact to version 2.", checked in the database. AUT-F12 |
| AUT-039 | PASS | C 1440/390 | Typed part of the name, Enter, chose the contact, Run test: "Would wait 15 minutes … Would create the task … Would send this email … Subject: QA3 thanks Hi QA3 Wendy…, we got it. … Nothing was sent or changed."; run log row "Test finished: nothing was sent"; the name not in the URL |
| AUT-040 | PASS (UI); batches BLOCKED | C 1440/390 | When the workflow is off: AUT-F13. When on: saved list chosen, preview, At a set time typed, 2 per batch every 30 minutes, Start → "Adding 5 contacts: 2 at the time set, then 2 every 30 minutes." The job row is stored as typed; batches need the engine tick |
| AUT-050 | PASS | C 1440/390 | Run log views, status filters, More filters (Version, Started from typed, 50 to a page) → `?version=1&from=…&size=50`; why each run started; next step "in 23 hours" |
| AUT-051 | PASS | C 1440/390 | Steps view; Step and Result by keys → Show → "Done: Add a tag" only (step lines made by SQL) |
| AUT-052 | PASS | C 1440/390 | Each of Retry, Skip this step and Remove asks with plain words ("The workflow is off: they wait until it is switched on.") and then acts ("1 run removed."); statuses in the database match |
| AUT-053 | PASS | C 1440/390 | "stepp" finds QA3 automate Stepper; no match says "No runs of this workflow for a contact like that."; nothing typed reaches the URL |
| AUT-054 | PASS | C 1440/390 | Bulk adds table with Next batch; "Cancel the rest of …? 5 contacts waiting for their batch will not be added." → "Cancelled: 5 not added" |
| AUT-060 | PASS (UI); run BLOCKED | C 1440/390 | Only workflows that are on are offered; Start → "… starts for this contact within a minute."; the queued event stays unprocessed (engine tick) |
| AUT-061 | PASS (UI); run end BLOCKED | C 1440/390 | "Marked as replied. Their follow-ups stop within a minute."; the run is still waiting (engine tick) |
| AUT-062 | PASS | C 1440/390 | Staff see "Nothing waiting for approval". The admin types an edit, Approve and send → "Approved: the message for … goes out within a minute."; Reject → "Rejected: nothing will be sent to …". The approved email was later recorded `demo` with the edited words |
| AUT-063 | PASS | C 1440/390 | Four audiences; "4 match. 1 can be emailed. 2 can be called (call list). 1 can't be reached by email or phone." AUT-F08 |
| AUT-064 | FAIL | C 1440/390 | Asks "Start the win-back for 1 customer?" → "Started for 1 customer." → Open the workflow; then "Already running … Another can start when it finishes." The email fails: **AUT-F03**. AUT-F16 |
| JOB-AUT-1 | BLOCKED (engine tick) | none | No periodic tick. It ran only when a hook or Win-back kicked it |
| JOB-AUT-2 | PASS | C 1440 | Settings → Zapier → Make the address and key; a lead posted as Zapier posts it → 200, contact made, source "QA3 Zapier", the card goes from "Waiting for a test lead" to "Receiving leads"; a wrong key → 401 |
| JOB-AUT-3 | BLOCKED (engine tick, vendor) | none | Outbound webhooks need the tick and an outside address |
| JOB-AUT-4 | PASS (click); wait end BLOCKED | C 1440 | `/r/<token>` → 302 to the review page; one `link.clicked` per day (a second click adds none); a bad token → 404 "This link is no longer active." |

## 2. Findings

Shots are under `LEDGER\design\qa-3\shots\automate\`; Firefox and WebKit shots start with `firefox-` or `webkit-`. File:line is from release-1 at `137a094c`. The full run log (every screen's words) is `scripts\automate\qa3-automate-run-log.txt`.

### Broken

**AUT-F01. Broken: Back from the run log to the builder's Versions tab never loads.**
- Items: AUT-022 (C 1440, C 390).
- Page: `/clients/50/workflows/:w?tab=versions`.
- Steps:
  1. Open a workflow.
  2. Click Settings, then Versions, then Run log.
  3. Press the browser's Back button.
- What happened:
  - The address is `…?tab=versions`, but the page stays on the grey skeleton ("Loading the workflow") for 40 s and more.
  - A reload shows Versions at once.
  - Back to the Build tab (no `?tab=`) works in 11 ms, and so does the run log's own Build link.
- Should: show the Versions tab.
- Shots: `aut022-back-from-runs-1440.png`, `aut022-back-from-runs-390.png`.
- Console: clean; no server error.
- Code: the tabs are plain `<a>` links that call `window.history.pushState(null, "", tabHref(...))`, plus `router.refresh()` for Versions (`src/components/workflow-builder.tsx:882-893`). On Back from another route, the App Router meets a history entry it did not make, and `(builder)/loading.tsx` stays up.
- Fix: switch tabs with `router.push(tabHref(key), { scroll: false })` (or `<Link>`).

**AUT-F02. Broken: "Wait until a date and time" turns a typed year into 19xx (2026 becomes 1906).**
- Items: AUT-027 (C 1440, C 390; W).
- Page: the builder, a Wait step.
- Steps:
  1. Add a Wait step. Choose "Until a date and time" with the arrow keys.
  2. Click the month of "Wait until".
  3. Type `12` `24` `2026`, then `10` `30` `A`.
- What happened (the field's value after each key):
  - The month and day land correctly (2026-12-24).
  - Year `2` gives **1902**; `0` gives 1902; `2` gives 1902; `6` gives **1906**.
  - The draft stores `"at": "1906-12-24T16:30:00.000Z"`.
  - The card reads only "Wait until a set date and time".
  - "Published version 1" with no warning.
  - Firefox types 2026 correctly.
  - WebKit (no date-time picker, a plain text box) refuses every key, so the date cannot be changed at all.
- Should: keep the typed year, refuse a past date, and say the date on the card.
- Cause:
  - The field is controlled and re-drawn from the stored instant on every key.
  - `wallClockToIso` (`src/lib/time.ts:28-33`) uses `Date.UTC(year, …)`, which reads years 0 to 99 as 1900 to 1999. The first year digit becomes 1902 and the redraw restarts the year with each next digit.
  - Any partial text in WebKit gives `null` and the old value is drawn back.
- Shots: `aut027-waits-1440.png`, `webkit-probe4-until.png`.
- Console: clean.
- Code: `src/components/step-card.tsx:1764-1774`.
- Fix: hold the typed text in local state; save only a full `YYYY-MM-DDTHH:MM` with a year of 1000 or more, built with `setUTCFullYear`, not `Date.UTC`. Show the date on the card; refuse a past date at publish.

**AUT-F03. Broken: Start win-back reports success while its first email fails for a missing business phone.**
- Items: AUT-064 (C 1440; the state was seen at 390).
- Page: `/clients/50/win-back?audience=no_visit`.
- Steps:
  1. In a client with no business phone or address in Settings → Locations, pick "No visit in 18 months".
  2. Press Start win-back, then Start.
- What happened:
  - "Started for 1 customer." and "Open the workflow".
  - The run's first email step failed at once with `MISSING_VALUE` (`{{business.phone}}`). The template's emails use `{{business.phone}}` and `{{business.address}}`, and the step is set to `on_fail: continue`.
  - The run moved on to "Waiting · Step 2: Wait · in 6 days", so its second email will fail the same way.
  - The run log row just says "Waiting".
  - Only the Workflows list says it afterwards: "Win-back, 2 emails is on, but still needs 3 things: Choose an email sender…; Add the business phone…; Add the business address…".
- Should: before Start, name what is missing (the same list the Workflows banner has) and offer the fix. Do not say "Started" while the email cannot go.
- Shots: `aut063-winback-1440.png`, `aut054-bulk-1440.png` (the run waiting).
- Console: clean.
- Code: `src/components/winback-start.tsx:27-40` (Start has no setup check); `startWinbackAction` A/winback.ts:21; the copied definition's `n_wback001`.
- Fix: refuse Start (or ask) while the win-back template's setup list is not empty.

### Confusing

**AUT-F04. Confusing: three step cards read raw keys.**
- Items: AUT-025 (C 1440, C 390).
- What happened, after choosing by keys:
  - "Move the deal to **diagnostic_booked** in the **sales** pipeline" (the user chose "Service and install · Dispatched / Diagnostic Booked");
  - "Create the deal "QA3 new job" in the **sales** pipeline";
  - "Set **property_type** on the contact to "QA3 value"".
- Should: use the client's own names, as the triggers already do (catalog.ts:643).
- Shot: `aut025-cards-1440.png`.
- Code: `src/lib/automation/catalog.ts:373`, `:387`, `:415`.
- Fix: pass `names` into these `describe`s.

**AUT-F05. Confusing: the "Until something happens" list shows codes and agency-only events.**
- Items: AUT-027.
- What happened:
  - The options include `agency.payment_failed`, `estimate.accepted`, `estimate.declined` and `estimate.expired` as raw text.
  - "They pay the agency" shows in an HVAC client's workflow.
- Code: `EVENT_WORDS` lacks those four (`src/components/step-card.tsx:105-119`); `:1779-1781` lists every `GOAL_EVENTS` entry (`src/lib/automation/definition.ts:19-37`) with no `AGENCY_ONLY` filter.
- Fix: add the words, and filter the agency events as the trigger list does.

**AUT-F06. Confusing: "Create a deal" asks for "Value in cents (optional)".**
- Items: AUT-025.
- What happened: typing `1500` (a person means $1,500) stores `value_cents: 1500`, which is $15.00. The card does not show the value.
- Code: `src/lib/automation/catalog.ts:412`.
- Fix: a dollars field, as the condition builder's "Amount in dollars" has; show the value on the card.

**AUT-F07. Confusing: "Wait for approval" leaves the only draft unticked, and the publish error does not say where to fix it.**
- Items: AUT-031 (C 1440, C 390).
- Steps:
  1. Add Write a reply with AI (draft "reply").
  2. Add Wait for approval.
  3. Add Send an email with `{{draft.reply}}`.
  4. Press Publish.
- What happened:
  - The approval card already says "Waits up to 48 hours for a team member to approve", but its checkbox "The draft "reply"" is unticked by default.
  - Publish answers "Step 5: Send an email: An AI draft must be approved before it is sent."
  - The error does not say that the fix is to tick the draft in Step 2.
- Shot: `aut031-test-run-1440.png`.
- Code: `src/components/step-card.tsx:1357-1364`; `src/lib/automation/publish-check.ts:172`.
- Fix: tick a draft by default when it is the only one written before the approval; make the error say "Tick the draft "reply" in Wait for approval".

**AUT-F08. Confusing: Win-back counts a "Call list" that cannot be opened.**
- Items: AUT-063, AUT-064 (C 1440/390).
- What happened:
  - The page says "2 can be called (call list)" and "The call list holds the others…".
  - Nothing opens or exports the list, and the count tiles are not links.
- Code: `src/app/(app)/clients/[clientId]/win-back/page.tsx:43`, `:95`.
- Fix: link "Call list" to the contacts filtered to that audience, or to a call task list.

**AUT-F09. Confusing: Escape in the rename box keeps what was typed.**
- Items: AUT-020 (C 1440/390).
- Steps: Rename the workflow → type "QA3 automate escaped" → press Escape.
- What happened: the workflow is renamed "QA3 automate escaped". There is no way to cancel a rename.
- Code: `src/components/workflow-builder.tsx:753` (`Escape` calls `finishRename`).
- Fix: Escape puts the old name back; Enter or Done saves.

**AUT-F10. Confusing: "Delete step N" deletes a filled step at once, with no question and no undo.**
- Items: AUT-033 (C 1440/390).
- What happened: a filled Create a task step vanished on one click. The draft auto-saves, so it cannot be undone.
- Code: `src/components/step-card.tsx:1056` (only steps that hold steps ask).
- Fix: ask when the step has content, or offer Undo for a few seconds.

### Ugly

None found. Nothing scrolls sideways at 390 on any Automate page.

### Polish

**AUT-F11.** AUT-035: Publish asks "Publish version 1?" before checking the steps; the errors show only after "Publish only". Check first, then ask. (Publish dialog in `workflow-builder.tsx`; `publishWorkflow` A/workflows.ts:281.)

**AUT-F12.** AUT-038: "Move 1 running contact to this version" sits under the whole list, so "this version" names none. The dialog then says "version 2". Name it on the button: "…to version 2 (live)". (`workflow-builder.tsx:1316-1328`.)

**AUT-F13.** AUT-040: Add contacts on a workflow that is off says "Add the 'Started from a contact' trigger and turn the workflow on first." even though the trigger is there (`bulk-add.tsx:97`). Say only what is missing. The preview also warns about marketing texts and emails that this workflow does not send ("5 have not agreed to marketing texts…").

**AUT-F14.** AUT-028: a date chosen as "is on or before" reads back "last service **is at most** Mar 9, 2025". The sentence builder does not get the custom field's date type (`src/lib/automation/conditions.ts:506-516`).

**AUT-F15.** Vendor names, jargon and codes in words a user reads:
- "Charge the saved card again (Stripe)" (`step-picker.ts:52`);
- "A new Google review for this business" (`trigger-picker.ts:59`);
- "Review received (connect Google first)" (`CONNECTOR_SUFFIX`, `step-card.tsx:120`);
- templates "When a new Google review comes in";
- the Sort with AI checkbox "(ai_ and the label)";
- "Use this: Track the texting registration" makes a workflow named "A2P status on the onboarding deal".

**AUT-F16.** AUT-064: the win-back copy is named "Win-back, 2 emails", the same as the template, so the list and "Start a workflow" show two of them. Name the copy after its audience.

**AUT-F17.** Raw time-zone names: "until Thu 6:12 AM America/Chicago" (test run), "Held: quiet hours … (the client's zone America/Chicago)" (Steps view), "In the client's time zone, America/Chicago." (Wait until). Same as CRM-F15.

## 3. Counts

- **Items run:** 46. PASS 41, FAIL 3 (AUT-022, AUT-027, AUT-064), VENDOR 0, BLOCKED 2 (JOB-AUT-1, JOB-AUT-3), DEFERRED 0.
- **Partly blocked:** the parts that need the engine tick are logged BLOCKED inside these PASS rows: AUT-031, 040, 060, 061 and JOB-AUT-4.
- **Partly deferred:** WebKit drag in AUT-006.
- **Findings:** 17. Broken 3, Confusing 7, Ugly 0, Polish 7.
