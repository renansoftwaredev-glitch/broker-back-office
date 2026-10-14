# Task 96 report: Find your way (navigation, Home, palette, page headers, Settings home)

**Status: DONE_WITH_CONCERNS** (all of 96a–96g built; concerns below)

Lane 2, `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch `feat/lane2b`, on top of fdbc24f. Nothing pushed.

## Commits (in order)

| Hash | Subject |
|---|---|
| b4b58ef | feat(design): warning, info, surface and flow-line tokens and a chip for status and setup. **Cherry-pick of feat's 61510dc (Task 95a), unchanged.** lane2b lacked these tokens. Skip it (it will be empty) when bringing lane 2 onto feat. |
| 16c4f9e | feat(db): palette_search, contacts and deals for the find-anything palette, by POST under row-level security |
| b3a15dc | feat(shell): the menu by job, Find anything (Ctrl K) and My tasks in the top bar |
| e00f38e | feat(shell): one page header with a back link, a sentence of purpose and the primary action |
| ede068d | feat(shell): Home with Getting started, Today and where things are; HQ gets the agency ready |
| 2d21c61 | feat(settings): a Settings home grouped by job, its own menu, and credentials that open on demand |
| 4627f29 | test(e2e): find your way (Task 96 acceptance 1-7), and the specs follow the new menu words, Home and Settings |

Migration: `supabase/migrations/20261014135500_palette_search.sql` (made with `npx supabase migration new`). It is a new function: no overload, grants restated, and it touches none of send_gate, call_record or health_check. If lane 1 adds migrations later, re-stamp it after them.

## What was built, file by file

- **96a / 96g: menu by job and words.** `src/lib/nav.ts` (new) is the pure model: `clientMenu`, `clientFooter`, `agencyMenu`, `currentOf`, `menuHome`, `SETTINGS_GROUPS` and `settingsFor`, plus `REPLACED_WORDS`.
  - Inside a client the menu is: Home; then Funding (funding pack only); then Customers (Contacts, Deals, Reviews); Automate (Workflows with its needs-attention count, Approvals); Get paid (Payments, Documents). Settings and Agency HQ are pinned at the bottom.
  - At agency level the menu is: HQ, Clients and My tasks; Run the agency (Plans and prices and Team for owners and admins, then Industry packs); Records and compliance (owners and admins; Incidents for owners only).
  - `src/components/app-sidebar.tsx` renders the groups. Plan gating is unchanged (`clientNav`).
  - **The sidebar column now fills long pages.** This was the controller's extra item. The ink `aside` stretches to the page's full height, and the menu inside it is sticky at the viewport's height. It is checked at 1440 px in `after-long-page-workflows-start-desktop.png`.
  - The Workflows count is the list's own "Needs attention" count (`needsAttention`). It is read with a fetch to POST `/api/shell`, not with a server action, because Next sends server actions one at a time and a background read must not hold up a save. The first e2e run showed exactly that problem (workflows.spec:279).
- **96b: top bar** (`src/components/top-bar.tsx`). It has the Find anything box (with a Ctrl K / ⌘K hint) and a mobile search icon. It has a My tasks link with the open-task count, which `(app)/layout.tsx` reads as a head count. Below 768 px it shows the current client's name.
- **96c: palette** (`src/components/command-palette.tsx`, `src/lib/palette.ts`, `src/lib/shell-reads.ts`, `src/lib/shell-client.ts`, `src/app/api/shell/route.ts`).
  - It is a modal `<dialog>` holding a combobox and a listbox with `aria-activedescendant` and named groups. Esc returns focus to where it was (or to the visible trigger). It is full screen at 390 px.
  - It opens with Ctrl/⌘ K anywhere, with "/" when the focus is not in a field, and from `OpenPaletteButton` on Home.
  - Pages and settings come from the menu model, filtered by role, pack and plan. The things to do are always listed (New workflow goes to `/workflows/templates`, which Task 95 redirects to `/workflows/new`). Workflows and clients are matched in the browser.
  - Contacts and deals come from `palette_search` through POST `/api/shell`. That route accepts the same origin only, takes a JSON body of at most 2 KB validated with zod, answers with no-store, and logs error codes only. A leading "/" searches every client.
- **96d: Home and HQ.** `src/lib/home/checklist.ts` (pure, unit-tested) and `src/lib/home/load.ts`.
  - The five steps come from data the app already has: the location's phone and address, the contact count, `clientFacts().status.sms` and `.email`, and whether any workflow is on.
  - "Hide for now" is a cookie per client holding the user id (`hideGettingStarted`, a server action in `src/lib/actions/shell.ts`).
  - `src/components/getting-started.tsx` and `src/components/home-panels.tsx` (Today, Where things are) are new. `clients/[clientId]/page.tsx` is now Home. HQ shows "Get the agency ready" to owners and admins.
- **96e: headers.** `src/components/page-header.tsx` is exported for Task 95-3. Its props are: title, intro, meta, a back link `{href, label}` (accessible name "Back to X") and actions.
  - It is applied to Contacts, Deals, Payments (plus a "Payment settings" link for owners and admins), Documents, Reviews, Approvals, Settings, HQ, Clients and My tasks.
  - Back links ("← Contacts" and so on) are on the contact, new contact, document, template, lender, deal and proposal pages. The client breadcrumb is removed.
  - The usage notice shows on every client page at 90% or more (or when used up), and from 80% on Home and Plan (`UsageNotice band`).
- **96f: Settings home.** `settings/page.tsx` (it was a redirect) is now the grouped home. `settings/layout.tsx` and `src/components/client-sections.tsx` (`SettingsNav`) give a left menu from 1024 px and "All settings" below that.
  - `connections-panel.tsx` puts each provider on one row with a status chip. Twilio, Resend and Authorize.net keep their credential forms behind "Connect X" ("Manage X" once connected), using a native `<details>`.

## Tests seen failing first

- `tests/unit/palette.test.ts`, `tests/unit/home/checklist.test.ts`: "Cannot find package" before the module existed.
- `supabase/tests/palette_search.test.sql`: "planned 16, ran 1" before the migration was applied.
- `navigation.spec.ts` first runs:
  - the "Do something" group had no accessible name, because the ids had spaces in them;
  - "Today" matched "Due today" as a region name.

  Both were fixed in the code and the spec.
- `tests/unit/nav.test.ts`, `app-layout.test.ts` (tasks count), the `entitlements.test.ts` band test and `api/shell-route.test.ts` were written alongside or just after the code. They were not seen failing first.

## Exact counts (lane-2 stack)

- `npm run test:db`: **5001 tests / 102 files, PASS.**
- Unit (`vitest run`): **4939 / 199 files, all passed.**
  - One earlier run timed out on `tests/unit/proposals/what-if.test.ts`. That test is CPU-bound: it takes 8.8 s alone and timed out at 30 s while the machine was loaded. It passes alone (19/19) and passed in the last full run.
- `npm run test:int`: **515 / 515** (52 files).
- Typecheck: clean. Lint: clean. `npm run build`: OK.
- `npm run gen:types`: no diff after commit 16c4f9e. That commit adds `palette_search` to the types.
- E2E:
  - **Full suite, run 2: 307 passed, 3 failed, 23 did not run** (24.2 min).
    - `design.spec:349`: Home links were outside the test's route-word allow-list.
    - `payments.spec:268`: a sibling-`p` locator no longer matched the status chip.
    - `workflows.spec:1098`: a timing failure (see the reruns below).

    The first two were fixed in the specs.
  - Reruns after the fixes:
    - design + workflows + payments together: 67 passed, 2 failed (a substring list-name match, then fixed with `exact`; and the workflows folder test);
    - **design.spec: 40/40 passed;**
    - **workflows.spec, whole file: passed** (`.last-run.json` status "passed");
    - **navigation.spec (new): 8/8 passed.**
  - **Not done: one full-suite run after the last spec fixes.** Every failing file was rerun green on its own.
  - Full run 1 had 9 failures, all fixed before run 2. They were label changes; a test of the old Settings tab row; Funding HQ's position; and a sidebar server action holding up workflows.spec:279's save. That last one was fixed by moving the reads to POST `/api/shell`.
- Contrast: no new colour pairs. The chip and brass-strong pairs come from the cherry-picked 95a commit and are in `contrast.test.ts`.
- `npm run demo:reset`: done at the end.

## Screenshots (`LEDGER\design\built\96\`)

Before and after, at 1440 desktop and 390 mobile:

- `home-client-sidebar` (Home with the client menu);
- `agency-sidebar-hq` (agency menu and HQ);
- `palette` ("before" is the old top bar, which had no palette);
- `settings-home` (before, it redirected to Locations);
- `contacts-header`;
- `mobile-menu` (the sheet, mobile only).

After only:

- `settings-connections`;
- `long-page-workflows-start`, the controller's sidebar-height check at 1440: the ink reaches the bottom of a 2,978 px page.

## Differences from the mockups, and why

1. **The money tiles stay as today's Key numbers card** (5–6 cells), not the mock's three separate cards. The existing cells carry tested semantics and links. Today, with the checklist hidden or done, moves beside Due today. "New leads this week" and "Your tasks due" therefore appear in both Today and Key numbers.
2. **The greeting has no first name.** The app keeps only an email for a user, so the title is "Good morning". The checklist title uses the client's full name ("Get Northside Heating & Air (Demo) ready…").
3. **Funding group position.** It comes right after Home for funding clients, keeping Funding Task 29's ruling (spec §9.3: Funding HQ first). The direction's tree listed it after Get paid.
4. **Approvals is kept, under Automate** (with its count). The direction's tree does not list it, but the page exists and approvals.spec relies on it.
5. **Actions in the palette:** New workflow, Add a contact, Import contacts and Set up texting (plus New client at agency level). There is no "New invoice": invoices start from a contact or a deal, and there is no standalone route.
6. **"4 of 6 clients set up" on HQ is not built.** It needs each client's checklist facts across the agency, which would mean a new database function. HQ shows the agency's own four-step checklist only.
7. **Settings group words.** "Payment providers" (the Payments tab), "GoHighLevel" (the GHL tab) and "State registrations" (Registrations). Specs were updated to match.
8. **The Getting started sentences are our own words.** The mock's "Name, phone, address and hours" became "Your phone number and address" (hours are not stored on a location). The mock's "Speed to lead texts every new lead within a minute" became a generic sentence; the button still opens the client's Speed to lead when it has one, otherwise the ready-made list.
9. **Deals intro:** "Drag a deal or use its card to move it." The board moves a deal with a stage select on the card, not a menu.

## Concerns for the controller and later tasks

- **Cherry-pick note.** b4b58ef duplicates feat's 61510dc. Skip it, or let it go empty.
- **Task 95-3.** Apply `PageHeader` to the workflows pages, and point the palette's "New workflow" and the checklist's "Choose a workflow" at `/workflows/new` (both use `/workflows/templates` today, which 95 redirects). The checklist's "Workflows needing attention" link uses `?status=attention`; keep that filter on the new list.
- **e2e files lane 1 also changes.** `design.spec.ts` (new route words) and `agency-os.spec.ts` (not changed here). I did not edit `workflows.spec.ts`. Expect small merge conflicts in `tests/e2e/design.spec.ts` if lane 1 touched it.
- **Credentials behind Connect.** Other specs that type Twilio, Resend or Authorize.net credentials must open "Connect X" first; the five here were updated. The status line is now a chip (`[data-slot="chip"]`).
- **List-name collisions.** `getByRole("list", { name: "Connections" })` also matches the Settings menu group "Messages and connections". Counting specs need `exact: true` (connections.spec was updated).
- **The palette loads a client's workflows once per open.** Large accounts would want a cap (`ponytail:` not added; the list is names only).
- **Crowded mobile top bar.** At 390 px the client name truncates to a few letters next to Demo data, My tasks, the bell and the account button.
- **workflows.spec:1098** (a new folder from the row menu) timed out once in a full run, then passed in the full-file rerun. Watch it.
- **Not run:** a single full e2e pass after the final spec-only fixes (see Exact counts).

## Fix round 1 (review I1, M2–M10)

**Status: DONE.** Ruling EN204, on `feat/lane2b`, not pushed.

### Commits
- acbf94f1 feat(db): palette_search lists the best match first. This is M6. The migration is `20261014160620_palette_search_best_first.sql`: create or replace from the newest body, same signature, grants restated, no overload.
- bd8906a7 fix(words): "GoHighLevel" on screen, never "GHL". This is M4.
- f0541db0 fix(shell): the phone bar names the client in full; one count-only read for Workflows; the checklist can come back. This covers I1, M2, M3, M5, M7, M8, M9 and M10.

### Fixes
- **I1: the phone top bar.**
  - Below 768 px the bar holds the menu button, the client's whole name, Find anything and Demo data. The name wraps to a second line and is never cut.
  - My tasks (with its count), the alerts bell and the account menu move into the menu sheet's footer.
  - The bell's and the account's popups open inside the sheet. `PopoverContent` gained a `container` prop, and so did `NotificationBell` and `UserMenu`.
  - Each of these is mounted once, either in the bar or in the sheet, using `useWide` (`useSyncExternalStore` on `(min-width: 768px)`). So there is one alerts poll and one live region.
  - The desktop bar is unchanged.
  - Screenshots at 390: `after-home-client-sidebar-mobile.png` and `after-mobile-menu-mobile.png`.
- **M2 and M9: count-only reads.**
  - The Workflows count and Home's "Workflows needing attention" now come from one `workflow_problems` read. It goes through `attentionCount` in `src/lib/nav.ts`, which is unit-tested and counts each workflow with a problem once and each stopped connection once.
  - The full `loadWorkflows` is no longer used by the shell.
  - Home's Today line now links to the workflows list, whose banner names each problem.
  - Home reads the workflows once and `clientFacts` once.
- **M3:** the palette clears `workflowsAsked` when it closes, so each open reads the client's workflows again.
- **M4: "GHL" becomes "GoHighLevel" in every on-screen string.** That covers:
  - the settings note, the GoHighLevel page title and the Sync page;
  - the connection form, and the export and import notes and titles;
  - sync record and job errors (`src/lib/sync/*`, plus the `src/lib/ghl` error messages that reach them);
  - the `actions/ghl.ts` messages, the audit log label, and the texting card's "Settings → GoHighLevel".

  Codes and identifiers (`GHL_*`) and most comments keep GHL. Unit, integration and e2e expectations were updated to match.
- **M5:** `SidebarClient.admin` is filled by the `(app)` layout: owner or admin of *this* client's agency, via `canManageBilling(roles, agency_id)`. The palette uses it for the owner-and-admin settings. There is a unit test.
- **M6: best match first.** An exact name or email comes first, then a name that starts with the text, then one that only holds it; ties go by name, then newest. The answer comes back in that order, contacts then deals.
  - The new pgTAP cases (3) were seen failing before the migration.
  - An earlier, weaker version of those cases passed by chance on the scan order, so they were tightened until they failed.
- **M7:** "Deals waiting on you" links to `/pipelines?mine=1`. That is a new list of the viewer's own open deals in every pipeline (the same set it counts), with "Show every deal". The design spec's query-key allow-list gained `mine`. Screenshots: `after-deals-mine-*.png`.
- **M8:** while Getting started is hidden and not yet done, Home shows "Show the checklist", which brings it back (`showGettingStarted` deletes the cookie). The e2e checks it in the same browser that hid it.
- **M10:** on a phone the palette's close control reads "Close" and is a 44 px target. From 768 px it shows the Esc key. Its accessible name, "Close (Esc)", contains both. The e2e checks this.

### Tests
- `npm run test:db`: **5004 / 102 files, PASS** (palette_search now has 19).
- Unit: **4941 / 199, all passed.**
- `npm run test:int`: **515 / 515.** Before the fix, 4 worker tests expected the old "GHL rejected the token" wording.
- Typecheck: clean. Lint: clean. Build: OK. gen:types: no diff.
- E2E: navigation, design, settings, workflows, alerts, crm-flow, ghl-texting, sync-settings, team and pipelines-tasks, run together: **127 / 127 passed** (10.3 min).
- `navigation.spec.ts` gained a 390 px test for the bar and the sheet (with axe), plus the M7, M8 and M10 checks.
- `alerts.spec.ts` now finds the bell in the sheet at 375 px and opens its list there.
- Two navigation tests got longer timeouts (three sign-ins; sixteen settings pages).
- The Ctrl K step now retries until the page's scripts are listening; it failed once on a cold start.
- `npm run demo:reset`: done.

### Screenshots refreshed (`LEDGER\design\built\96\`)
`after-home-client-sidebar-{desktop,mobile}`, `after-mobile-menu-mobile`, `after-palette-{desktop,mobile}`, `after-settings-connections-{desktop,mobile}` (GoHighLevel wording) and `after-deals-mine-{desktop,mobile}` (new).

### Concerns
- **Carried:**
  - M1 (Connections as one row per provider) to Settings polish;
  - M11 and the workflows page header and links to 95-3;
  - M12 (HQ's clients-set-up count) to Task 92.
- **The count's meaning changed.** It now follows Agency HQ's "Workflow failing" sources (failed or loop-paused runs, refused starts, a stopped schedule, stuck runs, set-aside events, a stopped connection). Before, it was the list's "Needs attention" view. That view also counts a switched-on workflow with missing setup, which this count does not. The Today line therefore links to the list, not to `?status=attention`.
- **Re-stamp both palette_search migrations** after any later migration lane 1 adds first.

## Fix round 1b (EN205 count)

**Status: DONE.** Commit **f646a5c4** "fix(shell): the Workflows count is the list's Needs attention rule, counted without the list", on `feat/lane2b`, not pushed.

**What changed**
- **One shared rule.** `src/lib/automation/attention.ts` (new) adds `countNeedsAttention(clientId, { supabase?, facts? })`. It builds each workflow's attention fields the way `loadWorkflows` builds a row:
  - failed runs come from `workflow_run_counts`;
  - needs come from needs.ts's `workflowNeeds` and `placeholderGaps`, on the live version's definition, or on the draft when the workflow was never published;
  - each workflow then goes through list-filter's own `needsAttention`.

  The rule is called, not copied, so the count and the tab cannot drift. There is no SQL change.
- **Why it is cheaper than the list.**
  - It reads no names, folders or trash, and no draft of a published workflow.
  - It reads versions, drafts and the sending facts (`clientFacts`) only when a workflow that is on, with no failed runs, needs them. The rule only looks at needs for a workflow that is on.
  - Home passes the `clientFacts` it has already read, so Home still reads them once (M9).
- **Where it is used.** POST `/api/shell` "attention" (the sidebar count) and Home's Today line both use it.
  - Home's "Workflows needing attention" links to `/workflows?status=attention` again.
  - fix round 1's `attentionCount` (the `workflow_problems` count) is removed from `src/lib/nav.ts` and `tests/unit/nav.test.ts`.
- **Test.** `tests/unit/automation/attention.test.ts` (3 tests) uses the same fake rows for both functions and checks:
  - for a client with one failing workflow (off, 2 failed runs) and one missing setup (on, live version sends email with no sender), next to an on-and-ready one and an off draft that needs email: `countNeedsAttention` equals the rows of `filterWorkflows(loadWorkflows(), { status: "attention" })`, which are ["Failing", "Missing setup"];
  - with nothing on and nothing failing, both are 0 and no sending facts are read;
  - a switched-on draft that was never published is judged by its draft, as the list does.

  These tests were written with the implementation; I did not see them fail first.

**Runs**
- Unit: **4943 / 200 files, all passed.**
- Integration: **515 / 515.** No integration file covers the touched modules; the whole suite was run.
- Typecheck: clean. Lint: clean.
- E2E navigation + workflows: **48 / 48 passed.**
- `npm run demo:reset`: done.

**Concern**
- `loadWorkflows` falls back to a workflow's draft when its `current_version_id` points at a version it cannot read. `countNeedsAttention` treats that case as "no needs". RLS reads workflows and versions under the same client check, so this should not happen.
