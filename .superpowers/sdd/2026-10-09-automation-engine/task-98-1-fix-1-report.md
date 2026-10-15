# Task 98 batch 1, fix round 1 report

**Status: DONE_WITH_CONCERNS** (one step of I-2 is not batched; see below)

## Commit

| Hash | Subject |
|---|---|
| e5071bdf | fix(design): Task 98-1 fix round 1 (whole dollars on HQ, x of y set up, Needs you capped, one Incidents control) |

On feat/automation-engine, not pushed. No migration, no SQL, no RLS, money or engine behaviour change.

## Fix-round list, item by item

1. **I-1, whole dollars on HQ.** `formatMoneyShort` (`src/lib/money.ts`) now gives whole dollars at every size ("$497", "$3,770", "$142,515"). HQ uses it everywhere it shows money:
   - tiles (MRR, Won, collected, renewals)
   - table (Monthly fee, Open deals, Won this month)
   - Needs you sentences ("Their $497 monthly fee is past due.", "$997 a month.")

   `formatMoney` keeps cents for invoices. Tests: `format.test.ts` (whole dollars at $497, $3,770, $0), `attention.test.ts`, `hq.spec.ts`.

2. **I-2 (C33), "x of y set up".** HQ's header meta now reads "6 active clients · 0 of 6 set up", and the count links to `/clients`.
   - **Rule:** a client counts as set up when `clientChecklist(...).complete` is true. The check is computed by the new pure `setUpClients` (`src/lib/hq/setup.ts`) over rows read in `loadSetup` (`src/lib/hq/load.ts`).
   - **Batched through the RLS client, one query per fact with `.in("client_id", ids)`:**
     - locations (first by id, phone and address)
     - `messaging_settings` (email and SMS provider)
     - `connections` (provider, status, scopes)
     - switched-on, not-deleted workflows
   - **Shared readiness rule:** email and texting readiness use one function, `sendingReady` (moved into `src/lib/automation/needs.ts`). `clientFacts` now calls the same function, so Home and HQ judge a client the same way. Its logic is unchanged.
   - **Not batched: "has at least one contact".** PostgREST gives no count per client without SQL or aggregates, and a batched contacts list would hit the 1,000-row cap and miss clients. It is one existence probe per client (`select id … limit 1`), run in parallel. This is marked with a `ponytail:` note: move it to a SQL count when an agency has hundreds of clients.
   - **On a failed read:** the count is left out of the header (the code is logged) and the page still loads.
   - The demo shows "0 of 6 set up". That is true: no demo client has a working email sender and texting connection.
   - Tests: `setup.test.ts` (each missing step and a later location), `hq.spec.ts` ("0 of 3 set up" linking to /clients).

3. **I-3, Needs you capped.** `AttentionList` takes `limit` (HQ: 6). The first 6 lines show in the attention order; the rest sit in the same card behind a native `<details>` "Show N more" / "Show fewer". The heading counts all of them ("Needs you 7").
   - On the demo, Summit's renewal is now the 7th line, behind "Show 1 more". It is no longer on the first screen, and the first screen no longer depends on the day's data.
   - Test: `tests/unit/hq/attention-list.test.ts` (8 items → 6 shown + "Show 2 more"; 2 items → no disclosure).

4. **I-4, Incidents.** `RecordIncident` (`src/components/funding/rules-forms.tsx`) renders the page header with one "Record an incident" button (`aria-expanded`, `aria-controls`).
   - The button shows the form under the header and moves focus to "Discovered on". Pressed again, it hides the form.
   - The Collapsible and the fragment link are gone, so nothing depends on a browser opening a closed `<details>`.
   - The `hidden` attribute sits on a wrapper with no display class, so the card's styles cannot override it.
   - Test: `rules.spec.ts` (one button, `aria-expanded="true"`, first field focused); `navigation.spec.ts` now expects a button.

5. **M-1, city.** The city now comes from the first location's address, only when it has the "street, City, ST 12345" shape (`cityFromAddress`); otherwise HQ shows the pack name alone. The demo addresses carry no city, so HQ shows "Plumbing", "HVAC", and so on. Test: `setup.test.ts`.

6. **M-2, chip order.** `FlagList` sorts chips by the exported `ATTENTION_ORDER`. Clearflow now reads "Payment problem · Workflow failing · Overdue work".

7. **M-3, units.** `DataList`'s `unit` can be a function of the row. HQ uses "lead" or "leads".

8. **M-4, empty search.** The pack search's `role="status"` now says "No pack matches “x”.". The card under it keeps the hint and "Clear the search".

9. **M-5, saved lists.** `segmentSentence` now writes field names in lower case inside the sentence (a name starting with a capitalised word, like "HVAC system", stays as it is). The date added reads as "Contacts added in the last 7 days" / "added more than 30 days ago", joined as "… and whose tags include VIP". Only the filter's own data is used. Tests: `describe.test.ts`; `settings.spec.ts` now expects "Contacts whose maintenance plan is filled in and plan renewal date is more than 1 day ago".

10. **M-6, helps band.** One column per need, up to four on a wide screen (HVAC's four sit in one row). A tile without a sub-line centres its title.

11. **M-7, active clients only.** "In use" on the list and "Used by" on the pack page count `status = 'active'` clients only.

12. **M-8, Team emails.** The email no longer wraps on a wide screen (`md:whitespace-nowrap`).

## Gate (exact counts)

- **Unit (`npm test`):** 225 files, 5228 passed.
- **Integration (`npm run test:int`):** 70 files, 633 passed.
- **Typecheck:** clean.
- **Lint:** 0 errors, 2 warnings. Both warnings are the earlier ones in ledger mock sources, not app code.
- **Build:** compiled, 34 pages.
- **E2E (never at the same time as unit):**
  - hq + deadlines + rules: 17/17
  - settings + navigation + agency-os + team: 34/34
  - design: 40/40
- `test:db` was not run, because no SQL changed.
- **Screenshots** were retaken after a `demo:reset`, at 1440 and 390, into `LEDGER\design\built\98-1\` under the same names: `10-agency-hq`, `13-industry-pack-setup-hvac`, `18-incidents`, and `15-team` (for M-8).
  - On every page, the page did not scroll sideways at 390, and the shot run's axe check printed no violation at either width.
- **Last step:** `npm run demo:reset` (done).

## Concerns

- **Contact step not batched (I-2):** "has a contact" is one small query per client (reason above). Everything else is batched.
- **Renewal off the first screen (I-3):** with today's demo data, Summit's renewal is behind "Show 1 more". This is what the cap asks for. The original "Done when 3" listed the renewal on the first screen, but the review's I-3 ruling replaces that.
- **Shots are tracked by git:** the retaken screenshots show as modified files under `.superpowers/`. I did not stage them, per the rules.

## Final message

DONE_WITH_CONCERNS. Commit e5071bdf (fix round 1, items 1–12); no migration. Tests: unit 5228/5228, int 633/633, typecheck clean, lint 0 errors, build OK, e2e hq+deadlines+rules 17/17, settings+navigation+agency-os+team 34/34, design 40/40; shots retaken (HQ, pack setup, Incidents, Team at 1440 and 390); demo:reset done. Concerns: C33's "has a contact" step is one existence query per client (no batched count without SQL), every other fact is batched; with the cap of 6, Summit's renewal is now behind "Show 1 more" on HQ.
