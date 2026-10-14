# Task 94b review: partner portal (referrals, consent and status)

Lane 2, `feat/lane2c`, fae88dc1..e6baf82a (dd8179a6 94a carries, 27e7d3ff db, 6d9df65c trigger and pack, 9ece318e screens, e6baf82a design pass). Read: brief, spec §9, partner-portal-review.md (94b acceptance (1)–(9)), EN181, EN182, EN207, EN209, funding-offer-policy, the report, the 94a review, the code at e6baf82a, mockups and built screenshots. Outside the diff I checked only: the newest `send_gate` consent rule (risk: a granted row written over a revoked one), the missed-call consent insert as the precedent, `contacts.email_key`, how deals change status (risk: Funded missed), `engine_match_events` subject choice (risk: the contact-subject template never starts for a deal event), the proxy matcher and the `/partners/:path*` headers, `notification_add` callers (EN209), and `git merge-tree` against feat/automation-engine. No tests re-run.

## 1. Spec Compliance: ✅

The build matches the brief, spec §9 and acceptance (1)–(9). The four 94a carries are done: the StatusButton focus fix and Escape; spec §3 and §4 wording; signing in again deletes every older session of the person, with 2 pgTAP tests. EN209 came after the build, so it is a required fix (I3), not a finding against the implementer.

⚠️ Could not verify (from the report, not re-run):
- The test counts: pgTAP 5138, unit 4980, int 524/1, e2e partners 3/3, design and navigation 49/49, workflows 42/42.
- axe on the new screens, and the impeccable detector's `[]`.
- That the "Partner referral received" template, once switched on, really starts a run for a referral. By reading the code it should: `engine_match_events` takes `v_contact` for a contact-subject workflow. No test covers it end to end.
- The merge result. `git merge-tree` against feat/automation-engine at 0de87908 finds no text conflict. Lane 1's tests that count triggers or templates were not run on the merged tree.

## 2. Strengths

- **Isolation in SQL.**
  - Every partner-side read and write goes through a service-role definer. Each one takes the program code plus the session hash or the link code, and filters by the session's own partner inside SQL. A partner id in the address cannot widen the list.
  - `partner_word` returns only the five words. A deal moved outside `pipeline_keys` reads "In review", and its stage is never named.
  - `funded_at` is set once, by a definer trigger, so a won deal stays Funded.
  - The pgTAP string checks cover stage names, pipeline names, value, fee, rate and amount.
- **Consent on the form.**
  - The partner's word writes no consent row.
  - The confirmation link comes from the server (`newLinkToken`, 256-bit). Only its hash is stored. It works once, for 14 days, and only on its own program's address.
  - The GET page only shows the button. The POST checks Origin.
  - Consent rows are email and voice, `marketing`, `granted`, with version, text hash, address and browser as evidence. No path writes sms, and pgTAP checks that the send gate blocks marketing texts both before and after the confirmation.
- **Existing contacts and claims.**
  - An existing contact (matched by `email_key`, then by phone) is left byte-identical, and pgTAP checks this.
  - The claim queue is owners and admins only: `require_client_admin`, CR007 for staff. Each decision is audited with the member.
- **Database hygiene.**
  - RLS is on `referrals`, and staff read it through `accessible_client_ids`.
  - Nobody writes `referrals` directly.
  - Every function has `search_path=''` and explicit grants. The private helpers are revoked from every role. There are no overloads.
  - `partner_sign_in_confirm` was re-created from its only body, with one line changed.
  - Composite foreign keys tie every child row to its client.
- **Limits in the database.**
  - The 20-per-hour count runs under the partner row's lock, and pgTAP checks that the 21st referral is refused.
  - The link allows 5 per address per hour.
  - Notes are checked twice: `reject_sensitive` in the database and `findSensitive` in the form.
  - Names refuse control characters and `<>`, which keeps them out of email headers.
- **The trigger and the pack.**
  - The trigger was added through the catalog's normal path (`catalog.ts`, picker, icon, goals). There is no SQL list of trigger kinds to change.
  - Funding pack v6 follows EN64. lane 1 is still on v5, and v5 is not edited.
  - The template is installed off. Its words carry no contact data.
- **Screens.**
  - Server actions keep the entries on a refusal without JavaScript.
  - After a refusal, focus moves to the first field to fix. Errors are tied to their fields with `aria-describedby`.
  - A status word always shows an icon with the word, never color alone.
  - The built screens follow the mockups closely at 1440 and 390.
  - The copy is plain and has no tool names or AI. The partner never learns whether the owner was new or already known.

## 3. Issues

### Critical
None.

### Important

**I1. "Give credit" can overwrite an existing contact's opt-out.** `20261014190601_partner_referrals.sql:392-396` and `private.referral_consent` (`:125-133`).
- **What happens.** For a referral that came through the link, approving the claim inserts granted email and voice `marketing` rows for the existing contact. `send_gate` reads the newest row per channel and purpose (`20261014131504_text_back.sql:77-82`). If the contact had unsubscribed (a revoked row), they are subscribed again on the word of a public web form.
- **Why it is worse.** The match can be by phone alone, so the email address the visitor typed may not be the contact's. The missed-call precedent (`text_back.sql:211-218`) refuses to grant over a revoked row; this function has no such guard.
- **It also breaks the rule.** "An existing contact is never changed" (acceptance 3), and the staff member clicking "Give credit" is deciding commission, not consent.
- **Fix.**
  - Claims write no consent rows: drop lines 392-396 and update spec §9.3.
  - Add the missed-call guard to `referral_consent`: skip a channel whose newest row is revoked.
  - Add a pgTAP test: a revoked email consent stays revoked after "Give credit".

**I2. On the link, anyone can record the owner's consent: it is not proven to be the owner's own act.** `partner_referral_submit` `:247-250`; spec §9.2.
- **What happens.**
  - The public link writes granted email and voice `marketing` consent as soon as the form is posted. Nothing proves the person who ticked the box owns the email.
  - The partner, who earns commission, can open their own link and type any business owner's details. That gets around the email confirmation the brief requires for the partner's form ("consent captured from the owner by email confirmation").
  - Any visitor can do the same with a link they have seen.
- **Why it matters.**
  - A granted marketing email consent lets the client's own workflows (contact.created, tag `partner_referral`, a deal stage) send marketing email at once to an address a stranger typed. That turns the page into a spam relay, about 5 per address per hour.
  - Under funding-offer-policy, consent must come from "the owner [who] asks or opts in". An address and a browser string are weak evidence when the person with the motive can post the form.
- **Fix (recommended; it changes spec §9.2, so the controller rules on it).**
  - Treat the link like the form for consent. Store a confirmation hash and send the same confirmation email, worded "You asked <Program> about funding…". Write the consent rows only when the owner presses the button.
  - The deal and the claim are still created, and staff may still call by hand. The thank-you page says "Check your email and press the button to confirm."
  - This reuses the existing confirm route and definer. The integration and pgTAP tests flip to "no consent until confirmed" for the link.
- **If Renan keeps single opt-in:** record the reason in a ruling, and keep I1's guard so a link referral can never revoke-then-grant.

**I3. EN209 is not built (ruled after the implementation, so it is a required fix).**
- **What is missing.** Nothing calls `notification_add` for a referral. Until someone switches the template on, a referral alerts nobody.
- **Fix.**
  - Inside `partner_referral_submit`, or in the action's `after()`, alert every owner and admin of the client in the app at once, outside any workflow. Use an `engine_key` per referral and user, so a retry adds no second alert.
  - The words name the partner and the business typed, and never the owner's email or phone. The link goes to the deal, or to the Partners page for a claim.
  - The Partners page says the alert always happens, and that the "Partner referral received" template adds the call task when it is switched on.
  - Add a pgTAP test: one alert per owner and admin, none for staff without access, and none twice.

### Minor (carry unless noted)

1. **Server-action body cap: 1 MB, not the 4 KB the sign-in routes use** (report deviation 3).
   - **Judgment: acceptable.** `bodySizeLimit` is global, so lowering it would break other actions. Next checks Origin against the host before the action runs. `formValues` cuts every field to 300 or 2,000 characters before zod, and SQL bounds every column. The worst cost is parsing 1 MB per post on one public page, with the Origin check in front.
   - **Carry.** Revisit only if abuse is seen. A size check in the proxy would also need `/partners` back in its matcher.
2. **Link spam uses up the partner's own hourly limit.** Link and form share the 20-per-hour count, so someone posting through a partner's link can block that partner's form for an hour.
   - Without `x-forwarded-for`, every link post shares one `'unknown'` bucket of 5 per hour across the whole platform. This is the existing carry to Task 92.
   - **Carry.** If it is ever seen, count the link and the form separately.
3. **A stranger can put words in the partner's inbox.** The partner's "Referral received" email carries the business name typed on the public link: up to 200 characters, sent from the client's sender, up to 20 times an hour. **Carry.** This falls away mostly with I2, since an unconfirmed link referral could skip the partner email.
4. **The partner page can say "Waiting for the owner to confirm" when no confirmation email went** (no sender, or the gate refused it).
   - **Fix (small):** return `owner_to` null as "not sent" and store it as `confirm_hash` null, so the page reads "Confirmation email not sent".
   - Or carry it to the platform sender (EN207).
5. **Claim buttons have the same name on every row** (`partner-forms.tsx` ClaimsSection). "Give credit" and "No credit" repeat with nothing to tell the rows apart (WCAG 2.4.6 good practice).
   - **Fix:** use `aria-label={`Give ${claim.partner} credit for ${claim.business}`}` and the same for "No credit".
6. **Hard-coded color.** `ReferredBy` and the Approved word use `text-[oklch(0.42_0.09_70)]`. The chip sits in the app shell, so its contrast on `bg-brand-soft` in the dark theme is unchecked.
   - **Fix:** use a theme token, or check contrast in both themes.
7. **Copy.**
   - "This updates as the file moves" (`referrals/page.tsx:40`): "file" is broker jargon. Suggest "This updates as we work on each one."
   - The `sent=1` line promises "We'll email the owner to confirm" even for a known contact, where no email goes. It is kept on purpose, so the partner cannot tell new from known. Suggest "Referral sent. If we need the owner to confirm, we'll email them."
   - **Optional.**
8. **The referral code is not 16 random characters.** `partners.ref_code` takes 16 characters of a v4 UUID, and one of them is the fixed version digit, so the code has 60 random bits.
   - It is still unguessable. **Fix:** use `encode(extensions.gen_random_bytes(10), 'hex')` in a later migration, or correct the spec wording.
9. **Business and person names have no sensitive-number check.** Only the notes are checked. A business name could carry an SSN into the company and deal names. **Carry** (the spec names notes only).
10. **The partner's search goes in the address** (`?q=`), so the owner's or business names they search for reach hosting logs. This is the partner's own GET search. **Carry.**

### Merge with the engine branch (lane 1)
- **No text conflicts now.** `git merge-tree` of e6baf82a with feat/automation-engine at 0de87908 shows none. The two branches share these files: `workflow-icons.tsx`, `trigger-picker.ts`, and the unit tests `describe`, `gallery` and `trigger-picker`.
- **No new engine migrations.** Lane 1 has added none since 1843235b, so the two 94b migrations stay in order.
- **Funding pack.** feat/automation-engine still has funding at v5. If lane 1 bumps funding before the merge, renumber 94b's change to the next version, not 6.
- **After the merge:**
  - Regenerate `database.types.ts`.
  - Re-run the unit tests that count triggers and templates: registry, gallery, trigger-picker and content.
  - Run `seed:packs`.

## 4. Assessment

**Task quality:** Needs fixes

**Reasoning:** Isolation, the five words, Funded staying Funded, the form's email confirmation, the limits and RLS are well built and tested. Three things must be fixed before the task can be trusted:
- I1: approving a claim can re-grant marketing consent over an opt-out.
- I2: a referral link records consent no one has proven is the owner's, which also makes the page a spam relay (it needs the controller's ruling on single or double opt-in).
- I3: EN209's always-on alert for owners and admins is not built.

The fix round is I1, I2 (as ruled), I3, and minors 4 and 5. The rest are carries.
