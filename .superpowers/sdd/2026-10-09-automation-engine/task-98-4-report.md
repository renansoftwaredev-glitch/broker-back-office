# Task 98 batch 4 report: agency admin pages and settings depth (lane 2)

**Status: DONE_WITH_CONCERNS** (concerns at the end; none blocks review)

## Branch and commits

`feat/lane2t` from origin `feat/automation-engine` at **851fdc60** (checked before the switch), in `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`
(stack 563xx, app 3200). `db reset` + `seed:packs` (13 seeded) + `demo:seed` (6 clients) before the work. **Pushed:** `origin/feat/lane2t` = 755f2f27.

| Hash | Part | Subject |
|---|---|---|
| 41520e50 | 98-4b | feat(design): Clients list rows with a menu, packs by name, time zones in words, tabs with counts |
| 9c229f09 | 98-4c | feat(design): the Audit log by day, in sentences, with About linked to the record |
| d58d463c | 98-4d | feat(design): State rules as one table row per state, each opening its details |
| 23f0cd8f | 98-4e | feat(design): Settings depth: stages with a handle and a menu, field keys behind Details, one row per connection (C01, C124, C125) |
| 755f2f27 | 98-4a | feat(design): Plans and prices as plan summaries that open one at a time, with a save bar |

No migration, no SQL, no RLS, money or engine change, no new dependency. Fee and price values appear only where they did (Plans and prices stays
owners and admins only; no fee reached a new page). Nothing under `supabase/`, `.superpowers/`, `tests/unit/scripts/demo-safety.test.ts` was staged.
Shared e2e files carry several parts' edits, so each went with the last part it covers (team.spec with 98-4c, rules.spec with 98-4d, plans.spec
with 98-4a); `tests/e2e/helpers.ts` (auditRows, openConnection, changeButtons, openPart) went with 98-4c.

## Mocks (first)

`LEDGER\design\mocks\98-4\`: `mock-98-4-plans` (all closed), `mock-98-4-plans-open` (Growth open), `mock-98-4-clients` (row ⋮ open),
`mock-98-4-audit`, `mock-98-4-pipelines` (HVAC, a drop line shown), `mock-98-4-connections` (Twilio's Connect open), each `.html` +
`-1440.png` + `-390.png`. Source `design\mock-src\98-batch4.mjs`, renderer `98-batch4-render.mjs`, `base-lane2.mjs` (base-local with lane 2's
node_modules and brand files). Real demo data from lane 2's stack on 2026-10-17: the six demo clients and their zones and packs, the saved offer
(Starter $497, Growth $997, Complete $2,297; AI Plus $50, AI Pro $97; booking link and reply email blank), today's audit rows, Northside's five HVAC
pipelines with their 37 stages, its nine connection cards. Two mock rows of the audit ("Thursday" and the Northside stage change) are
illustrative; the demo writes every row on the seed day. Built to the mocks; differences under Deviations.

## Parts

| Part | Asked | Done | Where |
|---|---|---|---|
| 98-4a | Plans and prices: a summary per plan with Edit; one plan open at a time; a sticky save bar; one sentence plus "How proposals use these prices" behind a disclosure; prices editable, an edit never changing a client's fee | **Done** | `components/offer-form.tsx`, `app/(app)/agency/offer/page.tsx`, new `lib/proposals/offer-sections.ts` |
| 98-4b | Clients: row ⋮ (Open, Delete client), time zone "Chicago (Central)", pack by name, tabs like Workflows with counts; Delete keeps its confirm and 30-day words | **Done** | `components/client-list.tsx`, `app/(app)/clients/(list)/page.tsx`, `lib/time.ts` (`zoneWords`), new `components/ui/row-menu.tsx` |
| 98-4c | Audit log: by day; the sentence only, code in a tooltip; About links to the record while it exists; filters on change; labels from `labels.ts`; no dotted code on screen | **Done** | `app/(app)/agency/audit/page.tsx`, `lib/audit/labels.ts`, `components/ui/data-list.tsx` (`group`), `globals.css` |
| 98-4d | State rules: a table (state, law, who registers, offers covered, last verified), each row opening its details; words and data unchanged | **Done** | `components/funding/rules-forms.tsx` (`StateRulesTable`), `app/(app)/agency/state-rules/page.tsx` |
| 98-4e | Stages: drag handle + ⋮ (Rename, Move up/down, Delete), keyboard moves kept | **Done** | `components/pipeline-editor.tsx`, `delete-stage-button.tsx` (`DeleteStageDialog`), `use-reorder.ts` (`place`; `move(…, focus)`), settings `pipelines/page.tsx` |
| 98-4e | Field keys behind "Details" | **Done** | `components/fields-editor.tsx` |
| 98-4e / C125 | Connections one row per provider: status + Connect, the form on demand (direction §3.5) | **Done** | `components/connections-panel.tsx`, new `components/connection-row.tsx` |
| 98-4e | Registrations, Fees, Authorizations, Vault log say "Only for funding clients" instead of a 404 | **Done** | new `components/funding-only.tsx`; the four `layout.tsx` and `page.tsx` |
| C01 | A Stripe row on a client later moved to funding or credit repair still shows Disconnect | **Done** | `connections-panel.tsx`; e2e `payments.spec.ts` (new test); unit `stripe-card.test.ts` |
| C124 | SecretBox "I have copied it" a real button | **Done** | `components/webhook-endpoints.tsx` (secondary button with a check icon) |
| Done when | No Delete or Remove button in a list row without opening a menu | **Done** on the batch's pages, plus Team (Remove) and Closed days (Delete) | `team-table.tsx` (`DialogButton menu`), `closed-days-form.tsx` |

### What each part does now

- **98-4a Plans and prices.** "Plans": three summary cards (name, "Recommended on proposals" chip when marked, monthly fee large, setup fee,
  "Option B on every proposal" / "Option A when you pick it", modules and AI tier, usage, the line check in green with a tick when the lines match
  the fee, amber otherwise) with **Edit**. "Add-ons, terms and answers": one row each for Add-ons, AI add-on, Services, Annual prepay, Guarantee,
  Terms, Proof and Approved answers, each with a one-line summary from the form (Terms carries an amber chip "Needs a booking link and reply email
  to send options" while either is blank) and **Edit**. One part opens at a time (Close, aria-expanded/aria-controls); the editors stay in the page
  while closed (`hidden`), so typing is kept, Save sends everything, and the previews follow every keystroke as before. A failed save opens the
  first part, in page order, holding a field in error (`firstSection`, then useSubmit focuses its first invalid field); a closed part with an
  error says "Check this". The save bar sticks to the bottom of the window (pinned on a phone), says "Unsaved changes" after an edit and "Saved."
  after a save. Admins see **View** and every control disabled. The help moved behind "How proposals use these prices" (the same three
  paragraphs). Prices stay editable; plans.spec "changing a plan's price leaves an existing client's fee as it was" passes.
- **98-4b Clients.** A DataList: Client (bold row link), Industry pack (its name), Time zone ("Chicago (Central)"), Status chip, and for owners a ⋮
  "More actions for <client>" with Open and Delete client (the existing typed-name dialog, 30-day words, signed-document line; Cancel gives focus
  back to ⋮). All / Deleted are tab links with counts (owners only, as before). New client is pinned at the bottom on a phone. Deleted's pack shows
  by name too.
- **98-4c Audit log.** One table, rows under their UTC day ("Today, Oct 17, 2026", "Yesterday, …", "Wednesday, Oct 14, 2026"); columns What
  happened (the sentence, with the code as `title` and `data-code`), Time ("8:17 PM"), Who, Client, About. About names a workflow, lender or partner
  by name and links it while it exists (a workflow in Deleted is not linked), a client to its Home, a member to Team, and a settings change to the
  page it lives on (Pipelines, Fields, Connections, Billing, Plan, Authorizations, Documents, Plans and prices); anything else reads in words
  ("Fee line #1"). "Show changes" stays under About. A code with no label yet reads "Another change". Filters apply as chosen (FilterForm, no Apply).
- **98-4d State rules.** Columns State, Law, Brokers register, Offers covered, Last verified (the rule's own words and values). The state's name
  is a button stretched over the row (row-link) with aria-expanded; it opens a row under it holding the rest of the rule (a region named by the
  state): Law, Offers covered, Products, Who discloses, Brokers register, Disclosures kept, Notes, Source · Last verified.
- **98-4e Pipelines.** Each stage is a 40 px row: grip (pointer only; hidden on a phone), its place, its name (h3), a Won/Lost chip (an open stage
  says "Open stage" to a screen reader only), and ⋮ "More actions for stage <name>": Rename (a small form under the row, focus to the name; Close or
  a save gives focus back to ⋮), Move up, Move down (disabled at the ends; focus stays on that stage's ⋮ after the move, with "Moved … down, now 2
  of 8." announced), Delete stage (the existing dialog, now opened from the menu; Cancel gives focus back to ⋮, a delete focuses the pipeline's
  heading). Dragging a row onto the upper or lower half of another saves the new order through the same `reorderStages` action ("Moved New Lead to
  3 of 8."). Each pipeline has ⋮ "Rename pipeline". Two pipelines per row from 1280 px. **Fields:** the type ("Dropdown, required") with
  "Details" on the same line; the key is inside it. **Connections:** a card "Connections" with one row per account: icon tile, name, the first
  sentence of what it does (the rest opens under the row), status chip, and the action: Google and Stripe keep their one-press **Connect Google** /
  **Connect Stripe** in the row (Task 20's two clicks), plus **Details**; Twilio, Resend, Authorize.net and Calendly get **Connect** (or **Manage**
  once connected) that opens the form and its facts; webhooks get "Add below" to the Webhooks card; staff get **Details** only. **C01:** a card the
  pack hides (Stripe, Twilio on funding and credit repair) now shows while an account is connected, with the sentence "This client's industry pack
  does not use Stripe. Disconnect it to remove the access it still has." and only Disconnect (Twilio: its own controls); with no connection it stays
  hidden. **C124:** "I have copied it" is a secondary button with a check icon. **Funding-only pages:** on a non-funding client, Registrations,
  Fees, Authorizations and Vault log render "Only for funding clients" (EmptyState: "<State registrations / Default fees / Authorization texts /
  Vault access logs> belong to funding clients. This client uses another industry pack, so it has none." + "Back to Settings") with status 200;
  a funding client's role checks (staff on Fees, Vault log, Authorizations) still answer 404.

## "Done when" (audit batch 4 and the brief)

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Plans and prices under 2,000 px with all plans closed | **Pass** | 1,253 px at 1440 (15,205 before); 2,130 at 390 (23,492). `built/98-4/14-plans-and-prices-1440.png` |
| 2 | No Delete or Remove button visible in a list row without opening a menu | **Pass** | Clients (⋮), pipeline stages (⋮), Team (⋮ "Remove from the team"), Closed days (⋮). client-trash.spec, settings.spec, team.spec assert no such button in a row. |
| 3 | Audit log shows no dotted code on screen | **Pass** | team.spec reads every row's `data-code` and checks the table's innerText holds none of them; pages.test checks the codes are the tooltip only |
| 4 | State rules fits one screen of rows at 1440 | **Pass** | 900 px at 1440 (5,082 before): all 11 loaded rules in the first screen. `17-state-rules-1440.png` |
| 5 | Settings → Pipelines for HVAC under 2,500 px | **Pass** | 1,694 px at 1440 (6,002 before); 2,630 at 390 (7,926). `403-settings-pipelines-1440.png` |
| 6 | C01 Disconnect proven by an e2e | **Pass** | payments.spec "a Stripe account still connected on a credit-repair client keeps its row, with Disconnect only": the client is made on HVAC, Stripe connected, then moved to credit repair (the database refuses a new Stripe row on that pack, CR035 lets a pack move in); the row shows Connected, no Connect or invite, the sentence, axe; Disconnect → "Yes, disconnect Stripe" → the status line has focus, the connection is gone, the Stripe mock was told, and the row is hidden again on reload |
| 7 | axe finds no violations | **Pass** | The screenshot run's axe pass printed "none" for all 15 shots at 1440 and 390; axe also in client-trash, rules, team, plans, proposals, payments, navigation, settings specs |
| 8 | No sideways scroll at 390 on any changed page | **Pass** | scrollWidth 390 on every 390 shot (shots-log.txt); client-trash.spec at 375 |

## Screenshots

`LEDGER\design\built\98-4\`: the audit's names, each `-1440.png` and `-390.png`, full page: `11-clients-list`, `14-plans-and-prices`, `15-team`,
`16-audit-log`, `17-state-rules`, `403-settings-pipelines`, `404-settings-fields`, `406-settings-connections`, plus `11b-clients-row-menu` (⋮
open, viewport), `14b-plans-and-prices-growth-open`, `17b-state-rules-texas-open`, `403b-settings-pipelines-stage-menu` (viewport),
`406b-settings-connections-twilio-open`, `407b-settings-registrations-not-funding`, `409b-settings-fees-not-funding`. **Before** shots of the same
pages from the same stack before any change are in `built\98-4\before\` (the audit's own are in `design\audit-2026-10-15\`). `shots-log.txt` in both
folders has each page's status, height, scrollWidth and axe result. Northside (HVAC) for the settings pages; a temporary owner of the demo agency
(created and deleted by a temporary spec kept outside the repo, never staged). The save bar and the pinned buttons draw mid-image in full-page
shots (a sticky or fixed element), as in earlier batches. The after shots were taken from the final code (nothing changed after them) before the full e2e run;
the retake planned after it failed at its setup (demo:reset gives the demo agency a new id) and lane 1 then held the lock for its own gate.

Heights at 1440 (before → after): Clients 900 → 900; Plans and prices 15,205 → 1,253; Team 900 → 900; Audit log 3,277 → 3,124; State rules
5,082 → 900; Pipelines 6,002 → 1,694; Fields 3,312 → 3,312; Connections 6,197 → 4,612; Registrations / Fees on Northside 404 → 200 (the message).
At 390: Clients 1,223 → 911; Plans 23,492 → 2,130; Audit 9,181 → 6,154; State rules 9,434 → 1,632; Pipelines 7,926 → 2,630; Fields 4,268 →
3,828; Connections 8,087 → 6,564.

## Gate (each step once, in order; the EN292 lock around int, build and every e2e run)

- Unit `npm test`: **244 files, 5,557 passed**, 0 failed.
- Integration `npm run test:int -- --reporter=verbose` (to `gate-int.log` in my scratchpad), under the lock (it waited about 25 minutes for
  Release 5's test:db and int): **72 files, 740 passed, 1 failed**. The failure is `client-messages.test.ts` "a text due at 21:00 local waits for
  09:00" (got 12:00): the run was on a Saturday, so the next morning is a Sunday, whose gate opens at noon. It is the day-of-week bug R4a-3's report
  already names, in a file this batch does not touch; run alone once it fails the same way (1 failed / 8 passed).
- `npm run typecheck`: clean. `npm run lint`: **0 errors**, 2 warnings (old mock sources under lane 2's `.superpowers`, as in earlier batches).
- `npm run build` under the lock: compiled, 32/32 static pages.
- `npm run test:db`: not run (no SQL touched).
- E2E named specs under the lock: agency-os, clients-contacts, settings, connections, navigation, design: **90 passed** (7.6 min), 0 failed.
- **E2E whole suite once, under the lock: 406 passed (41.4 min), 0 failed, 0 flaky**, first run. Then `npm run demo:reset` (done).
- Impeccable detector over every changed UI file: `[]`.
- Every new string through `claimProblems` in one throwaway unit test (about 100 strings: clients, audit words and object words, state rules
  columns, the funding-only sentences, pipelines, fields, connections, Plans and prices summaries and chips): 1/1 passed, file deleted.
- Before the gate, while building: focused e2e under the lock, round 1 (settings, connections, client-trash, team, rules, authorizations, plans,
  proposals, navigation) 59 passed / 4 failed / 31 not run, all four my test updates (the staff button lists now hold "Details"; one "Sold" stage
  name exists in two pipelines; the admin plans test needed its parts opened; staff's read-only check counted the fields' Details); round 2
  (those four plus payments, connect-invites, twilio, a2p, calls, resend, ghl-texting, agency-os, clients-contacts, design, lenders) 143 passed /
  1 failed / 3 not run: the C01 test seeded Stripe on a credit-repair client, which the database refuses; it now connects on HVAC and moves the
  client (payments.spec alone 11/11).

## Tests written or changed

- New unit: `tests/unit/proposals/offer-sections.test.ts` (sectionOf, firstSection); `offer-form.test.ts` (every part starts closed with its
  Edit/View naming it; the plan and row summaries; their words through claimProblems); `audit/labels.test.ts` (auditDay, auditTime,
  objectWords, auditPlace; no dotted fallback); `time.test.ts` (zoneWords); `stripe-card.test.ts` (C01). Seen failing first: zoneWords and the
  audit label/day tests (TypeError / 2 failed), then green. The offer summary and section tests were written with the change.
- Changed unit expectations: connector cards are found by their h3 and staff may press only "Details" (google-oauth, stripe-card, twilio-card,
  authorizenet); team-table (⋮ in place of Remove); pages.test (the audit is a DataList: cells read through its columns; codes are tooltips;
  "(Vault)"/"(Money)" humanized).
- E2E: client-trash (⋮ Delete, focus back to ⋮, tabs "All 6"/"Deleted 0"); team (filters without Apply, rows by `data-code`, the day heading,
  no code on screen, About's Pipeline link, ⋮ Remove, pipeline rename from ⋮, staff Details allowed); rules (the table, its columns, a row opening
  its region; registrations "Only for funding clients"); authorizations (the same message); settings (field Details; stage ⋮ Move up/down with
  focus kept, disabled Move up on the first stage; **drag and drop** of a stage both ways; Rename and Delete from ⋮; Cancel returns focus to ⋮;
  pipeline rename from ⋮); connections, a2p, calls, twilio, resend, ghl-texting, connect-invites, payments, navigation (open the row before its
  form; Google's text split between the row and its Details; Closed days Delete from ⋮); plans and proposals (open one part at a time; a failed
  save opens Growth and marks Terms "Check this"; "Unsaved changes"; the admin's View); payments (C01).

## Deviations

1. **Team and Closed days** also moved their Remove/Delete into a row ⋮: the batch's "Done when" says no Delete or Remove in a list row, and
   both are on the agency or settings pages. Tag options keep their per-tag "Remove" on the tag pill (a pill, not a row; left as is).
2. **Google and Stripe keep Connect in the row** (one press, Task 20's "two clicks"), with Details beside it; the other providers' Connect opens
   the form. Webhooks have no form here: "Add below" jumps to the Webhooks card.
3. **The "who registers" column reads "Brokers register" (Yes/No)**: the rule's own field and wording, as the brief asks not to change wording.
4. **Plan summaries** show "Recommended on proposals" only on a plan the owner marked (with none marked, proposals badge Option A; the previews
   still show that).
5. **Plans' extra parts open one at a time too** (not only plans), so the page is under 2,000 px with every part closed.
6. **Field keys:** "Details" sits on the type's line, so the page keeps its height (3,312 px); fields keep their Up/Down buttons (the brief asked
   only for keys).
7. **Audit About** names records by name only for workflows, lenders and partners (each read once by id); other rows say what they are in words
   with their number, or link to the page they live on.

## Concerns

- The integration gate has the known Saturday failure in `client-messages.test.ts` (not from this batch; R4a-3 named it). It will fail again on
  any Saturday run until that test or the gate rule is fixed.
- Drag and drop uses the browser's HTML5 drag events: it works with a mouse (and in Playwright), not with touch on phones, so the grip is hidden
  under 768 px and ⋮ Move up/down is the phone path.
- Plans and prices keeps every editor in the page (hidden) so typed values and previews survive switching parts; the DOM is as large as before,
  only the screen is shorter.
- A staff member on a pack-hidden connected row reads "Disconnect it to remove the access it still has." but has no Disconnect (owners and admins do).
- The after screenshots were taken before the full e2e run, from the same code (see Screenshots).
- The audit's "About" for a workflow in Deleted, a removed member or a deleted client shows words without a link, by design ("when it still exists").

## New copy (every line passes claimProblems)

Clients: "More actions for <client>", "Open", "Delete client", "Industry pack", "Time zone", "Chicago (Central)". Audit: "Times are in UTC. Point at
an action to see its code.", "What happened", "Another change", object words ("Fee line", "Sending rules", "Stage", "Custom field", "Plan",
"Webhook", "Signing request" …). State rules: column words as above. Settings: "Only for funding clients", "<…> belong to funding clients. This
client uses another industry pack, so it has none.", "Back to Settings", "Stages are shown in the order the board lists them: drag a stage by its
handle, or move it from its menu. …", "Rename", "Move up", "Move down", "Rename pipeline", "Details", "Connections", "Each outside account this
client uses, with its status. Connect opens what it needs.", "Add below", "Manage", "This client's industry pack does not use <provider>. Disconnect
it to remove the access it still has.", "Delete closed day", "Remove from the team". Plans and prices: "Plans", "Add-ons, terms and answers", "How
proposals use these prices", "Edit"/"View"/"Close", "Recommended on proposals", "Check this", "Unsaved changes", "a month per location", "setup per
location", "Option B on every proposal", "Option A when you pick it", "Blank lines and groups are left out when you save.", "To remove a question,
clear its fields. Blank ones are left out when you save.", the row summaries ("16.67% off 12 months of the monthly fee", "Calls answered 98% · texts
sent in time 95% within 60 seconds", "Pilot 14 days · onboarding 7 days · prices valid 30 days", "No demo workspace link yet", "No questions yet",
"No module sold on its own yet"), "Needs a booking link and reply email to send options".

## Fix round 1 (review `task-98-4-review.md`: 4 Important, 5 Minor, 3 Nits; all fixed)

**Commit:** 5ad4c9f0 fix(design): Task 98-4 fix round 1: save bar clear of focus and announced, C01 disconnect focus and remove-only rows
(I1-I4, M1-M5, N1-N3). **Pushed:** `origin/feat/lane2t` = 5ad4c9f0. No migration, SQL, RLS, money or engine change.

| # | Item | Done | Where |
|---|---|---|---|
| I1 | The save bar never covers the focused field, at every width it shows | **Done** | `globals.css`: `html:has([data-sticky-bar])` scroll padding 5.5rem (9rem and main padding 9rem under 768 px); `offer-form.tsx`: the form's `onFocus` scrolls a field that takes focus under the bar clear of it (+16 px). Scroll padding alone was not enough: the first check at 1440 failed (the Recommend box at 894 px under the bar at 840), because the browser does not scroll a field that is already in the window. plans.spec "tabbing down an open plan never leaves the focused field under the save bar, at 1440 and 390" tabs 30 times through Growth at each width. |
| I2 | "Unsaved changes" in the live region | **Done** | One `role="status"` line: "Saved." after a save, "Unsaved changes" (amber) after an edit, announced once as it appears. |
| I3 | C01: a stable line outside the row, with focus, after Disconnect | **Done** | `connection-row.tsx`: `ConnectionsNotice`, the list's own status line (above the rows, `tabIndex=-1`, kept in the accessibility tree when empty); `connection-controls.tsx`: `DisconnectControl outside` says "Disconnected <provider>. …" there and the line takes focus; it stays mounted through the refresh. payments.spec waits for the row to go (the heading count 0), then checks "Disconnected Stripe. To remove Trifecta completely, check the connected apps in your Stripe dashboard." has focus. |
| I4 | A hidden provider shows only its status and Disconnect; no server calls for the rest | **Done** | `connections-panel.tsx`: a hidden row renders the sentence and `DisconnectControl` only (Twilio with its own question), never `TwilioControls`, so Connect, Check, Numbers, Find a number and the registration neither render nor load. Unit `twilio-card.test.ts`: a connected Twilio on funding and on credit repair has exactly one Disconnect and none of Account SID, Auth Token, Check again, Connect again, Use these numbers, Find a number, Area code, Texting registration, the numbers line. |
| M1 | Staff read who can act | **Done** | "This client's industry pack does not use Stripe. An owner or admin can disconnect it to remove the access it still has."; `stripe-card.test.ts` checks it. |
| M2 | "clients" rows link their client | **Done** | `labels.ts`: `client` and `clients` read "Client"; `isClientRow`; the page links both. Unit: labels.test (`isClientRow`, `objectWords("clients")`) and pages.test (a "clients" and a "client" row both link `/clients/7` as "Acme"). |
| M3 | Clients' pack and zone line regular on a phone | **Done** | `max-md:font-normal max-md:text-muted-foreground` on both columns. |
| M4 | Whole dollars; "Lines match the monthly fee" | **Done** | The summaries' prices drop ".00" ("$497", "$1,497 setup per location", "$49 a month"); cents stay when there are some. A match reads "Lines match the monthly fee" (green); a mismatch keeps the full sentence (amber). |
| M5 | Delete closed day asks; focus back to ⋮ | **Done** | `closed-days-form.tsx`: "Delete <label>?" ("<dates> stops being a closed day for this client."), Cancel / Delete closed day; the dialog remembers ⋮, so Cancel, Escape, or closing after a refusal (shown in the dialog) gives focus back to ⋮; after a delete the row is gone and the list's heading takes focus with "Deleted <label>." (as before). connections.spec: Cancel → ⋮ focused, then the delete. |
| N1 | One primary | **Done** | An open part's Close is a secondary button. |
| N2 | No "Point at an action…"; no unreachable tooltip | **Done** | Meta is "Times are in UTC."; the code has no `title`; it stays in `data-code` only (not on screen, not announced). team.spec and pages.test check there is no title. |
| N3 | Add pipeline in the page header | **Done** | `pipeline-editor.tsx` `PipelinesHeader`: the sentence on the left, **Add pipeline** (outline, aria-expanded) on the right, its form opening under the row (focus to the name; Close or a save gives focus back to the button). HVAC Pipelines 1,612 px at 1440. |

**Tests:**
- Touched unit files (proposals, audit, team, connectors, authorizenet, time): **44 files, 745 passed**.
- `npm run typecheck`: clean. `npm run lint`: **0 errors**, 2 warnings (the old ledger mock sources).
- E2E under the EN292 lock (it waited about an hour for lane 1's and Release 5's gates): agency-os, settings, connections,
  clients-contacts, plans, proposals, payments and team: **76 passed, 1 failed, 21 did not run**.
  - The failure was the new save-bar check at 1440 (scroll padding alone, see I1). The 21 that did not run were plans.spec's serial tests after it.
  - After the focus fix, plans.spec alone under the lock: **27/27 passed**.
  - Every spec named for this round passed in its last run (agency-os, settings, connections, clients-contacts in the first run).
- `npm run demo:reset`: done after each run.
- Screenshots retaken into `built/98-4/` (all 15 pages at 1440 and 390), after demo:reset. axe: none. scrollWidth equals the width on every shot.
  Heights: Plans and prices 1,233 px; Pipelines 1,612 px (390: 2,596); Audit log 3,124 px; Clients at 390 911 px.

**New copy (claimProblems clean):**
- "Lines match the monthly fee"
- "Disconnected <provider>. …"
- "An owner or admin can disconnect it to remove the access it still has."
- "Delete <label>?"
- "<dates> stops being a closed day for this client."

**Concerns:**
- The focus fix scrolls with `window.scrollBy`, which assumes the document is the scroller (true for the app shell today).
- The full e2e suite was not re-run after this round. The eight specs above cover every file this round changed.
