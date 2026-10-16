# Task 98 batch 3 report: the funding staff screens (lane 1)

**Status: DONE_WITH_CONCERNS** (concerns at the end; none blocks review)

## Commits (branch feat/automation-engine, not pushed)

| Hash | Part | Subject |
|---|---|---|
| d3d6ecc2 | 98-3a | feat(design): Funding HQ opens with what needs you, four tiles at most and lenders that fit |
| 9bc6428b | 98-3b | feat(design): Lenders in tabs by status with a search, and Add a lender in the header |
| f5ff6c2e | 98-3c | feat(design): a lender's page leads with its status and next step; Pause and Offboard ask first from ⋮ |
| a7c1e19f | 98-3d | feat(design): Programs says once what starting an application does, and an empty Open now says what to do |
| 1048b3a2 | 98-3e | feat(design): the funding deal's one primary is Mark funded; readiness as a figure with blockers to fix |
| 9667b6c2 | partners | feat(design): partner lists as data lists, one notice at a time, Add a partner from the header (92-7 carry) |
| 9d333de0 | inspection | fix(design): Task 98-3 screenshot round: lender status and channel on one line at 1440; no bare "none" on a phone's scorecard row |

No migration, no SQL, no RLS, money or engine change, no new dependency.

## Mocks (first)

`LEDGER\design\mocks\98-3\`: `mock-98-funding-hq`, `mock-98-lenders`, `mock-98-lender`, `mock-98-funding-deal` (`.html` + `-1440.png` + `-390.png`), source
`design\mock-src\98-batch3.mjs`, renderer `98-batch3-render.mjs`. Real demo data from the local stack (Trifecta Funding (Demo), client 1477 here):
the Texas and California deadlines, "Inventory for the busy season: Ulrich" 8 days in Docs Needed, Sample Funding (Demo) with no contact on record,
Expansion term loan: Tran funded $50,000, the 20 lenders, Kapitus, and "Working capital line: Yamamoto" at Closing. Built to them; differences under
Deviations.

## Items

| # | Item (brief / audit) | Done | Where |
|---|---|---|---|
| 98-3a | Funding HQ: PageHeader; AttentionList first (stuck files, deadlines, upkeep, vault alerts only when there are some); ≤4 tiles; lenders as DataList, "no submissions" once per row | **Done** | `funding/page.tsx`, `hq-panels.tsx`, `deadlines.tsx`, `attention-list.tsx`, `data-list.tsx` (`span`), `lib/funding/hq.ts` (`fundingNeeds`, upkeep `lenderId`, scorecard `quiet`) |
| 98-3b | Lenders: tabs with counts (Working with, Not applied, Paused); search; Add a lender in the header; Load the programs as a secondary header action; offboarded under ⋮ | **Done** | `funding/lenders/page.tsx`, `lender-form.tsx` (`LendersTable` as DataList, `LendersHeader`, compact `LoadLenderDirectory`), `lib/funding/lenders.ts` (`LENDER_TABS`, `lenderTab`), `record-header.tsx` (optional back, intro) |
| 98-3c | Lender page: status chip in the header with one next step; Pause and Offboard in ⋮ with confirm; files as a list; "not stated" collapsed under "Add details" | **Done** | `funding/lenders/[lenderId]/page.tsx`, `lender-form.tsx` (`LenderHeader`, `LenderStatusChip`), `vault-panel.tsx` |
| 98-3d | Programs: one help sentence at the top, cards without the repeated sentence, Open now as an empty state with what to do | **Done** | `funding/programs/page.tsx`, `program-card.tsx`, `PROGRAM_WORDS.intro` |
| 98-3e | Funding deal: readiness as a progress figure with blockers as action rows; label column widened; the same header actions as 98-2c | **Done** | `opportunities/[opportunityId]/page.tsx`, `readiness-card.tsx`, `lib/funding/readiness.ts` (`blockedBy`, `INPUT_ITEMS`), `contact-sections.tsx` (`Details wide`), `move-next-button.tsx`, `mark-funded-form.tsx` |
| Carry 1 | "Mark funded" stays the funding deal's primary; next stage only, never a one-press won | **Done** | Lender deals: Mark funded is the header's primary (pinned on a phone, opens its form in the header panel); the next-stage move is an outline button; won only through Mark funded (unchanged CR024 path). funding-money.spec asserts the header holds exactly one pinned primary, "Mark funded". |
| Carry 2 | Partner lists to DataList (Partners, Partner, Commissions); one notice; Add a partner from the header, never always open | **Done** | `partners/page.tsx`, `partners/[partnerId]/page.tsx`, `partners/commissions/page.tsx`, `partner-list.tsx`, `partner-forms.tsx` (`PartnersHeader`, ClaimsSection shown once there is a claim) |
| Carry 3 | Lender status words exactly as they are; tabs Working with / Not applied / Paused; offboarded under ⋮ Show offboarded | **Done** | `lenderStatusWords` untouched; unit test pins the five words and the tab mapping |
| Carry 4 | Money gated (FR49/FR52/FR53), none in HTML or RSC payload for staff without the grant | **Done** | Fee and commission figures still built only from `money` (loaded only with the money power). funding-hq.spec's staff test reads the page HTML and the RSC payload (`RSC: 1` fetch) and finds none of the money markers (labels, "$5,000", `fees_outstanding_cents`, `commissions_expected_cents`, `hasFees`); the owner control finds them. |
| Carry 5 | Never render `LenderStat.open_commissions`; "Fees collected (by last payment date)" keeps its label; `funding_files` with `p_client_id` | **Done** | `open_commissions` only decides whether an offboarded lender keeps its row (unchanged); hq-panels unit test checks "987"/"654" never render; `FEES_COLLECTED_LABEL` unchanged; the page's `funding_files` call unchanged. |
| Carry 6 | ≤4 tiles at full size; 0 or none to a small "Nothing yet" line; each remaining tile one whole link with its number in its name | **Done** | `numberCells` marks `empty`; `FundingNumbers` draws the first four non-empty as tiles, the other non-empty figures as links on an "Also:" line, the empty ones on "Nothing yet:". Unit tests: 4 `data-slot="tile"`, no `$0`, names with the figure. |
| Carry 7 | No money/engine/RLS/SQL change, no migration; no AI or tool names; claimProblems | **Done** | No file under `supabase/`; `test:db` not run (no SQL). New sentences: in committed unit tests with `claimProblems` (hq-panels, hq, programs, readiness, money) and all 67 in one throwaway check (below). |

All new sentences were also run through `claimProblems` in one throwaway unit test (67 strings: page intros, empty states, Needs you lines, tab
words, confirm questions, the Programs intro and empty panel, readiness actions, partner notices and column words): 1/1 passed, file deleted.

## Files (by part)

**98-3a Funding HQ**
- `src/app/(app)/clients/[clientId]/funding/page.tsx`: `PageHeader` ("What needs you on the funding files today, then how the files and lenders are
  doing."; meta "As of …, in …'s time zone."; **New deal** = the board's `NewDealDialog` on the business funding pipeline's open stages). Then
  **Needs you** (`AttentionList`, anchor `#needs`): a vault alert (owners/admins, only when there is a burst), the state deadlines (past due first)
  with their official source and Mark as done / Does not apply in the line (owners/admins), each stuck file with all its reasons ("Open the file"),
  upkeep ("Open the lender" / "Open the broker profile"); "Not applying" with Undo under the card; owners/admins get "See the full vault access log"
  beside the heading. Then Numbers, the lender scorecard, the funded files.
- `src/components/funding/hq-panels.tsx`: `numberCells` marks each figure `empty` (0 or no rows) in a fixed order (funded this month, this year,
  fees outstanding, commissions late, complete documents within 7 days, median days, fees collected, fees invoiced, commissions expected,
  received); a median of 0 reads "Same day". `FundingNumbers`: the first four non-empty as tiles (one link each, figure in the name), the other
  non-empty on an "Also:" line (each a link), the empty ones on "Nothing yet:". `FundedFiles` and `LenderScorecard` are DataLists; the scorecard's
  status words sit under the lender's name, the rates never wrap, and a lender with nothing sent says "No submissions in this period." once.
  `StuckFiles`, `UpkeepList`, `VaultAlerts` removed (their lines are in Needs you).
- `src/components/funding/deadlines.tsx`: `DeadlineStatus` (the status line and focus survive the refresh), `DeadlineSaid`, `DeadlineButtons`,
  `NotApplying` instead of the `StateDeadlines` card; after an action focus goes to the Needs you heading.
- `src/components/attention-list.tsx`: `AttentionLine` (a line may carry `controls` in place of its link, and a `note`), `anchor`, `status`,
  `footer`; heading `tabIndex=-1`; icons for `upkeep` (Handshake) and `vault_alert` (ShieldAlert).
- `src/components/ui/data-list.tsx`: `span` (one cell across the other columns; the meta line on a phone).
- `src/lib/funding/hq.ts`: `fundingNeeds` (pure), `upkeepAlerts` returns `lenderId`, `scorecardRows` returns `quiet`.
- `src/lib/hq/attention.ts`: kinds `upkeep`, `vault_alert`; Agency HQ's "Open deadlines" goes to `/funding#needs`.

**98-3b Lenders**
- `src/app/(app)/clients/[clientId]/funding/lenders/page.tsx`: header (intro, "20 lenders · 2 active"), tabs `?show=working|not-applied|paused`
  (and `offboarded` from ⋮) with counts, search `?q=` in a `FilterForm` (as you type; lender names only), empty states per tab and for a search.
  Opens on Working with, or on Not applied while the client works with no lender.
- `src/components/funding/lender-form.tsx`: `LendersTable` as a DataList (row link; "see how to join" kept clickable above it); `LendersHeader`
  (Add a lender = primary panel; Load the programs = secondary; ⋮ "Show offboarded (n)"); `LoadLenderDirectory compact`.
- `src/lib/funding/lenders.ts`: `LENDER_TABS`, `lenderTab`. `src/components/record-header.tsx`: `back` optional, `intro`.

**98-3c Lender page**
- `src/app/(app)/clients/[clientId]/funding/lenders/[lenderId]/page.tsx`: `LenderHeader` with the status chip and kind; Details lists only what is
  stated (portal and login moved in as rows); "Not stated yet: …" in one line; "Add details" (or "Edit lender" once all are stated) holds the one
  lender form. The Status card is gone.
- `src/components/funding/lender-form.tsx`: `LenderHeader` (next step primary: prospect → Mark as applying, applying → Mark as active, paused →
  Mark as active; ⋮ with every other status; Pause and Offboard open a modal question, Offboard destructive; focus to "Status changed."),
  `LenderStatusChip` (tone by status; wraps for the long words).
- `src/components/funding/vault-panel.tsx`: documents as a list (name, then type · received · status, then uploaded by · kept until, and Open); on
  the lender, contact, deal and broker profile pages.

**98-3d Programs**
- `src/app/(app)/clients/[clientId]/funding/programs/page.tsx`: `PageHeader` with `PROGRAM_WORDS.intro`, the figures as meta, Load the programs as
  the header action; Open now's empty panel.
- `src/components/funding/program-card.tsx`: no start sentence; "Start the application: <program>"; source and last verified on one line.

**98-3e Funding deal**
- `src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx`: on a lender deal the header's primary is "Mark funded" (panel with
  `MarkFundedForm`; the panel stays so its result line outlives the move to Funded); `MoveNextButton primary={false}` there; the waiting sentence
  in Details; `ReadinessCard fixes` (documents, soft pull → #documents; tradelines → #tradelines; debt-to-income and minimum income → #lenders).
- `src/components/funding/readiness-card.tsx`: lane heading + bar (aria-hidden; the heading says the count); blockers as bordered rows with
  "Update the inputs" (opens the inputs and focuses the first field) or the page's link; not judged and stale as muted rows.
- `src/lib/funding/readiness.ts`: `Lane.blockedBy`, `INPUT_ITEMS`, `READINESS_WORDS.updateShort`.
- `src/components/contact-sections.tsx`: `Details wide` (12 rem labels; a long bracketed note on a small line) for custom fields.
- `src/components/move-next-button.tsx` (`primary`), `src/components/funding/mark-funded-form.tsx` (no disclosure of its own).

**Partners (92-7 carry)**
- `partners/page.tsx`: `PartnersHeader` (Commissions link + Add a partner primary panel), one notice, the always-open Add section removed.
- `partner-list.tsx`: `PartnersTable` as a DataList (row link; status as the aside on a phone).
- `partner-forms.tsx`: `PartnersHeader`; `ClaimsSection` renders nothing until there is a referral to check.
- `partners/[partnerId]/page.tsx`: referrals and commission lines as DataLists.
- `partners/commissions/page.tsx`: to approve, paid fees with no line, lines cancelled, approved lines per partner and payouts as DataLists.

## TDD evidence

Seen failing first:
- hq-panels/hq unit tests (new `numberCells`/`FundingNumbers` rules, scorecard data list and `span`, `fundingNeeds`, upkeep `lenderId`): 12 failed
  of 26 before the code; then 26/26.
- lenders unit test (`LENDER_TABS`, `lenderTab`): 1 failed ("Cannot read properties of undefined"), then 4/4.
- readiness unit test (`blockedBy`, actions, bar): 1 failed before the code, then 32/32 (one expectation corrected from 88% to 75%: the
  fixture is 6 of 8).
Written with the change (not red-first): the programs card assertion (the old card's sentence came from the constant I removed, so a stash run
could not show it red), the e2e expectations listed below.

## Stale expectations updated on purpose (the redesign changed them)

- funding-hq.spec: tiles: four `data-slot="tile"`, "Median … Same day" on the Also line, "Fees invoiced" only on Nothing yet (no `$0`); the funded
  file is a row of "Files funded this year"; "no file is stuck" = no "Open the file" in Needs you; the scorecard row's status sits in its row header
  (cells read with `useInnerText`); the stuck file and the vault alert are Needs you lines; at 375 px the scorecard stacks (no inner scroll), and at
  1440 px it fits its card; Mark funded opens from the header (`openMarkFunded`).
- deadlines.spec: the deadlines are lines of Needs you (heading "Needs you N" takes focus; empty text "Nothing needs you today…"); Agency HQ's link
  goes to `/funding#needs`.
- plans.spec: Funding HQ's stuck/upkeep panels → Needs you; commission figures are named in Numbers (tile, Also or Nothing yet); the funded row
  in the data list; Mark funded from the header.
- vault.spec: the vault log link sits beside Needs you; documents are list items.
- lenders.spec: tabs and counts (17 lenders from 19 programs), search, Add a lender panel; Pause and Offboard through ⋮ with their dialog; a
  stated detail in Details; broker kit names via `data-slot="file-name"`; `?show=paused|not-applied|offboarded`.
- submissions.spec: Pause via ⋮ + "Yes, pause"; a paused lender's "Mark as active" is the header's primary.
- funding-money.spec: Mark funded from the header; no "Mark funded" button once won; new check: the header's only pinned primary is Mark funded.
- business-credit.spec: blocker words via `data-slot="blocker"`; Request documents → #documents and Open tradelines → #tradelines.
- partners.spec: Add a partner from the header (and not open before); partners, referrals, commission lines, to approve, cancelled, payouts as
  table rows; one notice at a time.
- Unit: hq-panels, hq, attention (`#needs`), lenders, readiness (`blockedBy` key), money (the waiting sentence is the page's now), programs.

## Deviations

1. **Funding HQ has a primary action**, "New deal" (the board's dialog on Business funding). The brief named none; the audit flagged its absence.
2. **Tiles beyond four go to an "Also:" line** (small links), so no figure is lost; the brief only said zeros go to "Nothing yet".
3. **"Complete documents … 0 of 3" stays a tile** (a real share, not a zero or none); "Median 0 days" reads "Same day". Only 0/none figures move.
4. **The lender page's next step** is a primary for prospect, applying and paused lenders only; an active or offboarded lender has none (every
   status stays in ⋮). Pause now asks first too (before only Offboard did).
5. **Vault documents are a list everywhere** (lender, contact, deal, broker profile), not only on the lender page: one component.
6. **Readiness "not judged yet" items stay listed** (muted rows) with one way to fill them (the inputs form); only blockers carry an action.
7. **Programs page height** is still about 5,000 px at 1440 (19 cards); the brief's three changes are done, the card grid was not reworked.
8. **Partners: the documents list on a partner's page stays a list** (two or three rows, each with its own send/open action); referrals and
   commission lines became data lists.
9. **"Referrals to check"** is hidden until there is one (audit P3), and stays after the last decision with its result line.

## Concerns

- The Lenders search filters on the server by name (`?q=`), so with 1,000+ lenders it would still read them all; fine for today's 20.
- Funding HQ now reads the business funding stages and the deal fields for New deal on every load (two small queries).
- The deal page's Mark funded panel stays mounted for every lender deal (closed until pressed); when the deal is not at Closing nothing opens it.
- Readiness blockers that read the file's facts and have no place to fix on the page (the business bureau score, verified tradelines outside a
  business credit deal) show no action; they are listed with their words only.
- The Programs page is still long (about 5,000 px at 1440 for 19 programs); a compact card or grouping is a later step.

## "Done when" (audit batch 3 + brief)

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Funding HQ's first screen names the stuck file and the deadlines | **Pass** | `built/98-3/30-funding-hq-1440.png`: Needs you (4) opens the page under the header: Texas and California deadlines, "Inventory for the busy season: Ulrich · 8 days in Docs Needed", Sample Funding upkeep, all above 600 px. funding-hq.spec (stuck line + "Open the file" href), deadlines.spec. |
| 2 | No tile shows $0 at full size | **Pass** | Four tiles ($50,000, $50,000, $5,000, 1 of 1); the five 0 figures on "Nothing yet". Unit test: no `$0` in the rendered Numbers; funding-hq.spec: no `$0` in the region's text, "Fees invoiced" only on Nothing yet. |
| 3 | The lenders table fits 1440 without a cut column | **Pass** | `30-funding-hq-1440.png` (all ten columns, "Decline reasons" whole); funding-hq.spec at 1440 checks the scorecard's box does not scroll. |
| 4 | On the lender page Pause and Offboard are not visible until ⋮ is opened | **Pass** | `33-funding-lender-1440.png` (only "Mark as applying" and ⋮), `33b-funding-lender-menu-1440.png` (⋮ open: Mark as active, Pause, then Offboard set apart). lenders.spec asserts no Pause/Offboard button, then the dialog for each. |
| 5 | File names never break mid-word | **Pass** | `33-funding-lender-1440/390.png`: "lender-agreement-1.pdf" whole on its own line at both widths (the old table broke it into five pieces). |
| 6 | The partner lists are DataLists, with one notice | **Pass** | `36`, `37`, `38-*`; partners.spec reads them as tables/rows and checks only one notice shows. |
| 7 | "Mark funded" is the funding deal's only primary action | **Pass** | `31-funding-deal-1440.png`, `31b-funding-deal-mark-funded-1440.png`; funding-money.spec: the header's pinned primaries are exactly ["Mark funded"]. |
| 8 | axe finds no violations | **Pass** | The screenshot run's axe pass on all nine pages at both widths printed "none"; axe also in funding-hq, lenders, submissions, funding-money, partners, business-credit specs. |
| 9 | No sideways scroll at 390 on any changed page | **Pass** | scrollWidth 390 on all nine pages at 390 (screenshot run asserts it); funding-hq.spec at 375; partners.spec `fits(page, 390)`. |

## Screenshots

`LEDGER\design\built\98-3\`, same names as the audit's before-shots in `design\audit-2026-10-15\` (compare side by side): `30-funding-hq`,
`31-funding-deal`, `32-funding-lenders`, `33-funding-lender`, `34-funding-programs`, `36-funding-partners`, `37-funding-partner`,
`38-funding-commissions`, each `-1440.png` and `-390.png`, full page; plus `32b-funding-lenders-not-applied-*` (the 17 programs' tab),
`33b-funding-lender-menu-1440.png` (⋮ open) and `31b-funding-deal-mark-funded-1440.png` (the Mark funded panel). Demo agency, Trifecta Funding (Demo),
signed in as a temporary admin of the demo agency; the funding deal is "Working capital line: Yamamoto" at Closing (the audit's before-shot was a
won business credit file, which has no Mark funded), the lender is Kapitus. Like the audit, a partner program with one partner (Lakeshore Advisors)
was added only for the shots. `35-funding-profile` was not changed, so not retaken. The pinned bottom button draws mid-image in the 390 shots
(full-page capture of a fixed element). Taken by a temporary spec (moved out of tests/, never staged). Page heights at 1440 (before → after): Funding HQ
1,829 → 1,362 (390: 2,799 → 1,935), Lenders 1,655 → 1,241 (Not applied tab; Working with is 900), lender page 1,307 → 900, Programs 5,576 → 5,052,
Partners 1,400 → 900.

## Gate (exact counts)

- Unit `npm test`: **227 files, 5278 passed**.
- Integration `npm run test:int`: **71 files, 652 passed**.
- `npm run typecheck`: clean. `npm run lint`: **0 errors**, 2 warnings, both in ledger mock sources (as before; `98-batch3.mjs` adds none).
- `npm run test:db`: not run (no SQL touched).
- Impeccable detector over every changed UI file: `[]`.
- E2E, per part while building (each green in its last run): funding-hq 4/4 + deadlines 2/2; plans + vault + hq 38/39 (the
  funded-list expectation in plans; fixed, then plans 26/26); lenders 9/9 (the pausing test first failed on focus after Cancel: the dialog now opens while ⋮ has focus;
  then 9/9); lenders + vault + submissions 19 passed / 1 failed / 4 not run before that fix; funding-money, funding-hq, business-credit,
  pipelines-tasks, plans, submissions 61/62 (business-credit's blocker texts now carry their action; fixed, then 3/3); partners 5/5.
- **E2E whole suite: 384 passed (29.7 min), 0 failed, 0 flaky.** Then `npm run demo:reset` (done).
- The named specs (funding-hq, lenders, submissions, funding-money, partners) are inside that run, all green.

## New copy (for Renan; every line passes claimProblems)

- Funding HQ: "What needs you on the funding files today, then how the files and lenders are doing."; empty Needs you: "Nothing needs you today:
  no state deadline is due, no file is stuck and no lender needs upkeep."; vault alert: "21 vault opens in the hour from …. More than 20 in one
  hour is flagged."; "Also: …", "Nothing yet: …"; scorecard: "Rates leave out withdrawn ones; days are medians.", "No submissions in this period.";
  a median of 0 days: "Same day".
- Lenders: "The lenders you send files to, and the programs from the research you can still apply to."; tabs "Working with", "Not applied",
  "Paused"; ⋮ "Show offboarded (n)"; per-tab empty states (e.g. "No lender you work with yet / Lenders you apply to or work with show here. Not
  applied lists the programs you can join.").
- Lender page: "Pause <lender>? It leaves matching; open files continue." / "Yes, pause"; "Not stated yet: …"; "Add details".
- Programs: "Lender programs from the research, grouped by whether your figures meet their entry gates. Starting an application tracks it as a deal
  in Lender programs, and a lender not applied to yet becomes applying."; Open now empty: "The N programs under Not yet each say what is missing.
  Gates that read your figures change once the broker profile or the funded deals here do."
- Deal: readiness actions "Update the inputs", "Request documents", "Open documents", "Open tradelines", "Open lenders".

## Fix round 1 (review `task-98-3-review.md`: 0 Critical, 0 Important, 7 Minor; all 7 fixed)

**Commit:** 7b46c1ea fix(design): Task 98-3 review fix round 1: blockers never a dead end, Programs as compact rows, real vault check (m1-m7).
No migration, SQL, RLS, money or engine change.

| # | Item | Done | Where |
|---|---|---|---|
| m1 | Every readiness blocker gets an action; never a dead end | **Done** | `lib/funding/readiness.ts`: `Lane.notYetBy` (the item of each not-judged row), `HOW_TO_FIX` (a place to go for each of the six fact items), `READINESS_WORDS.howToFix`. `readiness-card.tsx`: blocker and not-judged rows each get "Update the inputs" (an input item), the page's link, or a "How to fix: …" line; needs-refresh rows get "Update the inputs". Deal page: on a business credit deal, tradelines → `#tradelines`, bureau score → `#panel-edit` (opens the header's Edit deal panel: `record-header.tsx` opens a panel from a `#panel-<key>` link, then clears the fragment and gives focus back to the link on Close); on other deals both → the contact's newest business credit deal when there is one (one plain select). Contact page: documents → `#documents`, tradelines and bureau score → the newest business credit deal. Unit test: every one of the 14 items has a route; business-credit.spec clicks "Edit deal" in the card and gets the Edit deal panel. |
| m2 | Programs compact (about 2 screens at 1440), details in place, Lenders' tabs and search | **Done** | `programs/page.tsx`: tabs Open now / Gates not published / Not yet with counts, search by program, lender or product (`FilterForm`, `?q=`), one card of rows; `?program=<key>` opens that program's tab and its details. `program-card.tsx`: `ProgramRow` (program name as the details button with its lender's status words, "N of M gates met" / "Every gate met" / "Gates not published", products, the application: Start / tracker deal / Mark submitted); details in place (what is missing, source and last verified, reply time, how to apply, application pack). `PROGRAM_WORDS.intro` is one sentence; `programHref` carries `?program=`. Height at 1440: 5,052 → 1,681 px; at 390: 10,106 → 3,465 px. |
| m3 | Retake the menu shot with the menu open | **Done** | `built/98-3/33b-funding-lender-menu-1440.png`: ⋮ open with Mark as active, Pause, then Offboard set apart; dev badge hidden. |
| m4 | Make the vault staff check real | **Done** | funding-hq.spec: `VAULT_MARKERS` ("Vault alert", "21 vault opens", "More than 20 in one hour is flagged") must be absent from the staff HTML and RSC payload and present in the owner's (positive control; the spec already seeds 21 opens by Dave this hour). Proof it can fail: with a vault line injected into the staff page (`bursts` for a non-admin) and the DOM check removed, the staff test failed at the payload line (`expect(body, "Vault alert").not.toContain(...)`, line 357); with the DOM check kept it failed there first (`getByText("Vault alert")` count 1). Both mutations reverted (checked with `git diff`). Note: removing only the app's `powers.admin` gate does not leak, since `vault_open_bursts` runs as the invoker and the log's policy returns nothing to staff; a service-role read of it is refused, so the leak had to be injected. |
| m5 | Not applied tab: no "not stated · not stated · No" | **Done** | `LendersTable notApplied`: Lender, Kind, Status, **Program** (its first program's name) in place of Channel, Turn time, Active agreement. lenders.spec checks Fora Financial's row. |
| m6 | On a phone, ⋮ beside the title | **Done** | `page-header.tsx`: a `menu` slot, after the actions on a wide screen, at the header's top right on a phone (the title block keeps room for it); `record-header.tsx` passes its ⋮ there. Shot `33-funding-lender-390.png`. |
| m7 | Scorecard status words wrap to four lines | **Done** | `DataList` column `wrapHeader`; the scorecard's long headings take two lines, the Lender column is at least 18 rem: "Placeholder Bank (Demo)" on one line, its status on two (`30-funding-hq-1440.png`). |

**Tests written first (seen failing):** the readiness "every item has a way" unit test (1 failed before the code). Written with the change: the
program tabs/gates/link unit test, the e2e changes below.

**Changed expectations:** lenders.spec (Programs tabs, rows, details buttons, search; `?program=` links; Not applied row with its program);
submissions.spec (the "see how to join" href with `?program=`); funding-hq.spec (vault markers); business-credit.spec (Edit deal from the card);
programs unit test (`ProgramRow`, details closed with `hidden`, the gates words).

**Every new string through `claimProblems`:** HOW_TO_FIX, the new READINESS/PROGRAM words, tab, column, search, empty-state and link words in a
throwaway unit test: 1/1 passed, deleted. (Also fixed "1 program … match" → "matches" on Programs and Lenders.)

**Gate (each once):**
- Unit `npm test`: **227 files, 5280 passed**.
- `npm run typecheck`: clean. `npm run lint`: **0 errors**, 2 warnings (ledger mock sources, as before).
- E2E: funding-hq, lenders (holds the Programs tests; there is no separate programs spec), submissions, funding-money, partners, plus
  business-credit and navigation (the shared header changed): **40 passed, 1 failed, 10 did not run**. The failure was submissions.spec's
  "see how to join" href (now with `?program=`); fixed. submissions.spec re-run: 1 passed / 1 failed / 9 not run, the failure a **load timeout**
  ("Uploading…" still showing after 5 s on the client's link, a page this round does not touch); re-run once: **11/11 passed**.
- Mutation runs for m4: 2 (both failed as intended), reverted.
- Screenshots retaken into `built/98-3/` (all nine pages at 1440 and 390, axe none, scrollWidth ≤ width), plus `33b` (menu open),
  `31c-funding-deal-readiness-1440.png` (the blockers' How to fix lines and Update the inputs) and `34b-funding-programs-details-1440.png`
  (`?program=kapitus_sales_partner`, its details open).
- `npm run demo:reset`: done.

## Fix round 2 (re-review 1, n1)

**Commit:** ca2d6303 fix(design): Task 98-3 fix round 2: a program row's "see how to join" links to its How to apply line again (n1).

- **n1, done.** `src/components/funding/program-card.tsx`: the row's lender status again passes `joinHref="#program-<key>-apply"`, so "see how
  to join" is a link with the same accessible name and target as before (Task 22 review M7). That line sits in the row's details, so pressing
  the link (mouse or Enter) opens the details in place, then scrolls How to apply into view and focuses it (`tabIndex=-1`). Pages elsewhere
  still link to `?program=<key>#program-<key>`, which opens the tab and the details.
- **Assertion restored, seen failing first:** `tests/unit/actions/programs.test.ts` (Kapitus test) again requires
  `<a … href="#program-kapitus_sales_partner-apply">see how to join</a>`. Run before the code change: **1 failed / 20 passed** (no such link);
  after: 21/21.
- **E2E:** lenders.spec's hub test now presses the row's "see how to join": the details open (`aria-expanded="true"`) and How to apply is
  focused and in view.
- **Gate:** unit `npm test` **227 files, 5280 passed**; typecheck clean; lint **0 errors** (2 old warnings in ledger mock sources); `npx playwright
  test tests/e2e/lenders.spec.ts` (holds the Programs tests) **9/9 passed**; `npm run demo:reset` done.
