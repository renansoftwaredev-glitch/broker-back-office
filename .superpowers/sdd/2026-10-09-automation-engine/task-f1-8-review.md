# Task F1-8 review (fresh reviewer, 2026-11-10)

Lane 2, `feat/lane2-f1-8`, base a3c57068, head 1a0037aa (19 commits, 25 files, +1,306 -82). Read: the brief with every "Added" section; the
report and the package; spec rev 1.7 §5, §9, §13, §16, §17, §20, §23; the F1-2h report and re-review; the F1-2i report; every changed file
in full; `docs/demo.md`, `scripts/demo-data.ts`, `scripts/seed-demo.ts` and the skip-worktree `demo-safety.test.ts` (read, not staged).
Lane 1 read only: the sign route and `shownHash`, `composeApplication`, `portalDisclosure`, `signedApplicationText`, `missing.ts`,
`funding_hq_money`, `funding_hq_route`, `state_deadlines_open`, `client_message_link_items` / `_link_asks` / `client_message_approve`.
Screenshots looked at: hq-1440, deal-offers-1440, deal-lenders-1440, portal-offers-1440, portal-signed-1440.

## Verdict

**Fix round needed: two Important findings, both in lane 2's own files.** I1 is a clock bomb in the new demo e2e (red every year from
Jan 1 to about May 10, first on 2027-01-01), plus a docs line that gives a workaround that does not work. I2 is the showcase Offers file:
its records say the file went to lenders 5 days before the client agreed to share it, and the client's own page shows both dates. Both are
small data or test changes. C470, C471, C472, C474 and C475 are right as built. Nothing reaches a real client, nothing calls the model, and
no secret or identity number is in the seed or the docs.

## Findings

### Critical

None.

### Important

**I1. The demo e2e's Funding HQ test fails from Jan 1 to about May 10 every year, and the docs' workaround does not work.**
- Where: `tests/e2e/demo-funding.spec.ts:93-94` (`money` contains "$750" and "$300"); `scripts/demo-data.ts:974` (`DESK_HISTORY`, funded
  25 to 190 days back); `docs/demo.md:116` ("set the period's From back into last year to see them all"); HQ's commissions table reads
  `hqMoney(supabase, id, yearStart, today)` (`(hq)/page.tsx:170`), and `funding_hq_money` keeps only files funded between those days.
- What is wrong: "Commissions, promised and paid" shows only files funded this calendar year, and the From picker changes only the
  scorecard. The $750 late commission is Salon chairs (funded 95 days back) and the $300 clawback is Delivery van (130 days back).
- Failure: on 2027-01-01 the HQ test goes red and stays red until about Apr 6 ($750) and May 11 ($300), every year. Example, Feb 15,
  2027: the table holds only January (Cold storage) and February (Expansion term loan). The gate turns red for 4 months a year, and a
  presenter who follows the docs moves From back and still sees no history rows in the commissions table.
- Fix: in the e2e, keep the needs-card checks (late commission and renewal are not year-bound) and check the clawback and the late
  amount on the scorecard opened with `?from=` a year back (its Clawbacks and "Late or short" columns show $300 and "$750 late", see
  hq-1440.png), or check the table's rows only for files whose funded day is in this year. In the docs, replace the From sentence: from
  January to about May some of these files funded last year, and the commissions table shows this year only. Whether HQ's table should
  cover the last 12 months is a screen change for the controller (concern 5).

**I2. The showcase Offers file was sent to lenders before the client agreed to share it, and the client's page shows it.**
- Where: `scripts/seed-demo.ts:929` (`link_authorize` stamps the agreement now) then `:937` (both submissions inserted with
  `submitted_at` 5 days back).
- What is wrong: the data-sharing and credit-check permissions are dated today; the sends are dated 5 days earlier. The demo shows the
  exact order the consent ledger exists to prevent (spec §7, FR25: share only with permission), on the file the walk-through presents.
- Failure: portal-offers-1440.png shows "With 2 lenders · Sent Nov 5" above "What you signed: Sharing your file with lenders · Nov 10,
  2026". The deal page says "Sent to 2 · First sent Nov 5" and Apply "Passed without a signed application". A client or a lender watching
  the demo (walk-through steps 7 and 11) sees a file shared before consent.
- Fix: insert the two submissions after the agreements, dated at or after them (today; offer and decision times after that), so the
  route reads "Sent" on or after the agreement. Add one assertion (unit on the plan or e2e on the rows) that no demo submission on that
  deal is older than its contact's data-sharing grant. Optional: the five history files have no permission at all; they are HQ background,
  but HQ's cards open them.

### Minor

**M1. Showcase records that contradict themselves.**
- Where: `scripts/demo-data.ts:705` (a random product per deal), `:1268` (`openWithinDays: 6`), `:1281` (the history rows).
- What is wrong: (a) Seasonal inventory (Offers) is an "Equipment" deal and Fleet expansion (Lenders) a "Line of credit" one; no demo
  lender has criteria for either. (b) The five history files are opened in the last 6 days but marked funded 25 to 190 days back.
- Failure: (a) deal-offers-1440.png says "0 of 2 lenders you work with fit this file · Missing: criteria for Equipment not entered" next
  to two offers from those same lenders; Fleet expansion's headline is "No lender fits yet. Check the file's fields next." (b) Opening
  Bakery ovens from HQ's renewal card shows "opened Nov 5, 2026" in the header and "Funded May 4" below, with its stage moves after the
  funding and its submission sent before the deal existed.
- Fix (data only, no screen change): give those two deals a product and the fields the demo lenders' criteria read (Term loan for Example
  Capital); give the history rows a creation date before their send (a per-row created date in the plan).

**M2. Marcus's signed application, as kept, names no lender (implementer's concern 2).**
- Where: `scripts/seed-demo.ts:806-814`, a copy of `signedApplicationText` without the permissions' scope lines (and without its
  control-character replace).
- What is wrong: the real route keeps each box's scope as `Label: value` lines; the seed keeps only title and body.
- Failure: portal-signed-1440.png, View: "I agree that my application and bank statements may be shared with the lenders named here."
  and no lender is named. Walk-through step 13 shows this record as the exact text signed.
- Fix: a lane 1 carry: move `signedApplicationText` and `describeScope` (pure) out of `src/lib/vault/link.ts` (server-only) into a module
  the seed can import, then call it from the seed. Until then, acceptable as sample data.

**M3. A lender's condition hidden behind a catalogue request cannot be asked, and its Remind is refused (not new in F1-8; F1-2i makes it
common).**
- Where: `src/components/funding/deal/band.ts:84` and `:94` (`stipItem` counts every condition of the key, ended ones too, and picks
  `stip_requested`); `missing.ts:71-72` merges a catalogue request and a lender's condition of one key; `client_message_link_items` reads
  `kind = 'stip'` only for `stip_requested`.
- What is wrong: when the link's open request of a key is a catalogue one and a lender's condition of that key is still Requested (or an
  ended lender's condition is not cleared), the item reads "asked", so the card offers only Remind, with the stip template.
- Failure (read from the code, not run): co-owner deal, F1-2i adds "Photo ID, owner 2 of 2"; a lender then asks a photo ID condition.
  Remind is refused with FN010 "No open link of this deal asks for these items"; the band has no press for the condition, so it stays
  Requested and never reaches the client.
- Fix (next lane 2 task, not blocking F1-8): put live Requested conditions in the stips press even while a catalogue request makes the
  item read asked (F1-2h keeps base items and conditions as separate requests); pick Remind's template from the open request's kind; count
  `stipItem` over live conditions only.

## The follow-ups

- **C472: right; safe for lane 1 to require `shown`.** page.tsx hashes the very arrays it passes to step 5 (`document`, `disclosure`), on
  the server, and the form posts the hex. The route rebuilds both with the same resolver, `scopedDb`, `composeApplication(db, deal,
  link.business)` and `portalDisclosure(db, link.business)`, so line endings and whitespace never pass through the browser. The inputs are
  deterministic: `vault_values` is unique per contact and kind, other owners are ordered by id, the location phone is `order("id")`, and
  the same function writes the version 3 text in every email and phone case, so the four contact cases match by construction. A 409
  `CHANGED` says the page's words, reloads the lines in a transition, and Sign and send waits; the e2e proves the second press posts
  exactly `sha256(JSON.stringify([lines, disclosure]))` of what the page then showed. When lane 1 makes it required: update its own
  sign-route unit and funding-signing integration posts, and answer a missing `shown` with 409 `CHANGED` rather than 400 `invalid`, so a page
  loaded before the deploy says "This page changed. Reload it…" instead of "Tick each box…". Note: the boxes' words are not in the hash;
  they cannot change on an existing request (the guard refuses scope and text changes), but a box added after the page loaded gets
  `BOXES`, which the page does not reload for. Reloading on `BOXES` too would close that.
- **C474: right.** The stopgap is gone; every live condition (requested, or asked on a dead link) goes in the press; `stipsEmail` gives one
  line per request, none for a key already open on the link, each title-only item its own line; the 20-a-press limit counts conditions.
  No double count with F1-2i: its requests are catalogue ones (no stip), so they never enter the stip email, and its trigger never fires on
  a stip request. One under-ask path exists, older than F1-8: M3.
- **C470: right.** Built from `portal.statements`: a run is a range, a gap is listed month by month, years only across a year end, the
  day is `portalDate` in the client's zone, no confirmed part while `confirmedAt` is null, no line with nothing read. Months and a date
  only; no number reaches the page.
- **C471: right.** "Changed" only when the proposal now differs from `proposed`; the same number says "still give"; null (old rows) keeps
  today's words; every such number still waits. A proposal now null against a kept number is "Changed … now give no number", correct.
- **C475 and the deal months: time-proof.** C475 reads back the written instant; the Review deal's months, NSF date and later read follow
  the client's month, and the NSF stays inside the 90-day window in every month. Other clock use in this diff: I1 (fails); the new
  `dayWords(today)` lines in funding-deal use the existing pattern (only a run across Chicago midnight); the C470 e2e reads the day back
  from the written instant; the demo-data unit tests use the fixed `NOWS`.

## The demo

- **Inside the demo agency and the guard:** every row is the demo funding client's. `localSql` runs `supabase db query --local`, which
  targets the same `config.toml` stack the guard proves (local URL on its API port, key matching `supabase status`), and only after it.
  Statement tables cascade from clients and deals; `demo:reset` deletes the demo agency, and the e2e counts zero rows and vault objects.
- **No real client, no model:** reads are written as `read` rows; nothing is queued, so no worker can take one. Note for the docs (not a
  finding): a presenter who presses Read again on the demo would send a placeholder PDF to the model if the local worker has a key.
- **Words:** names end "(Demo)", @example.com, 555-01xx, "demo figure", "(sample)"; no result claimed. No SSN, ITIN, EIN or card number is
  seeded ("SSN: not on file"); the account last 4 "4417" is not sensitive.
- **No state rules seeded; portal tokens only in `.demo/login.md`** (mode 0600, never printed). **demo:seed twice** stops before any write.
- **The demo e2e** walks HQ, the deal at seven phases, the consent card twice, the broker profile, the apply page and four portal pages at
  1440 and 390 with axe, then reset. Not walked: the Send dialog and step 5 of the application.

## Concerns

1. **State deadline cards:** F1-8 adds nothing. `state_deadlines_open` joins every funding client to the built-in deadlines table; F1-8
   seeds no registration and no skip, and dropped the state rules. They are the first two cards of the demo's Needs you. Keeping them is
   EN718's ruling against Renan's 2026-11-07 words, so it is Renan's or the controller's call. If the demo should not show them, the seed
   could press "Does not apply" (`state_deadline_skips`), but that says something about the sample broker; ask first.
2. **Signed application on the rows, placeholder PDF, no scope lines:** writing the rows directly is fine for sample data (the stored
   signed copy is an honest "Demo placeholder", and its hash matches). The missing scope lines are visible: M2.
3. **Submissions without the package check:** fine for the five history files (HQ background, as the e2e fixtures do). On the showcase
   file the order of records matters, not the check: I2.
4. **No specialist name, "No lender fits yet":** both fixable now with data only. Give the demo owner a full name
   (`user_metadata.full_name` in `createDemoUser`, as `seedCalendars` already does) and make the walk-through deals the owner's (`mine` is
   random, 60%); fix the products (M1).
5. **History months in last year from January to May:** real, and larger than reported: the commissions table is fixed to this year,
   the From picker does not reach it, and the demo e2e fails in those months (I1).

**C473 (not built):** agreed, it is blocked on lane 1. `OfferView` has no product and no lender fee bar, and the fee consent reaches the
page only as words. Lane 1 should add to `link_portal_view` / `portalView`, per published offer, either a billed flag or `noFeeReason`'s
inputs (submitted, SBA, card product, lender bars the fee), plus the agreed fee as numbers (cents, or basis points with its basis, and the
agreed date), never the commission. Until it lands the portal's offer cards show no fee line at all, so §13.2's fee row is missing; it
should land before feat goes to staging, since it is client words about money.

## Tests run here

Lane 2 at 1a0037aa: the 8 changed unit files (application-steps, deal-band, deal-review, link-page, portal-page, portal, review-panel,
demo-data): **305/305 passed.**

## Not checked

- No e2e, `demo:seed`, `demo:reset`, whole unit suite, typecheck or lint (not allowed here); I relied on the report's 10,218/10,218,
  49 of 51 then 10/10, and its seed and reset runs.
- M3 is read from the code, not run.
- Screenshots: 5 of 34.
