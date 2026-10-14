# Design critique: workflows and finding your way (2026-10-14)

DEGRADED: single-context (the brief ruled out subagents, so the design review and the detector/browser evidence ran in one context; the detector ran after the review was written).

**Target.** The code live on staging: worktree `release-1`, branch `release/r1`, local stack `AI_CRM_Platform_Release`, app on :3300, the seeded demo agency "Trifecta Demo" (6 clients), signed in as a local test owner. Screenshots: `shots/` (desktop 1440 wide, mobile 390 wide, full page). The client is Northside Heating & Air (Demo, HVAC pack). The builder shots are the template "Speed to lead" (`11-…`) and a blank workflow made from the list (`10-…`).

**Renan's two complaints, as tests:**
- A. "I don't know where to start on the workflow." Can a business owner who has never seen the app go from "I want new leads followed up" to a working workflow without help?
- B. "I'm still confused where things are." Can someone say where texting, invoices, a workflow or a contact live, and get there in one or two moves?

Today the answer to both is no. The engine underneath is strong. The way into it and the way around the app are what fail.

---

## Design health score

| # | Heuristic | Score | Key issue |
|---|---|---|---|
| 1 | Visibility of system status | 2 | The builder header says only "Saved". Draft, published, on or off are on three different screens (the Publish card at the bottom, the switch on the list, the version column). |
| 2 | Match with the real world | 3 | Mostly plain words. But raw `{{contact.first_name}}` shows on every message, a deal value is asked "in cents", and the trigger list mixes "Contact created" with "A2P status changed". |
| 3 | User control and freedom | 3 | Auto-save, versions and restore are good. There is no undo for a deleted step (it asks first, then it is gone). |
| 4 | Consistency and standards | 2 | The same thing is a Pipeline (menu), an Opportunity (contact page) and a Deal (workflows). Back links are worded four ways. "Workflow failing" (HQ) and "Needs attention" (list) mean the same thing. |
| 5 | Error prevention | 3 | The publish checks are excellent. But the wait step shows a days field that is not the timeout in effect (P1-7). |
| 6 | Recognition rather than recall | 1 | Triggers and steps are picked from native selects with no descriptions. You cannot see the shape of a workflow. Placeholders must be remembered or picked from a separate select under every field. |
| 7 | Flexibility and efficiency | 1 | Search finds contacts only. There are no shortcuts and no way to jump to a workflow, deal or setting. |
| 8 | Aesthetic and minimalist design | 1 | The builder is a wall of form fields: 7,118 px tall on desktop for a 6-step template, 8,174 px on a phone. Every field of every step is open at once. |
| 9 | Error recovery | 3 | Publish problems are sentences that link to the card they belong to. This is better than most builders. |
| 10 | Help and documentation | 1 | No page says what it is for. Nothing on a new client tells the owner what to set up first. |
| **Total** | | **20/40** | **Acceptable, at the bottom of the band.** Significant work is needed before the people Renan sells to are happy. |

## Design specificity verdict

The visual system belongs to the product and is good: an ink sidebar, brass accent, Petrona titles and Geist for everything else, tinted shadows, careful focus rings. What does not belong is the structure. Every screen is one stacked column of cards and form fields, built as if the job were filling in a form. A workflow is a story ("a lead comes in, we text, we wait, we chase"), and the screen never tells that story. The brand shows in the details and is missing from the layout.

**Deterministic scan.** `impeccable detect` over `workflow-builder.tsx`, `step-card.tsx`, `workflow-list.tsx`, `template-gallery.tsx`, `app-sidebar.tsx` and `run-log.tsx` found nothing (`[]`). The code is clean of mechanical anti-patterns. Every problem below is about structure, flow and words, which a detector cannot see.

## What works (keep all of it)

1. **The sentences.** `describe.ts` and the catalog already read steps and triggers back as plain sentences ("Create the deal …", "A new lead arrives", "Stops waiting after …"). The gallery says "Needs for this client" in words. The new design is built on these sentences.
2. **Accessibility discipline.** Focus follows added, moved and deleted steps. There are live regions for saves and publishes, labelled groups, native controls, and a 375 px layout that works (it is long, but it works). The redesign must keep every one of these.
3. **Publish errors on their card**, with a focused summary that links to each card. Counts per step (reached, held, failed). Versions that runs stay pinned to. These are better than GoHighLevel and should become more visible, not less.

---

## Problems, ranked by impact on A ("where to start") and B ("where is everything")

### A. Workflows

**P0-1. The builder is a form, not a flow.** `shots/11-builder-template-desktop.png` (7,118 px tall) and `-mobile.png` (8,174 px).
Every step card opens every field: the deal name, an "Insert a value" select with an Insert button, Pipeline, Stage, "Value in cents", "What if it fails", and the task title. Speed to lead has 6 steps and needs about eight screens of scrolling. No one can see "text, wait for a reply, then if nothing, text again" at a glance, and the event wait's "If it does not happen in time" branch is buried halfway down a card. Why it matters: the owner's mental model is the story, and the screen shows only fields. **Fix:** a vertical flow of one-line step cards (icon, name, sentence, count) on a visible line, with branches drawn as lanes. One click opens that step's fields in a side panel. See `mock-workflow-builder.html`.

**P0-2. A blank workflow starts with a choice already made for you, and the steps are an afterthought.** `shots/10-builder-empty-desktop.png`.
"Create workflow" makes a draft whose trigger is "Started from a contact". The owner never picked it, and it is the least likely start for a new owner. Under it, "Steps" is one small outline button. Below that, Settings fills the screen with 14 controls (who it runs for, re-entry, time zone, seven weekday boxes, start and end times, from name, reply-to, two checkboxes), then Publish, Add contacts, Test run and Versions. The first screen a new owner sees after "Create" is mostly settings they do not need. **Fix:** "Build your own" asks what starts it first, in a sentence ("When ___ …") with grouped, described choices. The blank workflow then opens on the flow: the chosen trigger, one "+", and the step picker already open. Settings move to their own tab. See `mock-workflow-start.html`.

**P1-3. Two ways to start, and the harder one looks primary.** `shots/08-workflows-list-desktop.png`.
The "New workflow" card puts "Browse templates" as an outline button and "Name + Create workflow" as the dark primary button. Templates are the right first move for this audience: HubSpot, Klaviyo, ActiveCampaign and HighLevel all push them first (see the research notes in `direction.md`). The gallery (`09-…`) is grouped by pack, not by goal. Each card leads with its trigger and a "Needs for this client" list, and only says what it does inside a collapsed Preview. **Fix:** one "New workflow" button that opens a start page. The left side shows ready-made workflows by goal ("Answer every new lead within a minute", "Cut no-shows", "Get paid faster"), each described in one sentence: "When X, it does Y." The right side is "Or build your own".

**P1-4. The step picker is a native select of about 30 options with no search and no descriptions.** `step-card.tsx:950-1010`.
Clicking "Add a step here" swaps the button for a dashed box holding a `<select>` grouped into Messages / Records / Flow, plus "Add" and "Cancel". Labels like "If/else", "Split" and "Calculate a value" give no hint of what they do. **Fix:** a picker panel with a search box (it searches names and descriptions), "Often next" suggestions, groups by job (send a message; wait or decide; update records; connected apps), a one-line description per step, and "Set up texting first. You can still add it to the draft." where a connection is missing. It is a keyboard listbox. See `mock-step-picker.html`.

**P1-5. The trigger is a select of 15 options in catalog order.** It has no grouping, and the help appears only after you choose. **Fix:** the same picker pattern, grouped by Contacts, Deals, Calls and messages, Appointments, Money, and Time and by hand.

**P1-6. Raw placeholders and a repeated "Insert a value" control.** On Send text, the select and its Insert button appear three times (message, email subject, email body). Cards and summaries print `{{contact.first_name}}`. The friendly labels already exist in `placeholders.ts` ("Contact first name", "Business name") and are not used on screen. **Fix:** show values as brass chips ("First name") in the editor and in card sentences. Use one "Personalize" button per field, and add a live preview filled with a sample contact.

**P1-7. Product bug found during review: the wait step's editable timeout is not the one in effect.** `shots/11-…` (Step 4) and `step-card.tsx:1592-1593`.
The template stores `timeout_minutes: 15`. The card shows an editable "Stop waiting after (days): 1" and, under it, "Stops waiting after 15 minutes." The engine uses `timeout_minutes` when present (definition.ts:41). An owner who changes the days field changes nothing. **Fix (engine-side, carry):** show and edit the timeout that applies, in minutes, hours or days, and say it as one sentence ("Wait up to 15 minutes for a reply"). This goes to the controller as a correctness carry, separate from the redesign.

**P1-8. Status, publish, switch-on and test are scattered.** Publish is a card near the bottom of the builder. The on/off switch is only on the list ("Turn the workflow on from the list"). Test run is below "Add contacts". The header shows only "Saved". **Fix:** one sticky builder header with the name, a status chip ("Draft, not published", "On, version 3", "On, with changes not published"), the save state, "Test with a contact", "Publish", and the on/off switch. Tabs below it: Build, Settings, Run log, Versions.

**P2-9. Card chrome is heavier than its content.** Every card carries "Move up", "Move down" and "Delete" buttons, plus a full "What if it fails" select and "Task title (optional)". **Fix:** move and delete go in the panel and a card menu (keyboard move stays: Alt+↑/↓ on a focused card, plus menu items). "If this step fails" becomes a collapsed row in the panel that shows its current choice.

**P2-10. On the workflows list, the "Needs" column makes rows 3–4 times taller, and on mobile it disappears.** `08-…-desktop.png` and `08-…-mobile.png`.
Bulleted needs set every row's height. On a phone the table keeps only "Name and triggers" and "On or off", and the rest scrolls sideways out of sight, so rows are tall and mostly empty. Draft shows only as "Draft only" in the version column, and the filters need a "Show" button. **Fix:** rows are name, a when-sentence with the step count, a status chip, runs, and a setup chip ("2 to set up", which opens the list), with the switch on the right. On mobile they become stacked rows. Filters apply as you type.

**P2-11. The run log works but is out of the way.** It is reachable only from a small link above the builder title. Its bulk buttons sit disabled and always visible, and at 1440 px the last column is cut off (`12-…`). **Fix:** it becomes a tab of the workflow. Bulk actions appear when rows are ticked, and on mobile it shows one row per run.

### B. Finding your way

**P0-12. One sidebar does two jobs.** `03-client-dashboard-desktop.png`.
Inside a client, the menu shows 7 client items, then 10 agency items (HQ, All clients, My tasks, Industry packs, Plans and prices, Team, Audit log, State rules, Incidents). A plumber's office manager sees "State rules" and "Incidents" under "Contacts". "Dashboard" and "HQ" sound like the same thing. **Fix:** the client switcher decides the menu. Inside a client, the menu groups client jobs (Customers, Automate, Get paid, plus the pack's own group), with Settings and "Agency HQ" pinned at the bottom. At agency level, the menu shows the agency's work and admin.

**P1-13. Pages that exist are missing from the menu, and the one people expect does not exist yet.** Reviews (`/clients/[id]/reviews`), document templates, workflow templates, run logs and `/alerts` are not in the menu. Conversations (roadmap #3) is not built, so texts and emails live only inside each contact's "Send a message". **Fix:** an IA that gives every page one home (see `direction.md`). Reserve "Conversations" under Customers and show it only once #3 ships. The palette reaches everything.

**P1-14. Search only finds contacts.** The top bar's "Search contacts" cannot find a workflow, a deal, a setting or a page. **Fix:** a find-anything palette (Ctrl K and the top-bar box) covering contacts, deals, workflows, pages and settings, and actions ("New workflow", "Add a contact", "Connect Twilio"). See `mock-command-palette-*.png`.

**P1-15. Settings are 15 tabs in one row, and the menu opens the first tab, not an overview.** `13-settings-connections-desktop.png` is 5,102 px tall. Every provider card shows its full credential form (Twilio SID and token, Resend key, domain, from address…) even when not connected. **Fix:** a Settings home grouped by job (Business, Sales setup, Messages and connections, Payments, Team and access, Plan and billing, Import and sync). Connections show one row per provider with a status and a "Connect" button. Its form opens only when asked.

**P1-16. No first-run guidance.** The client dashboard opens on $0.00 tiles and "No tasks due today". Nothing says "set up texting next". The facts needed already exist (the gallery needs, `problems.ts`, connection statuses). **Fix:** a Home page with a "Get [client] ready to run on its own" checklist built from those facts. It has 5 steps, each with one button, and goes away when done. See `mock-navigation-home.html`.

**P2-17. The usage banner pushes every page down.** "Written replies and drafts: 1,275 of 1,500 used this month" sits above the title on every client page, in an alert-like box. **Fix:** show usage on Home and in Plan, and raise a site-wide notice only at 90% or more (decision for Renan, since the plans spec placed it).

**P2-18. No page intros, and back links are worded inconsistently.** "Workflows", "Pipelines" and "Invoices" are bare titles. The back links read "All workflows", "Back to the workflow", "Back to contacts" and "Clients /" breadcrumbs. **Fix:** one `PageHeader` with the title, one sentence of purpose and the primary action. Back links always read "← [parent page name]".

**P2-19. Names drift.** Pipelines, Opportunities and Deals are the same thing. Invoices (menu) and Payments (settings) are one area. **Fix:** pick one word per thing (see the glossary in `direction.md`).

**P3.** The pipeline board repeats a stage select and a Move button on every card. It is a good keyboard alternative but visually heavy, and could become a card menu (this belongs to the pipelines upgrade, not here). The dev-only Next badge appears in the screenshots and does not ship.

---

## Persona red flags

**Jordan, first-time owner (HVAC, from the demo).** Opens Workflows and sees a form card. Types "Follow up leads" and presses the dark button, which is the primary one. Lands on "Trigger 1: Started from a contact", which he did not pick, and a Settings block with seven weekday boxes. Does not find "Add a step here" above it. Leaves. Even if he finds templates, each card's first words are a "Needs for this client" list about A2P.

**Casey, on a phone between jobs.** The workflows list on a phone hides status details sideways. Opening Speed to lead means scrolling 8,000 px. Publish sits below the fold of a 14-field settings block. The run log table needs sideways scrolling.

**Alex, agency staff running 6 clients.** Cannot jump to "Invoice chaser for Clearflow" without three clicks and a scan. Search finds contacts only. Agency admin items sit in every client's menu.

**Dana, office manager at a law firm (project persona).** Plain words matter to her, and she trusts "Send a text" more than "If/else". She never needs State rules or Incidents. She needs to know whether a workflow "is on and safe", and today that answer is spread across the list, the builder bottom and the Needs column.

## Minor observations

- The trigger card's sentence repeats its label ("New lead" / "A new lead arrives"). Show the sentence once.
- "Only this webhook (optional): Every webhook" plus "Empty starts it for every webhook" says the same thing twice.
- Run log dates use the full "Oct 13, 2026, 6:29 PM CDT" in two columns. Relative times ("Yesterday, 6:29 PM") read faster.
- Card titles use "Step 1: Create a deal", and numbers renumber when branches nest. In a visual flow the line carries the order, so the number is not needed.

## Questions to consider

- What if the first thing after "New workflow" were a goal ("What should happen on its own?") instead of a name?
- What if each step on the canvas were one sentence, and only the step you are editing showed fields?
- Does an owner ever need to see Settings before the first test run? (Probably not: the defaults are safe.)
- What if "Publish" and "Switch on" were one decision at the moment of publishing, for owners and admins: "Publish and switch on now?"
