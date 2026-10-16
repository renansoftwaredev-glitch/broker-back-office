# Task 98 batch 3 review: funding staff screens (lane 1)

Reviewed: `task-98-3-package.diff` (b2baef91..9d333de0, 7 commits, 43 files), HEAD 9d333de0 on feat/automation-engine, read-only. Mocks
`design/mocks/98-3/`, after-shots `design/built/98-3/`, before-shots `design/audit-2026-10-15/`.

**Verdict: Approved. 0 Critical, 0 Important, 7 Minor.**

## 1. Spec Compliance: ✅

The audit's batch 3 "Done when" and the brief's additions hold. I checked them in the after-shots, in the running app on lane 1's stack (app 3100,
started by Playwright), and in tests:

| Check | Result | How I checked it |
|---|---|---|
| Funding HQ's first screen names the stuck file and the deadlines | ✅ | `built/98-3/30-funding-hq-1440.png`: Needs you (4) sits under the header, above 600 px. It shows Texas, California, "Inventory for the busy season: Ulrich · 8 days in Docs Needed" and the Sample Funding upkeep line. The funding-hq and deadlines specs agree. |
| No full-size $0 tile | ✅ | Probe on the demo client at 1440 and 390: 4 `data-slot="tile"` and no `$0` in Numbers. Mutation M1 (a 0 with rows behind it shown as a tile) fails 4 unit tests. |
| Lenders table fits 1440 with no cut column | ✅ | Probe: on Funding HQ, the 3 Lenders tabs, the lender pages, the deal, Programs, Partners and Commissions, no `main .card` and no `main table` scrolls inside itself at 1440. Shot 30 shows all ten scorecard columns, "Decline reasons" whole. |
| Pause and Offboard sit behind ⋮ | ✅ | Probe: no visible Pause or Offboard button on Kapitus (prospect) or Example Capital (active) at either width. Kapitus's ⋮ holds "Mark as active · Pause · Offboard". lenders.spec opens both leave-matching actions from ⋮ and gets their dialogs. (The report's `33b-funding-lender-menu-1440.png` shows the menu *closed*; see m3.) |
| File names never break mid-word | ✅ | Probe: on the lender page (Kapitus, 2 files) and a contact page (3 files), every `[data-slot="file-name"]` is one line box, 24 px high, at 1440 and 390. The demo's Closing deal and broker profile hold no files, so there lenders.spec (broker kit names through `file-name`) and vault.spec (deal and contact list items) cover it; both passed in the full-suite run the report gives. Shot 33 shows "lender-agreement-1.pdf" whole, where the audit shot had "lende / r-agr / eeme…". |
| Partner lists are DataLists, with one notice | ✅ | Code: Partners, a partner's referrals and commission lines, and on Commissions To approve, paid fees with no line, cancelled lines, approved lines per partner and Payouts are all `DataList`. The notice is `!sender ? warning : tip`. partners.spec asserts the tables and that only one notice shows. |
| "Mark funded" is the only primary on a funding deal | ✅ | Probe: on the Closing deal (1984) the header's pinned primaries are exactly `[Mark funded]` at both widths. On an early-stage lender deal (1972) there are none, because Move to next is an outline button there. funding-money.spec asserts it. |
| Axe finds nothing | ✅ | Probe: axe (wcag2a/aa, 21a/aa, 22aa) finds 0 violations on 11 pages × 2 widths. It also finds 0 on the contact and broker profile pages and with the Pause dialog open. |
| No sideways scroll at 390 | ✅ | Probe: `scrollWidth ≤ innerWidth` on all 11 pages at 390 (and the 2 extra vault pages). |
| Money gating (FR49/FR52/FR53) | ✅ | My own probe, below. |
| Lender status words exact; tabs count right | ✅ | `lenderStatusWords` is unchanged by the diff, and its output is in the claims check below. `lenderTab`: active and applying → Working with, prospect → Not applied, paused → Paused, offboarded → out of the tabs (⋮). Mutation M3 is caught. lenders.spec shows "Working with 1 · Not applied 0 · Paused 1", then 17 after the load, then the counts of a search. Demo: 2 · 17 · 1 = 20, which equals "20 lenders". |
| Carry 5 (`open_commissions` never rendered; FEES_COLLECTED_LABEL; `funding_files` with `p_client_id`) | ✅ | `scorecardRows` drops `open_commissions` (the unit test checks that 987/654 never render). The label constant is unchanged. The call is unchanged at `funding/page.tsx` (`rpc("funding_files", { p_client_id: id })`). |
| Carry 7 (design only) | ✅ | No file under `supabase/`, no migration, no new dependency. The SQL calls are unchanged; the only new reads are two plain selects for New deal (stages and deal fields, through RLS). |

**Money gating, checked by me (not the implementer's spec).** I wrote a throwaway Playwright probe in my scratchpad (outside the checkout). It
used the worktree's Playwright config and helpers and ran against lane 1's app 3100. In the demo agency it made two members of Trifecta Funding
(Demo), client 2287: a staff member assigned with **no money grant**, and an admin as the positive control. Both signed in through the real
`/login` and `/mfa`.

For 25 URLs it read the page HTML and the RSC payload (`fetch(url, { headers: { RSC: "1" } })`): Funding HQ, Lenders (Working with and Paused),
Partners, all 18 funding-pipeline deals, and the 3 active, paused and applying lender pages.

- **Staff:** none of 17 markers in any HTML or RSC body. The markers were the six fee and commission labels, `fees_outstanding_cents`,
  `commissions_expected_cents`, `commissions_received_cents`, `fees_invoiced_cents`, `hasFees`, `hasCommissions`, `fee_bp`, "Client fee",
  "Commission rules", "Lender commission" and `open_commissions`. Also, no dollar amount that only the admin's page shows appears in the staff
  RSC payload.
- **Admin (control):** the admin's Funding HQ carries the six labels and "$5,000". The won deal 1979 carries "Client fee", "Lender commission",
  $5,000 and $1,500. Every lender page carries "Commission rules".
- **The new "Also:" line and the new header:** for a member without money, `numberCells` returns only the four file figures, so there is never
  a fifth figure to put on "Also:". The header's New deal dialog receives only stages and field definitions.

The probe deleted its users afterwards.

⚠️ **Not verified:**
- Partner and commission DataLists with real rows in a browser. The demo has no partner program; the after-shots 37 and 38 show empty lists.
  partners.spec covers the rows and passed.
- The full e2e suite. I ran only the five named specs (counts in Tests).
- The integration suite, typecheck and lint. I took these from the report.

## 2. Strengths

- **Funding HQ now answers "what do I do".** The four scattered cards (stuck files, deadlines, upkeep, vault alerts) became one Needs you list,
  each line with one button. The deadlines keep Mark as done, Does not apply and Undo. Focus and the status line survive the refresh
  (`DeadlineStatus` context): the heading takes focus when a line goes. Page height is 1,829 → 1,362 px at 1440.
- **Numbers.** `numberCells` orders the figures as owed-first, and FundingNumbers caps them at four tiles. Zeros move to "Nothing yet", every
  figure stays reachable, and every tile and Also link is named by its figure.
- **One scorecard row says it once.** The `span` addition to DataList is small and generic: "No submissions in this period." appears once per
  row, where "no submissions" used to repeat across three columns.
- **The lender page.** Status is a chip with the exact words, plus one next step. The two leave-matching actions sit in ⋮, set apart, and
  each asks in a native `<dialog>`. The probe saw: Yes takes focus, Cancel gives focus back to ⋮, the status does not change, and axe is clean
  with the dialog open. "Not stated" collapses from ten rows to one line, and the page went 1,307 → 900 px.
- **Tests.** I mutated 7 of the new rules and every mutation was caught:

  | # | Mutation | Caught by |
  |---|---|---|
  | M1 | zero rule in `cents()` | 4 tests |
  | M2 | `TILES = 5` | 1 test |
  | M3 | applying out of Working with | 1 test |
  | M4 | `blockedBy` not pushed | 1 test |
  | M5 | DataList `span` ignored | 1 test |
  | M6 | upkeep link to the list | 1 test |
  | M7 | the start sentence back on the card | 1 test |

  Each was reverted with `git checkout`, and the tree is clean.
- **Plain words.** I ran 122 strings through `claimProblems` with 0 problems: every new sentence, column header, tab, empty state, dialog
  question and button, plus all of PROGRAM_WORDS, READINESS_WORDS, STATUS_BUTTONS and the status words. There is no AI or tool name.
- **The impeccable detector** finds nothing (`[]`) over every changed UI file.

## 3. Issues

### Critical
None.

### Important
None.

### Minor

**m1. The funding deal's readiness blockers have no action on the demo's own Closing deal.**
- Where: `src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx:420-424` and `src/components/funding/readiness-card.tsx`
  (`fix`).
- What: on "Working capital line: Yamamoto" (shots 31), both blockers have no fix link: "0 verified tradelines, 2 needed" and "No business
  bureau score on file yet". The four "not entered yet" items have none either; their only route is the closed "Update the checklist inputs"
  below.
- Why it matters: the mock (`mock-98-funding-deal-1440.png`) promised "Edit deal" on the bureau score and "Update the inputs" on the
  not-judged row. 98-3e ("blockers as action rows") is therefore met only for the inputs and for the four `fixes`: documents, soft pull,
  tradelines on a business-credit deal, and DTI/income. The report names this as a concern.
- **Carry to batch 5.** It is not in the audit's "Done when". The bureau score is a deal field that is edited in the header's Edit deal
  panel, and a link cannot open that panel today. Batch 5 can let `RecordHeader` open a panel from a link (for example `#edit-deal`), map
  "Business bureau score" to it, and point "Verified tradelines" on a business funding deal at the contact's business credit deal when it has
  one.

**m2. The Programs page is still about 5,000 px at 1440 and 10,106 px at 390** (probe; deviation 7).
- Where: `src/app/(app)/clients/[clientId]/funding/programs/page.tsx`.
- What: the three changes 98-3d asks for are done: one help sentence, cards without the repeated sentence, and Open now as an empty state with
  what to do. The 19 cards stay in full.
- **Carry to batch 5**, with a target. Cards collapse to one line (name, lender status, Start) under "Gates not published" and "Not yet", and
  the page is under 2,000 px at 1440 and under 4,000 px at 390.
- Also: `PROGRAM_WORDS.intro` (`src/lib/funding/lenders.ts:260`) is two sentences, against the "one sentence" header rule. Trim it there.

**m3. The report's menu screenshot does not show the menu.**
- Where: `design/built/98-3/33b-funding-lender-menu-1440.png`.
- What: the shot is the page with ⋮ closed (and the Next.js dev badge), not "⋮ open: Mark as active, Pause, then Offboard set apart" as the
  report says.
- The behaviour itself is right: lenders.spec and my probe open the menu and the Pause dialog. Retake the shot with the menu open if Renan's
  design record needs it.

**m4. The staff check for the vault alert in HTML and RSC is now vacuous.**
- Where: `tests/e2e/funding-hq.spec.ts:355`.
- What: `expect(body).not.toContain("21 opens")` can no longer fail, because the line now reads "21 vault opens in the hour…". The DOM check
  (`getByText("Vault alert")` count 0) still holds, and the page loads bursts only for admins, so nothing leaks today. But the
  payload-level guard is gone.
- Fix: use `"vault opens"` (or "Vault alert") as the marker.

**m5. The Not applied tab repeats the noise the audit flagged.**
- Where: `src/components/funding/lender-form.tsx:76-78`.
- What: all 17 rows read "not stated · not stated · No" (shot 32b). For a prospect, Channel, Turn time and Active agreement are always empty.
- Batch 5: on the Not applied tab, drop those three columns (or show the program and how to apply).

**m6. On a phone, ⋮ sits alone on its own row** under the meta line, once the primary is pinned to the bottom.
- Where: `src/components/page-header.tsx:33`.
- Seen on the lender page (shot 33-390) and the funding deal (31-390). The batch-2 deal page has the same thing.
- Batch 5: on a phone, put ⋮ beside the title (or in the pinned bar) when the primary is pinned.

**m7. The scorecard's long status words wrap to four lines at 1440.**
- Where: `src/components/funding/hq-panels.tsx:175` (`md:max-w-60`).
- What: "Placeholder Bank (Demo)" over two lines, then "Paused: left out of matching; open files continue" over four (shot 30). The row is
  taller than any other.
- Polish: let the Lender column take the room the "No submissions in this period." row leaves.

### Deviations and concerns, judged

| # | Implementer's deviation or concern | Judgement |
|---|---|---|
| 1 | **"New deal" as Funding HQ's primary** | Keep. It does not compete with Needs you: Needs you comes first in reading order, its lines use small outline buttons, and New deal is the only filled button. That matches Agency HQ (batch 1, New client) and answers the audit's "no primary action". On a phone it is pinned to the bottom, as every page's primary is. The two extra selects per load are fine. |
| 2 | Figures past four go to an "Also:" line | Keep. No figure is lost, and each is still a link named by its figure. |
| 3 | "0 of 3" stays a tile; a median of 0 reads "Same day" | Keep. These are real values, not none. |
| 4 | Next step only for prospect, applying and paused; **Pause now asks first** | Keep. The audit's 98-3c asks for "Pause and Offboard in ⋮ with confirm". Pause asking is the spec, not extra friction. |
| 5 | **The shared vault list on 4 pages** | Keep. I checked each page at 1440 and 390: lender (Kapitus, 2 files), contact 4598 (3 files), deal 1984 and the broker profile (no files in the demo). Each fits and has axe 0, and every file name is on one line. vault.spec covers the deal and contact paths (list items, Open only with the vault grant). lenders.spec covers the broker kit list. One component for four pages is the right call. |
| 6 | Not-judged readiness items as muted rows | Keep. See m1 for the missing actions. |
| 7 | **Programs still about 5,000 px** | Carry to batch 5 (m2). |
| 8 | Partner documents stay a list | Keep. 2–3 rows, each with its own action. |
| 9 | Referrals to check hidden until there is one | Keep. That is the audit's P3. |
| C | Lenders search filters on the server, by name | Fine at 20 lenders. Revisit past a few hundred. |
| C | The Mark funded panel is mounted for every lender deal | Harmless. The probe shows its RSC props hold no fee for staff (`fee` is null without the money power). |
| C | **Readiness blockers with no action** | Carry to batch 5 (m1). |

## 4. Design critique (impeccable, Operate mode)

⚠️ DEGRADED: single-context. The dispatch forbids subagents, so the design review and the detector ran in this one context. The design notes
were written before the detector ran.

**Design specificity.** The pages now read as one product with the Workflows area and the batch 1–2 screens: PageHeader, one sentence, one
primary, Needs you lines with icon tiles by kind, tabs with counts, DataLists that stack on a phone, status chips, and rare actions in ⋮. They
are grounded in the funding job: state deadlines with their official source, stuck days in stage, and upkeep per lender. Nothing is
category-generic. The detector finds 0 issues across the 16 changed UI paths. That agrees with this review: the problems that remain are about
density and actions, which the detector cannot see.

| # | Heuristic | Score | Key issue |
|---|---|---|---|
| 1 | Visibility of system status | 3 | Needs you is first, and status lines with focus follow every action. On a deal, readiness shows a bar plus words. |
| 2 | Match with the real world | 3 | Plain words throughout. "not stated" still fills the Not applied tab (m5). |
| 3 | User control and freedom | 3 | Cancel on both lender questions, Undo on Does not apply, Close on header panels. |
| 4 | Consistency and standards | 3 | One header and list pattern across all funding pages. The orphan ⋮ on a phone (m6). |
| 5 | Error prevention | 4 | Leave-matching actions are behind ⋮ and confirm, Offboard is set apart as destructive, and won is only reached through Mark funded (CR024). |
| 6 | Recognition rather than recall | 3 | Tabs with counts and one-button lines. Blockers without a fix (m1). |
| 7 | Flexibility and efficiency | 2 | Search as you type and tabs. Programs has no filter or search, at 10,106 px on a phone (m2). |
| 8 | Aesthetic and minimalist design | 3 | HQ is −467 px and the lender page −407 px. Programs and the funding deal (4,887 px; its 20-lender match list) are still long. |
| 9 | Error recovery | 3 | Errors are unchanged and plain. A failed status change shows inside its dialog. |
| 10 | Help and documentation | 3 | One-sentence intros, except Programs (two). |
| **Total** | | **30/40** | **Good.** The audit scored the whole product 24/40. |

**Cognitive load.** Lender page: 1 primary + ⋮, which is low. Funding HQ's first screen: Needs you's 7 buttons plus New deal, which is
moderate but each button belongs to one line. The checklist fails on 1 item at most (minimal choices on HQ when deadlines and stuck files
pile up).

**Persona red flags.**
- **Alex (power user):** the Not applied tab is 17 identical rows of "not stated". Programs cannot be searched or filtered.
- **Sam (screen reader, keyboard):** no red flag found. The dialogs label themselves by their question; focus goes to Yes and back to ⋮. Tiles
  and Also links carry their figure. The bar is `aria-hidden` and the heading says the count. The deadline source says it opens a new tab.
- **Casey (phone):** Programs at 10,106 px and the funding deal at 7,038 px. ⋮ is orphaned under the meta line (m6). Pinned New deal on HQ is
  fine.

**Questions to consider.** Should the funding deal's 20-card "Which lenders fit" collapse to the fits plus a count, so the deal page stops at
the file? Should Not applied be a compact program picker rather than a lender table?

Questions skipped: reviewer subagent with no user channel. The findings go to the controller in this file.

## 5. Tests run

- Unit: the 7 changed files, **124/124 passed**. Then the 7 mutations above, each failing as expected and reverted.
- E2E (lane 1; Playwright started its own app on 3100): funding-hq, lenders, submissions, funding-money and partners, **37 passed, 0 failed,
  0 flaky (5.1 min)**.
- Probes (my scratchpad, worktree config and helpers, run one at a time after the specs):
  - Money gating, 1/1: 25 URLs × staff and admin.
  - Layout, axe and primaries, 1/1: 11 pages × 2 widths.
  - Vault pages, ⋮ menu, Pause question and links, 1/1. "see how to join" opens the program card on its own. A click on the row's other
    cells lands on the lender's stretched link and opens the lender.
  - Every probe deleted its users; there are 0 `e2e-review983%` users left.
- `npm run demo:reset` after the e2e runs and probes: done ("Trifecta Demo": 6 clients, 162 contacts, 159 deals).
- Not run: the full unit suite, `test:int`, typecheck, lint and the whole e2e suite. The report gives 5278 unit, 652 int, clean typecheck,
  lint 0 errors and 384/384 e2e.

## 6. Assessment

**Task quality:** Approved

**Reasoning:** Every batch 3 "Done when" and carry holds in the running app, and money gating holds when I fetched the pages as a staff member
without the grant. The new tests are real: all 7 mutations were caught. What is left is polish (readiness fix links, the Programs height, the
not-stated noise, the orphan ⋮), best carried to batch 5, plus one test marker to restore.

---

## Re-review 1 (fix round 1: 9d333de0..7b46c1ea, commit 7b46c1ea)

**Verdict: Open findings.** 1 open (Minor; it reverses an earlier accepted fix). All seven of m1–m7 are in place.

Scope: `task-98-3-fix-1-package.diff` (20 files), the fix section of the report, and the retaken shots in `design/built/98-3/`. I worked
read-only on lane 1's stack. Every mutation was reverted with `git checkout`, and the tree is clean. `npm run demo:reset` was run after the
e2e runs.

### Each fix, and whether its test fails without it

| # | Fix | In place | Test fails without it? |
|---|---|---|---|
| m1 | Every readiness row has an action, a link or a "How to fix" line | ✅ My probe on the demo Closing deal: 2 blockers have "How to fix", 4 not-judged rows have "Update the inputs", and no row is left with nothing. Shot 31c agrees. On a business credit deal, "Edit deal" opens the header panel (`#panel-<key>` in `record-header.tsx`). | ✅ Unit: dropping a `HOW_TO_FIX` entry fails the test (U1). So do dropping the `notYetBy` push (U2) and having the card ignore `fixes` (U3, 2 tests). E2E: with the header's hash listener off, business-credit.spec:150 fails ("Edit deal" region not found). |
| m2 | Programs: compact rows, tabs, search | ✅ See the measurements below. | ✅ Unit: `programHref` without `?program=` fails (U4). So do details always shown (U5) and wrong gate counts (U6). E2E: `open={false}` fails lenders.spec:301 (the `?program=` details). |
| m3 | The menu shot taken with the menu open | ✅ `33b-funding-lender-menu-1440.png` shows Mark as active and Pause, then Offboard set apart in red. | n/a (a shot) |
| m4 | A real vault check in HTML and RSC | ✅ `VAULT_MARKERS` are the alert line's own words, with the owner as a positive control. | ✅ Injecting a vault line for staff and deleting the DOM check fails funding-hq.spec at the payload loop: `Expected substring: not "Vault alert"`. Removing **only** the app's `powers.admin` gate, the spec still passes 4/4: `vault_open_bursts` runs as the invoker and the log's policy returns nothing to staff, so there is nothing to leak. The coordinator's summary ("shown failing when the gate is removed") is therefore loose. The test catches a leak, and the database gate stands behind the app's. That is acceptable defence in depth, not a gap. |
| m5 | Not applied shows the program, not three empty columns | ✅ | ✅ `notApplied={false}` fails lenders.spec:70 (the Fora row). |
| m6 | On a phone, ⋮ sits beside the title | ✅ Probe at 390 on a lender, the Closing deal and a contact: the trigger is at (338, 92), on the back-link row at top right. It overlaps neither the title nor the back link, the menu still opens with Mark as active · Pause · Offboard, and axe finds 0. At 1440 it stays after the actions. | ⚠️ No test. It was verified by shot and probe only (note n2). |
| m7 | The scorecard's status on two lines at most | ✅ Shot 30: "Placeholder Bank (Demo)" on one line, its status on two. Probe: the scorecard fits at 1440 (1118/1118) and now also at 1366 (1044/1044; before the fix it scrolled, 1109/1044). At 1280 it still scrolls inside its card, by 71 px, where it was 151 px before. That is better than before and outside "Done when". | ⚠️ No test (cosmetic). Verified by probe. |

**Programs (m2) in numbers** (probe, demo client):
- Height at 1440: **1,681 px**, about 1.9 screens of 900 (it was 5,052). With `?program=` open: 1,476. A search: 1,073.
- Height at 390: 3,465 px (it was 10,106).
- No sideways scroll at 390 on any view (all three tabs, `?program=`, search).
- **axe finds 0** on all 10 views (5 views at 1440 and 390).
- Tab counts follow the search ("merchant": Gates not published 8 · Not yet 2).
- From Lenders, "see how to join" lands on the program's tab with its details open (lenders.spec).

### Open finding

**n1 (Minor; a regression of Task 22 fix round 1, M7). On Programs, "see how to join" is now dead text on every row of a lender not applied
to.**
- Where: `src/components/funding/program-card.tsx:72`. `LenderStatusText` is called without `joinHref`.
- What: the probe counts 16 rows with the words and 0 links on the Gates not published tab. The status words must stay exact (FR37b), so the
  sentence still tells the reader to "see how to join", but nothing there responds.
- History: the old card linked those words to its own How to apply line, and the unit test asserted it
  (`href="#program-kapitus_sales_partner-apply"`). This round deleted that assertion (`tests/unit/actions/programs.test.ts`, near line 309).
  The report does not mention the deletion.
- Fix: make "see how to join" open the row's details and move to its How to apply line. For example, pass a `joinHref` of
  `#${id}-apply` and have `ProgramRow` open itself when that hash is set, or render it as a button that calls `setOpen(true)` and focuses the
  line. Then restore the test.

### Notes (not blocking)

- **n2.** m6 has no regression test. A cheap check would be: at 390 on a lender page, assert that the ⋮ trigger's top is above the h1's bottom.
- **n3.** Programs jumps from h1 to h3 (the rows' names), with no h2. The old Sections supplied the h2s. axe's wcag tags do not flag it,
  because heading-order is a best-practice rule. A visually hidden h2 per tab group would restore the outline.
- **n4.** Flake: partners.spec:792, "an owner sends a sign-in link to all active partners at once", failed once on
  `expect(open).toBeFocused()` after the send. That run took 7.8 s against 3.6 s on the rerun. It passed 5/5 when rerun alone. `SendAllLinks`
  is untouched by this round, so I count it a load flake.
- **Claims.** 57 new or changed strings through `claimProblems`, with 0 problems: HOW_TO_FIX with its prefix, the Programs tab, search,
  column and empty words, gate words, and "Open the business credit file". The impeccable detector finds `[]` over the 11 changed UI files.
- **No other new defect found.**
  - The new queries (the contact's newest business credit deal; `pipelines(key)` on the contact's deals) are plain RLS selects.
  - The `#panel-` listener clears the fragment and returns focus to the link on Close.
  - `PageHeader`'s new `menu` slot changes nothing for pages that pass none.

### Tests run in this re-review

- Unit: the 5 changed or affected files, **85/85 passed**. Then mutations U1–U6 above, each failing as expected and each reverted.
- E2E baseline across 16 specs touched by the shared header or the fix: funding-hq, lenders, business-credit, submissions, navigation,
  funding-money, partners, clients-contacts, connections, crm-flow, design, hq, invoices, payments, pipelines-tasks and settings.
  **163 passed, 1 failed** (the n4 flake). partners.spec rerun alone: **5/5**.
- E2E mutations, each reverted:

  | # | Mutation | Spec | Result |
  |---|---|---|---|
  | E1a | the app's admin gate removed | funding-hq | 4/4 passed (the database gate holds) |
  | E1b | a vault line injected for staff | funding-hq | failed at the payload check |
  | E2 | the hash listener off | business-credit | failed at :150 |
  | E3 | Not applied columns reverted | lenders | failed at :70 |
  | E4 | `?program=` does not open the details | lenders | failed at :301 |

- Probes (scratchpad):
  - The fix-round probe: Programs × 10 views, the ⋮ position × 6, the phone menu, the scorecard at 3 widths and the readiness rows. 1/1.
  - The scorecard before and after m7 (hq-panels.tsx swapped to 9d333de0 for one run, then restored).
  - Every probe user was deleted.
- `npm run demo:reset` after the e2e runs: done.
