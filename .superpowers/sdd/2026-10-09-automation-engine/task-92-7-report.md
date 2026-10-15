# Task 92-7 report: partner staff screens and words (lane 2)

**Status: DONE**

- **Branch and commit:** checkout `AI CRM Platform Worktrees\lane2`, branch `feat/lane2f`. Commit `53eca010` feat(partners): partner staff screens and words (Task 92-7), on top of `a1d99e71`.
- **Migration:** one new migration, `20261015192707_partner_staff_words.sql`. It re-creates `private.partner_on_file` from its only body (`20261015010910`) and changes one condition. The signature is unchanged, the revoke is restated, and there is no overload.
- **Components from Tasks 95–98:** `PageHeader` is on this branch and the pages already use it. `DataList` and `AttentionList` are not on `feat/lane2f`; they are uncommitted in lane 1's working tree. I did not add copies: the changed lists keep their existing bordered-list pattern.
- **Design check:** I followed impeccable in Operate mode, as a narrow refinement of the existing look. The design detector found nothing on the 3 changed pages.

## Per-carry outcome

| Carry | Outcome | Where |
|---|---|---|
| C38: partner search in `?q=` | Fixed. The search form now posts to a server action, `searchReferrals`. That action checks the Origin, cuts the text to 100 characters and stores it in an HttpOnly, SameSite=Lax cookie, `partner_search`, under the program's path for 30 minutes. An empty search clears the cookie. The page reads the cookie, and the page links carry only `?page=`, so names never reach an address. | `referral-actions.ts`, `auth.ts` (`SEARCH_COOKIE`), portal `referrals/page.tsx` |
| C41: "Confirmation email not sent" shows too soon, and on imported referrals | Fixed. For the first 10 minutes after a new referral, with no send recorded yet, staff read "Sending the confirmation email". Imported referrals (`consent_version = 'v1'`) read "From the old portal: no confirmation asked". | `staffConsentWords` in `referral-form.ts`; partner page |
| C50: "Send a new one" shows, then PD004 refuses it | Fixed. For an open request, `canSendAgain` now compares the stored contact's current email with the sign-in email, the way `partner_document_send` decides. Before, it compared the email on the request. | `documents.ts`; the partner page loads the contact's email for every partner with a contact |
| C51: no hint when an open request is not the needed template | Fixed. Owners and admins now see, under the document line: "This one went from another template than the one {partner} needs now. Void it on its page, then send the new one." | `openOnOtherTemplate` in `documents.ts`; partner page |
| C53: the sign-in person is `partner_users[0]`, in no set order | Fixed. `firstPerson` picks the lowest id, as the SQL does. It is used on the partner page and in the Commissions sentence. That sentence now ends "…and the taxpayer ID they gave." | `commissions.ts`, both pages |
| C54: the `?paid=` line looks only in the newest 50 payouts | Fixed. That payout is now read on its own by id. A voided payout still shows no line. | Commissions page |
| C55: "Paid fees with no commission line" keeps listing a line staff cancelled | Fixed. Lines staff cancelled are now set apart in a folded "Lines your team cancelled (n)" list, with "Cancelled: {reason}" and the same "Add the line" button. The section's intro no longer says "or the line was cancelled". | `paidWithoutLine` in `commissions.ts`; Commissions page |
| C59: imported credit-only referrals read "Already a contact: no credit"; their purpose is shown nowhere | Fixed. Each referral now shows "For: {purpose}". An old portal's credit-repair-only referral reads "Credit repair (old portal): no funding deal". | `staffReferralStage` in `referral-form.ts`; partner page |
| C60: an active partner with no person is skipped silently in "send to all" | Fixed. `BulkLinks.noPerson` counts them, and the status adds "1 partner has no one to sign in, so got none: add a person on its page." | `actions/partners.ts`, `bulkWords` |
| 92-6 (a): the payout gate and the staff Taxpayer ID card read the number the partner gave | Fixed. `private.partner_on_file` now reads `v.id = x.tin_value_id`, through the migration. The staff card reads `vault_values` by `partners.tin_value_id` on the partner's current contact. | Migration, partner page |
| 92-6 (b): the staff message after a second starter-documents press | Fixed. `addPartnerStarterDocuments` now returns `added`. With nothing added, the message is "Nothing was added: the partner documents already have a template each." With one added it is "1 starter template was added and chosen…". With all three it keeps the old message. | `signing.ts`, `starterWords` in `partner-forms.tsx` |

## Tests seen failing first

- **pgTAP** (`partner_carries.test.sql`, plan 43 → 45): "a number the partner never gave does not count for a payout" failed before the migration (have `true`, want `false`). The check after the match passes.
- **Unit** (7 new, all failing before the code):
  - `referral-form.test.ts`, 2 tests: C59 and C41.
  - `documents.test.ts`, 3 tests: C50, C51, and the starter message.
  - `commissions.test.ts`, 3 tests: C53, C60 and C55.
  - `search.test.ts`, new file, 3 tests: C38 (the cookie, clearing and the length cut, a post from another site).
- **Integration:**
  - `partner-documents.test.ts`: `added` is 3, 0 on a second press, and 1 after a refill. It failed before the change ("undefined to be 3").
  - `partner-portal.test.ts`: `noPerson: 1` for a partner whose person was removed. It failed before the change.
- **E2E, written after the code:** `partners.spec.ts` gained steps for:
  - C38: search by posting, with no name in the URL, then clear;
  - C59: "For: Payroll";
  - C55: the folded "Lines your team cancelled (1)" with its reason, then "Add the line" from it.
- **No test:** C54, a direct lookup by id. It would need more than 50 seeded payouts to show the difference. The existing e2e still checks the paid line and the voided case.

## Gate

Run after `npx supabase db reset`, `seed:packs` and `demo:seed`:

| Check | Result |
|---|---|
| `npm run test:db` | 121 files, 5,999 tests, PASS |
| Unit | 223 files, 5,241 passed |
| Integration (`test:int`) | 70 files, 635 passed |
| Typecheck | clean |
| Lint | 0 errors (2 warnings in the untracked `.superpowers` design folder). One `react-hooks/purity` error on `Date.now()` in render was fixed with the existing `renderedAt` pattern before the final run. |
| Build | compiled |
| `gen:types` | no diff |
| E2E: partners (5), design, signing, signing-fields, signing-handoff, signing-signer, signing-signers, signing-write | 71 passed |
| `npm run demo:reset` | done |

## Screenshots

In `LEDGER\design\built\92-7\`:
- `staff-partner-referrals-1440`, `-390` (purpose and confirmation words);
- `staff-partner-documents-1440`, `-390` (Taxpayer ID from the value the partner gave);
- `staff-commissions-cancelled-1440`, `-390`;
- `partner-referrals-search-390` (the portal search, with no name in the address).

## Deviations
- **C55.** Cancelled lines are kept in a folded list with their reason, not dropped, so a line cancelled by mistake can still be added back. They no longer sit in the main list.
- **C38.** A posted search kept in a cookie, not client-side filtering, so the search still runs over every page of referrals.
- **`starterWords`.** It lives in `partner-forms.tsx`, beside `bulkWords`, not in `documents.ts`. `documents.ts` pulls in pdf-lib and must stay out of the client bundle.

## Concerns
- `DataList` and `AttentionList` are not on this branch. When lane 1's Task 98 lands, the partner lists could move to `DataList`. That is a design-track follow-up, not a carry.

## Fix round 1

**Status: DONE.** Commit `0c58b71a` fix(partners): Task 92-7 fix round 1 (m1-m4), on top of `53eca010`. No SQL changed: no migration, no test:db or gen:types run.

| Item | Fix |
|---|---|
| m1: search words outlive the session | Sign-in (the confirm route) and sign-out now also clear the `partner_search` cookie. The clearing header is `partner_search=; Path=/partners/{code}; Max-Age=0; HttpOnly; SameSite=Lax`, built by `searchCookieCleared` in `auth.ts`. `seeOther` now takes more than one cookie. |
| m2: the void hint can contradict the button | `openOnOtherTemplate` now also requires that Send is not offered (`!canSendAgain`). The page passes the sign-in email. |
| m3: catch-up intro with only cancelled lines | The intro paragraph shows only when there are open rows. |
| m4: a signed W-9 with no counted taxpayer ID has no way back | `canSendAgain` takes a fourth argument, `needsTin`. The page passes it for the W-9 when the partner earns commission and the Taxpayer ID card has no number the partner gave. Staff then get "Send a new one" on a signed W-9, and the Taxpayer ID row says "Not given yet. Send a new W-9: the partner types it in their portal while the W-9 waits to be signed." The SQL already allows a new W-9 after a signed one, and `partner_tin_save` accepts the number while the W-9 is open. An open W-9 still waits. |

**Tests seen failing first:**
- Unit (`documents.test.ts`):
  - m2: Dana's open agreement on the old template with Sam signed in → no hint.
  - m4: a signed W-9 with `needsTin` → sendable; an open one still waits.
  - Both failed before the change.
- Integration (`partner-portal.test.ts`): sign-in and sign-out both send the `partner_search` clearing cookie. It failed before the change (only one Set-Cookie header).
- E2E m3 assertion (the intro is absent when only cancelled lines show): written with the code, not run before it.
- The existing C51 unit calls gained the new email argument.

**Results:**

| Check | Result |
|---|---|
| Unit | 223 files, 5,243 passed |
| Integration | 70 files, 635 passed |
| Typecheck | clean |
| Lint | 0 errors (the same 2 warnings, in the untracked design folder) |
| E2E partners | 5 passed |
| `npm run demo:reset` | done |

The refreshed `staff-commissions-cancelled-1440` and `-390` screenshots are copied to `design\built\92-7\`.
