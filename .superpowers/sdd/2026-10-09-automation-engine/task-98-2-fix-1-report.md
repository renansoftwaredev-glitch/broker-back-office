# Task 98 batch 2, fix round 1 report (review `task-98-2-review.md`, fix-round list 1–12)

**Status: DONE** (two load timeouts re-run once and named below)

## Commits (branch feat/automation-engine, not pushed)

| Hash | Subject |
|---|---|
| e5806364 | fix(design): Task 98-2 fix round 1 (review I-1–I-4, M-1–M-5, M-7–M-9) |
| 93692562 | fix(design): Task 98-2 fix round 1: Contacts' Email and Name columns keep their width at 1280 px and up |

(6e819f79 between them is the controller's chore(sdd) commit.) No migration, SQL, RLS, money or engine change, no new dependency.

## Items

| # | Item | Done | Where |
|---|---|---|---|
| 1 | I-1 desktop email, owner, source | **Done** | `contact-table.tsx`. An address renders as two whole inline blocks, the part before "@" and the part from "@" (`<wbr>` between), so it can only break at the "@". A part longer than the whole column (no real address) still breaks inside itself, so the 1024 px card never overflows. "No owner" is `whitespace-nowrap` (`data-slot="no-owner"`). Source gets `md:min-w-36`. 93692562: from `xl` the Email column keeps 16 rem and Name 11 rem, because the demo's "hannah.nakamura@example.com" sat exactly at the edge of 14 rem (211 px of 211) and broke at its "@". The new `21-contacts-1440.png` shows every demo address on one line. |
| 2 | I-2 filter result line | **Done** | `filter-form.tsx` `result` (and `quiet`): a `role="status"` line (`data-slot="filter-result"`) is always in the form, and only its text changes, because the page is re-read rather than remounted. Contacts (`contacts/page.tsx`): "1 contact matches: tag Maintenance member." (also segment, owner you / no owner / owner email, and "More than N" when paged); "No contacts match these filters." Payments (`invoices/page.tsx`): "N invoice(s) match these filters." / "No invoices match these filters.". When nothing matches, the empty state already says so on screen, so the line is kept for assistive tech only (`quiet`) rather than shown twice. |
| 3 | I-3 no one-press won or lost | **Done** | `opportunities/[opportunityId]/page.tsx`: `next` is the stage right after the deal's own, and only when that is an open stage. From the last open stage there is no primary button. The rail says "Stage 6 of 6" with no "Next". Sold and Lost stay in ⋮ "Move to another stage" (`23c-deal-page-last-open-stage-*.png`). |
| 4 | I-4 one word per state | **Done** | `invoice-list.tsx`: invoices use `invoiceStateWords(invoice, today)`, with today in the client's time zone, for their chip and their installments' lines. Estimates keep `ESTIMATE_WORDS`. INV-0001 reads **Due** on Tasha's page as on Payments. |
| 5 | M-1 New deal | **Done** | `opportunity-form.tsx`: with a contact resolver, a blank deal name is refused ("Enter a name") before any contact is made. The stage was already checked first. `new-deal-dialog.tsx` + `contact-picker.tsx` `made`: when a new contact was saved but the deal then failed, the picker is replaced by "Saved Nadia Board as a new contact. This deal will use them." There are no fields left to edit, and the next press uses that contact. |
| 6 | M-2 "A new contact" on top | **Done** | `contact-picker.tsx`: "No contact" and "A new contact" in a fixed group at the top; the matches scroll beneath them. |
| 7 | M-3 owner save | **Done** | `owner-form.tsx`: a waiting choice is saved at once on blur and on unmount (`useEffectEvent`), and only the newest answer sets the status line. |
| 8 | M-4 date filters | **Done** | `filter-form.tsx`: a `date` field waits for the same 400 ms pause as typed text. |
| 9 | M-5 "opportunity" | **Done** | `lib/actions/activities.ts` ("Choose a contact or deal"), `lib/actions/settings.ts` ("Choose contact, company or deal"). |
| 10 | M-7 paid invoice ⋮ and Remove | **Done** | `invoice-actions.tsx`, `invoice-list.tsx`. The chip, the one action and ⋮ share the invoice's name line. The send form is now drawn by the list under the invoice (`SendInvoiceForm` exported; focus returns to its opener on Cancel). A recorded manual payment's Remove is a destructive ⋮ item, named "Remove the $1,250.00 payment on INV-0001" and keeping its confirm; the payment line is text only. |
| 11 | M-8 "$0.00 due" | **Done** | `invoices/page.tsx`: under 768 px the amount due and its "due" show only when more than zero; the desktop column still shows $0.00. |
| 12 | M-9 (optional) | **Done** | `top-bar.tsx`: `BarTitle` does not observe `main` on a wide screen. |

M-6 is left for batch 5, as ruled.

## Tests written first (seen failing before the code)

Red run (clients-contacts, pipelines-tasks, invoices, payments, navigation, design) before any code change: 5 failed, 27 did not run, 52 passed. The failures were:
- clients-contacts: status line not found (I-2)
- invoices and payments: "Due" expected, "Open" received (I-4)
- navigation: a contact was made with no deal name, count 1 (M-1)
- pipelines-tasks: "Move to Sold" present (I-3)

Two checks first passed vacuously and were tightened, then seen failing:
- The design I-1 check found no email parts. It now requires them and adds many tags.
- The navigation M-2 radio order check ran before the list loaded. It now waits for "… shown.".

Unit: `activities.test.ts` was changed to "Choose a contact or deal" and seen failing (1 failed / 4 passed) before the message changed.

New or changed assertions:
- design.spec: at 1440 an address of up to 32 characters is never split inside a word, and "No owner" is one line.
- clients-contacts.spec: the filter status line reads "1 contact matches: tag Maintenance member.", has `role="status"`, and focus stays in the Tag select.
- invoices.spec:
  - "No invoices match these filters." and "1 invoice matches these filters." in the status line, with focus kept in Status.
  - States "Due".
- payments.spec:
  - "Due".
  - The payment's Remove comes through `Actions for INV-…`, and there is no Remove button.
- pipelines-tasks.spec:
  - From Financing Pending there is no "Move to …" button, the rail says "Now: Financing Pending", and "Sold" is offered in ⋮ "Move to another stage".
  - The owner chosen and the page left at once through "Back to Contacts" is saved (checked in the database).
- navigation.spec:
  - "A new contact" is the second radio.
  - A blank deal name is refused, and no contact is made.

Expectations changed by the fix:
- design.spec finds the long-email cell by text, because its accessible name now has a space at the "@" boundary.
- pipelines-tasks.spec: after reopening the page, the owner select shows the member (the status line is new on a fresh page).
- "No contacts match these filters" is matched with `exact: true`, since the status line holds the same words with a full stop.

## Gate (exact counts)

- Unit `npm test`: **227 files, 5273 passed, 1 failed**. The failure is `tests/unit/proposals/what-if.test.ts`, a 37 s test that timed out under load (the same file as in the batch run). Re-run alone: **19/19 passed**.
- Integration `npm run test:int`: **71 files, 652 passed**.
- `npm run typecheck`: clean. `npm run lint`: **0 errors**, 2 warnings, both in ledger mock sources.
- `npm run build`: compiled, 34/34 pages.
- E2E, related specs:
  - First green run of clients-contacts, invoices, estimates, payments, pipelines-tasks, design and navigation: 81 passed, 3 failed, 2 did not run. Of the three:
    - design.spec failed on the long-email cell's name (spec fixed, see above).
    - pipelines-tasks.spec checked the status line after a reload (spec fixed).
    - **invoices.spec:398** ("repeats an invoice every month"): `fill` of "First due date" timed out at 30 s, a load timeout. Re-run once: passed.
  - After the fixes:
    - design + invoices + pipelines-tasks: 54 passed, 1 failed (the duplicate "No contacts match" text, which led to the `quiet` change).
    - pipelines-tasks + invoices + clients-contacts: **23/23**.
    - payments + estimates + navigation + design: **63/63**.
    - After 93692562: design + clients-contacts **46/46**.
  - Workflows was not touched, so not re-run.
- `npm run demo:reset`: done after the screenshots.

## Screenshots (retaken, `LEDGER\design\built\98-2\`)

- `21-contacts-1440.png` / `-390.png`: every address on one line at 1440; 390 is still 3,425 px.
- `22-contact-page-1440.png` / `-390.png`:
  - INV-0001 reads **Due**.
  - Each invoice's chip, action and ⋮ are on its name line.
  - Paid INV-0002 has only ⋮, which holds "Remove the $199.00 payment".
- `23-deal-page-1440.png` / `-390.png`: New Lead, with "Move to Dispatched / Diagnostic Booked".
- `23c-deal-page-last-open-stage-1440.png` / `-390.png` (new): "Replacement, financed: Iverson" at Financing Pending. There is no primary move, the rail reads "Stage 6 of 6", and Sold and Lost come only from ⋮.
- `26-payments-invoices-1440.png` / `-390.png`: the paid row on the phone shows no "$0.00 due".
- `26b-payments-filtered-*` (new): `?status=paid` with "1 invoice matches these filters.".

All shots were taken on a fresh demo by the temporary spec, which was deleted and never staged. scrollWidth was 390 on every 390 shot, and axe passed on each.

## Notes

- New deal: a deal field the pack marks **required** (a custom field) is still checked by the server after a new contact is made. That case keeps the M-1 behaviour: the contact is kept, shown and reused. Only the name and the stage are checked before.
- The filter result line counts the rows shown. On a paged result it says "More than N".

## Final message

DONE. Commits e5806364 (fix round 1: I-1–I-4, M-1–M-5, M-7–M-9) and 93692562 (Email/Name widths from xl); no migration. Tests written first and seen failing (5 e2e + 1 unit). Unit 5273/5274 (what-if.test.ts timed out under load, 19/19 alone), int 652/652, typecheck clean, lint 0 errors, build OK. E2E related specs: clients-contacts, invoices, estimates, payments, pipelines-tasks, design and navigation all green in their last runs (23/23, 63/63, 46/46); invoices.spec:398 timed out once on load and passed on re-run. Shots retaken (Contacts, contact page, deal page incl. last open stage, Payments incl. filtered); demo:reset done. M-6 left for batch 5.
