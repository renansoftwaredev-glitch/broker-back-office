# Task 95-1 report (lane 1): wait-timeout fix, 95a tokens, 95b list, 95c start page, 95d create with a trigger

**Status: DONE_WITH_CONCERNS**

## Commits (branch feat/automation-engine, not pushed)
- `5316eac` fix(workflows): a wait's "Stop waiting after" edits the timeout in effect
- `61510dc` feat(design): warning, info, surface and flow-line tokens and a chip for status and setup (95a)
- `5b782a6` feat(workflows): create a workflow from the trigger that starts it (95d)
- `a0bcd1b` feat(workflows): the list as rows with status and setup chips, and a start page by goal (95b + 95c)
- `4843b9f` test(workflows): wait for the row menu to open and close in the staff test

(`2a3da05`, a ledger commit by another session, landed between 5b782a6 and a0bcd1b.)

## Files
- **Wait timeout (carry):** `src/components/step-card.tsx`: `waitTimeout(node)` (timeout_minutes, else max_days, EN18), `withWaitTimeout(node, minutes)` (saves timeout_minutes; max_days grows to cover it, capped at 365, never shrinks), `TimeoutField` (one amount plus minutes/hours/days). Used for event waits ("Stop waiting after") and condition waits ("Give up after"). The engine is unchanged.
- **95a:** `src/app/globals.css`: `--warning`, `--warning-soft`, `--info`, `--info-soft`, `--surface-2`, `--flow-line` and `--brand-strong` (brass text on brass-soft), in light and dark, plus `@theme` colours. Also the `.wf-table` rules for the list's stacked mobile layout. `src/components/ui/chip.tsx`: `Chip` and `chipClass` in six tones. `tests/unit/design/contrast.test.ts` has 14 new pairs in each theme.
- **95d:** `src/lib/actions/workflows.ts` `createWorkflow`: optional `trigger_kind` (a zod enum of `listTriggers()` kinds, default `manual`) and optional `name` (defaults to the trigger's sentence). Who it runs for follows the trigger (`fitSubject`). `src/lib/automation/trigger-picker.ts` (new) gives every trigger a title, a `does` sentence, a group by job and search words. It also has `searchTriggerPicks`, `triggerWorkflowName` and `newTriggerParams` (a schedule starts at 09:00 daily).
- **95b:** `src/components/workflow-list.tsx`:
  - The `NewWorkflowForm` card is gone.
  - New `ListFilters`: views with counts, a search that applies as you type (300 ms), and folder and trigger selects that apply on change. It is still a GET form, so Enter works without script.
  - Each row has an icon, the name, "When … · n steps", a status chip with the version, runs, a setup chip (a popover lists the needs) or "Ready", the switch and a ⋮ menu (Run log, Duplicate, folders, Delete).
  - A never-published draft's switch is disabled and described by "Publish to switch it on".
  - The "Need another one?" footer links to the start page.
  - `Switch` gains `word` and `describedBy`.

  Other 95b files:
  - `src/app/(app)/clients/[clientId]/workflows/page.tsx`: header with an intro and **New workflow** (pinned to the bottom under 768 px), view counts, and the footer sentence.
  - `src/lib/automation/load.ts`: `WorkflowRow.starts` and `steps` replace `triggers`. Trigger sentences use the client's pipeline and stage names.
  - `src/lib/automation/gallery.ts`: `whenWords`. The now-unused `filterGallery`, `parseGalleryParams` and `galleryCategories` are removed.
  - `src/lib/automation/list-filter.ts`: "off" now means published and off, so the views add up to All.
  - `src/components/workflow-icons.tsx` (new): trigger and step icon maps, with `TriggerIcon` and `StepIcon` components and `stepToken`.
- **95c:**
  - `src/app/(app)/clients/[clientId]/workflows/new/page.tsx` (new): the start page.
  - `src/components/template-gallery.tsx` (rewritten): goal filter, goal cards and other industries under a disclosure.
  - `src/components/trigger-picker.tsx` (new): "Or build your own".
  - `src/lib/automation/goals.ts` (new): goal, title and "When …" sentence per template key.
  - `loadReadyMade` in `load.ts`.
  - `/workflows/templates` now calls `permanentRedirect` to `/workflows/new`.
  - Builder: `[workflowId]/page.tsx` reads `?added=1`, and `workflow-builder.tsx` shows "Added as a draft. Read it, test it, then publish." (an info box, not a live region, so the save status stays the only `role=status`).
- **Tests:**
  - Unit: `step-card.test.ts`, `contrast.test.ts`, `trigger-picker.test.ts` (new), `goals.test.ts` (new), `actions/workflows.test.ts`, `gallery.test.ts`, `list-filter.test.ts`, `load.test.ts`.
  - e2e: `workflows.spec.ts` gets a `newWorkflow` helper, list selectors moved to the new cells and menus, and the gallery block rewritten as start-page tests: acceptance 1, 2 (the creation part), 10 and 11. `agency-os.spec.ts` cells are updated.

## Test counts (exact)
- `npm run test:db`: PASS, 100 files, 4956 tests.
- Unit (`vitest run`): 197 files, 4839 passed.
- `npm run test:int`: 52 files, 508 passed.
- typecheck, lint and build: clean. `gen:types`: no diff.
- e2e `workflows.spec.ts`, whole spec: 40/40 passed. The first full run failed 1 test ("staff cannot see the switch", menu not yet closed) with 34 not run. The fix is in `4843b9f`; the rerun passed 40/40.
- e2e `agency-os` + `hq` + `connections` + `signing-fields` + `design` together: 68 passed, 1 failed and 1 did not run, both in signing-fields ("Signers" region not found on the documents page, after the workflow switch step had passed). `signing-fields.spec.ts` alone: 3/3 passed.
- impeccable detector over the changed UI files: `[]`.
- `npm run demo:reset`: done after the last e2e.

**Tests seen failing first:**
- wait timeout: `waitTimeout is not a function`
- contrast: 20 new pairs failed before the tokens existed
- createWorkflow: "Invalid input: expected string, received undefined" for name
- list-filter Off and `whenWords`: 2 failed

`trigger-picker.test.ts` and `goals.test.ts` were written after the code and passed on their first run.

## Screenshots (`LEDGER\design\built\95-1\`)
Before:
- `before-list-desktop.png`
- `before-list-mobile.png`
- `before-start-desktop.png` (old `/workflows/templates`)
- `before-start-mobile.png`

After:
- `after-list-desktop.png`
- `after-list-mobile.png`
- `after-start-desktop.png`
- `after-start-mobile.png`

All were taken at 1440 and 390 wide, full page, on Northside Heating & Air (Demo), signed in as a temporary admin that was then removed. The sidebar, top bar, breadcrumb and usage banner in the shots are Task 96's. In the mobile full-page shots the pinned New workflow button shows mid-page: it is fixed to the viewport.

## Deviations from the mockups, with reasons
1. **Goal words live in `goals.ts`, keyed by template key, not in the pack JSON.** The brief allowed either. Changing packs would need a version bump (EN64), and lane 2 already bumps the same packs to v5 / ai-agency v8, so two different v5s would collide at the merge. No `seed:packs` is needed.
2. **Runs column** reads "n active · n waiting · n failed" and "Last run …" instead of "3 runs this month". No monthly count exists, and a schema change is out of scope. Relative times are 95l.
3. **Ready-made card chip** reads "n to set up" (the same as the list) instead of naming one need ("Needs texting set up"). The full list is in Preview.
4. **Row menu** has no "Add contacts". Bulk add stays in the builder until 95e moves it to the builder's ⋮. Duplicate moved from an icon button into the menu.
5. **The attention line uses only `problems.ts` lines** (as the plan says), styled as the mock's warning box. The mock's "texts are going out as emails" example is a needs-while-on case; it is counted under the Needs attention view but gets no banner line, because adding one would be new logic and would change HQ-linked text that `hq.spec` asserts.
6. **Empty list:** an EmptyState titled "Nothing runs on its own yet. Pick what should." pointing to New workflow, not the inline start page. That is 95m.
7. **Status cell** adds "Version n", "Not published" or "Changes not published" under the chip, so nothing the old Version column said is lost.
8. **Other packs' templates** are under "From other industries (n)". This keeps EN81 (every member can add any template) while the main grid shows the client's industry.
9. **Trigger groups** add Documents and "Reviews and connected apps", so every catalog trigger has a home. The mock's "From a form, an ad, a webhook or a GHL sync" was reworded with no GoHighLevel naming.
10. **Build your own** opens the builder with the chosen trigger. The step picker opening after the trigger is 95i, so acceptance 2 is covered for the creation part only.
11. **Draft switch:** disabled with a description instead of the old refusal dialog. The e2e test changed accordingly.
12. **`.chip` variants** are implemented as the `Chip` component (`chipClass`) instead of global CSS classes, so they live in one place.
13. **Start page back link** reads "← Workflows". The builder still says "All workflows"; that is 95e.

## Concerns
- **Table roles on mobile:** the list keeps `<table>` roles while its rows become CSS grid under 768 px. Chromium keeps the roles (the e2e row, rowheader and cell locators pass at 375 and 390). Older Safari versions are known to drop table semantics when `display` changes; not tested.
- **Extra load:** every list page load now also runs `loadReadyMade`, which reads the packs and parses every template, to count what is not added. If the list gets slow, cache it or drop the count.
- **Goal sentences are hand-written** to match the templates' steps. If a template changes, its sentence must change too: the unit test checks presence and form, not meaning. After lane 2's merge (Task 93: missed-call sends a text first), update `missed_call_text_back`'s sentence to mention the text.
- **List behaviour change:** `status=off` no longer includes never-published drafts (they are under Drafts). Old bookmarks of `?status=off` show fewer rows.
- **Wait timeout:** editing the timeout can raise `max_days` (the hard limit) but never lowers it.
- **Flaky e2e:** signing-fields.spec failed once in a combined run and passed alone 3/3. Unrelated to these files as far as I can tell.
- **Lint warnings:** none. `next build` and `next dev` did not leave any tracked file changed.
