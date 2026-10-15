# Design audit: every screen outside Workflows (2026-10-15)

DEGRADED: single-context (the brief ruled out subagents, so the design review and the detector run happened in one context; the detector ran after the review notes were written).

**What was looked at.** The code live on staging: worktree `release-1`, branch `release/r2`, local stack `AI_CRM_Platform_Release` (573xx), app on :3300, after `db reset`, `seed:packs` and `demo:seed`. Signed in as a local design owner added to the demo agency "Trifecta Demo" (password and authenticator through the real `/login` and `/mfa`). Screenshots in this folder, full page, `*-1440.png` (desktop) and `*-390.png` (phone). Client screens use Northside Heating & Air (HVAC, client 1); funding screens use Trifecta Funding (client 6).

**Data added only for the screenshots** (the seeded demo has none of these, so their screens would show empty states): 3 invoices on Northside (open with a customer link, paid, draft), 1 signing request ("E2E Service agreement", from the e2e helper), 1 document link on Trifecta Funding, and a partner program with one partner (Lakeshore Advisors) and a portal session. Note for Renan's demos: **the seeded demo has no invoices, no partners and no signing requests**, so "Get paid" opens empty for every demo client.

**Reference look** (what "good" means here): the Task 95–97 workflows area, `09-ref-workflows-list-*.png` and `../built/95-3/`. Its rules, from `direction.md`: one `PageHeader` (back link, title, one sentence, one primary action), an attention line only when something needs action, tabs with counts, search as you type, rows with an icon tile + name + one plain sentence, status as chips, rare actions in a ⋮ menu, stacked rows on a phone, plain words, no coloured side stripes.

**Renan's test, applied to every screen:** can a business owner who has never seen the app say what this page is for and what to do next, in five seconds, on a laptop and on a phone?

---

## Scores (all screens outside Workflows, as one product)

| # | Heuristic | Score | Key issue |
|---|---|---|---|
| 1 | Visibility of system status | 2 | HQ and Funding HQ show 6–10 number tiles, many at $0, and put what needs action at the bottom (HQ flags column) or in the middle (stuck files). |
| 2 | Match with the real world | 2 | Raw keys on screen: tags `do_not_contact`, field keys `property_type`, audit codes `authorization_text.published`, flags "Reg z financing copy", "Gas co emergency script needs owner counsel insurer signoff", pack versions "hvac v5". "Opportunities" still appears on contact and deal pages. |
| 3 | User control and freedom | 3 | Collapsible forms and auto-kept filters are fine. The contact page's only header action is a red **Delete contact**. |
| 4 | Consistency and standards | 2 | 14 app pages skip `PageHeader` (all agency pages, Packs, the funding pages). Two pill components (`StatusBadge`, `Chip`). 44 bare "No … yet" lines next to 17 `EmptyState` uses. Filters need **Apply** on 5 pages; Workflows filters as you type. |
| 5 | Error prevention | 3 | Destructive buttons are everywhere at the same weight as safe ones (red Delete on every pipeline stage, dark **Pause** and **Offboard** on the lender page). |
| 6 | Recognition rather than recall | 2 | Pack cards say "19 fields · 12 tags · 9 things to keep in mind" and never what the pack does for the business or which workflows it brings. |
| 7 | Flexibility and efficiency | 3 | Find anything (Ctrl K) works everywhere. Long lists (contacts, audit, lenders, programs) have no paging or sticky header and cannot be scanned. |
| 8 | Aesthetic and minimalist design | 1 | Plans and prices is 15,622 px tall, State rules 5,170, Programs 5,576, pipeline settings 6,002. On a phone, every `data-table` is squeezed into 390 px: Contacts is 6,206 px tall with names broken one letter per line. |
| 9 | Error recovery | 3 | Plain-word errors where they exist. Four settings URLs (Registrations, Fees, Authorizations, Vault log) show a bare 404 for a non-funding client instead of saying why. |
| 10 | Help and documentation | 3 | Page intros arrived with Task 96 on the client pages. The agency pages still open with a paragraph of rules (Plans and prices has three) instead of one sentence. |
| **Total** | | **24/40** | **Acceptable. The client side improved with Task 96; the agency side and every table on a phone are where it fails.** |

## Design specificity verdict

The brand is right and consistent: ink sidebar, brass accent, Petrona titles, Geist text, tinted shadows. The newer screens (Home, Workflows, Partners, Settings home) look like one product. Everything built before Task 95 looks like a different, older product: a stack of white cards, each holding a heading, a gray paragraph and a form or a table, all at the same weight. Nothing on Packs, HQ, Funding HQ, Lenders, Programs, Plans and prices or the contact page says "start here". Pages are long because every option is open at once, not because there is a lot to do.

**Deterministic scan.** `impeccable detect` over `src/app/(app)/packs`, `hq`, `agency`, `clients`, `tasks`, `(public)`, `(auth)` and `src/components`: 2 findings. `command-palette.tsx:43` (`border-b-2` on the `Kbd` keycap) is a false positive: it draws a keyboard key. `signing-field-editor.tsx:341` is real: a 6 px coloured left stripe per signer, against the direction's "no coloured side stripes" rule; use a colour dot beside "Signer 1" that matches the PDF field colour. Every bigger problem below is about structure, density and words, which the detector cannot see.

## What works (keep it)

1. **Home** (`20-home-*`): the greeting, the "Get … ready" checklist with one button per step, Today, the stage bars. It is the best page outside Workflows and the model for HQ.
2. **Partners** (`36-funding-partners-*`): a real `PageHeader` with two actions, an attention line, a clean table with status chips. Task 94's work holds up.
3. **Settings home** (`400-settings-home-*`): grouped by job, each row one sentence. The left sub-menu inside Settings works on desktop.

---

## 1. Per-screen critique

Severity: **P0** blocks the job or embarrasses in a demo, **P1** confuses daily, **P2** friction, **P3** polish. "Seen" is how often Renan or a client lands there.

### Agency side

**Industry packs, list** (`12-industry-packs-*`). Seen: every new client, every sales demo. **P0.**
- The title says "Packs"; the menu says "Industry packs". The intro is a rule ("changing a client's setup never changes a pack"), not a purpose.
- 13 identical text cards in alphabetical order. Industries (HVAC, Plumbing), general starting points ("Job / estimate business") and Trifecta-only packs (Credit repair, Funding brokerage) are mixed together. Nothing says which one to pick.
- Each card is the same five lines: name, "Based on: …", "4 pipelines · 26 fields · 15 tags · 6 saved lists · 7 things to keep in mind", **View setup** (underlined link), **Use this setup** (small outline button). The counts are the least useful facts for an owner. What a pack **does** ("answers calls nobody picks up, chases unsold estimates") already exists in each pack's `roi.estimates[].need` and is never shown. The **ready-made workflows** (9–14 per pack) are not counted or named anywhere.
- No icons, no "in use by" (each industry pack has one demo client), no search, uneven card heights (the B2B card has a 90 px hole).
- 390: the same cards stacked, 13 screens tall; internal packs sit between client packs.

**Industry pack, View setup** (`13-industry-pack-setup-hvac-*`). Seen: before a sale or a new client. **P0.**
- Breadcrumb "Packs / HVAC" instead of the shared back link. Title "HVAC setup", then three lines of meta, then a bare row of underlined counts as a menu.
- **The ready-made workflows are missing.** A pack's best asset, 10 workflows for HVAC with plain titles already written (`src/lib/automation/goals.ts`: "Never lose a missed call", "Cut no-shows"), is not on the page.
- Every section is a full-width card at the same weight: 5 pipelines of wrapping stage boxes, 19 fields as a long list, tags as raw keys (`new_lead`, `do_not_contact`), saved lists with machine sentences ("Contacts whose Date added is 7 days ago or later"), and "Things to keep in mind" as key words ("Reg z financing copy", "Gas CO emergency script needs owner counsel insurer signoff"). 3,203 px tall on desktop.
- The pipeline help text explains drag and Move: board instructions on a catalog page.

**Agency HQ** (`10-agency-hq-*`). Seen: every sign-in (it is the landing page). **P0.**
- The intro promises "what needs you", but nothing on the first screen says what needs Renan. The checklist (3 of 4 done) fills the first 600 px with three struck-through steps.
- Six number tiles at the same weight. "Clients needing attention: 4" is a number with no names; the names are in the last column of the table, 1,400 px down. "Collected for clients this month $0.00" is a big zero. Money shows cents on six-figure sums ($142,514.50).
- State deadlines sit in the middle as a large card with gray buttons. Health is a sentence with no card. Errors and an "Install the app on your phone" paragraph close the page: maintainer and setup text on the owner's daily page.
- Clients table: names wrap to three lines ("Clearflow / Plumbing / (Demo)") because ten columns share the width; "Pack" repeats "pack v5"; "Last sync" says "Never" on every row; "Flags" mixes links and plain text.
- 390: six full-width tiles (one screen of numbers), then a table that scrolls sideways with Flags out of sight.

**Clients** (`11-clients-list-*`). Seen: often. **P1.**
- A good `PageHeader`. Then a table whose only row action is **Delete client** on every row: the most dangerous action is the most repeated thing on the page. Time zones in IANA form ("America/New_York"), packs as keys ("law-firm v5"). Tabs "All / Deleted" are underlined links, not the tab style of Workflows.
- 390: names broken over 6 lines, Status column cut off.

**Plans and prices** (`14-plans-and-prices-*`). Seen: rarely, but it is the price list. **P1.**
- 15,622 px. Three help paragraphs, two loose rule lines, then three plans fully expanded with every group, line, module, title and price as open inputs, and the preview beside each. The Save button is at the very bottom.
- Fix: a plan summary per plan (name, monthly, setup, what is included, "Recommended" chip) with **Edit**, opening one plan at a time with a sticky save bar.

**Team** (`15-team-*`). **P2.** Clear. Red **Remove** buttons at full strength on every row, emails wrap ("demo-/owner@…"). "Invite member" sits alone above the table instead of in a `PageHeader`.

**Audit log** (`16-audit-log-*`). **P2.** Every row prints the internal code under the action (`authorization_text.published`, `money.deal_fees.insert`) and "About: workflow #63" with no link. Full UTC timestamps on every row, no day grouping, filters need **Apply**. 390: 9,129 px, columns cut off.

**State rules** (`17-state-rules-*`). **P2.** 5,170 px: twelve states, each a full card of eight rows and a research note in small print. Owners need "which states matter to my clients and what to do". Fix: a table (state, law, who must register, last verified) with a row that opens the details.

**Incidents** (`18-incidents-*`). **P3.** Empty is fine; "No incidents recorded." should use `EmptyState`, and "Record an incident" should be the page's primary button, not a collapsed card.

**My tasks** (`19-my-tasks-*`). **P3.** Good empty state. The client filter needs **Apply**.

**Alerts, New client** (`19b-alerts-*`, `19c-new-client-*`). **P3.** Raw `page-title` headers, no intro sentence.

### Client side

**Home** (`20-home-*`). **P2.** The best page. Small issues: the usage line ("Written replies and drafts: 1,275 of 1,500") sits above everything; "New leads this week 11" shows twice (Today card and tile); finished checklist steps keep full height with strikethrough; the second "Find anything" button repeats the top bar.

**Contacts** (`21-contacts-*`). Seen: daily. **P0 on a phone, P1 on desktop.**
- Desktop: emails and phones wrap mid-word ("tasha.pemberton@example.c / om") because six columns share the width. Tags are raw keys. "Owner" prints an email. Filters (search, tag, owner, segment) need **Search** and **Apply**: two buttons for one filter bar. Names underlined.
- 390: the table squeezes to one letter per line, 6,206 px tall. This is the worst mobile screen in the app.

**Contact page** (`22-contact-page-*`). Seen: daily. **P1.**
- The only header action is a red **Delete contact**. The things people come to do (send a message, add a note, create a task, new deal) are collapsed rows with chevrons inside three different cards.
- Three columns of 11 cards. The invoice card shows 7 equal outline buttons per invoice (Send, Change, Mark as sent, Make a copy, Void, Remove, Record a payment). "Opportunities" (should be "Deals"). The timeline shows only stage changes. Label column too narrow: "Equipment / install year", "Home size (sq / ft)".
- 390: 4,064 px, one long column; Delete is still the first button.

**Deal page** (`23-deal-page-*`). **P1.** No primary action. "Move to stage" is a select plus a gray **Move** that looks disabled; "Save owner" a second select-and-button. "Edit opportunity". No picture of where the deal sits in its pipeline (a `stage-rail.tsx` component exists).

**Deals board** (`24-deals-board-*`). Seen: daily. **P1.**
- Every card spends half its height on a stage `<select>` and a **Move** button, plus an "Open" chip that every card on an open board carries. The help line "drag or choose a stage and press Move" appears twice. The stage summary strip repeats the column headers with truncated names. At 1440 only 4½ columns fit.
- There is no **New deal** button: "Add a deal from a contact's page."
- 390: one column visible, the rest scroll sideways inside the board (acceptable for a board), but the cards are mostly form controls.

**Reviews** (`25-reviews-*`). **P2.** Good empty state, but no button: "Connect Business Profile … in Connection settings" should be a **Connect Business Profile** button.

**Payments** (`26-payments-invoices-*`). **P1.** No **New invoice** button anywhere on the page (invoices start from a contact). Statuses are plain words, not chips. Invoice numbers are not links. Filters need **Apply**. "Transactions: No payments yet." is a bare line. 390: the table is cut off at the right edge (Due, Total, Status out of view).

**Documents** (`27-documents-*`). **P2.** No primary action ("Send one from a contact or a deal"). A row says "Not sent yet" and offers **Send again**, which contradicts itself. Filter needs **Apply**.

**Approvals** (`28-approvals-*`). **P3.** Fine. "0 messages waiting for you." repeats the empty state under it.

**Settings** (`400`–`416-settings-*`). **P2.** The home is good (Task 96). Inside:
- Pipelines: 6,002 px; every stage carries Up, Down and a red **Delete**, plus a "Rename …" disclosure.
- Fields: each shows its internal key in monospace (`Key property_type`).
- Connections: long paragraphs per provider (Google has six lines of rules before its button).
- Payment providers: a 1,482 px single form with a Save per section.
- Registrations, Fees, Authorizations and Vault log return a bare **404** for a non-funding client when reached by URL (they are not in its menu, but the palette or an old link can land there). Say "Only for funding clients" instead.

### Funding (Trifecta Funding)

**Funding HQ** (`30-funding-hq-*`). **P1.** No intro sentence or primary action. Ten tiles, six of them $0 or 0. The things to act on (stuck files, state deadlines, upkeep, vault alerts) come after the numbers, each in its own card with a bullet list. The lenders table overflows at 1440 (the last column is cut: "Conditions per dea"); "no submissions" repeats across three columns.

**Funding deal** (`31-funding-deal-*`). **P1.** Same layout problems as the deal page, plus a readiness checklist written as bullet lists of "not entered yet", and 40 empty custom fields behind a button. The label column wraps "State (business: principal place of business; personal: where the person lives)" over seven lines.

**Lenders** (`32-funding-lenders-*`). **P1.** 20 rows where 17 say "Not applied yet — see how to join", "not stated", "not stated", "No". **Add a lender** is a collapsed card at the very bottom; "Load the programs from the research" sits inside the table card. Fix: tabs "Working with (2) · Not applied (17) · Paused (1)", a search, and **Add a lender** in the header.

**Lender page** (`33-funding-lender-*`). **P1.** The Status card has four buttons, two of them dark primaries (**Pause**, **Offboard**): the strongest-looking actions on the page are the ones that take a lender out of matching. Agreement files in a narrow card break file names one syllable per line ("lende / r-agr / eeme / nt-1.p / df"). "not stated" ten times.

**Programs** (`34-funding-programs-*`). **P2.** 5,576 px of identical program cards; each repeats the same help sentence ("Tracks the application as a deal in Lender programs…"). "Open now: No program has every gate met yet." is the first thing and says nothing to do.

**Broker profile** (`35-funding-profile-*`). **P3.** A clean form. "Computed figures" is one dense sentence of facts; split it into four small figures.

**Partners, Partner, Commissions** (`36`–`38-*`). **P3.** The best funding pages. Two notices stacked (no email account, workflow tip) above a "Referrals to check" card that says "Nothing to check."; the "Add a partner" form is always open below the table even though the header has **Add a partner**.

### Public pages and sign-in

**Sign-in, MFA** (`01-sign-in-*`, `02-mfa-1440.png`). Clean; see the files.
**Invoice link** (`60-public-invoice-*`), **signing link** (`61-public-sign-*`), **document link** (`62-public-documents-*`), **partner sign-in and portal** (`63`–`68-*`): see the section "Public pages" at the end of this file, written after their screenshots.

---

## 2. Shared problems: one component fix, many screens

| # | Problem | Component(s) to fix or add | Screens it fixes |
|---|---|---|---|
| S1 | Tables squash on a phone (one letter per line, cut-off columns) | `.data-table` in `src/app/globals.css` + a new `src/components/ui/data-list.tsx` (`DataList`: a table on ≥ 768 px, stacked rows under it: first column as the title line, chosen columns as a meta line, the rest hidden), the pattern `workflow-list.tsx` already uses | Contacts, Clients, HQ, Payments, Documents, Audit log, Team, Lenders, Funding HQ lenders, lender files, Partners, Commissions, Access (13) |
| S2 | No `PageHeader` (raw `h1`, intro as a rule paragraph, primary action missing or floating) | `src/components/page-header.tsx` (exists) applied to `agency/audit`, `agency/incidents`, `agency/offer`, `agency/state-rules`, `agency/team`, `alerts`, `clients/new`, `contacts/import`, `funding`, `funding/lenders`, `funding/profile`, `funding/programs`, `packs`, `packs/[key]/[version]` | 14 pages |
| S3 | Empty and none states written as bare `<p className="meta">No … yet</p>` (44 places) | `src/components/empty-state.tsx`: add an optional `action` (one button), and a `compact` variant for inside a card | Payments transactions, Incidents, Reviews (button), Documents, contact/deal cards, Programs "Open now", Referrals to check, Vault alerts |
| S4 | Two pill components and plain-text statuses | Keep `src/components/ui/chip.tsx` as the one pill; make `status-badge.tsx` a thin wrapper over `Chip` (tone + icon map); use it for invoice and document statuses | Payments, Documents, HQ, Clients, Lenders, deal pages |
| S5 | A row of equal buttons where one action matters (7 on an invoice, Up/Down/Delete on every stage, Delete on every client row, Pause/Offboard as primaries) | A `RowMenu` (⋮) from `src/components/ui/dropdown-menu.tsx` (exists, used by the workflows list) holding rare and destructive actions; one visible primary per row | Contact invoices card, Clients, Team, pipeline settings, fields settings, lender status card, deal board cards |
| S6 | Filters that need **Apply** / **Search** | A `FilterBar` that submits on change (debounced text, native selects with `onChange` → `router.replace`), keeping the GET form as the no-JS fallback; the term stays out of the URL where R48 applies (contacts search already POSTs) | Contacts, Payments, Documents, Audit log, My tasks |
| S7 | Raw keys on screen | One `humanize(key)` in `src/lib/format.ts` for tags ("do_not_contact" → "Do not contact"); a `TagChip`; hide field keys in Settings → Fields behind "Details"; audit actions show the sentence only, the code in a tooltip; compliance flags get a `label` and `note` in pack data (`packs/overlays/*.json`, schema `compliance_flags` as objects or a label map in `src/lib/packs/describe.ts`) | Contacts, contact page, pack setup, Settings fields, Audit log |
| S8 | Number tiles at equal weight, zeros included | `KeyNumbers` (`dashboard-panels.tsx`) and `HqNumbers` (`hq-panels.tsx`): at most 4 tiles, whole dollars over $10,000, a zero tile shows its sentence ("No fees invoiced yet") at meta size instead of a big $0 | HQ, Funding HQ, Home |
| S9 | "Needs you" scattered (flags column, stuck files card, deadlines card, upkeep card) | A shared `AttentionList` (icon tile by kind, client name, one sentence, one button), fed by `lib/hq/flags.ts`, `lib/funding/deadlines.ts` and the funding stuck/upkeep loaders | Agency HQ, Funding HQ, Home (workflows needing attention) |
| S10 | Collapsible "› Add note" rows used as the main way to act | Keep `collapsible.tsx` for secondary forms; promote each card's main action to a small button in the card header ("New task", "Book", "New invoice") | Contact page, deal page, funding deal, lender page |
| S11 | Mobile top bar shows the client name, not the page | `src/components/top-bar.tsx` mobile title: the page title (from `PageHeader`) with the client in the menu | Every client page on a phone |

## 3. Ranked fix list for Task 98

Each batch is a separate review round. Batch 1 is the worst and most seen. "Done" is written so Renan can check it by looking.

### Batch 1: the agency's front door (Industry packs, Agency HQ) — mocks in `../mocks/98/`

| Part | What | Files | Size |
|---|---|---|---|
| 98-1a | Industry packs list: `PageHeader` "Industry packs" + **New client**; search as you type; **Industries** as cards (icon, "In use · N clients", "Helps with" from `roi.estimates[].need`, up to 3; "10 ready-made workflows · 5 pipelines · 19 fields"; **Use for a new client**); **General starting points** as compact rows; **Trifecta only** collapsed at the bottom | `src/app/(app)/packs/page.tsx`, `src/components/pack-sections.tsx` (`PackSummary` gains workflows first; a new `PackCard`), `src/lib/packs/describe.ts` (`packSummary` counts workflows; a `packHelps(def)` reading `roi.estimates[].need`; an icon map per pack key), clients-per-pack count from `clients.pack_key` | M |
| 98-1b | Pack setup page: back link "← Industry packs"; title is the pack name with its icon; one sentence; meta line (version, published, built on, used by); **Use for a new client**; a sticky "On this page" list on desktop, chips on a phone; "What it helps with" band; **Ready-made workflows** grouped by goal using `templateGoal()` (title, "When …" bold + rest, step count); pipelines as numbered stage pills with Won/Lost chips, first two open; fields as two short lists with "Show all"; tags as words; saved lists as name + short sentence; "Keep in mind" with labels and one line each | `src/app/(app)/packs/[key]/[version]/page.tsx`, `src/components/pack-sections.tsx` (new `PackWorkflows`, `PackHelps`; `PackPipelines`, `PackFields`, `PackTags`, `PackSavedLists`, `PackKeepInMind` restyled), `src/lib/automation/goals.ts` (reused, unchanged), `src/lib/format.ts` (`humanize`), `packs/overlays/*.json` + `src/lib/packs/schema.ts` or a label map in `describe.ts` for flag labels (copy for Renan to approve) | M |
| 98-1c | Agency HQ: `PageHeader` with **New client**; the agency checklist collapses to one line once 1+ step is done ("3 of 4 done. Next: …" + its button + "Show all steps"); a **Needs you** list first (billing past due, workflow failing, overdue work, stuck funding files, state deadlines, onboarding slow, renewals, sync failed), each with one button; 4 number tiles (MRR, Won for clients with "collected" as its sub-line, New leads, Renewals); the clients table with client + "pack · city" in one cell, Billing chip, fee, leads, open, won, and a **Needs** column of chips or "All good"; Last sync shown only as a "Sync failed" chip; stacked rows on a phone; Health and Errors become one "System health" line at the bottom (owners), with errors behind "Details"; the install-the-app paragraph moves to the account menu | `src/app/(app)/hq/page.tsx`, `src/components/hq-panels.tsx` (`HqNumbers` to 4 tiles, `HqTable` columns and mobile rows, `FlagList` to chips), new `src/components/attention-list.tsx` (S9), `src/components/hq-health.tsx` (one line), `src/components/getting-started.tsx` (a `compact` mode), `src/components/funding/deadlines.tsx` (deadline lines feed the attention list; the card stays on Funding HQ) | M–L |
| 98-1d | The table-to-rows component (S1) and `PageHeader` on the remaining agency pages (S2): Team, Audit log, State rules, Incidents, Plans and prices (header only), Alerts, New client | new `src/components/ui/data-list.tsx`; `globals.css`; the seven agency `page.tsx` files | M |

**Done when (batch 1):**
1. Packs: the page is titled "Industry packs", the same as the menu. The first screen at 1440 shows the five industry packs, each saying in words what it helps with and how many ready-made workflows it brings. Credit repair and Funding brokerage are not among them; they sit in a closed "Trifecta only" row at the bottom. Typing "roof" shows only Roofing.
2. Pack setup: "Ready-made workflows" is the first section after "What it helps with" and lists all 10 HVAC workflows with their plain titles ("Never lose a missed call") grouped by goal. No raw key is on the page (no underscores, no "Reg z"). The first screen at 1440 shows what the pack helps with and the first ready-made workflows; the last three pipelines, the extra fields and saved lists are closed behind "Show all".
3. HQ: the first screen at 1440 shows "Needs you" with Clearflow's past-due fee and failing workflow, the Texas deadline, the stuck funding file, Hartley & Cole's slow onboarding and Summit's renewal, each with one button that goes to the place to fix it. The finished agency checklist takes one line. No tile shows a big $0. No client name wraps in the table. "Install the app" and the Errors list are not on the page body.
4. At 390, none of these three pages scrolls sideways (`scrollWidth <= 390`), the clients list on HQ is stacked rows, and the primary button is pinned at the bottom.
5. Team, Audit log, State rules, Incidents, Plans and prices, Alerts and New client each open with `PageHeader`: title, one sentence, and the page's primary action on the right.
6. axe passes on all of them (existing `design.spec.ts` / `navigation.spec.ts` pattern); every new colour pair is in `contrast.test.ts`.

### Batch 2: the daily client screens (Contacts, contact page, deal page, deals board, Payments)

| Part | What | Files |
|---|---|---|
| 98-2a | Contacts: `DataList` (stacked rows on a phone: name, phone, tags as chips); tags humanized; owner as a name or initials; filters apply on change (S6); names not underlined in rows (the whole row is the link) | `src/components/contact-table.tsx`, `contact-list.tsx`, `app/(app)/clients/[clientId]/contacts/page.tsx` |
| 98-2b | Contact page: header actions **Send a message** (primary), **Add note**, **New task**, ⋮ (Edit, Change time zone, Delete contact); two columns (left: details, custom fields, consents and DND as one "Contact rules" card; right: an activity timeline with notes, messages and stage changes); the invoice card uses one action per invoice plus ⋮; "Opportunities" → "Deals" | `app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx`, `contact-sections.tsx`, `invoice-actions.tsx`, `delete-contact-button.tsx` |
| 98-2c | Deal page: the stage rail across the top (`stage-rail.tsx`) with **Move to next stage** as the primary and the select in ⋮; owner as an inline select that saves on change; "Edit deal" | `app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx`, `move-stage-form.tsx`, `stage-rail.tsx`, `opportunity-form.tsx` |
| 98-2d | Deals board: cards show name, contact, value, owner initials, days in stage; the stage select and Move go into a ⋮ "Move to…" menu (keyboard path kept); no "Open" chip on open deals; the summary strip goes (column headers carry the totals); a **New deal** button (pick or create a contact in a dialog) | `pipeline-board.tsx`, `board-card.tsx`, `move-buttons.tsx`, `app/(app)/clients/[clientId]/pipelines/page.tsx`, a new `new-deal-dialog.tsx` |
| 98-2e | Payments: **New invoice** in the header (pick a contact); statuses as chips; invoice numbers link to the invoice; filters on change; `DataList` on a phone; Transactions empty state with a sentence | `app/(app)/clients/[clientId]/invoices/page.tsx`, `invoice-list.tsx` |
| 98-2f | Mobile top bar shows the page title (S11) | `top-bar.tsx`, `page-header.tsx` |

**Done when:** at 390, Contacts is under 3,500 px for 32 contacts (6,206 today) and no word breaks mid-word; the contact page's first button is "Send a message" and "Delete contact" is only in the ⋮ menu; the deal page shows where the deal is in its pipeline before any form; a board card is at most 4 lines with no select on it; Payments has a "New invoice" button and coloured status chips; no page uses the word "Opportunity" on screen.

### Batch 3: funding staff screens

| Part | What | Files |
|---|---|---|
| 98-3a | Funding HQ: `PageHeader`; `AttentionList` first (stuck files, deadlines, upkeep, vault alerts only when there are some); at most 4 tiles; the lenders table as `DataList`, "no submissions" said once per row | `app/(app)/clients/[clientId]/funding/page.tsx`, `components/funding/hq-panels.tsx`, `deadlines.tsx` |
| 98-3b | Lenders: tabs with counts (Working with, Not applied, Paused); search; **Add a lender** in the header; "Load the programs" as a secondary header action | `funding/lenders/page.tsx`, `lender-form.tsx` |
| 98-3c | Lender page: status as a chip in the header with one next step ("Mark as applying"); Pause and Offboard in ⋮ with confirm; files as a list (name, type, date, Open); "not stated" fields collapsed under "Add details" | `funding/lenders/[lenderId]/page.tsx`, `agreement-form.tsx`, `vault-panel.tsx` |
| 98-3d | Programs: one help sentence at the top, cards without the repeated sentence, "Open now" as an empty state with what to do | `funding/programs/page.tsx`, `program-card.tsx` |
| 98-3e | Funding deal: readiness as a progress figure with the blockers as action rows; label column widened; the same header actions as 98-2c | `opportunities/[opportunityId]/page.tsx`, `readiness-card.tsx` |

**Done when:** Funding HQ's first screen names the stuck file and the deadlines; no tile shows $0 at full size; the lenders table fits 1440 without a cut column; on the lender page Pause and Offboard are not visible until ⋮ is opened; file names never break mid-word.

### Batch 4: agency admin and settings depth

| Part | What | Files |
|---|---|---|
| 98-4a | Plans and prices: a summary card per plan with **Edit**; one plan open at a time; a sticky save bar; the three help paragraphs become one sentence plus "How proposals use these prices" behind a disclosure | `app/(app)/agency/offer/page.tsx`, `offer-form.tsx` |
| 98-4b | Clients list: row ⋮ (Open, Delete client) instead of a Delete button on every row; time zone as "Chicago (Central)"; pack as its name; tabs styled like Workflows with counts | `client-list.tsx`, `app/(app)/clients/page.tsx` |
| 98-4c | Audit log: rows grouped by day, the action sentence only (code in a tooltip), "About" links to the record when it still exists; filters on change | `app/(app)/agency/audit/page.tsx` |
| 98-4d | State rules: a table (state, law, who registers, offers covered, last verified), each row opens its details | `app/(app)/agency/state-rules/page.tsx`, `rules-forms.tsx` |
| 98-4e | Settings depth: pipelines stages with drag handle + ⋮ (Rename, Move up/down, Delete); field keys hidden; Connections rows collapsed to status + Connect (the form opens on demand, as `direction.md` §3.5 already says); the four funding-only settings URLs say "Only for funding clients" instead of 404 | `pipeline-editor.tsx`, `fields-editor.tsx`, `connections-panel.tsx`, `settings/{registrations,fees,authorizations,vault-log}/page.tsx` |

**Done when:** Plans and prices is under 2,000 px with all plans closed; no Delete or Remove button is visible in a list row without opening a menu; Audit log shows no dotted code on screen; State rules fits in one screen of rows at 1440; Settings → Pipelines for HVAC is under 2,500 px.

### Batch 5: polish

- Empty states (S3) in the 44 places, each with its one action.
- `StatusBadge` over `Chip` (S4).
- Home: the usage line moves into Plan and shows site-wide only at 90%; finished checklist steps collapse; no duplicate "New leads".
- Signing editor: the signer colour as a dot, not a 6 px side stripe (detector finding).
- Documents: "Not sent yet" offers **Send**, not **Send again**.
- Seed the demo with 3 invoices, 1 signing request and 1 partner so Get paid and Partners never open empty in a demo (`scripts/seed-demo.ts`).

**Done when:** no screen shows a bare "No … yet" line without a next step, and a fresh `demo:seed` shows invoices on Northside's Payments page.

## 4. Batch 1 mockups

In `../mocks/98/` (source `../mock-src/98-batch1.mjs`, renderer `98-batch1-render.mjs`):
- `mock-98-packs.html` + `-1440.png`, `-390.png`: Industry packs.
- `mock-98-pack-setup.html` + PNGs: HVAC setup.
- `mock-98-hq.html` + PNGs: Agency HQ.

They use the real seeded data (pack needs from `roi.estimates`, HVAC workflows from `goals.ts`, HQ flags and figures from the demo agency). The pinned bottom button in the 390 PNGs appears mid-image because full-page screenshots draw fixed elements at the first viewport's bottom; on a phone it sits at the bottom of the screen. Two pieces of new copy need Renan's yes: the plain "Keep in mind" labels for compliance flags (the mock shows four examples), and the one-line purpose under each "Helps with" item on the setup page.

## Persona red flags

**Renan, owner, on Agency HQ every morning.** Signs in, sees three crossed-out checklist steps and six tiles. Has to scroll to the bottom of the table to learn that Clearflow's payment failed. Opens Industry packs to show a prospect "what you get" and the page answers with "19 fields · 12 tags".

**Dana, office manager at the law firm, on a phone between calls.** Opens Contacts: names break one letter per line. Opens a contact: the first button is red "Delete contact". Wants to text the client: "Send a message" is a collapsed row in the middle card.

**Alex, agency staff on a laptop.** On the board, each card's half is a select and a Move button; there is no "New deal". On Payments, there is no "New invoice". Both start from a contact page they must find first.

**Ashley, funding staff.** Lenders: 17 of 20 rows say "Not applied yet — see how to join · not stated · not stated · No". On a lender, the two dark buttons are Pause and Offboard.

## Minor observations

- Money shows cents on large figures everywhere ($142,514.50, $520,000.00 on HQ). Whole dollars above $10,000 read faster; invoices keep cents.
- Underlined links for every name in every table make rows noisy; Workflows uses plain bold names with the row as the link.
- The sidebar's pinned Settings / Agency HQ block is cut at the bottom at 1440×900 on a funding client (the menu is taller than the window).

## Questions to consider

- What if every page answered "what needs me here?" before "what are the numbers?"?
- Does an owner ever need a pack's tag count, or only "what will this do for my client, and what will my client see on day one"?
- Should HQ, Funding HQ and Home share one "Needs you" component so the same problem reads the same everywhere?
- If deals and invoices can only be started from a contact, should Contacts' row menu offer "New deal" and "New invoice"?

## Public pages (customers, signers, partners)

These are the pages people outside the business see, so they carry the brand. All fit 390 without sideways scroll (`scrollWidth` 390 on every one).

- **Sign-in and MFA** (`01-sign-in-*`, `02-mfa-1440.png`). **P3.** Clean and calm. The card is small in a large gray field; a one-line purpose ("Sign in to run your clients' CRM") and the brand mark at a larger size would make it feel finished.
- **Invoice link** (`60-public-invoice-*`). **P2.** Correct and readable, but it looks like a plain document: the business name is body text, the status is the word "Open" in small print, and the amount due is the last line of a small totals block. Make **Amount due $485.00 · Due Oct 29** the largest thing on the page, the status a chip, and the business name a heading (with its logo when set). With a payment provider connected, the pay button belongs next to the amount.
- **Signing link** (`61-public-sign-*`). **P2.** The document box was still a blank gray area 4 seconds after load in the capture (the PDF draws in the browser): give it a loading line ("Loading the document…") and a fallback link at the top. Six numbered legal paragraphs come before the signature box; keep them, but put "I agree" and "Type your name" right after a one-line summary, with the six points in a disclosure.
- **Document link** (`62-public-documents-*`). **P3.** Clear: two status chips, plain authorizations with "I agree" boxes, one upload card. The file input is the browser's native "Choose File / No file chosen"; a drop zone with "Choose a file" matches the rest.
- **Partner sign-in and portal** (`63`–`68-*`). **P3.** The best-designed public pages (Task 94): welcome, one primary "Refer a business", copyable link, clean empty states, a plain referral form. Keep as the model for the invoice and signing pages.
