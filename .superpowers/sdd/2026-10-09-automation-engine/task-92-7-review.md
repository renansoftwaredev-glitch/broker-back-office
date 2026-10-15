# Task 92-7 review: partner staff screens and words (lane 2)

- Commit: `53eca010` on `a1d99e71`, branch `feat/lane2f`.
- Migration: `supabase/migrations/20261015192707_partner_staff_words.sql`.
- Read-only review. Nothing was run, edited or committed.
- Read:
  - the plan rows C38, C41, C50, C51, C53, C54, C55, C59 and C60, and the two 92-6 items;
  - the report;
  - the code diff and the migration;
  - the 7 screenshots in `design/built/92-7/`.

**Verdict: Approved, with a small fix round of 3 minor items.**
- There are no Critical or Important findings.
- The 3 fixes are each a line or two and need no re-review beyond a glance.
- m1 is privacy: the same kind of leak C38 was about.

## Checked and clean

### The payout gate
`private.partner_on_file` is re-created from its only body, `20261015010910:122-140`. 92-6 never re-created it.
- **Body.** The diff shows exactly one change: `v.kind in ('ssn','ein')` became `v.id = x.tin_value_id` (`20261015192707:13`). The contact, email, disposal and sealed-bytes checks are all kept.
- **Grants and overloads.**
  - The revoke from public, anon, authenticated and service_role is restated (`:22`), as in the original (`20261015010910:141`).
  - It uses `create or replace` on the same signature with out parameters, so no overload is possible.
- **Callers.** All three now count only the number the partner gave, and none needed a change:
  - `partner_documents_on_file` (staff);
  - `payout_record` (the gate);
  - `partner_earnings_read` (the partner sees a yes/no only).
- **pgTAP.** A number the partner never gave no longer counts.

### The staff Taxpayer ID card
It reads `vault_values` by `partners.tin_value_id`, on the current contact, not disposed (`[partnerId]/page.tsx:55-56`).

### C38: the portal search cookie
The search now posts to a server action instead of going in `?q=`.
- **Origin.** The action checks the Origin. A post from another site sets nothing.
- **Length.** The text is cut to 100 characters.
- **Cookie flags.** HttpOnly, SameSite=Lax, Secure on https, path `/partners/{code}`, 30 minutes. An empty search clears it (`referral-actions.ts:540-553`).
- **Addresses.** Page links carry only `?page=` (`referrals/page.tsx:321`).
- **Logs.** No names go in logs: the action logs nothing, and the post's URL is the page path.
- **The list itself.** The search runs in `partner_referrals_list`, which is still limited to the session's own partner.
- **But:** the cookie is not tied to the session and is not cleared at sign-out. See m1.

### C41: the confirmation-email words
- During the first 10 minutes after a referral, staff read "Sending the confirmation email".
- `v1` (the old portal) reads "From the old portal: no confirmation asked".
- The live form writes `CONSENT_VERSION = "v2"` (`referral-form.ts:10`). Only `import-partner-portal.ts:231` writes `v1`, so no live referral is mislabelled.

### C50: "Send a new one" now matches the database exactly
`partner_document_send` (latest body `20261015185740`):
- keeps `partners.contact_id` when that contact's `email_key` is the sign-in email, and otherwise looks up or makes another contact;
- raises PD004 only when the open request's contact is that kept contact.

`partners.contact_id` is set to the contact of every send, so the newest request's contact is always `partners.contact_id`. The database therefore refuses exactly when the stored contact's current email equals the sign-in email.

`canSendAgain` (`documents.ts:512`) applies that rule to open requests. A signed request keeps the signer-email and template rules. No sign-in person: hidden, which matches the database's "Nobody signs in".

### The other carries
- **C53.** `firstPerson` picks the lowest id, as the SQL does (`order by u.id limit 1`). It is used on the partner page and in the Commissions sentence.
- **C54.** The payout is read by id with the client filter and RLS. A voided payout shows nothing.
- **C55.**
  - Lines staff cancelled are set apart, showing the newest reason.
  - The system's own void, "The fee was voided.", only happens when the fee stops being paid, so it never lands in this list.
  - Reasons are staff-only: the Commissions page, under `powers.money`.
- **C59.** "For: {purpose}" is shown, and the old portal's credit-only referral is named as such. The constant matches the import script.
- **C60.** Partners with no person are counted. The words give counts only, never names.

### The 92-6 items
- **(a)** Above.
- **(b)** `added` is counted only after a template is saved. `starterWords` covers 0, 1, 2 and 3.

### Partners never see amounts or reasons
The only portal change is the search. No portal read was touched.

### WCAG and 390 px
- The search has its `sr-only` label.
- The folded list is a `Collapsible` with a heading-level button, and its list has an `aria-label`.
- The "Add the line" buttons keep their own names, which say whose line and for what.
- The 390 px shots have no sideways scroll; long emails and links wrap.
- The words are plain.

## Critical

None.

## Important

None.

## Minor

**m1 (fix now). The search words outlive the session.**
- Where:
  - `referral-actions.ts:544-550` sets `partner_search` per program path, not per session.
  - `sign-out/route.ts:12,22` clears only the session cookie.
  - `referrals/page.tsx:315,59` reads the cookie into the box's `defaultValue`.
- Failure:
  1. On a shared office computer, partner A searches "Ortega" and signs out.
  2. Partner B signs in to the same program within 30 minutes.
  3. Partner B's "My referrals" opens with "Ortega" in the box: another partner's client's name.
  4. The list is filtered by it, and B sees "No referrals match that search".
- The rows themselves stay B's own.
- Fix (one line each):
  - Sign-out also sends `partner_search=; Path=/partners/{code}; Max-Age=0`.
  - Better: the sign-in route clears it too.
  - Or: store `{session-hash prefix}:{words}` and ignore a value whose prefix is not the current session's.
- Test: a unit or integration check that sign-out clears it.

**m2 (fix now). The C51 hint can contradict the button beside it.**
- Where: `[partnerId]/page.tsx:94-96` shows the hint whenever `openOnOtherTemplate` is true, without checking `sendable`.
- Failure:
  1. The partner's person changed (Dana → Sam) and Earns commission went No → Yes.
  2. The open agreement is Dana's, on the old template.
  3. "Send a new one" is shown, and pressing it voids Dana's request itself (C49).
  4. Yet the line says "Void it on its page, then send the new one".
- Fix: `powers.admin && !sendable && openOnOtherTemplate(request, template)`.

**m3 (fix now). The section's intro is shown when only cancelled lines are listed.**
- Where: `commissions/page.tsx:217-220`. The screenshot `staff-commissions-cancelled-390` shows it.
- Failure:
  1. The section shows only "Lines your team cancelled (1)".
  2. Its intro says "The fee was paid before the partner got credit or before Earns commission was switched to Yes".
  3. That is not true of a cancelled line.
- Fix: show that paragraph only when `missing.length > 0`.

**m4 (carry, 94d follow-up). A partner whose number is no longer counted has no way back once the W-9 is signed.**
- Where:
  - `partner_tin_save` saves only while the W-9 is `to_sign` (C45).
  - `canSendAgain` offers a new W-9 only on an email or template change (`documents.ts:513-514`).
- Failure, case 1:
  1. A partner signed the W-9 before 92-6, while their funding-file SSN showed as "On file".
  2. The 92-6 backfill covered only partners with a `partner.tin_saved` audit, so this partner has none.
  3. The payout gate now reads no taxpayer ID.
  4. The portal asks for one and refuses it ("not ready").
  5. Staff get no "Send a new one".
- Failure, case 2: the same happens when the given value is disposed later (the retention schedule, or staff).
- Today this touches staging only: no demo seed or production data has partner W-9s; I grepped `scripts`.
- Fix later: offer "Send a new W-9" when the W-9 is signed but the payout gate's taxpayer ID is false.

**m5 (accept). There is no one-click "Clear" on the portal search.**
Emptying the box and pressing Search clears it. Fine.

## Rulings on the report

| Item | Ruling |
|---|---|
| Deviation: C55 folded list instead of dropped | Accept (fix the intro: m3). |
| Deviation: C38 posted search in a cookie | Accept (fix sign-out: m1). |
| Deviation: `starterWords` in `partner-forms.tsx` | Accept. It keeps pdf-lib out of the client. |
| No test for C54 | Accept. The direct read by id is plain, and the e2e still covers the paid and voided lines. |
| Concern: `DataList` / `AttentionList` not on this branch | Agree. It is a design-track follow-up after lane 1's Task 98 lands. |

## Fix round list
1. m1: clear `partner_search` at sign-out, and at sign-in or by session prefix. Add a test.
2. m2: show the C51 hint only when Send is not offered.
3. m3: show the "Paid fees" intro only when there are open rows.

Carry: m4 (a way back to a new W-9 when the payout gate lacks the taxpayer ID) → 94d follow-up.
