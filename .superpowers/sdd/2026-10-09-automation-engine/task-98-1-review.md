# Task 98 batch 1 review: Industry packs, pack setup, Agency HQ, DataList, page headers

Reviewer: read-only (impeccable critique, Operate mode; accessibility WCAG 2.2 AA; security-review for the data reads). Commits 0a2b81bd, 8de1cfee, 25704254 (base c4b09bdc). No tests run (read-only); gate numbers are the implementer's.

## Verdict: Changes needed

The batch is a large, real improvement and matches the mocks closely. Before and after, side by side:
- **Industry packs:** 13 identical text cards become 5 industry cards that say what each pack helps with, plus 6 compact base rows and a closed "Trifecta only" row. At 1440 it matches the mock almost one to one (same grid, chips, counts line and button weight). At 390 the cards stack cleanly.
- **Pack setup:** a 3,203 px wall of equal cards becomes a page with a clear order: helps band, ready-made workflows by goal (the pack's best asset, missing before), pipelines as numbered pills, and the long lists folded away.
- **Agency HQ:** before, the first 600 px was a struck-through checklist, then six equal tiles with a $0.00, and a ten-column table with names wrapping to three lines. After, it opens on Needs you with one button per line, has 4 tiles with no big zero, and the table has no wrapping names. Errors and the install text are gone from the body.

There are no Critical findings: no leak across clients or roles, and no change to money, engine or RLS behaviour. Four Important items stop approval:
- mixed money precision in one column
- the C33 carry is not built
- Needs you has no cap
- Incidents shows its primary action twice, and the header button depends on browser behaviour

## The six "Done when" checks

| # | Result | Evidence (my check) |
|---|---|---|
| 1 Packs | **Pass** | `built/98-1/12-industry-packs-1440.png`: h1 "Industry packs". Five industry cards, each with up to 3 "Helps with" lines and "N ready-made workflows" first. Credit repair and Funding brokerage appear only in the closed "Trifecta only (2)" row. `pack-list.tsx:35` searches names and needs; "roof" leaves Roofing only. Alphabetical order (AI agency first) where the mock had HVAC first: acceptable. |
| 2 Pack setup | **Pass** (13, not 10) | `13-industry-pack-setup-hvac-1440.png`: helps band, then "Ready-made workflows 13" by goal. Titles are plain, with "When …" in bold. The first 900 px shows the helps and 4 workflows. "Show 3 more: Maintenance memberships, …", "Show 8 more" (fields), "Show 4 more" (saved lists) and "Show 5 more" (keep in mind) are native `<details>` (`pack-sections.tsx:44-57`). No raw keys: tags go through `humanize`, flags through `KEEP_IN_MIND`. |
| 3 HQ first screen | **Pass, on the edge** | `10-agency-hq-1440.png`: all six named lines are present, each with one button. The checklist is one line, the Won tile reads "Nothing collected yet", no name wraps (`hq-panels.tsx:168-169`), and the body has no Install or Errors text. The Summit line ends at about 900 px (concern 1 below). |
| 4 390 | **Pass** | All 390 shots: no sideways scroll. HQ clients are stacked rows. New client is pinned (`max-md:fixed`). The existing `html:has([data-pinned-bar]) { scroll-padding-bottom: 5rem }` (globals.css:233-237) keeps focused items clear of the bar (2.4.11), and the new `main` padding keeps the last line clear. |
| 5 PageHeader | **Pass** | Team, State rules, Incidents and Alerts have an action. Audit log, New client and Plans and prices have none because their pages have no page-level primary action; I accept that. Incidents duplicates its action: see I-4. |
| 6 axe + contrast | **Pass (as reported)** | axe at 1440 and 390 in navigation.spec for all ten pages. The only new pair is `foreground`/`secondary`, and it is added to contrast.test.ts. Every other tone pair is a direction-§4 token that is already listed. |

## Findings

### Critical
None.

### Important

**I-1. Money shows cents next to whole dollars in the same column and tile row.** Files: `src/lib/money.ts:24`, used at `src/components/hq-panels.tsx:45, 192, 197-198`, `src/lib/hq/attention.ts:55`.
- **Cause:** `formatMoneyShort` switches to whole dollars only from $10,000. The HQ "Won this month" column therefore reads "$3,770.00" directly above "$11,400". On the phone the meta line reads "$26,541 open · $3,770.00 won". MRR shows "$2,988.00" beside "$142,515", and Monthly fee shows "$497.00" (the mock shows $2,988, $497 and $3,770).
- **Scenario:** an owner scanning the Won column reads the ".00" rows as a different kind of number. Right-aligned figures stop lining up by digit.
- **Fix:** on HQ (tiles, table, Needs you sentences, the renewal tile), summary money is whole dollars at every size. Make `formatMoneyShort` always use `maximumFractionDigits: 0`, and keep `formatMoney` for invoices. Update the S8 comment and `format.test.ts`.

**I-2. Plan carry C33, "x of y clients set up" (direction §3.2), is not built.** Files: `src/app/(app)/hq/page.tsx:52`, `src/lib/hq/load.ts`.
- **Status:** the task-92 plan (row C33) hands it to this round. No string or count for it exists in HQ.
- **Scenario:** with the agency checklist done, Renan has no line that tells him how many clients are still mid-setup. Today he has to open each client's Home.
- **Fix:** count the clients whose `clientChecklist(...)` is `complete`. Add it to the PageHeader meta as "6 active clients · 4 of 6 set up", linked to `/clients`, or as its own Needs you kind with one line per client not set up.
- **Constraints:** read the checklist facts in one batched query per fact (location phone and address, contact count, sending status, any enabled workflow) with `.in("client_id", ids)` through the RLS client, never one `loadHome` per client. No SQL change. If the sending status cannot be batched without the per-client `clientFacts` secret reads, say so in the report and show the count for the other steps only. Do not guess.

**I-3. Needs you has no cap, so it does not scale and is not ready to reuse.** Files: `src/components/attention-list.tsx:107-130`, `src/lib/hq/attention.ts:120-139`.
- **Cause:** every flag of every client is one line. The demo already makes 7 lines and puts Summit at the 900 px edge.
- **Scenario:** an agency with 25 clients, where many have "No new leads" or "Overdue work", gets 40+ lines. The clients table and tiles end up several screens down on the landing page. Funding HQ and Home (batches 2–3) inherit the same problem.
- **Fix:** add a `limit` prop to `AttentionList` (HQ: 6). Show the first N in ORDER and put the rest behind a native `<details>` "Show N more" (the `More` pattern in pack-sections.tsx). Keep the count in the heading as the total. This also covers concern 1.

**I-4. Incidents shows "Record an incident" twice, and the header button depends on browser behaviour.** File: `src/app/(app)/agency/incidents/page.tsx:49-60`.
- **Cause:** the header link `href="#record-incident"` sits directly above a closed Collapsible whose summary also says "Record an incident" (`built/98-1/18-incidents-1440.png`). The link relies on the browser auto-opening a closed `<details>` on fragment navigation, which not every engine does (verify Safari/iOS).
- **Scenario:** on a browser without that support, pressing the primary button scrolls to a closed summary and nothing opens. On every browser, focus stays on the link rather than the form, and a screen-reader user hears two identical controls in a row.
- **Fix (the audit asked for the button, not a collapsed card):** make the header action open the form itself. Either use a small client button that sets the details `open` and focuses the first field, or remove the Collapsible and keep the form behind the header button only. One control, one name.

### Minor

- **M-1. City guessed from the time zone.** File: `src/lib/hq/load.ts:42-43`. "Plumbing · Chicago" comes from `cityOf(timezone)`, so a Dallas client on America/Chicago shows "Chicago". That is a claim the data does not hold. Where the client's location has an address, use its city; otherwise show the pack name alone. The sidebar's rule is the precedent, but HQ reads it as a location.
- **M-2. Chip order differs from the Needs you order.** Files: `hq-panels.tsx:127-148`, `flags.ts` order. Clearflow's chips read "Overdue work · Workflow failing · Payment problem", while Needs you puts payment first. Sort `FlagList` by the attention ORDER.
- **M-3. Unit not pluralised on phone rows.** Files: `data-list.tsx:45`, `hq-panels.tsx:196`. The fixed unit gives "1 leads". Allow `unit` to be `(row) => string`, or pass "lead"/"leads" through `plural`. DataList is reused in batches 2–4, so fix it in the component.
- **M-4. A pack search with no result is not announced.** File: `pack-list.tsx:61-63`. With zero matches the `role="status"` text is empty and "No pack matches …" sits outside the live region (4.1.3). Put the no-match sentence into the status line.
- **M-5. Saved lists still read as machine sentences.** File: `describe.ts:40-70` (`segmentSentence`). Examples: "Contacts whose Date added is 7 days ago or later" and "… Last service is filled in and Review requested on is empty", with capitalised field labels mid-sentence. The audit named this, and 98-1b says "short sentence". Lower-case the field labels inside the sentence and word the relative date as "added in the last 7 days". Only the filter's own data, nothing invented.
- **M-6. HVAC's helps band is a 2×2 grid with uneven tiles.** File: `pack-sections.tsx:64`. Two tiles have a sub-line and two do not, so the band looks half-filled (the mock is 3 in a row). With 4 needs, use `lg:grid-cols-4`, or let tiles without a note centre their title vertically.
- **M-7. "In use" counts archived clients.** File: `packs/page.tsx:29`. `getClients()` is not filtered by `status = 'active'`, so an archived client keeps "In use · 1 client", and the pack page shows "Used by" with it. Filter to active, as HQ's "active clients" does.
- **M-8. Team emails wrap at 1440.** File: `team-table.tsx:184`. "e2e-shots-98@example.com" breaks at the hyphen while "Clients they can see" has spare width; the audit flagged email wrapping. Add `md:whitespace-nowrap` on the email.
- **M-9. DataList has no `empty` prop.** Batches 2–4 (Contacts, Payments) will each hand-roll it. Optional; add it when the first of them needs it.

Noted and left for later batches, so not in the fix round: the red full-strength Remove on every Team row (S5, batch 4), State rules still 9,400 px at 390 (batch 4), the phone top bar without a page title (S11, batch 2), and the Audit log table (batch 4).

## Security and behaviour (checked)

- **Clients-per-pack (`packs/page.tsx:20-29`, `packs/[key]/[version]/page.tsx:36,46`):** reads go through `getClients()` on the RLS server client. Staff count and see only their assigned clients, and "Use for a new client" / New client are gated by `canManageBilling`. Internal and held packs are never offered. No leak.
- **HQ:** `agency_hq_summary`, `funding_files` and `state_deadlines_due` all run through the RLS client.
  - `funding_files` is `security invoker` (migration 20261011050730).
  - The new Needs you lines name a stuck file's deal ("Inventory for the busy season: Ulrich"), where staff previously saw only a count. This is acceptable: the same deal is readable by that staff member under deals RLS, and the line links to it.
  - Billing lines (past due, renewal) only arise from billing columns the database nulls for staff and for a mixed member's staff agency (`flags.ts:96-100`). Staff never get an "Open billing" line.
  - Health and Errors remain owner-only (`hq/page.tsx:38`).
- **Behaviour:**
  - No migration, SQL, money, engine or RLS change.
  - The `StateDeadlines` card (with Mark as done, Does not apply and Undo) left HQ and stays on Funding HQ (`clients/[clientId]/funding/page.tsx:102`, section `id="deadlines"`), which renders for any member who reaches the funding client. The new "Open deadlines" anchor therefore lands correctly.
  - "Added to the client switched off" is true: `apply_pack` inserts drafts and `workflows.enabled` defaults to false.
- **XSS:** none. All text renders through React, and the search term stays on the page.

## Accessibility (checked)

- **AttentionList:**
  - Each line is a `<li>` in a labelled section.
  - The button's accessible name starts with its visible label (2.5.3): "Open billing: Clearflow Plumbing (Demo), Payment past due".
  - Tone always comes with words. Icons are `aria-hidden`.
  - The empty line has text.
- **DataList:** keeps the table roles in the markup with a caption and row headers. Phone units are visual only. 390 rows were checked in the shots.
- **Pack cards:** the card is a stretched name link with the button above it (`z-10`). The focus ring is drawn on the card. "Use" carries the name "Use HVAC for a new client".
- **Compact checklist:** the progressbar has its value text, and "Show all steps" uses `aria-expanded`.
- **Targets:** 24 px or more everywhere I checked. The pinned bar is 48 px.

## Rulings on deviations and concerns

| Item | Ruling |
|---|---|
| Dev 1: deadline line "Open deadlines" instead of "Mark as done" | **Accepted.** One place owns mark, skip, undo and the official source. A second copy on HQ would duplicate the logic and the focus handling. It meets the audit's "one button to the place that fixes it". |
| Dev 2: deadlines grouped per client ("Also due: …") | **Accepted.** I-3's cap is the lasting fix for first-screen length. |
| Dev 3: no "Own" chip; city from time zone | No "Own" chip: **accepted** (no reliable field; "No billing record" is honest). City: **M-1**. |
| Dev 4: 13 HVAC workflows, not 10 | **Accepted.** The pack data changed after the audit. |
| Dev 5: "Helps with" sub-lines only where the need has bracketed words | **Accepted under EN226.** The mock's paraphrases are not in the pack data. If Renan wants a sub-line on every need, that is a short label map for his yes, not this round. Layout fallout: M-6. |
| Dev 6: flags keep their labels in the table | **Accepted.** The count is in the Needs you line. |
| Dev 7: Audit log table not a DataList yet | **Accepted.** Batch 4 reworks the page. The header meets check 5. |
| Dev 8: Plans and prices header only, help behind a disclosure | **Accepted.** The sticky save bar is batch 4. |
| Concern: Summit at the 900 px edge | **Fixed by I-3** (cap plus "Show N more"), so the first screen no longer depends on the day's data. |
| Concern: PackWorkflows count vs stored keys | **Accepted.** TEMPLATE_REFUSED is logged. Optionally take the count from the same `galleryFrom` result; not required. |
| Concern: mixed member "in use" count across agencies | **Accepted** (one-agency rule today). Note it for multi-agency. |
| Concern: S11 phone title | Batch 2. |

## EN226 copy

Plain and supported by the data:
- "Helps with" is the pack's own `roi.estimates[].need`.
- The "Keep in mind" labels name only the topic of each flag key, with the law's name where the key gives one. There are no notes, deadlines or advice. "Gas and carbon monoxide script: owner, lawyer and insurer sign off" is the key's own words.
- The page sentences make true claims: "switched off" was verified, and "a deal moved into a won or lost stage is marked won or lost" is the existing stage kind behaviour.

Nothing to change except M-5's saved-list wording.

## Fix-round list

1. **I-1:** whole-dollar summary money on HQ: `formatMoneyShort` with no cents at any size; tiles, table, Needs you; tests updated.
2. **I-2 (C33):** "x of y clients set up" on HQ from a batched, RLS-only read of the checklist facts. No SQL. Report any step that cannot be batched.
3. **I-3:** an `AttentionList` `limit` (HQ 6) with native "Show N more"; the heading count stays the total.
4. **I-4:** Incidents: one control that opens the form and focuses its first field, with no dependence on fragment auto-open; drop the duplicate.
5. **M-1:** city from the location address, otherwise the pack name only.
6. **M-2:** `FlagList` sorted by the attention order.
7. **M-3:** DataList `unit` pluralised (function or `plural`).
8. **M-4:** the no-match sentence in the pack search status.
9. **M-5:** saved-list sentences: lower-case labels, "added in the last N days".
10. **M-6:** helps band with 4 needs in one row, or even tiles.
11. **M-7:** "In use" and "Used by" count active clients only.
12. **M-8:** Team email no-wrap on desktop.

After the fix round: new 1440/390 HQ, pack setup and incidents shots into `built/98-1/` with the same names, and re-run hq/deadlines/settings/navigation specs plus the unit tests touched.
