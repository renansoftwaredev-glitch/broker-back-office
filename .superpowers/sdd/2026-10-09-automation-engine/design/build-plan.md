# Build plan: Task 95 (workflows) and Task 96 (navigation and getting started)

These tasks follow `direction.md`, the mockups in this folder and the problems ranked in `critique.md`.

- **Branch base:** `feat/automation-engine`. Between `release/r1` and the engine branch, the builder, list, gallery, run log, top bar and catalog files are identical today. Only `app-sidebar.tsx` differs (+16/−5), so Task 96 starts from the engine branch's version.
- **Scope:** a front-end redesign. No engine, schema or RLS change, except the two small server-action changes named below.
- **Size key:** S is under half a day, M is 1–2 days, L is 3–4 days, for one implementer with review.

## What stays (non-negotiable)

- **Engine behaviour stays as it is:**
  - the definition shape (`definition.ts`) and `parseDefinition`;
  - auto-save (`useAutoSave`, the base `updated_at` stamp, enqueue order);
  - the publish checks (`publish-check.ts`, `workflow_publish`) and their field errors keyed by node or trigger id;
  - versions, restore and moving runs;
  - roles (staff edit drafts and test; owners and admins publish, switch, delete and restore);
  - the capability matrix and the "needs" words;
  - a test run sends nothing;
  - the counts per step and per split path;
  - folders, trash and bulk add;
  - plan gating (`clientNav`).
- **Every existing accessibility behaviour stays:**
  - focus follows adds, moves and deletes;
  - live regions for saves, publishes and announcements;
  - a focused error summary with links to cards;
  - native form controls inside the panel;
  - 24 px minimum targets;
  - full use by keyboard and screen reader at 375 px.
- **Copy rules stay:** plain words, "Trifecta" only, nothing from GoHighLevel.

---

## Task 95: Workflows (list, start page, builder, picker, run log)

### Parts

| # | Part | Files | New components | Size |
|---|---|---|---|---|
| 95a | Tokens and primitives | `src/app/globals.css` (add `--warning`, `--warning-soft`, `--info`, `--info-soft`, `--surface-2`, `--flow-line` with light and dark values; `.chip` variants); `tests/unit/design/contrast.test.ts` (new pairs) | `components/ui/chip.tsx` (status and setup chips; reuse `status-badge.tsx` if its API fits) | S |
| 95b | Workflows list | `components/workflow-list.tsx` (the rows and the mobile stacked layout; drop the `NewWorkflowForm` card; a setup chip with a popover of needs; filters apply on change); `app/(app)/clients/[clientId]/workflows/page.tsx` (the header with intro and **New workflow**; an attention line from `problems`; tabs with counts) | `WorkflowRow`, `SetupChip` | M |
| 95c | Start page | new route `app/(app)/clients/[clientId]/workflows/new/page.tsx`; `components/template-gallery.tsx` becomes goal cards (a step strip, a "When …" sentence, a status chip, Preview and **Use this**); the old `/workflows/templates` route redirects to `/workflows/new`; pack template data gains `goal` and `summary` strings (a pack data change, not a schema change; the gallery falls back to `starts` when they are missing) | `StartPage`, `GoalCard`, `TriggerPicker` (shared with 95e) | M |
| 95d | Create with a chosen trigger | `lib/actions/workflows.ts` `createWorkflow`: an optional `trigger_kind`, validated against `listTriggers()` (zod enum from the catalog), with `manual` kept as the default for old callers. The name defaults to the trigger's sentence ("When a new lead arrives") and can be renamed in the header | none | S |
| 95e | Builder shell | `components/workflow-builder.tsx` split into: `BuilderHeader` (name and rename, status chip, save state, Test, Publish, switch for owners and admins via the existing `setWorkflowEnabled`, ⋮ menu with Duplicate, Add contacts, Delete); tabs Build, Settings, Run log, Versions (route segments `…/[workflowId]`, `…/settings`, `…/runs`, `…/versions`, or query tabs; route segments are preferred so the run log URL stays); `SettingsTab` (today's settings and `SendingFields`, regrouped); `VersionsTab` (today's `Versions`) | `BuilderHeader`, `BuilderTabs` | M |
| 95f | The flow | `components/step-card.tsx` split: keep the tree helpers (`editList`, `editNode`, `readList`, `childList`) and `newStep`; replace `StepList` and `StepCard` rendering with `FlowList` (ordered list, line and "+") and `FlowCard` (icon, name, `describe.ts` sentence with value chips, 30-day count, error ring and sentence). Waits render as `WaitPill`. Event and condition waits with `on_timeout`, if/else and split render `Lanes` (side by side up to 3 on desktop, stacked with a left rule otherwise). `End` markers. Keyboard move: Alt+↑/↓ on a focused card, plus panel menu items | `FlowList`, `FlowCard`, `WaitPill`, `Lanes`, `EndMarker`, `stepIcon(kind)` (one map) | L |
| 95g | Side panel | `components/step-panel.tsx` (new): renders today's `ParamFields`, `FilterRows`, `ConditionSets`, wait fields and on-fail fields for the selected node. Selection lives in the builder state; on mobile the panel is a modal `<dialog>` sheet. "If a text cannot go out" and "If this step fails" are collapsed `<details>` showing their current choice. Delete and Move live here | `StepPanel`, `PanelSheet` | L |
| 95h | Value chips and Personalize | a `TextWithValues` field: a textarea whose value keeps `{{token}}` (stored format unchanged) with a chip-rendered mirror for reading; one **Personalize** menu per field from `placeholders.ts` labels (replaces the repeated `InsertValue` select); a live preview for a sample contact (the first contact found, or "Sample contact" values) | `TextWithValues`, `PersonalizeMenu`, `MessagePreview` | M |
| 95i | Step picker | `components/step-picker.tsx` (new): a combobox and listbox; search over label, `does` and synonyms; "Often next" from a static map; groups by job; the missing-connection sentence from today's `missing()`. `lib/automation/catalog.ts` and the connector specs get a `does` sentence per action and trigger, plus a `pickerGroup` (Send a message, Wait or decide, Update records, Connected apps / Contacts, Deals, Calls and messages, Appointments, Money, Time and by hand). Used by "+" (steps) and by `TriggerPicker` (triggers) | `StepPicker`, `TriggerPicker` | M |
| 95j | Test on the flow | `components/test-run.tsx` moves into the panel (contact search via the existing POST action). Its result (`workflow_test_log` entries) is mapped by node id onto `FlowCard` as a "Would …" line; "Open in run log" links the test run | `TestOverlay` | M |
| 95k | Publish dialog | `publish()` stays. On success with owner or admin rights, a `ConfirmDialog` offers **Publish and switch on** or **Publish only**, listing any setup still missing (from the list's needs). On failure: a "N things to fix" button in the header focuses today's summary | none | S |
| 95l | Run log as a tab | `components/run-log.tsx`: bulk bar only once a row is ticked; relative times; stacked rows under 768 px | none | S |
| 95m | Empty states and copy | the four empty states in `direction.md` §2.6; a blank workflow with the `manual` trigger shows "Choose what starts this workflow" and opens `TriggerPicker` | none | S |

**Total: about 3 to 3½ weeks** (L 2 × 3.5 days, M 6 × 1.5 days, S 5 × 0.5 days, plus review rounds). The cheapest version (direction §5, cards expand in place with no side panel) drops 95g to S and simplifies 95f, at about 2 to 2½ weeks.

### Carry found during the review (not design; fix first, in its own small task)

The wait step's timeout. Templates set `timeout_minutes` (15 in Speed to lead), but the card edits `max_days` and only states the minutes. An owner who edits "Stop waiting after (days)" changes nothing that applies. The fix is to edit the timeout in effect (minutes, hours or days in one field, saved as `timeout_minutes`) and to show `max_days` only when no timeout is set. Size S. References: `step-card.tsx:1592-1593`, `definition.ts:41-48`.

### Acceptance tests for Task 95

These are Playwright tests in `tests/e2e/workflows.spec.ts`, with selectors moved off "Add a step here" and the native selects. Unit tests are in Vitest.

1. **The start page leads with ready-made workflows.** `/workflows/new` shows the goal cards for the client's pack, with a "When …" sentence each. **Use this** adds the workflow switched off and opens the builder with "Added as a draft". (This replaces the gallery test at line 1235.)
2. **Build your own asks what starts it.** Choosing "A new lead arrives" creates a workflow whose draft trigger is `contact.created`/the lead trigger (not `manual`), and the step picker is open after the trigger.
3. **The example from the mockup can be built by keyboard alone,** and it publishes: Send a text → Wait up to 1 day for a reply (event wait with a timeout) → on No reply: Send an email → Create a task. Each card's accessible name is "Step n: …". The lanes are labelled groups. Focus lands on each added card.
4. **The picker searches descriptions.** Typing "sms" lists Send a text. Typing "label" lists Add a tag. Esc returns focus to the "+". A step whose connection is missing says "Set up texting first. You can still add it to the draft." and can be added.
5. **The side panel edits the selected step.** Editing its message auto-saves (the header shows "Saved"). Closing the panel returns focus to the card. On a 390 px viewport the panel is a modal sheet.
6. **Value chips.** A message stored with `{{contact.first_name}}` shows a "First name" chip on the card, and the stored draft still contains `{{contact.first_name}}` (unit test on `TextWithValues`).
7. **Status is in the header.** A new workflow reads "Draft, not published". After publishing it reads "On, version 1" when switched on from the publish dialog, and "Off, version 1" with **Publish only**. Staff do not see the switch or the switch-on option (role test).
8. **Publish errors.** A step with an empty message blocks publishing. The header shows "1 thing to fix", the summary takes focus and links to the card, and the card shows its sentence (as today's test).
9. **Test on the flow.** Testing with a contact draws "Would send: …" on the text card and "Takes the No reply lane" on the lane, sends nothing, and adds a Test entry to the run log.
10. **The list on mobile** shows every workflow's status and setup chip without sideways scrolling (`scrollWidth <= 390`).
11. **Old routes still work.** `/workflows/templates` redirects to `/workflows/new`. `/workflows/[id]/runs` still opens the run log.
12. **Contrast:** every new token pair passes in `contrast.test.ts`, in light and dark.
13. **Regression:** the existing workflows, design and accessibility specs pass after their selectors are updated. No engine test changes.

---

## Task 96: Navigation, Home and finding things

### Parts

| # | Part | Files | New components | Size |
|---|---|---|---|---|
| 96a | Sidebar regrouped by job | `components/app-sidebar.tsx`: client mode groups (Home; Customers: Contacts, Deals, Reviews, with Conversations reserved behind a flag; Automate: Workflows with the needs-attention count; Get paid: Payments, Documents; the funding group for the funding pack; pinned Settings and Agency HQ). Agency mode groups (HQ, Clients, My tasks; Run the agency; Records and compliance). `lib/shell.ts` (`clientNav` unchanged; add group metadata). The rail and sheet behaviour (768–1279 px rail, sheet under 768 px) stays | `NavGroup` reused | M |
| 96b | Top bar | `components/top-bar.tsx`: `SearchEntry` becomes the palette trigger ("Find a contact, deal, workflow or page…", Ctrl K hint); a **My tasks** button with a count (the count from the existing tasks query) | none | S |
| 96c | Find-anything palette | `components/command-palette.tsx` (new): a modal `<dialog>`, combobox and listbox. Contacts and deals come from the existing POST `search_contacts` (and a deal search through the same pattern; if no deal RPC exists, deals are matched by name through a server action that POSTs). Workflows come from a server action listing names. Pages and settings come from a static list built from the IA (`lib/shell.ts`). Actions are links. Ctrl/⌘ K and "/" open it. "/" as the first character searches all the user's clients | `CommandPalette`, `paletteIndex` | M |
| 96d | Home and Getting started | `app/(app)/clients/[clientId]/page.tsx`: the greeting header; `components/getting-started.tsx` (new) derives 5 steps from data already loaded or cheaply loaded (the location has a phone and an address, the contact count, the texting connection status, the email sender, any enabled workflow); a "Hide for now" flag per user and client (`user_preferences` if one exists; otherwise a cookie, with no new table in v1); the Today card; the money tiles stay (`dashboard-panels.tsx`). Agency HQ gets "Get the agency ready" (offer saved, team invited, first client, Google connected) | `GettingStarted`, `TodayCard` | M |
| 96e | Page header and intros | `components/page-header.tsx` (new): back link, title, one sentence, primary action. Applied to Contacts, Deals, Workflows, Payments, Documents, Reviews, Settings, HQ, Clients, Tasks. `client-sections.tsx` breadcrumb replaced by the back link. The usage notice moves to Home and Plan, site-wide only at ≥ 90% (needs Renan's yes; see below) | `PageHeader` | S |
| 96f | Settings home | `app/(app)/clients/[clientId]/settings/page.tsx`: today a redirect to `locations`, it becomes a grouped home (direction §3.5); `settings/layout.tsx` gets a left sub-menu on desktop and a grouped list on mobile in place of the 15-tab row; `connections-panel.tsx` collapses each provider to a row with status and **Connect**, and the form opens on demand | `SettingsHome`, `SettingsNav` | M |
| 96g | Words | menu and headings: "Deals" (routes unchanged), "Payments", "Ready-made workflows", "Starts when", back links "← [parent]"; glossary checked by a unit test over the nav labels | none | S |

**Total: about 1½ to 2 weeks.**

### Acceptance tests for Task 96

1. **The client menu shows only client jobs.** On a client page the menu holds Home, Customers, Automate, Get paid (and Funding for a funding client), Settings and Agency HQ. No agency admin item (Plans and prices, Team, Audit log, State rules, Incidents) appears. At agency level those items appear by role (owners and admins; Incidents for owners only), as today.
2. **Every page has one menu home.** Reviews is reachable from the menu. A unit test asserts that each route under `/clients/[id]` maps to a menu item or a parent.
3. **The palette finds across kinds.** Ctrl K, then "mar", lists the contact Marcus Lindqvist, the deal "Marcus web lead" and the action "New workflow". Enter opens the contact. The network log shows the term in a POST body only, never in a URL (R48). Esc returns focus to the trigger. It works at 390 px.
4. **Getting started reflects real state.** On a demo client with no texting connection, step 3 "Set up texting" is current. After a texting connection is saved, step 3 shows done and step 4 becomes current. With all 5 done, the card is gone. "Hide for now" persists across reloads for that user only.
5. **Page headers.** Each listed page has an `h1`, one intro sentence and its primary action. Back links read "← [parent page]".
6. **The Settings home** lists the 7 groups. Every old settings URL still resolves (a test loops the 17 routes). Connections shows no credential field until **Connect** is pressed.
7. **Accessibility:** the sidebar is a `nav` with labelled groups. The palette is a dialog with combobox and listbox semantics. axe has no violations on Home, Workflows, the builder and Settings in the design spec.
8. **Regression:** the existing navigation, design and e2e specs pass with updated labels. The sidebar rail and sheet still work at 768–1279 px and under 768 px.

---

## Order and decisions for Renan

**Order:**
1. The wait-timeout carry (S).
2. 95a.
3. 95e, 95f, 95g, 95i (the builder core, together).
4. 95h, 95j, 95k.
5. 95b, 95c, 95d, 95m, 95l.
6. Then 96, either 96a, 96b, 96c, 96e, 96g, 96d, 96f in that order, or 96 in parallel after 95a, since it touches different files apart from `globals.css`.

**Decisions (each has a default):**
1. **Recommended direction** (vertical flow plus side panel) or the cheaper **cards expanding in place**. Default: recommended.
2. Menu word **"Deals"** or keep **"Pipelines"**. Default: Deals.
3. The **usage banner** shows only on Home and Plan, and site-wide at ≥ 90%. Default: yes.
4. **"Publish and switch on"** offered in one step to owners and admins. Default: yes, with "Publish only" next to it.
5. **Conversations** reserved in the menu, hidden until roadmap #3 ships. Default: hidden.
