# Task 98 batch 1 report: Industry packs, pack setup, Agency HQ, the data list, page headers (lane 1)

**Status: DONE_WITH_CONCERNS** (concerns at the end; none blocks review)

## Commits (branch feat/automation-engine, not pushed)

| Hash | Subject |
|---|---|
| 0a2b81bd | feat(design): Industry packs and a pack's page show what each pack does (Task 98-1a, 98-1b) |
| 8de1cfee | feat(design): Agency HQ opens with what needs you (Task 98-1c) and a table that stacks on a phone (S1) |
| 25704254 | feat(design): the page header on the remaining agency pages, and Team as stacked rows (Task 98-1d) |

(0bf08266 "chore(sdd): Task 92 plan" between them is the controller's, not mine.) No migration, no SQL, no RLS, money or engine change, no new dependency.

## Files

**98-1a / 98-1b, Industry packs and a pack's page**
- `src/app/(app)/packs/page.tsx`: `PageHeader` "Industry packs" (the menu's word) with **New client** (owners and admins; pinned at the bottom under 768 px). Builds one item per pack's newest version: group (industry / base / internal), what it helps with (`roi.estimates[].need`), workflow, pipeline and field counts, and "in use" = the viewer's clients with that `pack_key` (`getClients()`, the member's RLS).
- `src/components/pack-list.tsx` (new, client): search as you type over names and needs (nothing leaves the page), a live status line ("1 pack matches “roof”."), **Industries** as cards (icon, "In use · N client", "Helps with" up to 3, "13 ready-made workflows · 5 pipelines · 19 fields", **Use for a new client**, the whole card links to the pack's page), **General starting points** as rows (**Use**), **Trifecta only (2)** closed at the bottom (opens while a search matches one; never a Use link). An empty search result says so with **Clear the search**.
- `src/components/pack-icon.tsx` (new): one lucide icon per pack key on a 36 px tile (brass for industries, quiet for bases); unknown keys get the package icon.
- `src/app/(app)/packs/[key]/[version]/page.tsx`: back link "← Industry packs", title = pack name with its icon, one sentence, meta line "Version 8 · Published … · Built on Job / estimate business · Used by Northside Heating & Air (Demo)" (links; "This is a base setup" for a base), **Use for a new client** (newest version, owners/admins, never internal or held), versions switcher kept, "On this page" (sticky list ≥ 1280 px, chips below).
- `src/components/pack-sections.tsx` (rewritten): `PackSection` card shell; `PackHelps` band (money needs with a dollar icon, time needs with a clock, from the estimate's own `section`); `PackWorkflows` (the pack's templates through `galleryFrom`, grouped by `GOALS`, words from `templateGoal()` with "When …" in bold, step count chip, trigger icon); `PackPipelines` (numbered stage pills, Won/Lost chips with "(won)"/"(lost)" for screen readers, checklist stages open to their tasks, first two pipelines open, the rest behind "Show 3 more: names"); `PackFields` (contact / deal / company groups, first 6 each, "Show N more"); `PackTags` (words via `humanize`); `PackSavedLists` (name + sentence, first 4); `PackKeepInMind` (plain labels, first 4); `PackContents`.
- `src/lib/packs/describe.ts`: `packSummary` counts ready-made workflows first; new `packHelps(def)` (need → title + bracket words as the sub-line); new `KEEP_IN_MIND` label map + `keepInMindLabel(flag)` (falls back to `flagWords`); tag values in `segmentSentence` read through `humanize`; `PACK_HELP` sentences rewritten for a catalog page (new `workflows` entry; the drag/Move/Apply board instructions are gone).
- `src/lib/format.ts`: `humanize(key)` ("do_not_contact" → "Do not contact", vip/sms/ai/b2b/dnc upper-cased); re-exports `formatMoneyShort`.
- `src/lib/money.ts`: `formatMoneyShort(cents)`: whole dollars from $10,000 (S8 rule), exact below.

**98-1c, Agency HQ**
- `src/app/(app)/hq/page.tsx`: header "What needs you today, then how every client is doing." + **New client** (money roles; pinned on a phone); compact checklist; **Needs you**; 4 tiles; clients DataList; System health line (owners). The `StateDeadlines` card is no longer on HQ (it stays on Funding HQ, where Mark as done / Does not apply / the source live); `state_deadlines_skipped` is no longer read here.
- `src/lib/hq/attention.ts` (new, pure): `needsYou(clients, deadlines, stuck)` → one line per flag (payment past due, workflow failing, sync failed, overdue work, onboarding slow, no new leads, renewal due), one line per funding client's state deadlines (the first named, the rest as "Also due: …"), the stuck-file line naming the first file and its first reason; ordered money/broken work → legal dates → waiting work → upcoming. Each with one action: Open billing / Open workflows / Open sync / Open deadlines (`/clients/:id/funding#deadlines`) / Open the file (deal page; Open Funding HQ for several) / Open client. `stuckFiles(files, now)` (first reason per open stuck file; unreadable dates skipped as before).
- `src/lib/hq/load.ts`: returns `stuck`; the pack label is now "HVAC · Chicago" (pack name + `cityOf(timezone)`), not "HVAC pack v8".
- `src/components/attention-list.tsx` (new, S9): `AttentionList` (icon tile by kind and tone, who, title, sentence, one outline button whose name says what and whose; an "all good" line when empty).
- `src/components/hq-panels.tsx`: `HqNumbers` = 4 tiles for owners/admins (MRR, Won with "… collected so far", New leads "Across N clients", Renewals "Summit Roofing (Demo), Nov 4"), 3 for staff (Won, New leads, Clients needing attention); a 0 shows its sentence at meta size ("Nothing won yet this month"). `HqTable` is a `DataList`: Client (name + pack · city, never wraps on desktop), Billing chip, Monthly fee, New leads, Open deals, Won (whole dollars ≥ $10,000), **Needs** chips (tone + icon + words; Workflow failing links to the workflows list) or "All good". Pack, Overdue tasks and Last sync columns removed (overdue and sync failed are flags/chips).
- `src/components/hq-health.tsx`: `HqSystemHealth` = one line ("System health: all checks passing." / "… N problems found.", "The checks run every 15 minutes. No app errors in the last 30 days.") with **Details** (problems open by themselves; errors table inside).
- `src/components/getting-started.tsx`: `compact` mode: one line "Get the agency ready: 3 of 4 done. Next: choose where agency alerts come from (about 2 minutes)." + progress + the next step's button + **Show all steps** (aria-expanded).
- `src/components/top-bar.tsx`: "Install the app on your phone" moved into the account menu as a disclosure (same words).

**98-1d, DataList (S1) and PageHeader (S2)**
- `src/components/ui/data-list.tsx` (new) + `src/app/globals.css` `.data-list`: a table ≥ 768 px; under it each row stacks (title cell + aside, meta line with units such as "6 leads", "below" cells, "hide" cells gone). Roles in the markup (table/rowgroup/row/rowheader/cell) as the workflows table does. Also `main:has([data-pinned-bar])` gets 6 rem bottom padding on a phone so the last line clears a pinned button.
- `src/components/team-table.tsx`: renders the `PageHeader` with **Invite member** as its action (the dialog keeps its status line) and the table as a `DataList`.
- Headers: `agency/team`, `agency/audit` ("Times are in UTC." as meta), `agency/state-rules` (Load the rules as the action), `agency/incidents` (**Record an incident** links to the form, which the browser opens; empty state → `EmptyState`), `agency/offer` (one sentence; the three help paragraphs behind "How this page works", still a region), `alerts` (Mark all read as the action), `clients/new` (back link to Clients).

**Tests**
- Unit: `tests/unit/packs/describe.test.ts` (workflows first in the summary; every pack's flag has a label with no `_` and no "reg z"; `packHelps`; tag sentences "Tags include VIP"), `tests/unit/format.test.ts` (`formatMoneyShort`, `humanize`), new `tests/unit/hq/attention.test.ts` (order, words, actions, deadline grouping, stuck files), `tests/unit/team/team-table.test.ts` (row regex for the DataList markup, `head` prop), `tests/unit/design/contrast.test.ts` (+ foreground on secondary).
- E2E: `settings.spec.ts` (packs tests rewritten), `hq.spec.ts`, `deadlines.spec.ts`, `design.spec.ts` (packs h1), `navigation.spec.ts` (new: every agency page's header, its action, no sideways scroll at 390 and axe at 1440 and 390).

TDD note: the describe/format tests were written first and seen failing (5 failed) before the code; `attention.test.ts` was written right after `attention.ts` (it passed on first run), so that one is not red-first.

## Stale expectations updated on purpose (the redesign changed them)

- settings.spec: h1 "Packs" → "Industry packs"; "HVAC setup" → "HVAC"; "Use this setup" → "Use for a new client" (card link "Use for a new client: HVAC"); "View setup of X" → the card's name link; "Based on: …" → "Built on …"; "Things to keep in mind" → "Keep in mind" with plain labels ("Membership auto renewal" → "Plans that renew on their own"); tags "maintenance_member" → "Maintenance member"; the "In this setup" count links → "On this page"; card headings h2 → h3; the 320 px "list down the page" layout check → no sideways scroll only (stages are wrapping pills now); hidden "Show N more" parts opened before checking.
- hq.spec: 6 tiles → 4 (owner) / 3 (staff); "Collected for clients" is the Won tile's line; "Clients needing attention" tile only for staff (owners get Needs you and "See every client's flags"); "Flags" column → "Needs", "None" → "All good"; Last sync column gone; Health/Errors → one "System health" region; the 375 px test now expects stacked rows and a pinned New client instead of a sideways-scrolling card; "$1,000,300.00" → "$1,000,300".
- deadlines.spec: HQ shows Texas as a Needs you line linking to Funding HQ; Mark as done / Does not apply / Undo are exercised on Funding HQ (button names without ", client"); the install words are checked in the account menu.
- design.spec: packs h1.

## Gate (exact counts)

- `npx supabase db reset` + `npm run seed:packs` (13 seeded) + `npm run demo:seed` (6 clients): done before the gate, again at the end via `npm run demo:reset`.
- Unit `npm test`: **223 files, 5225 passed**.
- Integration `npm run test:int`: **70 files, 633 passed**.
- `npm run typecheck`: clean. `npm run lint`: **0 errors**, 2 warnings, both in ledger mock sources (`.superpowers/.../mock-src/98-batch1.mjs`, `partners.mjs`), not in the app.
- `npm run build`: compiled, 34/34 pages.
- `npm run test:db`: not run (no SQL touched).
- E2E, targeted runs during the work: settings 11/11, hq + deadlines 11/11, team + rules + alerts + agency-os + navigation 30/30, proposals + design 56/56, navigation agency-pages test 1/1.
- E2E whole suite (top-bar and globals.css are shared): **380 passed** (31.6 min), 0 failed, 0 flaky. Then `npm run demo:reset` (done, after the final screenshots).
- Impeccable detector over every changed UI file: `[]` (no findings).

## "Done when" (batch 1)

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Packs titled "Industry packs"; first screen at 1440 shows the five industries with what they help with and their ready-made workflow count; Credit repair and Funding brokerage only in a closed "Trifecta only" row; typing "roof" shows only Roofing | **Pass** | `12-industry-packs-1440.png` (3 columns: AI agency, HVAC, Law firm / Plumbing, Roofing; row 2 starts above 900 px); settings.spec checks h1, needs, counts, the closed row, and "roof" → `["Roofing"]` + "1 pack matches “roof”." |
| 2 | Pack setup: "Ready-made workflows" is the first section after "What it helps with" and lists all HVAC workflows by goal with plain titles; no raw key; first screen shows helps + first workflows; last three pipelines, extra fields and saved lists behind "Show" | **Pass, with a count change** | `13-industry-pack-setup-hvac-1440.png`. HVAC v8 has **13** ready-made workflows (the audit's 10 predate Tasks 35–36's pack bumps); all 13 are listed. settings.spec opens every part and asserts `main` innerText has no `_` and no "reg z". "Show 3 more: Maintenance memberships, Unsold estimates, Financing", "Show 8 more" (contact fields), "Show 4 more" (saved lists), "Show 5 more" (keep in mind). |
| 3 | HQ first screen at 1440: Needs you with Clearflow's past-due fee and failing workflow, the Texas deadline, the stuck funding file, Hartley & Cole's slow onboarding and Summit's renewal, each with one button to the fix; finished checklist one line; no big $0; no client name wraps; Install the app and Errors not on the body | **Pass** | `10-agency-hq-1440.png`: 7 lines (the six named + Clearflow's 4 overdue tasks), the Summit renewal ends at 900 px; California is folded into the Texas line ("Also due: …") to keep the list short. Won tile's "$0 collected" reads "Nothing collected yet". Names `md:whitespace-nowrap`. hq.spec and deadlines.spec assert the actions, hrefs and that `main` has no "Install the app". |
| 4 | At 390, none of the three pages scrolls sideways; HQ clients are stacked rows; primary button pinned at the bottom | **Pass** | Screenshot run: scrollWidth 390 on all ten pages at 390; hq.spec (375 px): row `display: flex`, card does not scroll, New client `position: fixed` within 80 px of the bottom; navigation.spec checks scrollWidth ≤ 390 on all ten pages. |
| 5 | Team, Audit log, State rules, Incidents, Plans and prices, Alerts and New client open with PageHeader (title, one sentence, primary action right) | **Pass, two without an action** | navigation.spec asserts the header h1, the sentence after it, and the action where one exists: Team (Invite member), State rules (Load the rules from the research), Incidents (Record an incident), Alerts (Mark all read). Audit log and New client have no page-level primary action (the filter form and the form's own submit); Plans and prices' only action is Save at the end of its form (batch 4 adds the sticky save bar), so no header action was invented. |
| 6 | axe passes on all of them; every new colour pair in contrast.test.ts | **Pass** | axe in navigation.spec at 1440 and 390 for all ten pages, plus settings/hq/deadlines specs; the screenshot run's axe pass printed no violation on any page at either width. contrast.test.ts: + `foreground` on `secondary` (tag chips); every other pair used (chip tones, tile tones, surface-2) was already listed. |

## New copy (EN226), for Renan

All taken from what the pack data says; nothing added.

- **"Helps with"**: each pack's `roi.estimates[].need`, as written. On the pack's page the words in brackets become the sub-line: "Calls nobody answers" / "Mid-job, nights, summer". Needs without brackets have no sub-line. I did **not** write the mock's paraphrases ("Quotes that go quiet after the visit", "Renewals nobody chases"): the pack does not say them, and the brief rules out anything a pack does not already say. If Renan wants a sub-line on every need, that is a short label map like the one below, for his yes.
- **"Keep in mind" labels** (`KEEP_IN_MIND` in `src/lib/packs/describe.ts`), the topic each flag key names, the law in brackets where the key names one. No notes under them (a note would be advice the pack does not hold). Examples on HVAC: "Consent for outbound calls and texts (TCPA)", "Check numbers against Do Not Call lists", "Outbound calls made by an AI voice", "How you ask for reviews", "Financing wording in ads (Regulation Z)", "Show the license number in ads", "The cooling-off rule (FTC)", "Plans that renew on their own", "Gas and carbon monoxide script: owner, lawyer and insurer sign off". The full list (53 flags) is in the file; e.g. "Rules on soliciting clients (ABA Rule 7.3)", "Lawyers using AI tools (ABA Formal Opinion 512)", "No rebates of insurance deductibles", "Age check for restricted-content texts (A2P 10DLC)", "A permissible purpose before pulling credit (FCRA)".
- Page sentences: Industry packs "The setup a new client starts with: ready-made workflows, pipelines and fields for its kind of business. Each client gets its own copy, so you can change it later." Pack page "What a new client gets on day one. The client gets its own copy to change later; this pack stays as it is." Workflows "Added to the client switched off. Nothing runs until someone switches it on." (apply_pack inserts them with `enabled` false). Pipelines "Where each deal stands. A deal moved into a won or lost stage is marked won or lost." Agency HQ "What needs you today, then how every client is doing." Team "Who works on your clients. Owners and admins see every client; staff see only the clients assigned to them." Audit log "Who changed the team and client settings, and when." Plans and prices "The plans, prices and setup fees your proposals offer. Each client's plan starts from these." Alerts "What your workflows flagged for the team, newest first, across the clients you work on." New client "A new business to run. It starts with its industry pack's pipelines, fields and ready-made workflows."
- Needs you lines (lib/hq/attention.ts), e.g. "Payment past due / Their $497.00 monthly fee is past due.", "A workflow is failing / 1 problem in its workflows. The workflow list says what and where to fix it.", "Onboarding is slow / Started Sep 24, 2026 and not live yet.", "Renewal due Nov 4, 2026 / $997.00 a month. The term ends in 20 days."

## Screenshots

`LEDGER\design\built\98-1\`, same names as the audit's before-shots in `LEDGER\design\audit-2026-10-15\` (compare side by side): `10-agency-hq`, `12-industry-packs`, `13-industry-pack-setup-hvac`, `14-plans-and-prices`, `15-team`, `16-audit-log`, `17-state-rules`, `18-incidents`, `19b-alerts`, `19c-new-client`, each `-1440.png` and `-390.png`, full page, demo agency after a fresh `demo:seed`. The pinned bottom button draws mid-image in the 390 shots (full-page capture of a fixed element, as the audit noted); the round "N" bottom-left is Next's dev indicator. Taken by a temporary spec (deleted, never staged).

## Deviations

1. **HQ deadlines: "Open deadlines" instead of "Mark as done"** on the Needs you line. The button goes to the client's Funding HQ `#deadlines`, where Mark as done, Does not apply, Undo and the official source already work (one place, no second copy of that logic). The audit's own rule is "one button that goes to the place to fix it".
2. **Deadlines grouped per client** (Texas named, California as "Also due: …"), so the first screen at 1440 still reaches Summit's renewal.
3. **HQ "Own" billing chip and city**: no "Own" chip (there is no reliable "own account" field for every own client; the existing "No billing record" link stays, a test covers it). The city comes from the client's time zone (the sidebar's rule), e.g. "Funding brokerage · New York".
4. **HVAC has 13 workflows, not 10** (pack v8). All are listed.
5. **Helps with sub-lines** only where the need has bracketed words (see EN226 above).
6. **Flags keep their labels** in the table ("Overdue work", not the mock's "4 overdue tasks"); the Needs you line says the count.
7. **Audit log table** is not a DataList yet (its table is asserted by name in plans/lenders/team specs; batch 4 reworks the page). It got the header only.
8. **Plans and prices**: header only (no action), help paragraphs behind a disclosure.

## Concerns

- The "first screen" checks for HQ depend on the demo data: the Summit line sits at the 900 px edge. A demo day with one more flag pushes it below the fold.
- `PackWorkflows` counts the templates the gallery accepts (`galleryFrom` strict parse); the "On this page" and card counts read the stored keys. They agree today; a template refused by a later publish check would show one fewer card than the count (it is logged as TEMPLATE_REFUSED).
- `getClients()` on the packs pages counts "in use" over every client the viewer reaches, including another agency's for a mixed member. Fine for one-agency users (today's rule).
- Batch 2 S11 (mobile top bar shows the page title) is not in this batch, so the phone top bar on these pages shows no title yet.

## Final message

DONE_WITH_CONCERNS. Commits 0a2b81bd (packs list and pack page), 8de1cfee (Agency HQ, AttentionList, DataList), 25704254 (page headers on the agency pages, Team as DataList); no migration. Tests: unit 5225/5225, int 633/633, typecheck clean, lint 0 errors (2 warnings in ledger mock sources), build OK, whole e2e 380/380; demo:reset done. All six "Done when" checks pass (HVAC lists 13 workflows, not 10; Audit log, New client and Plans and prices have no header action because none exists on the page). Concerns: HQ deadlines link to Funding HQ ("Open deadlines") instead of an in-place "Mark as done"; "Helps with" sub-lines only where the pack's need has bracketed words (no invented paraphrases); the Summit renewal sits at the 900 px edge of HQ's first screen with today's demo data; Audit log table is not a DataList yet (batch 4).
