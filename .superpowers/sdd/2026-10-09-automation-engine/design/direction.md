# Direction: a readable flow and a guided start (2026-10-14)

Mode: Operate (people come to finish tasks). The audience is small-business owners and agency staff, not engineers. Rules: our own design (GoHighLevel is a checklist, never a source of wording or branding), the brand is "Trifecta", plain words, WCAG 2.2 AA. This keeps the existing visual identity (ink sidebar, brass accent, Petrona titles, Geist text) and replaces the structure of the workflows area and the app's navigation. Mockups are in this folder: `mock-*.html`, with PNGs in `mocks/`.

## The recommendation in one paragraph

Workflows start from a goal, not a form. "New workflow" opens a page that offers ready-made workflows for this client's industry, each described in one sentence ("When a new lead arrives, text them, wait for a reply, and tell your team if they go quiet"), plus "Or build your own", which starts by asking what sets it off. The builder is a **vertical, readable flow**: a brass trigger card at the top, then one-line step cards on a visible line, waits drawn as small pills on that line, branches drawn as side-by-side lanes, and a "+" on every gap. Clicking a step opens its fields in a **side panel**. The "+" opens a **step picker** with search and plain descriptions. Status, Test, Publish and the on/off switch live in **one sticky header**. Across the app, the **menu is split by job** (one client's work vs. running the agency). Every client gets a **Home with a "Getting started" checklist**, every page gets a one-sentence intro, and a **find-anything palette** (Ctrl K) reaches every contact, deal, workflow, page and setting.

---

## 1. What the best-loved builders do (patterns only, not their look)

| Pattern | Who does it | Source | What we take |
|---|---|---|---|
| Templates first, and start from a goal | Klaviyo groups its flow library by marketing goal, with keyword search and a channel filter. New messages start as drafts. HubSpot offers "From scratch", "With AI" and templates under one Create button. ActiveCampaign offers "recipes" next to "Start from scratch". HighLevel's own help recommends beginners start from a recipe. | [Klaviyo: create a flow from the library](https://help.klaviyo.com/hc/en-us/articles/115002779211), [HubSpot: create workflows](https://knowledge.hubspot.com/workflows/create-workflows), [ActiveCampaign: automation from scratch](https://help.activecampaign.com/hc/en-us/articles/218788687), [HighLevel: getting started with workflows](https://help.gohighlevel.com/support/solutions/articles/155000002288-getting-started-with-workflows) | A start page whose left side shows goals ("Cut no-shows"), with a sentence per template and a "ready / needs X" chip. Added templates stay off, as drafts (we already do this). |
| The trigger first, then the steps | Zapier starts every Zap by picking the trigger app and event. n8n's empty canvas offers "Add first step", which opens a panel showing triggers only. ActiveCampaign's builder opens on "Add a start trigger". | [Zapier: Zaps quick start](https://help.zapier.com/hc/en-us/articles/8496309697421), [n8n: work with nodes](https://docs.n8n.io/build/understand-workflows/workflow-components/work-with-nodes), [ActiveCampaign: start triggers](https://help.activecampaign.com/hc/en-us/articles/218788707) | "Build your own" asks "When … ?" first, from a grouped, described list. No default trigger is chosen for the owner. |
| "+" between steps | HubSpot adds an action with a plus icon in the editor. n8n has a "+" connector after every node. Make inserts a router on the bridge between two modules. | HubSpot (above), n8n (above), [Make: router](https://help.make.com/router.md) | A "+" on every gap in the line, and at the end of every lane. |
| A step picker with search and descriptions | n8n's nodes panel searches by name and marks triggers apart. Zapier searches apps and then events. Klaviyo's library searches by keyword. | n8n, Zapier, Klaviyo (above) | One picker with search over names and descriptions, "Often next" suggestions, groups by job, and "needs setup" said in words. |
| Edit in a side panel, keep the flow visible | HubSpot configures triggers and actions in a left panel next to the canvas. Zapier's editor opens the step's setup next to the step list. | HubSpot (above) | The right-hand panel edits the selected step. The flow stays visible beside it. |
| Test before going live, with real data and nothing sent | Zapier tests each step with sample data. Klaviyo's "manual" status lets you review each send. HighLevel has a "Test workflow" action and a draft/publish state. | Zapier, Klaviyo, HighLevel (above) | We already have a better test run (a real contact, nothing sent, logged as Test). Move it to the header and show its results on the flow itself. |
| Review, then publish | HubSpot: "Review and publish", then a choice about records already there, then "Turn on". | HubSpot (above) | One Publish dialog: what changes, what still needs setup, and for owners and admins "Publish and switch on". |
| Counts on the flow | Klaviyo shows how many profiles waited or went down each path of a split. | [Klaviyo: trigger split](https://help.klaviyo.com/hc/en-us/articles/115003885632) | We already count per step. Show the count on each card and on each lane. |

Rejected on purpose: a free-form canvas with drag-to-connect (n8n, Make, HighLevel's newer builder). The engine spec ruled for a list that draws the stored tree one-to-one, works by keyboard and screen reader, and fits 375 px (spec §9, decision 6). The recommended flow keeps that rule. It is still a list underneath, drawn better.

## 2. Workflows area

### 2.1 List (`mock-workflows-list.html`)
- **Header:** the title "Workflows", one sentence ("Workflows do your follow-up on their own: texts, emails, tasks and reminders that run when something happens."), and one primary button, **New workflow**.
- **One attention line** above the list, only when something needs action. It names the workflow and the fix, with a link ("Speed to lead is on, but texts are going out as emails. Set up texting"). It uses the existing `problems.ts` lines, so there is no new logic.
- **Tabs with counts:** All, On, Off, Drafts, Needs attention, Deleted. Search applies as you type, and there is a trigger filter. Folders stay as group headings when any exist.
- **Row:** an icon for the kind of trigger; the name; "When a new lead arrives · 6 steps"; a status chip (On / Off / Draft); runs this month and the last run; a setup chip ("2 to set up" opens the list of needs in a popover, or "Ready"); the switch (owners and admins; staff see the chip only); a ⋮ menu (Duplicate, Move to folder, Add contacts, Run log, Delete).
- **Mobile:** stacked rows (name, sentence, switch; then status and setup chips). The "New workflow" button is pinned to the bottom.
- **Empty:** the start page content is shown inline ("What should happen on its own?") instead of "No workflows yet".
- **Below the list:** "Need another one? 12 more ready-made workflows for HVAC businesses."

### 2.2 Starting point (`mock-workflow-start.html`, route `/workflows/new`)
- **Title:** "What should happen on its own?" Intro: "Start from a ready-made workflow for HVAC businesses, or build your own one step at a time. Nothing runs until you switch it on."
- **Ready-made (left):** goal chips (All, Win new leads, Keep appointments, Get paid, Get reviews, Keep the team on track). Each card has: a step strip (trigger in brass, then step icons); a chip ("In use", "Ready to use", or "Needs texting set up"); the goal as the title ("Cut no-shows"); a sentence with the "When …" part in bold; the template name and step count; Preview and **Use this**. "Use this" adds it off, as a draft, and opens the builder with a banner: "Added as a draft. Read it, test it, then publish."
- **Build your own (right, sticky):** "When ___ …" over a searchable, grouped list of triggers with one-line descriptions. Picking one creates the workflow with that trigger and opens the builder with the step picker already open after the trigger.
- Template goals and sentences are new copy in the pack template data (`goal`, `summary`). The step strip comes from the definition.

### 2.3 Builder (`mock-workflow-builder.html`), with the example "New lead → text them → wait up to 1 day for a reply → if no reply, email → create task"
- **Sticky header:** "← Workflows"; the name with a rename button; a status chip (Draft, not published / On, version 3 / On, with changes not published); the save state; **Test with a contact**; **Publish**; the on/off switch (owners and admins; disabled with the reason "Publish first to switch it on"); a ⋮ menu (Duplicate, Add contacts, Delete).
- **Tabs:** Build · Settings · Run log · Versions. Settings holds today's settings card, regrouped: who it runs for and runs again; days and hours follow; sending hours; sender; stop when they reply; pause on closed days. Versions holds today's versions card plus "Move running contacts". "Add contacts" (bulk add) moves to the ⋮ menu.
- **The flow (centre, max about 44rem):**
  - The **trigger card**, in brass: "Starts when / A new lead arrives / From any source · for everyone", with Change. Several triggers read "Starts when any of these happens" and list each one.
  - **Step cards** are one line plus a sentence: an icon tile, the step name, its sentence from `describe.ts` with values shown as chips, and its 30-day count on the right. The selected card gets a brass ring.
  - **Waits** are pills on the line ("Wait 1 day", "Wait until Tue 9:00 AM"). An event wait with a timeout ("Wait up to 1 day for a reply") splits into two **lanes**, "They replied" and "No reply after 1 day", each with its own "+" and end. If/else draws one lane per branch plus "Everyone else". A split draws "Path A · 50%" lanes. Lanes sit side by side on desktop, up to 3. A fourth or more stack with a left rule, as they do on mobile.
  - A **"+" on every gap**, labelled for screen readers ("Add a step after Send a text").
  - **End** markers show where a path stops ("Stop here", "End", "Go back to Send a text (up to 3 times)").
- **Side panel (26rem, right):** the step name, "Step 1 of 3", close. Then the fields, with:
  - value chips plus one **Personalize** button per text field (it uses `placeholders.ts` labels);
  - a **live preview** for a sample contact (a text bubble, an email subject and first lines);
  - plain radio choices where there are 2 or 3 options ("What kind of text is this?");
  - collapsed rows for "If a text cannot go out" and "If this step fails", each showing its current choice;
  - a footer with "Last 30 days: 3 sent · 0 held · 0 failed" and Delete.
  - Moving a step: the panel's ⋮ (Move up, Move down) and Alt+↑/↓ on a focused card, with focus following as it does today.
- **Test:** "Test with a contact" opens the panel as a contact search (the POST search; the term never appears in a URL). The result is drawn **on the flow**: each card gets a line ("Would send: Hi Marcus, …", "Would wait until Wed 9:41 AM", "Takes the No reply lane"). "Open in run log" links the test entry.
- **Publish:** the existing checks. If they fail, the header shows "3 things to fix", the cards with problems get a red ring and their sentence, and the summary takes focus and links to each card (as today). If they pass, a dialog says "Publish version 2?", lists any setup still missing (texting, sender), and for owners and admins offers **Publish and switch on** or **Publish only**.
- **Mobile:** the flow fills the width, and lanes stack with a left rule. Tapping a card opens the panel as a full-screen sheet. The header shows the name and status chip. A pinned bottom bar holds Test and Publish.
- **Empty (blank) state:** the trigger chosen on the start page, one "+" with the step picker already open. If the trigger was not chosen (an old blank draft), a dashed trigger card reads "Choose what starts this workflow" and the "+" stays disabled until a trigger is picked.

### 2.4 Step picker (`mock-step-picker.html`)
- It opens from any "+" in the side panel's place on desktop, and as a bottom sheet on mobile.
- Title "Add a step", and where it goes ("At the end of 'No reply after 1 day', after Create a task").
- A search field (a combobox driving a listbox). It filters names, descriptions and synonyms ("sms" → Send a text, "label" → Add a tag).
- **Often next:** 3 suggestions, from a static map per previous step kind (no learning needed).
- **Groups by job:**
  - Send a message: Send a text, Send an email, Send a document to sign, Notify the team, Send the daily summary.
  - Wait or decide: Wait, If / else, Split the traffic, Go back to an earlier step, End the workflow.
  - Update records: Create a task, Add a tag, Remove a tag, Move the deal to a stage, Create a deal, Assign an owner, Set a field, Calculate a value, Add the stage's checklist, Add a note, Turn Do not disturb on or off, Add to another workflow, Remove from a workflow.
  - Connected apps: Send a webhook, Create a calendar event, Post a reply to the review.
- Each item has an icon, its name and one plain sentence (a new `does` string per catalog spec). A missing connection reads "Set up texting first. You can still add it to the draft." (the existing `missing()` words).
- Keyboard: ↑/↓ moves, Enter adds, Esc closes and returns focus to the "+".

### 2.5 Run log (a tab)
It keeps today's filters and its bulk Retry, Skip step and Remove. Bulk actions appear only once a row is ticked. Each row is: contact, status chip, why it started, where it is now, and relative times. Opening a run shows today's plain-word timeline as a vertical list matching the flow's icons. On mobile, each run is one row (contact, status, "Now: Wait up to 1 day for a reply").

### 2.6 Empty states (wording)
- **List, no workflows:** shows the start page inline, titled "Nothing runs on its own yet. Pick what should."
- **Builder, no steps:** "Add the first step. Most businesses start with a text." The picker opens with "Send a text" highlighted.
- **Run log, no runs:** "No one has gone through this workflow yet. Test it with a contact to see what would happen." Then **Test with a contact**.
- **Template gallery, filtered to nothing:** "No ready-made workflow matches. Build your own from what starts it."

## 3. Navigation

### 3.1 Information architecture (the sidebar tree)

The client switcher decides which tree shows.

```
Inside a client (switcher shows the client)
├── Home                         /clients/[id]                (Getting started checklist, today, money)
├── Customers
│   ├── Contacts                 /contacts  (import, new)
│   ├── Deals                    /pipelines (board + list; renamed in the menu only)
│   ├── Conversations            (reserved, shows once roadmap #3 ships)
│   └── Reviews                  /reviews   (exists today, missing from the menu)
├── Automate
│   └── Workflows   [badge: needs attention]   /workflows  (start page, templates, builder tabs, run log)
├── Get paid
│   ├── Payments                 /invoices  (invoices, transactions; payment settings link)
│   └── Documents                /documents (signing requests; templates as a tab)
├── Funding  (funding pack only, plan-gated as today)
│   ├── Funding HQ · Lenders · Programs · Broker profile
├── ── (pinned bottom)
├── Settings                     /settings  (a home page, grouped; see 3.5)
└── Agency HQ                    /hq        (leaves the client)

Agency level (switcher shows "Choose a client")
├── HQ                           /hq
├── Clients                      /clients
├── My tasks                     /tasks     (also a top-bar button with a count, on every page)
├── Run the agency
│   ├── Plans and prices · Team · Industry packs
└── Records and compliance  (owners and admins)
    ├── Audit log · State rules · Incidents (owners)
Top bar, everywhere: Find anything (Ctrl K) · Demo data badge · My tasks (count) · Notifications · Account
```

Notes:
- The order follows the day: who the customers are, what runs on its own, getting paid. Plan gating (`clientNav`) is unchanged.
- "Deals" is a menu and heading word only. Routes, tables and code keep "opportunities" and "pipelines". The board's pipeline tabs stay.
- The alternative, if Renan prefers: keep "Pipelines" as the menu word and use "deal" everywhere else. Either way, use one word on screen.

### 3.2 Home and Getting started (`mock-navigation-home.html`)
- **Title:** greeting plus client, date and time zone (what Dashboard shows today).
- **Checklist card**, "Get [client] ready to run on its own". It has 5 steps, each derived from data that already exists, so nothing new is stored except "hidden for now":
  1. Add your business details: done when the location has a phone and an address.
  2. Bring in your contacts: done when contacts > 0.
  3. Set up texting: done when Twilio or GHL texting is connected (connection status).
  4. Choose who emails come from: done when an email sender is set (`options.email` / sending settings).
  5. Switch on your first workflow: done when any workflow is enabled. Its button opens the pack's lead workflow.
  Each step has one sentence, a time estimate and one button. The current step is highlighted in brass-soft. "Hide for now" stores a per-user flag. The card goes away when all 5 are done, and HQ shows "4 of 6 clients set up" for the agency.
- **Today card:** new leads this week, your tasks due, deals waiting on you, and workflows needing attention (linked).
- **"Where things are" card:** one paragraph naming the menu groups, and "Find anything". It hides with the checklist.
- **Money tiles** stay (open deals, won this month, collected), below the checklist.
- **Agency HQ** gets the same treatment: "Get the agency ready" (offer saved, team invited, first client created, Google connected for alerts), then today's HQ.

### 3.3 Page intros
Every page uses one `PageHeader`: back link ("← Workflows"; always the parent's name), the title, one sentence of purpose, and the page's primary action at the right. A starter set:
- Contacts: "Everyone this business talks to: leads, customers and past customers."
- Deals: "Every job or sale in progress, by stage. Drag a deal or use its menu to move it."
- Payments: "Invoices you sent, what is owed and what came in."
- Documents: "Documents sent for signature and the templates they come from."
- Settings: "How this business is set up: details, connections, team and plan."

### 3.4 Find anything (`mock-command-palette-*.png`)
- **Opens from:** the top-bar box ("Find a contact, deal, workflow or page…", with the Ctrl K hint), Ctrl/⌘ K anywhere, and "/" when focus is not in a field.
- **Results, grouped:** Contacts (name, phone, stage), Deals, Workflows, Pages and settings (a static list built from the IA), and Do something (New workflow, Add a contact, New invoice, Connect texting). It searches the current client. Typing "/" first searches all clients (agency staff).
- **Search:** contacts and deals use the existing POST search RPC (the term is never in a URL, R48). Workflows and pages filter on the client.
- **Accessibility:** a modal `<dialog>` with a combobox and listbox (`aria-activedescendant`). Esc closes and returns focus. It is full screen on mobile.

### 3.5 Where Workflows, Payments and Settings live
- **Workflows:** "Automate" in the client menu. It holds templates (the start page), the builder with Build, Settings, Run log and Versions tabs, and Deleted (a tab of the list).
- **Payments:** "Get paid → Payments" (today's `/invoices`: totals, invoices, transactions). Payment provider settings stay in Settings, with a "Payment settings" link from the Payments header.
- **Settings:** a home page instead of a 15-tab row. The groups:
  - **Business:** Locations, Closed days.
  - **Sales setup:** Pipelines, Fields, Tags.
  - **Messages and connections:** Connections (one row per provider: status, what it does, Connect; the form opens on demand), Phone numbers and texting registration.
  - **Payments:** Payment providers, Fees.
  - **Team and access:** Access, Authorizations, Vault log.
  - **Plan and billing:** Plan, Billing.
  - **Import and sync:** GoHighLevel, Sync.
  Desktop has a left sub-menu inside Settings. Mobile has a grouped list.

### 3.6 Glossary (one word per thing on screen)
- Contact
- Deal (not opportunity)
- Pipeline (the board's tabs only)
- Workflow
- Step
- "Starts when" (not "trigger" in body copy; "trigger" may stay in filters)
- Run
- Ready-made workflow (not template, in owner-facing copy)
- Payments (the area) / invoice (the thing)
- Set up (verb) / setup (noun)
- Switch on / switch off
- Publish

## 4. Tokens (keep, add, change)

Keep everything in `src/app/globals.css`: the ink and brass palette, `--radius: 0.5rem`, the tinted elevations, Petrona for page and section titles, Geist for UI text, the brass focus ring, and dark-mode values.

**Add** (light; dark values in brackets, to be checked with `tests/unit/design/contrast.test.ts`):

| Token | Light | Dark | Use | Contrast (checked) |
|---|---|---|---|---|
| `--warning` / `--warning-soft` | `oklch(0.52 0.13 48)` / `oklch(0.965 0.03 60)` | `oklch(0.78 0.12 60)` / `oklch(0.28 0.05 55)` | "2 to set up", held, the "No reply" lane label, attention lines | 5.17:1 on soft, 5.80:1 on white |
| `--info` / `--info-soft` | `oklch(0.48 0.09 250)` / `oklch(0.962 0.02 250)` | `oklch(0.8 0.08 250)` / `oklch(0.27 0.04 250)` | Draft status | 5.84:1 |
| `--surface-2` | `oklch(0.972 0.006 262)` | `oklch(0.185 0.028 263)` | The flow canvas, previews, highlighted rows | muted text on it: 6.03:1 |
| `--flow-line` | `oklch(0.82 0.012 262)` | `oklch(0.36 0.03 263)` | The flow line, lane brackets, "+" borders (decorative; the "+" glyph uses muted-foreground, at least 3:1) | n/a |

Brass text on brass-soft (value chips, "Starts when"): use `oklch(0.42–0.45 0.09 70)`, which gives 6.8–7.7:1. Do not use `--brand` itself for small text on brass-soft.

**Type:** no new faces. Product scale, fixed rem:
- page title: 30 / 36 Petrona 500 (mobile 24 / 32)
- section title: 18 / 24 Petrona 600
- step or row name: 15 / 20 Geist 600
- body: 14 / 20
- meta: 13 / 20
- chip: 12 / 16 500
- builder title: 24 / 32 Petrona 500

**Spacing:** a 4 px base. Inside cards 12–16, between cards 16–24, page padding 32 (desktop) and 16 (mobile). Line gaps in the flow: 20 px of line, a 28 px "+", 20 px of line.

**Shape and depth:**
- Pills (999 px) for status chips, waits, lane labels and End markers.
- Cards keep `--radius`.
- The selected card gets a 3 px brass ring at 18% plus `--elev-md`.
- No coloured side stripes.

**Motion:** 150–200 ms on hover, selection and panel slide, with `prefers-reduced-motion` respected. The "+" grows by 8% on hover.

**Icons:** lucide (already installed), stroke 2. One icon per step kind, the same on cards, in the picker, in the template strips and in run timelines.

## 5. The alternative (noted, not recommended)

**Cards that expand in place (no side panel).** The same vertical flow and picker, but clicking a card opens its fields inside the card (an accordion, one open at a time), and the page scrolls.
- **For:** cheaper (no panel layout, no sheet), and closest to today's code. Mobile behaves the same as desktop.
- **Against:** with a step open, the flow is pushed apart and the shape is lost again, so the "where am I" problem partly returns on long workflows. Branch lanes side by side get cramped when a card inside a lane expands.
- Take it if Task 95 must be cut to the smallest size: it keeps 80% of the gain (collapsed sentence cards, the picker, the header and the start page).

## 6. Accessibility rules carried into the redesign
- **The flow is semantic:** an ordered list of steps; lanes are labelled groups ("No reply after 1 day, 2 steps"); each card is a button whose name is "Step 2: Send an email". The "+" buttons say where they add.
- **Focus:** an added step's card takes focus and its panel opens. Deleting focuses the "+" that was before it. Moving keeps focus on the moved card. Closing the panel returns focus to its card. (These are today's rules, applied to the new layout.)
- The panel on desktop is a complementary region (not modal). On mobile it is a modal dialog sheet.
- **Live regions:** the save state, publish results and "Added Send a text" announcements stay.
- Colour is never the only signal: chips carry words, lanes carry labels, errors carry sentences.
- Targets are at least 24 px (the "+" is 28 px) and 44 px on mobile bars.
- Every new colour pair is added to the contrast unit test.
