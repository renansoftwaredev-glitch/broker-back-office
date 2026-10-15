# Task 98 batch 2 review: Contacts, contact page, deal page, deals board, Payments, phone title (+ batch 1 N-1–N-3)

Commits 38ba0e3b, 859d43f2, 2d79a82d, ddb914fc, f531a935, 357fdfe9 on feat/automation-engine.

How I reviewed (read-only):
- **Approach:** impeccable critique (Operate mode), accessibility (WCAG 2.2 AA), and security-review for the money and data paths.
- **Tests:** none run. The gate numbers are the implementer's: unit 5274/5274, int 652/652; whole e2e 350/5/27, then the five spec files re-run whole at 105/105.
- **Visual check:** the after-shots in `design/built/98-2/` against the audit's before-shots and the mocks in `design/mocks/98-2/`.

## Verdict: Changes needed

This is a big step on the most-used screens, and it is close to the mocks:
- **Contacts at 390** went from one letter per line (6,206 px) to clean stacked rows (3,425 px).
- **The contact page** leads with Send a message, Add note and New task. Delete is in the ⋮ menu, and the invoice card shows one action per invoice.
- **The deal page** says where the deal is ("Now: New Lead · Stage 1 of 6 · Next: …") above every form.
- **Board cards** are three lines with no form controls.
- **Payments** has New invoice, coloured chips and stacked rows.

Nothing is Critical:
- Money stays behind EN10 exactly as before.
- New deal and New invoice add no data path.
- No RLS, SQL or engine change.

Four Important items stop approval:
- I-1: desktop email wrap is back.
- I-2: filter results are silent to screen readers.
- I-3: one press marks a deal won.
- I-4: the same invoice has two different state words.

## "Done when" (batch 2)

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Contacts at 390 under 3,500 px for 32 contacts, no word breaks mid-word | **Pass, at 390** | `21-contacts-390.png` is 3,425 px with no sideways scroll, and names, phones and chips are whole. At 1440 an email does break mid-word: see I-1. |
| 2 | Contact page's first button is "Send a message"; Delete only in ⋮ | **Pass** | `22-contact-page-1440.png`, `22b-contact-page-menu-*`. `contact-header.tsx`: Delete opens the existing confirm dialog. Focus returns to ⋮ (clients-contacts.spec). |
| 3 | Deal page shows where the deal is before any form | **Pass** | `23-deal-page-*`. `StageRail` is a named region with an ordered list and `aria-current="step"`, placed above Details. |
| 4 | Board card at most 4 lines, no select | **Pass** | `24-deals-board-*`: 3 lines, no combobox (asserted in pipelines-tasks and navigation specs). |
| 5 | Payments has "New invoice" and coloured status chips | **Pass** | `26-payments-invoices-*`. `new-invoice-button.tsx` reuses `InvoiceEditor`. |
| 6 | No page uses the word "Opportunity" | **Pass on these pages** | Labels, titles, captions and action messages were changed. Two validation messages remain elsewhere (M-5). |
| — | 390 no sideways scroll; axe at 1440 and 390; new colour pairs tested | **Pass** | navigation.spec covers both widths. contrast.test.ts adds three pairs. |

## Findings

### Critical
None.

### Important

**I-1. Desktop Contacts: emails break mid-word again, and "No owner" wraps.** Files: `src/components/contact-table.tsx:42` (Email `md:min-w-56` with `[overflow-wrap:anywhere]`) and `:58` (Owner with no `nowrap`).
- **Evidence:** in `21-contacts-1440.png`, "hannah.nakamura@example.co / m" breaks before its last letter, and every "No owner" sits on two lines. Meanwhile the Tags column takes the spare width. This is the audit's first desktop complaint about Contacts. Commit 357fdfe9 swapped `md:whitespace-nowrap` for `md:min-w-56` to get the 1024 px design test to pass, so the defect is back at 1440 too.
- **Scenario:** any address longer than about 26 characters splits at a random letter on the owner's main list.
- **Fix:**
  - Let an email break only at its "@": render `local<wbr>@domain`, and drop `overflow-wrap:anywhere` on md+.
  - Give Owner `whitespace-nowrap`, and Source a `md:min-w-36`, so Tags absorb the squeeze.
  - Add a 1440 assertion that no email cell's text is split inside a word: compare the cell's `getClientRects()` with the "@" position, or simply require the cell's height to equal one line for addresses up to 32 characters.

**I-2. Filtering is now silent to screen readers.** Files: `src/components/filter-form.tsx:178-214`, `app/(app)/clients/[clientId]/contacts/page.tsx:89-117`, `app/(app)/clients/[clientId]/invoices/page.tsx:127-139`.
- **Cause:** before, Apply sent a native GET form. That is a full page load, which a screen reader announces. Now `next/form` swaps the list in place: focus correctly stays in the field, but the page title does not change, so Next's route announcer says nothing.
  - Contacts has a `role="status"` line, but it only speaks for the POST search (`contact-list.tsx:98`, where `shown` is null on a URL filter).
  - Payments has no status line at all.
- **Scenario:** a screen-reader user picks the tag "Do not contact". The list shrinks to 1 row, nothing is said, and they cannot tell whether the filter applied (WCAG 4.1.3).
- **Fix:** keep one `role="status"` line inside each page's filter area that the server fills with the result, for example "3 contacts with the tag Do not contact." or "2 invoices match.". Because the page is re-read and not remounted, the changed text is announced. Add an e2e assertion for the line after a tag change, and keep the existing check that focus stays in the select.

**I-3. The deal page's primary button can mark a deal won in one press.** Files: `app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx:302`, `src/components/move-next-button.tsx:19-25`.
- **Cause:** on a non-funding pipeline, `next` is the first later stage that is not lost. From the last open stage (HVAC "Financing Pending") that is "Sold", so the page's biggest button reads "Move to Sold" and wins the deal on one press.
- **What a win does:** it sets the status, closes the deal, counts in Won and on HQ, and starts every "deal is won" workflow. HVAC's "Ask every happy customer for a review" emails the customer the next day.
- **Why this is a change:** before this batch, winning took a select plus Move. It is still possible from ⋮, which is fine; the risk is putting it on the pinned primary.
- **Scenario:** a tech on a phone taps the pinned bottom button expecting "next step" and closes the job as won before it is. A review request goes out the next day.
- **Fix:**
  - When the next stage is won (or lost), do not make it the one-press primary. Either show no MoveNext and leave the move in "Move to another stage", or make the primary open that panel with the won stage preselected (two steps, as before).
  - A one-press move is right only between open stages. Same rule as the funding case already in that line.
  - Add an e2e check: from the last open stage, there is no one-press "Move to Sold".

**I-4. One invoice, two state words and tones.** Files: `src/components/invoice-list.tsx:196` (uses `INVOICE_WORDS`: "Open", never "Overdue") vs `app/(app)/clients/[clientId]/invoices/page.tsx` (uses `invoiceStateWords`: "Due" / "Overdue").
- **Evidence:** INV-0001 reads **Open** on Tasha's page (`22-contact-page-1440.png`) and **Due** on Payments (`26-payments-invoices-1440.png`). An overdue invoice is amber "Open" on the contact page and red "Overdue" on Payments. Now that the states are coloured chips (S4), the mismatch is visible, and it breaks the glossary rule of one word per thing (direction §3.6).
- **Fix:** the contact and deal invoice cards use `invoiceStateWords(invoice, today)` for invoices (estimates keep `ESTIMATE_WORDS`). Pass `today` in the client's time zone, as Payments does. Update `expectInvoiceRow` expectations from "Open" to "Due".

### Minor

- **M-1. New deal makes the contact before checking the deal.** Files: `opportunity-form.tsx:63-66`, `new-deal-dialog.tsx:23-49`.
  - With "A new contact" chosen and the Deal name left empty (the most common slip), `createContact` runs first and then the server refuses the deal. The contact now exists.
  - The picker still shows "A new contact" with its typed fields. Edits to those fields are ignored on the next press, and choosing another radio and then "A new contact" again makes a second contact.
  - Fix: check that the name is not blank (and that a stage is chosen) before calling `contact()`. Once the contact is made, say so in the picker ("Saved Jane Doe as a new contact; this deal will use them") and lock its fields.
- **M-2. "A new contact" is hard to find.** File: `contact-picker.tsx:93-96`. It is the last radio inside an 8-row `max-h-72` scroll box, and in `24b-new-deal-1440.png` it is out of view. Put it beside "No contact" at the top of the list.
- **M-3. Owner auto-save can drop a choice.** File: `owner-form.tsx:26`.
  - The unmount cleanup clears the 600 ms timer, so picking an owner and clicking a link within 0.6 s loses the change without a word.
  - Two quick choices can also save out of order.
  - Fix: save at once on blur (and on unmount when a choice is pending), and ignore an answer that is not the latest (the ticket pattern `contact-picker.tsx` uses).
- **M-4. Date filters fire on each partial date.** File: `filter-form.tsx:186-191`. A `type="date"` field fires `change` each time the typed year becomes valid (0002, 0020, 0202, 2026), giving four reloads. Treat `date` like text (debounce), or apply on blur.
- **M-5. "Opportunity" is still in two user-facing messages:**
  - `lib/actions/activities.ts:16`: "Choose a contact or opportunity".
  - `lib/actions/settings.ts:28`: "Choose contact, company or opportunity".

  Say "deal".
- **M-6. On a phone, the contact page puts the work last (deviation 2).** Activity, Tasks, Deals and Invoices start about 1,700 px down, after Contact rules, Score and Custom fields (`22-contact-page-390.png`). The header actions cover the main jobs, so this is not blocking. For a later batch: order the DOM as Details, then the work cards, then the rest, and place the columns with grid areas on desktop.
- **M-7. Paid invoices: a lone ⋮ and an exposed Remove.** On a paid invoice, ⋮ sits alone on its own line, and the recorded payment's **Remove** (a money-changing action) is a full outline button (`22-contact-page-1440.png`, INV-0002). Put ⋮ on the name/amount line, and move payment Remove into that ⋮ (S5), keeping its confirm.
- **M-8. Paid invoices say "$0.00 due" on a phone.** On Payments at 390, a paid row's meta line reads "$0.00 due". Show the amount due only when it is more than zero (`invoices/page.tsx`, Amount due column).
- **M-9. The bar-title observer runs on desktop too.** `BarTitle` (`top-bar.tsx`) watches every mutation under `main`, even though the bar is hidden there. It is cheap, because equal state bails out, but guard it with `matchMedia("(width < 48rem)")`. Optional.

## Security and money (checked)

- **EN10:**
  - Payments keeps its early return for a status-only client without the money power, unchanged (`invoices/page.tsx:47-53`).
  - New invoice shows only past that return and never for credit repair. That is the same audience as the contact page's `canPay && pack_key !== "credit-repair"` (`contacts/[contactId]/page.tsx:162,377`).
  - The deal value moved from Details to the header. It is the same field, already shown before.
- **New deal:**
  - The deal is saved by the existing `createOpportunity`.
  - A new contact is saved by the existing `createContact`.
  - The contact search is the existing POST `searchContacts`, so the term never goes into a URL (R48), and only the newest answer is shown.
- **New invoice:** the existing `InvoiceEditor` and its actions.
- **Invoice actions:** Void, Withdraw and Remove keep their confirm sentences; only their placement changed (`invoice-actions.tsx`).
- **Board:** the menu lists the same stages the old select did, and `moveOpportunity` still decides.
- **No new reads outside RLS.** `stage_entered_at` is `not null` (engine Task 79), so "In this stage" cannot read NaN.

## Accessibility (checked)

- **⋮ menus:**
  - The header, invoice and card menus use the existing dropdown and are keyboard reachable.
  - The names say whose menu it is ("More actions for Tasha Pemberton", "Actions for INV-0001", "Move Hannah web lead").
  - Focus is handed on: to the panel's first field, to the confirm, or back to ⋮. The 357fdfe9 fix stops a closing menu from stealing focus.
- **Dialogs:**
  - Native `<dialog>` with `showModal()`, `aria-labelledby` and a named Close.
  - Focus starts in the search, and returns to the opener after close or create.
- **Header panel:** a named region; Close or save returns focus to its opener (`record-header.tsx:57-60, 133-146`).
- **Rail:** `aria-current="step"`, and won/lost carry icons and words.
- **Filters:** focus stays in the field after a change (good), but results are not announced (I-2).
- **Targets:** radios are 44 px rows, cards' ⋮ are `icon-sm` (≥ 24 px), and pinned bars are 48 px.

## Changed e2e expectations: fair, or hiding a regression?

Every change I traced follows a deliberate redesign, and none hides a regression:
- **"Change" after Send:** the check that it is not offered moved into the ⋮ menu (`invoices.spec`: `menuitem Change … toHaveCount(0)`). Coverage is kept.
- **Board keyboard path:**
  - Arrowing a select became arrowing the menu.
  - "Its own stage is not offered" was added.
  - The pending-disabled state ("Moving …" disabled) and focus returning to ⋮ in the new column are still asserted (`pipelines-tasks.spec:142-155`).
  - A failed move is undone and the trigger re-enabled; the old "attempted stage not left chosen" check has no counterpart because there is no select now.
- **Removed "Jump to stage" tests:** the strip was removed by the audit, and its totals are now asserted on the column regions (design.spec). Fair.
- **Contact page 3 → 2 columns** with new widths, tables → lists, and "Notes and timeline" → "Activity": the layout changed by design, and "nothing scrolls sideways inside a card" is kept.
- **Delete focus-ring check moved to the dialog's destructive button:** fair. The ⋮ trigger shares the global ring.
- **"Opportunity" → "Deal"** messages and labels: fair.
- **Status from Details to the header badge:** fair.
- **design.spec `setTimeout(60_000)`** for 27 dev-server loads: acceptable for a dev server. Watch for the same slowdown in a production build (no evidence of one here).
- **hq.spec N-2 link:** fair.

Gaps to add with the fix round:
- the I-2 status line
- I-3: no one-press won
- the I-1 desktop email cell

## Rulings on deviations and concerns

| Item | Ruling |
|---|---|
| Dev 1 card actions stay disclosures | **Accepted.** The header carries the three main jobs, and duplicating each card's form as a header button would repeat the Incidents mistake. |
| Dev 2 phone order: person before work | **Accepted for now** (M-6 for a later batch). |
| Dev 3 Details keeps "Stage" | **Accepted.** It is redundant with the rail but harmless, and readers and specs rely on it. |
| Dev 4 invoice numbers link to the contact's Invoices | **Accepted.** There is no invoice page in the app, and that is where its actions are. |
| Dev 5 phone bar title `aria-hidden` | **Accepted.** The h1 is the real title. |
| Dev 6 owner saves after 600 ms | **Accepted with M-3** (flush on blur and unmount, latest answer wins). |
| Dev 7 new contact kept if the deal fails | **Accepted with M-1** (validate the deal first, and make the made contact visible). |
| Dev 8 board columns stay 16 rem | **Accepted.** |
| Concern: Contacts 390 margin (3,425 / 3,500) | **Accepted.** It is a demo-data check. |
| Concern: FilterForm assumes no remount on new search params | **Accepted.** Add an e2e assertion that focus stays in the changed select after it applies, so a Next upgrade that remounts fails loudly. |
| Concern: ECONNRESET in dev logs | **Accepted.** Not app errors. |
| Concern: paid invoice ⋮ alone | **M-7.** |
| Concern: batch 3 inherits the funding deal page | **Noted.** I-3's rule (one press only between open stages) already matches the funding rule. Batch 3 should keep "Mark funded" as the funding primary. |

## Fix-round list

1. **I-1:** Contacts desktop: emails break only at "@", Owner no-wrap, Source min width, plus a 1440 assertion.
2. **I-2:** a server-filled `role="status"` result line on Contacts (URL filters) and Payments, plus e2e for the line and for focus staying in the field.
3. **I-3:** no one-press move into a won or lost stage. The primary between open stages only, otherwise the "Move to another stage" panel. Add an e2e check.
4. **I-4:** contact and deal invoice cards use `invoiceStateWords` (Due / Overdue / Partly paid / Paid …), with specs updated.
5. **M-1:** New deal validates the name and stage before making a contact, and shows and locks the contact it made.
6. **M-2:** "A new contact" at the top of the picker.
7. **M-3:** owner save flushes on blur and unmount, and the latest answer wins.
8. **M-4:** date filters debounced, or applied on blur.
9. **M-5:** "opportunity" → "deal" in `activities.ts:16` and `settings.ts:28`.
10. **M-7:** paid invoice ⋮ on the name line, and payment Remove inside ⋮.
11. **M-8:** no "$0.00 due" on phone rows.
12. Optional: M-9 (`matchMedia` guard). M-6 goes to batch 5.

After the fix round: retake `21-contacts-1440`, `22-contact-page-*`, `23-deal-page-*` (from the last open stage too) and `26-payments-invoices-*`, then re-run the clients-contacts, invoices, estimates, payments, pipelines-tasks, design and navigation specs and the touched unit tests.
