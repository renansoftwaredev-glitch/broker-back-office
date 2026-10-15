# Task 98 batch 2 report: Contacts, contact page, deal page, deals board, Payments, phone title (lane 1)

**Status: DONE_WITH_CONCERNS** (concerns at the end; none blocks review)

## Commits (branch feat/automation-engine, not pushed)

| Hash | Subject |
|---|---|
| 38ba0e3b | fix(design): batch 1 re-review items N-1, N-2, N-3 (Task 98-2 first commit) |
| 859d43f2 | feat(design): Contacts as stacked rows and a contact page that leads with its actions (Task 98-2a, 98-2b) |
| 2d79a82d | feat(design): the deal page shows where the deal is; board cards without forms and a New deal button (Task 98-2c, 98-2d) |
| ddb914fc | feat(design): Payments with New invoice, status chips and rows on a phone; the phone bar names the page (Task 98-2e, 98-2f) |
| f531a935 | fix(design): Task 98-2 inspection round: shorter board days line, Transactions as rows on a phone, no "No owner" on phone rows |
| 357fdfe9 | fix(design): Task 98-2 gate: a closing invoice menu never takes focus back from the notice; long emails may wrap again |

(12ab140f, 83077956, 9c0bcc68 between them are the controller's chore(sdd) commits.) No migration, no SQL, no RLS, money or engine behaviour change, no new dependency.

## Mocks (first)

`LEDGER\design\mocks\98-2\`: `mock-98-contact`, `mock-98-deal`, `mock-98-board`, `mock-98-payments` (`.html` + `-1440.png` + `-390.png`), source `design\mock-src\98-batch2.mjs`, renderer `98-batch2-render.mjs`. Built from the audit's Northside data (Tasha Pemberton, "AC not cooling: Sandoval", the Service and install board, the three screenshot invoices); days in a stage are illustrative in the mock. The build follows them; differences are listed under Deviations.

## Files

**Batch 1 carries (first commit)**
- `src/components/pack-sections.tsx`: helps band 4-up only at `2xl` (N-1).
- `src/lib/hq/load.ts`, `src/app/(app)/hq/page.tsx`: `setUp` is `{ done, next }`; "0 of 6 set up" links to the first client not set up (its Home), with the name "… Open the first one not set up yet: <client>"; plain text when all are set up (N-2).
- `src/app/(app)/agency/incidents/page.tsx`: empty state says "record it with the button above" (N-3).

**Shared**
- `src/components/filter-form.tsx` (new, S6): a `next/form` GET form that applies on change (selects and dates at once, text after 400 ms); Apply shows only without JavaScript; "Clear filters" empties the fields, keeps focus in the first field and applies. `replace`, `scroll={false}`, `prefetch={false}`. (Checked: the page is not remounted on a new search, so focus stays in the field.)
- `src/components/record-header.tsx` (new, S5/S10): the header of a contact's and a deal's page: a primary button (pinned to the bottom under 768 px), outline buttons, a ⋮ menu; a button or menu item opens its form in one panel under the header (named region, focus to the first field; Close or the form's own save returns focus to what opened it; the menu never takes focus back). `CloseProvider` added to `collapsible.tsx` so existing forms that call `useCloseCollapsible()` close the panel.
- `src/components/ui/data-list.tsx`: `bare` (no card or scroll box of its own, so Contacts' sticky header keeps working). `globals.css`: `.row-link` (a stretched name link makes the whole row or card a link; bold name, underline on hover, focus outline on the row).
- `src/components/contact-picker.tsx` (new): contact search inside a dialog (the same POST `searchContacts`, never in a URL; newest answer only), the first 8 as radio buttons, optional "No contact" and "A new contact" (name, phone, email).
- `src/components/contact-sections.tsx`: `Section` takes an `action`; the Details label column is 8.5 rem (7 rem on a phone); `Timeline` has an icon per kind and a `limit` (the rest behind "Show N earlier entries").
- `src/lib/payments/invoice-list.ts`: `stateTone(words)` (Draft info, Due/Open/Partly paid warning, Overdue/Declined danger, Paid/Accepted success, the rest neutral).

**98-2a Contacts**
- `src/components/contact-table.tsx`: a `DataList` (bare). Desktop: Name (row link), Email (min 14 rem), Phone, Source, Tags (chips via `humanize`), Owner (initials, email as its words and tooltip). Phone: name + owner initials, then phone and tag chips.
- `src/components/contact-list.tsx`: search as you type (300 ms; Enter at once), no Search or Clear search button.
- `src/app/(app)/clients/[clientId]/contacts/page.tsx`: filters in `FilterForm`; tag options as words.

**98-2b Contact page**
- `src/components/contact-header.tsx` (new): Send a message (primary), Add note, New task; ⋮ Edit contact, Change time zone, Delete contact (opens the existing confirm dialog).
- `src/components/delete-contact-button.tsx`: `DeleteContactDialog` (no page button). `edit-contact.tsx`: `EditContactForm` exported. `contact-forms.tsx`: the note's submit is "Save note".
- `src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx`: header meta = phone and email; two columns from 1280 px (22 rem / rest): left Details (owner, source, tags as chips, address …), **Contact rules** (consent in force as a list, history, Record consent, and Do not disturb as a named sub-region), Score, Custom fields, readiness/vault/authorizations (funding); right Activity (newest 10), Tasks, **Deals** (rows; a chip only for won/lost; "New deal" form), Invoices, Subscriptions, Appointments, Documents for signature, Automations.
- `src/components/invoice-actions.tsx`: one visible action per invoice (Send a draft, Record a payment on an open invoice, else Send again) and ⋮ with the rest (Change, Copy link, Mark as sent, Make a copy; Void / Withdraw / Remove after a separator). Accessible names unchanged ("Void INV-0001").
- `src/components/invoice-list.tsx`: the state as a coloured chip on the name line; Record a payment moved into the actions.
- `src/components/owner-form.tsx`: saves when chosen (600 ms pause so arrowing saves only where it stops), no Save button, status line kept.

**98-2c Deal page**
- `src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx`: `RecordHeader` with status chip, value, contact link and pipeline in the meta; primary "Move to <next stage>" (next = first later stage that is not lost, and not won on a funding pipeline); ⋮ Move to another stage (the existing `MoveStageForm`) and Edit deal. `StageRail` before any form. Details: owner first (saves on change), Stage, In this stage, … Title metadata "Deal".
- `src/components/stage-rail.tsx` (rewritten; the board no longer uses it): a region "Where this deal is": "Now: New Lead · Stage 1 of 6 · Next: …", one segment per stage (done, now in brass, won/lost with icons), an ordered list with `aria-current="step"`; names hidden under 768 px.
- `src/components/move-next-button.tsx` (new): one press calls the existing `moveOpportunity`; status line takes focus.
- `src/components/opportunity-form.tsx`: "Deal name", "Add deal", "Edit deal"; `EditDealForm` exported; `create` takes an optional picker, a contact resolver and `onCreated`.

**98-2d Deals board**
- `src/components/board-card.tsx`: name (whole card opens it), contact, value · "here N days", owner initials, ⋮ "Move to" with every other stage; status chip only when won/lost. No select, no Move button.
- `src/components/pipeline-board.tsx`: summary strip removed; one help sentence (now only the page intro); focus returns to the card's ⋮ after a move.
- `src/lib/pipelines/board.ts`: `days` on a card (0 after a move).
- `src/components/new-deal-dialog.tsx` (new) and `src/app/(app)/clients/[clientId]/pipelines/page.tsx`: **New deal** in the header (pinned on a phone) → dialog: contact (pick, No contact, or new via the existing `createContact`), then the deal form for this pipeline's open stages (existing `createOpportunity`). Empty state "Add one with New deal."

**98-2e Payments**
- `src/app/(app)/clients/[clientId]/invoices/page.tsx`: **New invoice** (not for credit repair) → `src/components/new-invoice-button.tsx` (new): pick the customer, then the existing `InvoiceEditor`. Invoices and Transactions as `DataList`s; states as chips; numbers link to the contact's `#invoices`; filters in `FilterForm`; a zero total reads "Nothing overdue" etc.; Transactions empty state with a sentence. The EN10 early return (status-only client, no money power) is unchanged.

**98-2f Phone title**
- `src/components/top-bar.tsx`: `BarTitle`: under 768 px the PageHeader h1 text on the first line (aria-hidden; the h1 is the real one) and the client's name under it; on a client's Home and agency pages the client line alone as before.

**Words ("Opportunity" off screen)**: `src/lib/actions/opportunities.ts`, `checklists.ts`, `proposals.ts` messages say "deal" ("Deal not found.", "New deals start in an open stage", "Could not move the deal …"); the deal list caption "Deals in <pipeline>".

## "Done when" (batch 2)

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | At 390, Contacts under 3,500 px for 32 contacts (6,206 before); no word breaks mid-word | **Pass** | `built/98-2/21-contacts-390.png`: 3,425 px (shot run log), scrollWidth 390; names, phones and tag chips whole. |
| 2 | The contact page's first button is "Send a message"; "Delete contact" only in ⋮ | **Pass** | `22-contact-page-1440/390.png`, `22b-contact-page-menu-*.png`; navigation.spec asserts the header's first button text and no Delete button; clients-contacts.spec deletes via ⋮ and checks focus returns to ⋮. |
| 3 | The deal page shows where the deal is in its pipeline before any form | **Pass** | `23-deal-page-1440/390.png`: "Now: New Lead · Stage 1 of 6 · Next: Dispatched / Diagnostic Booked" above Details; navigation.spec and pipelines-tasks.spec check the "Where this deal is" region. |
| 4 | A board card is at most 4 lines with no select on it | **Pass** | `24-deals-board-*.png`: 3 lines (name, contact, value · here N days + initials + ⋮; long names take 2); pipelines-tasks.spec and navigation.spec assert no combobox on a card. |
| 5 | Payments has a "New invoice" button and coloured status chips | **Pass** | `26-payments-invoices-*.png`; navigation.spec opens New invoice, picks Marcus and lands in the invoice editor. |
| 6 | No page uses the word "Opportunity" on screen | **Pass** (these pages) | navigation.spec: board `main` innerText has no "opportunit"; form labels, collapsible titles, caption, title metadata and action messages changed. |
| — | 390 no sideways scroll; axe at 1440 and 390 | **Pass** | navigation.spec (new test) on Contacts, contact, deal, board, Payments at both widths; every shot in the run passed axe; scrollWidth 390 on every 390 shot. |
| — | New colour pairs in contrast.test.ts | **Pass** | + `foreground`/`brand-soft`, `muted-foreground`/`brand-soft` (chosen contact), `destructive`/`card` (UI, rail icon). |

## Tests (exact counts)

- `npx supabase db reset` + `npm run seed:packs` (13 seeded) + `npm run demo:seed`: done before the screenshots and the gate; `npm run demo:reset` at the end (after the final screenshots).
- Unit `npm test`: **227 files, 5274 passed**. (A first full run had `tests/unit/proposals/what-if.test.ts` time out at 37 s under load; re-run alone 19/19, then the whole suite 5274/5274.)
- Integration `npm run test:int`: **71 files, 652 passed**.
- `npm run typecheck`: clean. `npm run lint`: **0 errors**, 2 warnings, both in ledger mock sources (not the app).
- `npm run build`: compiled, 34/34 pages.
- `npm run test:db`: not run (no SQL touched).
- Impeccable detector over every changed UI file: `[]`.
- **E2E whole suite**: 382 tests: **350 passed, 5 failed, 27 did not run** (serial followers of the failures). Three were mine and fixed in 357fdfe9 (design.spec long-email column at 1024 px; estimates.spec axe while the menu was still closing; invoices.spec focus taken back by the closing menu). Two were timeouts, re-run once: **signing.spec:140** ("Sending…" not answered in 5 s) and **workflows.spec:1123** (picker sheet still open after Escape). The five spec files then re-ran whole: **105 passed, 0 failed**. Together every one of the 382 tests passed in its last run.
- Targeted runs while building: clients-contacts 6/6, pipelines-tasks 9/9, invoices + payments + estimates + scoring 22, navigation + design + crm-flow + contact-dnd + csv-import + connections 69, funding-hq + funding-money + settings + agency-os + proposals + business-credit 49.
- TDD note: this is layout and wording work; the one logic change (`moveCard` resets `days`) got its assertion first in `board.test.ts`. The rest is covered by the e2e expectations listed below, written alongside.

## Stale expectations updated on purpose (the redesign changed them)

- Contact page: "Add note"/"New task"/"Send a message" are header buttons opening a panel (`headerPanel`); the note's submit is "Save note"; Edit contact and Change time zone via ⋮ (`menuAction`); Delete only via ⋮, and the focus-ring check moved to the dialog's destructive button (clients-contacts, design); "Notes and timeline" → "Activity" (invoices, payments, pipelines-tasks, workflows); "Consent in force" is a list; the Opportunities table → the "Deals" list (open deals carry no badge); the 3-column layout test → 2 columns (352 px left at 1440, stacked at 1200); phone and email moved from Details to the header; tags as chips "VIP", "Hot", "New" (csv-import).
- Invoice rows: "Draft · $450.00" → `expectInvoiceRow(row, "Draft", "$450.00")` (chip + amounts); Change, Make a copy, Mark as sent, Copy link, Void, Withdraw via the invoice's ⋮ (invoices, estimates). Send and Record a payment stay buttons.
- Contacts and Payments filters: no Apply / Search buttons; select or type and the list follows; "Clear filters" is a button (clients-contacts, pipelines-tasks owner filter, invoices).
- Owner: no "Save owner" (pipelines-tasks).
- Deals: "Opportunity name"/"Add opportunity"/"New opportunity"/"Edit opportunity" → "Deal name"/"Add deal"/"New deal"/"Edit deal" (agency-os, crm-flow, settings, funding-hq, pipelines-tasks); board moves via the card's ⋮ (crm-flow, pipelines-tasks: the keyboard test now arrows through the menu and Escapes, then chooses a stage); no "Jump to stage" strip (design: totals checked on the column headers); "Add a deal from a contact's page." → "Add one with New deal."; list caption "Deals in …"; deal status in the header (`[data-slot=page-header] [data-slot=status-badge]`); Move to stage behind ⋮ "Move to another stage" (`openMoveForm`; funding-hq, funding-money; the "Moved to …" line is in that panel); the deal's contact link is in the header (business-credit).
- design.spec "long client name never widens the page": `test.setTimeout(60_000)` (27 page loads took 22–31 s on the dev server).
- Unit: action messages "Deal not found." etc. (opportunities, checklists, proposals tests); board fixture gains `days`.
- hq.spec: "0 of 3 set up" now links to a client page (N-2).

## Screenshots

`LEDGER\design\built\98-2\`, same names as the audit's before-shots in `design\audit-2026-10-15\`: `21-contacts`, `22-contact-page`, `23-deal-page`, `24-deals-board`, `26-payments-invoices`, each `-1440.png` and `-390.png`, full page; plus `22b-contact-page-menu-*` (⋮ open) and `24b-new-deal-*` (the dialog). Demo agency after a fresh `demo:seed` (the "here today" on every card is because the seed sets the stage time to now), with the audit's three Northside invoices made through the real screens (draft, sent with Mark as sent, paid with Record a payment), signed in as a temporary admin of the demo agency. Taken by a temporary spec (deleted, never staged). The pinned bottom button draws mid-image in the 390 shots (full-page capture of a fixed element).

## Deviations

1. **Card actions in the contact page cards stay disclosures** where they were (New deal, Record consent, Book an appointment, Send for signature, Request a payment). S10's header-level promotion is done for the page's main actions (message, note, task); doing it per card would have duplicated controls (the batch 1 Incidents lesson) for little gain. New invoice / New estimate were already buttons.
2. **Contact page order on a phone**: one column in DOM order (the person, then the work), so Activity and Deals come after Contact rules, Score and fields on a phone. The brief's two-column split was kept as is.
3. **Deal page Details keeps "Stage"** next to the rail (many funding/proposal specs and readers rely on it); Pipeline, Status, Value and Contact moved to the header.
4. **Invoice numbers on Payments link to the contact's Invoices** (`#invoices`): there is no invoice page inside the app; that is where its actions are.
5. **The phone bar title is `aria-hidden`** (it repeats the h1); the client line stays readable.
6. **Owner "saves on change" waits 600 ms** so keyboard arrowing in a closed select does not save every option it passes.
7. **New deal with "A new contact"**: the contact is created first; if the deal then fails, the contact stays and the dialog keeps it chosen for the next press (no second contact).
8. **Board columns stay 16 rem** (4½ at 1440, as before); the gain is shorter cards, not more columns.

## Concerns

- Contacts at 390 is 3,425 px for 32 contacts: under the 3,500 target with little margin; a demo with longer tag lists would pass it.
- `FilterForm` relies on the page not being remounted when its search params change (true in Next 16.4 as checked); a later Next that remounts would drop focus after each apply.
- The ECONNRESET "aborted" lines in the dev server log during e2e come from navigations a test leaves early; they were present while specs passed and are not errors in the app.
- The paid invoice row shows only its ⋮ (no primary), which sits alone on its line; acceptable, could share the name line later.
- Batch 3 inherits the funding deal page through the same header and rail (Mark funded stays in Details).

## Final message

DONE_WITH_CONCERNS. Commits 38ba0e3b (batch 1 N-1–N-3), 859d43f2 (Contacts, contact page), 2d79a82d (deal page, board, New deal), ddb914fc (Payments, phone title), f531a935 (inspection fixes), 357fdfe9 (gate fixes); no migration. Tests: unit 5274/5274, int 652/652, typecheck clean, lint 0 errors, build OK, whole e2e 350 passed / 5 failed / 27 not run, the 5 spec files re-run whole 105/105 (signing.spec:140 and workflows.spec:1123 were timeouts, re-run once; 3 were mine and fixed); demo:reset done. All six "Done when" checks pass (Contacts 390 = 3,425 px). Concerns: Contacts height margin is small; FilterForm assumes no page remount on new search params; card-level actions kept as disclosures except the header's main three; the contact page on a phone puts the work below the person's cards.
