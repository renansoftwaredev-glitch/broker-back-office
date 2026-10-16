# Task 98 batch 2, re-review 1 (fix round 1: commits e5806364, 93692562)

Verdict: Open findings

Both open findings are Minor:
- One is a test that cannot fail (I-1).
- One is a gap left in "the newest answer wins" (M-3).

The screens are fixed. I-3 is safe: a single press can no longer win or lose a deal.

## How I checked (read-only, lane 1 only)

- I read the review, the fix report and the fix diff (21 files, the same set as `git diff e5806364^ 93692562`). I also read the code around each change.
- **Unit tests:** `activities.test.ts`, `settings.test.ts` and `invoice-list.test.ts`: **36/36**.
- **E2E, the commits as they are:** clients-contacts, invoices, estimates, payments, pipelines-tasks, design and navigation: **86/86** (6.9 min).
- **E2E with mutations.** Each mutation was reverted with `git checkout --`. Afterwards `git status` showed only the controller's `progress.md`.
  - **Run 1, four mutations at once** (pipelines-tasks, invoices, payments, design, navigation): 4 failed, 24 did not run, 50 passed. The four failures were the ones expected:
    - I-3, old next-stage rule: pipelines-tasks:105 found "Move to Sold" (count 1).
    - I-4, an open invoice reads "Open" again: invoices.spec:88 and payments.spec:64 got "Open" where "Due" was expected.
    - M-1, the name check removed: navigation.spec:360 found 1 contact where 0 were expected.
    - The fourth mutation, the I-1 parts made inline, did **not** fail design.spec. See N-1.
  - **Run 2, both halves of I-1 removed** (the email parts inline again, and no `xl:min-w-64`, which is the CSS from before the fix): design.spec **40/40 passed**. See N-1.
- `npm run demo:reset` was run after the e2e runs.
- **Screenshots looked at:** `21-contacts-1440`, `22-contact-page-1440` and `-390`, `23c-deal-page-last-open-stage-390`, `26-payments-invoices-390`, `26b-payments-filtered-390`.

## Spec compliance

| # | Item | Result | Evidence |
|---|---|---|---|
| I-1 | Emails break only at "@", "No owner" stays on one line, Source has a min width | **Fixed on screen. Its test cannot fail (N-1).** | `contact-table.tsx`: the two parts of an address are inline blocks with `<wbr>` between them. "No owner" has `whitespace-nowrap`. Source has `md:min-w-36`, Email has `xl:min-w-64` and Name has `xl:min-w-44`. In `21-contacts-1440.png` every address and every "No owner" is on one line. |
| I-2 | A status line with the filter result | **Fixed** | The `role="status"` line is always inside the `next/form`, and only its text changes. Focus stays in the select, which shows the form is not drawn again, so the live region survives. Contacts reads "1 contact matches: tag Maintenance member.". Payments reads "N invoice(s) match these filters." / "No invoices match these filters.". When nothing matches, the line is screen-reader only (`quiet`), because the empty state already says it. The e2e checks the text, the role and that focus stays in the field. |
| I-3 | No one-press move to won or lost | **Fixed** | `next` is only the stage right after the deal's own, and only when that stage is open (`page.tsx:303-305`). `MoveNextButton` is used only there. The board ⋮ and "Move to another stage" each take two steps. I checked every local pipeline that has stages after won or lost. Maintenance memberships ("Renewal Due" → won "Renewed") now shows no primary button. Before, it showed "Move to Renewed". Funding keeps Mark funded. The mutation proved the e2e fails without the fix. |
| I-4 | One word per invoice state | **Fixed** | `invoice-list.tsx` uses `invoiceStateWords(invoice, today)` with today in the client's time zone, for invoices and their installment lines. Estimates keep `ESTIMATE_WORDS`. `INVOICE_LIST_COLUMNS` loads `kind` and `due_on`, so "Overdue" and payment-link "Open" match Payments. The mutation proved the e2e fails without the fix. |
| M-1 | Check the deal before making a contact; show and lock the contact | **Fixed** | A blank name is refused before `create.contact`. The stage was already checked first. `made` replaces the picker with "Saved … as a new contact. This deal will use them.", and all hooks run before that early return. The mutation proved the e2e fails without the fix. |
| M-2 | "A new contact" at the top | **Fixed** | Both radios sit in a fixed group above the list that scrolls, with the same `name`. The e2e checks the order. |
| M-3 | Owner: save on blur and when the page is left; the newest answer wins | **Mostly fixed (N-2)** | A blur, a timer and leaving the page all call `flush`. The e2e checks that the owner is saved when the page is left at once (database check). There is a ticket. See N-2 for the order it does not cover. |
| M-4 | Date filters wait for a pause | **Fixed** | `type="date"` uses the same 400 ms wait as typed text. |
| M-5 | "opportunity" → "deal" | **Fixed** | `activities.ts`, `settings.ts`, and the unit test. |
| M-7 | Paid invoice: ⋮ on the name line, payment Remove in ⋮ | **Fixed** | The chip, the one action and ⋮ are on the name line (`22-contact-page-1440.png`). Remove is a destructive ⋮ item named "Remove the $X payment on INV-…". Its `window.confirm` is kept. Focus goes to ⋮ through the confirm, then to the notice. The e2e checks there is no button and uses the menu. Only owners and admins see it, for manual payments that succeeded, as before. |
| M-8 | No "$0.00 due" on a phone | **Fixed** | `unit` and `cell` show only when something is due. On desktop the column still shows $0.00 (`26-payments-invoices-390.png`). |
| M-9 | `BarTitle` does not watch the page on desktop | **Fixed** | The effect returns early when `wide`. |

New defects from the fix: none found in accessibility, the 390 and 1440 layouts, or the wording. The 390 shots have no sideways scroll, and navigation.spec runs axe and passed.

⚠️ Not verified:
- Screen-reader output itself; I read the code and the e2e only.
- The 768–1279 px email wrap: no shot and no assertion covers it (see N-1).

## Strengths

- I-3 uses the simplest safe rule: one press only between two open stages. It also closes the same risk on the Maintenance memberships pipeline.
- The I-2 line is drawn by the server inside the form that never redraws, so its live region is never replaced. The `quiet` choice avoids saying the empty state twice on screen.
- The I-4, I-3 and M-1 tests were seen failing first, and my mutations confirm they guard the change.
- M-7 keeps the confirm sentence and the focus hand-off on a money-changing action.

## Issues

### Critical
None.

### Important
None.

### Minor

**N-1. The I-1 test at 1440 cannot fail on a width change** (`tests/e2e/design.spec.ts:768-788`).
- **Why it cannot fail:** the same table still holds the 133-character unbroken address seeded at 1024 ("a"×60@"b"×60…). That row's width pushes the Email column wide. A 32-character address then never has to wrap, whatever the CSS says.
- **Evidence:** with the CSS from before the fix (the parts inline with `overflow-wrap:anywhere`, Email back to `md:min-w-56` only), design.spec passed 40/40. The test only fails on the old code because the `email-part` spans are missing, which is a check of the markup, not of the wrapping.
- **Why it matters:** the I-1 regression came from a width change made to pass a test (357fdfe9). This guard would not catch the same change again.
- **Fix:**
  - Run the 1440 check on a table without the long unbroken row: remove that contact first, or seed the 32-character contact on another client.
  - Also check at 1280 px, the narrowest `xl` width.
  - Mutate the CSS once and confirm the test goes red.

**N-2. M-3: going back to the saved owner while a save is in flight is dropped** (`src/components/owner-form.tsx`, `save`).
- **Cause:** `if (chosen === saved.current) return;` runs before the ticket is taken.
- **Scenario:**
  1. The saved owner is A. Choose B and Tab away: B is sent at once.
  2. Tab back, choose A and Tab away while B is still in flight. A equals `saved.current`, so nothing is sent and the ticket does not change.
  3. B's answer comes back as the newest. The page says "Owner saved: B" and the database has B, but the list shows A.
- **History:** the early return existed before the fix. The new blur flush makes this order easier to reach.
- **Fix:** skip only when the choice equals the last value **sent** (keep a `sent` ref, reset it on failure), and take the ticket for every request sent. Then A is sent and B's answer is ignored.

## Before this round, outside the fix list (no action this round)

- **Cancel on a draft's Send form loses focus** (`invoice-actions.tsx` `sendable … && !sending`, and the list's `onCancel`).
  - While the form is open, a draft has no primary button. The Send button that opened the form is removed, and `opener.focus()` on Cancel then reaches a detached node, so focus falls to the page.
  - This has been the behaviour since Task 34/36 (the old `panel !== "send"`). The fix report's "focus returns to its opener on Cancel" holds only when Send was chosen from ⋮.
  - Suggested for batch 5: return focus to ⋮, or keep Send drawn but disabled while the form is open. No e2e covers this Cancel.
- **The email cell's accessible name now has a space before "@"**, because the two parts are inline blocks ("name @example.com"). Screen readers still read the address. Note only.

## Assessment

**Task quality:** Approved once N-1 and N-2 are fixed. Both are small and need no new screenshots.

**Reasoning:** Every fix-round item works on screen and in the code, and I-3 never lets one press win or lose a deal. What remains is a test for I-1 that cannot fail, and one order of choices that M-3's "newest answer wins" does not cover.
