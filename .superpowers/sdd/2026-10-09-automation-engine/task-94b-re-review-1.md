# Task 94b re-review 1 (fix round 1)

Lane 2, `feat/lane2c`, e6baf82a..5007352f:
- 1a241bf6: the database, including migration `20261014203040_partner_referrals_review.sql`.
- 5007352f: the app.

Read: EN209, EN210, "## Fix round 1" in the report, the migration, the app diff, the pgTAP diff, spec §9, and the refreshed screenshot of the staff partner page. Outside the diff I checked only these:
- `notification_add` (newest body, `20261013094433_team_alerts_fixes.sql`): how it limits access, how it dedupes, and its link rule.
- Every writer of `public.consents`: can the opt-out guard be bypassed?
- The `--brand-soft` and `--brand-strong` tokens in both themes.
- `git merge-tree` against feat/automation-engine at 8b70a53a.

No tests re-run.

### Finding Verdicts

- **I1 (Give credit re-grants consent over an opt-out): ADDRESSED.**
  - `partner_claim_decide` (migration `:166-209`) no longer calls `referral_consent`. A claim decides credit only.
  - `private.referral_consent` (`:15-25`) skips a channel whose newest row is `revoked`, the same shape as the missed-call guard.
  - pgTAP: Ruth's revoked email consent stays the only email row after Give credit, and the helper then grants voice only.
- **I2 (link consent not proven to be the owner's own act; EN210 double opt-in): ADDRESSED.**
  - `referrals.ts:35-36`: every referral now gets a server-issued `newLinkToken()`, and only its hash goes to SQL.
  - `partner_referral_submit` (`:139-151`):
    - It stores `confirm_hash` and the 14-day expiry for a new contact from either source.
    - It writes no `owner_consent_at` and no consent row on the link.
    - It asks the send gate (transactional) before returning `owner_to`.
    - A known contact gets no hash and no email (`:109-115`).
  - The confirm path is unchanged (`partner_referral_owner_confirm` in `20261014190601:270-293`). It still takes the program code and the hash, works once (it clears the hash) and only within 14 days. Its consent goes to `r.contact_id`, the contact this referral made, so no other contact can be reached.
  - Copy: the link email's subject and body (`mail.ts:76-91`) and the thank-you page (`r/[ref]/page.tsx:30`). Spec §9.2 is updated.
  - pgTAP checks: no consent at submit, the hash kept, `owner_to` returned, and email plus voice only after the button.
- **I3 (EN209 always-on alert for owners and admins): ADDRESSED.**
  - `private.referral_alert` (`:29-35`) calls `notification_add` for each owner and admin of the client's agency. The key is `referral:<id>:<user>`.
  - It is called on both paths (`:119-121`, `:155-156`). The words are the partner's name and the business typed; the link is the deal, or Partners for a claim.
  - `notification_add` itself drops anyone without access to the client (`client_ids_of`). It dedupes on `(client_id, engine_key)` through `private.notification_keys`, redacts the text and limits the link to the client's own paths.
  - The Partners page says the alert always happens and that the template adds the call task (`partners/page.tsx:111-120`).
  - pgTAP: one alert for the owner, none for staff or another agency, no `@` or phone digits in the text, and a retry adds nothing.
- **Minor 4 ("Confirmation email not sent"): ADDRESSED.**
  - New column `confirm_sent_at`.
  - New function `partner_referral_confirm_sent` (`:212-216`; service role only; sets the time once, and only while a hash is held).
  - It is called only after `sendOwnerConfirm` returns `sent` (`referrals.ts:69-75`).
  - `consentWords` gives the four states (`[partnerId]/page.tsx:150-155`). They are seen in `staff-partner-referrals-1440.png`.
- **Minor 5 (claim button names): ADDRESSED.** The buttons now say "Give <partner> credit for <business>" and "No credit for <partner> on <business>" (`partner-forms.tsx:373-377`).
- **Minor 6 (hard-coded color): ADDRESSED.**
  - `referral-word.tsx:8` and `referred-by.tsx:20` use `text-brand-strong` on `bg-brand-soft`. Both tokens already existed in `globals.css:96-98, 155-156`.
  - Estimated contrast: about 7:1 in the light theme (oklch 0.44 on 0.962) and about 8:1 in the dark theme (0.82 on 0.28). Both pass AA for small text.
- **Minor 7 (copy): ADDRESSED.**
  - "This updates as we work on each one." (`referrals/page.tsx:40`).
  - "Referral sent. If we need the owner to confirm, we'll email them." (`:50`). This is true for a known contact as well.
- **Minor 8 (referral code wording): ADDRESSED.** Spec §9.1 now says what the code does: 16 hex characters from a v4 UUID, about 60 random bits.
- **Minors 2, 9, 10: carried to Task 92 (EN210),** as ruled.

### New Breakage in the Fix Diff

None that blocks. Three minor points:

1. **The opt-out guard reads the newest row per channel across purposes; the send gate reads per channel and purpose.**
   - At `:23-24` a newer *granted transactional* email or voice row would hide an older *revoked marketing* row, and the guard would then grant marketing again. Staff consent edits and webhook consents can write email transactional rows.
   - After I1, the only caller is the owner's own button press, so this cannot be triggered by a third party. The owner pressing "Yes" is a fresh opt-in.
   - **Fix (one word, next time the function is touched):** add `and x.purpose = 'marketing'` so the guard reads exactly what the gate reads. **Carry.**
2. **`owner_ip` means two things.**
   - It is the submitter's address for the link's 5-per-address limit, and the confirm replaces it with the confirmer's address as consent evidence.
   - Someone who controls the inboxes they typed can therefore confirm from another address and move the count off their own, which frees their quota.
   - **Effect:** small, since the 20-per-partner limit still holds. **Fix when touched:** keep the submitter's address in its own column. **Carry with minor 2 to Task 92.**
3. **"Confirmation email not sent" can show for a few seconds**, until `after()` finishes the send and sets `confirm_sent_at`. Cosmetic.

Checked and clean:
- **Function bodies.** All three re-created functions come from their only, newest bodies in `20261014190601`. The changes are only the ones described.
- **Grants and overloads.**
  - Grants are restated for `referral_consent`, `partner_referral_submit` and `partner_claim_decide`.
  - The two new functions have explicit grants: `referral_alert` is revoked from every role, and `partner_referral_confirm_sent` is service role only.
  - Every function uses `search_path = ''`, and there are no overloads.
- **Confirmation token.** It is 256-bit and server-issued. Only its hash is stored, it works once, and it expires after 14 days.
- **Alert words.** They carry no owner email or phone, and `notification_add`'s `redact_text` also runs on them.
- **Merge.** `git merge-tree` against feat/automation-engine at 8b70a53a shows no conflict. The engine branch has added no migrations since 1843235b, and its funding pack is still v5.

### Out-of-Scope Observations

- **Double opt-in means a stranger can make the client send one transactional confirmation email to any address** they type on a link. This is bounded by 5 per address and 20 per partner per hour, and by the send gate (bounce, Do not disturb, counsel hold). It is the normal cost of double opt-in, and much smaller than the marketing relay it replaces. Watch it with the Task 92 rate-limit work.
- **The staff partner page labels.** For a claim that came through the link, the line reads "Already a contact: no confirmation asked" even after "Give credit". That is accurate (no consent was asked). The row still names the deal's stage.

### Verdict

**Approved.** I1, I2 (as ruled in EN210), I3 (EN209) and minors 4–8 are all addressed, with pgTAP covering each database change. The fix diff adds no Critical or Important issue. Carry the three minor points above (the guard's purpose filter, the separate submitter address, and the moment before the "sent" mark appears) with minors 2, 9 and 10 to Task 92.
