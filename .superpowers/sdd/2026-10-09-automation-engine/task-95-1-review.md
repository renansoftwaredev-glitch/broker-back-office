# Task 95-1 review (base a6efe33, head 4843b9f)

1. **Spec Compliance:** ✅
   ⚠️ Not verified:
   - Safari/VoiceOver keeping table roles on the stacked mobile list. Only Chromium is covered, by the e2e row, rowheader and cell locators.
   - Dark-mode screenshots. Contrast for dark is proven only by `contrast.test.ts`.
   - The page with an open "From other industries" disclosure at 1440 (the sticky "Build your own" with a taller left column).
   - Suite counts are the implementer's. I re-ran only `contrast.test.ts` + `step-card.test.ts`: 115/115 pass.

2. **Strengths.**
   - **Wait-timeout carry is fixed at the root.**
     - `waitTimeout` reads `timeout_minutes`, else `max_days` (EN18), which matches `step.ts:413/584` and `test-run.ts:339`.
     - `withWaitTimeout` saves `timeout_minutes` and grows `max_days` to keep the schema refine (`definition.ts:193`) true.
     - One `TimeoutField` serves both event waits and condition waits.
     - No engine file is in the diff. Neither is any migration or RLS change.
   - **createWorkflow:**
     - `trigger_kind` is a zod enum of `listTriggers()`, with `manual` as the default, so old callers still work. `fitSubject` applies.
     - A schedule gets `daily_at: "09:00"`, the same as the builder (`workflow-builder.tsx:383`).
     - A kind not in the catalog is refused before any write (unit test).
     - Draft params are `z.unknown()`, so a new workflow with empty params always opens in the builder.
   - **Tokens:** match direction §4. `--brand-strong` is added for brass text on brass-soft. Every chip tone is a tested pair in both themes: neutral = muted-foreground on secondary.
   - **List** keeps every Task 13/78 behaviour:
     - folders, Deleted, confirm-to-switch-on, focus rules, address-only filters, and GET form fallback without script
     - roles: staff get no switch column, owners and admins get the switch
     - A draft that was never published gets a disabled switch, described by "Publish to switch it on".
   - **"Off" view change is right.** All = On + Off + Drafts now adds up, which is the point of counted tabs. Nothing in `src` links to `?status=off`, so only old bookmarks change, and the Drafts tab sits beside it.
   - **Start page:**
     - goal chips are `aria-pressed` buttons
     - cards: a step strip, a chip, a result title, and a bold "When …"
     - Preview is a disclosure, and "Use this" lands Off with "Added as a draft."
     - Build your own asks "When ___ …" first and has search over synonyms.
     - `/workflows/templates` returns a 308 to `/workflows/new` and drops its query (the e2e checks that `contact=31` is not echoed).
   - **Copy:** plain words, no GoHighLevel naming ("GHL sync" removed from the mock wording), "Trifecta" only.

3. **Issues**

   **Critical:** none.

   **Important:** none.

   **Minor:**
   - **M1 (fix now)** `src/lib/automation/goals.ts` `missed_call_text_back.rest`: "tell your team at once and create a call-back task."
     - Since Task 93 was cherry-picked onto feat (634dd53), the template also texts the caller (`packs/shared/workflows.json`: notice, task, `send_sms`, wait).
     - The card now leaves out the one step that messages a customer, which the owner should know before "Use this".
     - Fix: ", tell your team at once, create a call-back task, then text the caller back."
     - The implementer flagged this.
   - **M2 (fix now)** `src/components/template-gallery.tsx` `StateChip`: "In use" shows for any template the client has, including Off and never-published ones.
     - In the screenshot all nine HVAC cards say "In use" while eight of those workflows are Off. That is not literally true.
     - Fix: say "Added". If the state should carry it, use "Added · On" / "Added · Off".
   - **M3 (carry → 95-2 or a perf pass)** The per-load pack parsing cost on the list (`workflows/page.tsx` → `loadReadyMade`):
     - Every list load now runs 7 more queries (pipelines, stages and `clientFacts` repeat what `loadWorkflows` already read).
     - It selects every version of every pack with full definitions; the query has no latest-version filter. That is 13 rows / 332 kB of JSON text locally, and it grows with each pack bump on staging.
     - It builds needs and step sentences for every template only to print one count. If the decorative count fails, the whole list page throws.
     - Fix: give the list a count-only path (template keys of the client's pack minus keyed workflows), pick the latest version in SQL, and fall back to the countless sentence on error.
     - Acceptable for now; size S.
   - **M4 (carry → 95i, which shares TriggerPicker)** `src/components/trigger-picker.tsx` / `trigger-picker.ts`:
     - The list shows all 31 catalog triggers. The mock curated about 13 with merged rows ("A tag is added or removed", "booked or moved") and group icons. It now runs to about 2000 px, past the gallery.
     - Agency-only triggers ("A client's payment to you fails", "Texting registration changes") are offered to an HVAC business.
     - Fix in 95i: hide agency-only kinds outside the agency client, and collapse groups or merge pairs.
     - The builder's select has listed all of them since before this task, so this is not a regression.
   - **M5 (carry → 95m)** The attention line is only built from `problems.ts` (deviation 5).
     - The mock's main case (on, but needs something: "texts going out as emails") gets no line. In the built screenshot, Speed to lead is On with "3 to set up" and Needs attention shows 1, but no sentence names it.
     - Fix: add a needs-while-on line from the row's existing `needs`. That is display only, so it keeps HQ's text untouched.
   - **M6 (fix with 95-2 or carry)** `globals.css` `.wf-table` mobile grid: the table roles rely on the browser.
     - Fix: add explicit `role="table"/"row"/"rowheader"/"cell"` to the elements (a known remedy for display-changed tables in WebKit). That closes the Safari concern at no cost.
   - **M7** `trigger-picker.tsx`: every pick button becomes `disabled` while one is being created, so focus drops to `<body>`. On a refusal, the user hears the status but has lost their place. Fix: `aria-disabled` plus a guard, the way `GoalCard` uses `focusableWhenDisabled`.
   - **M8** `step-card.tsx` `withWaitTimeout`: it caps `max_days` at 365 but not the minutes.
     - `withWaitTimeout(speed, 999_999)` (the unit test's own case) returns an invalid wait: the timeout exceeds `max_days`, so `parseDefinition` refuses it.
     - The UI caps the minutes first, so nothing can reach this today.
     - Fix: `Math.min(minutes, LIMITS.waitMaxDays * 1_440)` inside the helper. Change the test to expect the capped minutes.
   - **M9** `load.ts` `starts`: it uses `spec.describe(params, { pipeline })` in place of `triggerSummary(t, facts.endpoints)`, so a webhook trigger's list line no longer names its endpoint. Pass the endpoint names, or accept the generic line.
   - **M10** The pinned mobile "New workflow" bar (64 px) can partly cover a focused row mid-list. That passes 2.4.11 (never fully hidden). `scroll-padding-bottom: 5rem` on mobile would remove it.

   **Deviations judged:**
   - Accepted: 1 (goal words in `goals.ts`; this avoids a v5 pack clash with lane 2), 2 (the runs wording: no monthly count exists), 3, 4, 6 (95m), 7 (it keeps the old Version column's facts), 8 (EN81), 9, 10 (95i), 11, 12 and 13.
   - Not accepted as worded: 5 is carried as M5. "In use" (M2) is not a listed deviation but needs the wording fix.

   **Visual fidelity:**
   - **List desktop: close.**
     - These match: the header, intro and New workflow; counted tabs; search and trigger select; the 68 px rows with an icon tile, name and "When … · n steps"; the status dot chips; the setup chips with Ready; switch and ⋮; the dashed "Need another one?" footer.
     - Differences: the attention line is missing (M5); "Version 1" sits under every status chip, which makes rows busier than the mock; absolute last-run dates are long (relative times are 95l); the trigger filter is a native select, not the mock's button. None of these is far off.
   - **List mobile: close.**
     - The stacked rows match the mock: name and sentence, then switch and ⋮, then status and setup. There is no sideways scroll, and New workflow is pinned to the bottom.
     - The extra "Version 1" line makes each row about 20 px taller.
     - The mobile trigger select is shown; the mock hides it.
   - **Start desktop: close for the ready-made side, partly for Build your own.**
     - The ready-made side matches the mock card for card:
       - back link, title, intro, and "Ready-made for …" with goal chips
       - two-column cards: a brass trigger tile and step strip with "+n", a chip, a Petrona result title, a bold "When …", a meta line with name and steps, and Preview / Use this or Open it
     - Build your own matches in shape: sticky card, "When ___ …", and search. It is partly off in content: 31 uncurated rows, group headings without icons, and no selected or hover state like the mock's highlighted first row (M4).
     - All cards show "In use" (M2), so the "Ready to use" / "n to set up" variety the mock shows is only visible on a client without the pack.
   - **Start mobile: close.** The order (cards, then Build your own), the scrolling goal chips and the full-width cards all match. The trigger list is very long (M4).

4. **Assessment**
   **Task quality:** Approved
   **Reasoning:**
   - Everything the brief requires for 95-1 is in place:
     - the wait-timeout fix edits the timeout in effect, with the engine untouched
     - trigger_kind is checked against the catalog, with a manual default
     - the tokens pass contrast in both themes
     - the list and start page match the mockups closely, with accessible roles, and old routes redirect
   - Fix M1 (missed-call sentence) and M2 ("In use" → "Added") before 95-2 builds on these files.
   - Carry M3 (pack cost), M4 (95i), M5 (95m) and M6–M10.
