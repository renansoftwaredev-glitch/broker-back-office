# Task F1-2e review: portal reads, the held boxes and the file view (fresh reviewer)

Lane 1, `feat/automation-engine`, 84360ea7..1609f72a (346a9946 tests, 1609f72a feat). The package diff matches the branch (10 files,
+764 -11).

## Verdict: fix round needed

One Important finding (I1, the implementer's concern 1). It is a gap left from F1-2a that this task's read makes visible, and F1-4 needs it
fixed before it ships. The new reads are sound: every field goes through the token hash check, and nothing leaks that the client may not
see. Two small test gaps (M1) are cheap and belong in the same round. A scoped re-review (I1 and M1) is enough.

## Findings

### I1 (Important): unticking "other funding options by email or phone" stops emails only; step 2 still confirms marketing calls

- **Where:** `supabase/migrations/20261107135809_funding_f1_intake.sql:1096` (`link_preferences_set`'s loop covers only email marketing and
  sms transactional; this is its only body). Step 1's one box holds two rows (`20261107211425_funding_f1_intake_fix_3.sql:117`,
  `..._fix_2.sql:136`), and step 2 confirms each held row on its own (`..._fix_2.sql:243-253`). Two tests pin the current behaviour:
  `supabase/tests/funding_f1_intake.test.sql:560-567` ("she turns other funding options off" expects `voice:marketing:granted:online
  application`) and `tests/integration/funding-intake.test.ts:259`, `:269`.
- **What goes wrong:** a stranger types Dana's email on step 1 and ticks the box. Dana opens the emailed link. F1-4 shows her "Send me other
  funding options by email or phone" ticked. She unticks it and posts step 2. The save revokes email marketing only. The voice-marketing
  row stays held, and step 2 writes it as granted, with the stranger's step-1 evidence plus "confirmed by the emailed link". Workflows that
  read the newest voice consent (`src/lib/automation/conditions.ts:416-420`) then treat her as having agreed to marketing calls. That is
  the exact case EN665 and C419 exist to stop (§19, "Consent a stranger cannot give").
- **Why Important, not Critical:** no screen shows the held box yet (F1-4 is not built), and nothing goes to main or staging until Renan
  says so. It must land before F1-4.
- **Smallest correct fix:** one new migration (a committed migration is never edited) that re-creates `public.link_preferences_set` from
  its only body (`20261107135809_funding_f1_intake.sql:1086-1107`). Same signature, same grants. A "no" to email marketing also writes a
  voice-marketing revoked row, but only while a voice-marketing box is held for this link and contact (the same key step 2 and the read
  use). The loop becomes:

  ```sql
  for x in select * from (values ('email', 'marketing', p_email_marketing), ('sms', 'transactional', p_texts), ('voice', 'marketing', false)) v (channel, purpose, wanted)
           where v.channel <> 'voice'
              or (not p_email_marketing and exists (select 1 from private.funding_intake_held_consents h
                    where h.client_id = p_client_id and h.link_id = v_link.id and h.contact_id = v_link.contact_id
                      and h.channel = 'voice' and h.purpose = 'marketing')) loop
  ```

  The "write only when the newest row says otherwise" check stays as it is. I tried this body in a rolled-back transaction on lane 1's
  database. All 49 F1-2e pgTAP tests still pass. Dee's "no" leaves her no held marketing box and writes `email:marketing:revoked:portal`
  and `voice:marketing:revoked:portal`. Ann, who has no voice box held, gets no voice row. The database was unchanged afterwards (checked).
- **Why not the other options:**
  - (B) The held read pairs the two rows. This is worse. Step 2 confirms each held row on its own, so the screen would hide a voice box
    that step 2 still confirms, with no sign of it on screen.
  - (C) Pair the two rows in step 2 as well. This re-creates `link_application_answers` (a large function) plus the read: two definers,
    and the brief keeps step 2 out of scope.
  - Revoking voice marketing on every "no". The SQL is simpler, but it turns the portal's "Emails about other funding options for your
    business" (lane 2 `src/lib/funding/link-copy.ts:134`) into "stop marketing calls" for every contact, including people who agreed to
    calls some other way.
- **Tests that prove it:**
  - pgTAP (`funding_f1_reads.test.sql`):
    - Dee saves "no" to email marketing. Her held list loses email and voice marketing.
    - Then `link_application_answers` step 2 writes no voice-marketing grant.
    - A contact with no voice box held gets no voice row on "no". Mutant: the revoke without the held check.
    - A "yes" leaves voice held. Mutant: voice revoked on "yes" too.
    - Mutant: the held check keyed on the contact only, not the link.
  - Change `funding_f1_intake.test.sql:566` to `voice:marketing:revoked:portal`, and fix its label (she did touch the box).
  - Integration (`funding-intake.test.ts`): a case saving `{ emailMarketing: false, texts: true }` gives `heldBoxes` `[]`, and after
    step 2 there is no `voice:marketing:granted` row.
  - The existing `:259`/`:269` case ("yes" to email) stays valid.
- **Spec and next briefs:** add one sentence to §11.4 item 3: unticking the box saves a revoked row for both channels it held. Note for
  F1-4: the box shows ticked while email or voice marketing is held, or while email marketing is granted on record. A "yes" saves email
  marketing at once and leaves voice held until step 2, as the integration case shows. Also note that the save takes both answers, so
  unticking one box saves the other box's answer as a portal choice at once.

### M1 (Minor): three "never another person's data" rules have no test that fails without them

I ran each mutant against the 49 tests in a rolled-back transaction, and each one passes all 49. My control mutant (held boxes newest
first) fails 3, so the harness works.
- `supabase/migrations/20261108083845_funding_f1_held_read.sql:109`, `:112`: drop `k.contact_id = v_link.contact_id`, so the consents on
  record could be any contact's.
- `:44`: drop `and l.contact_id = h.contact_id`, so the held rows of another contact on the same link would show.
- `:140`: drop `a.contact_id = v_link.contact_id`, so `signed` could list another contact's grant.

The code is right today. The bar asks for one mutant per rule, and these are the read's main privacy rules. **Fix (fixtures only):**
- Ann gets an email-marketing revoked row newer than Dee's grant; Dee's view must still say granted.
- A superuser-inserted held row on Dee's link with Ann's contact id; Dee's list must leave it out.
- One done authorization request on Dee's link pointing at Ann's grant; Dee's `signed` must leave it out.

### M2 (Minor): the C425 line says "Read", but we only know the page showed it

`src/lib/signing/pdf.ts:496-497`. The certificate is evidence, and every other line in it claims only what the system recorded ("Yes,
shown on the signing page"). We know the portal showed the application, not that the person read it. Proposed words: "Shown the
application on the page before signing". The brief gave "Read the application ..." only as an example, so this is the controller's call on
words. The line is only true once the portal page shows the answers before Sign (F1-4's step 5).

### M3 (Minor): `itemsAcceptedAt` can change or go away after the Documents phase

`..._funding_f1_held_read.sql:96-98`.
- It is the newest `updated_at` of the link's items, so any later update of an accepted request moves the date.
- It counts stips, as the deal page does (`src/components/funding/deal/facts.ts:13`, `:67`). So once a lender asks a stip, it goes back
  to null, and the portal's "Documents in" stop (shown as done, since the portal has no passed state) loses its "All 7, Nov 2" date.

No change needed in this task. The F1-5b brief should say the Documents line falls back to a line without a date when this is null. If
Renan wants the date to stay, add an `accepted_at` column later.

### M4 (Minor): `signed` lists a permission that was later revoked (concern 6)

`..._funding_f1_held_read.sql:137-142`. After "Stop sharing with lenders", the client would still read "Data sharing, agreed Oct 30" with
no word that it was stopped. Nothing is exposed, but the page can mislead. If F1-5b wants it: add `revoked` (a boolean) using
`authorization_in_force`'s own revocation test (`20261009175413_authorizations_hardening.sql:33-35`). This is for the F1-5b brief, not a
blocker.

## The implementer's concerns 2 to 7, and the lender-hub gate

- **2. `portalView(db, link, token)`.** Right, and the token must stay required: an optional token would silently drop the hash check for
  the new fields. Lane 2's `src/app/(public)/d/[token]/page.tsx:25` needs one line (C432). If Merge F1-5a lands first (EN683), Merge F1-2e
  needs the named one-time exception.
- **3. Deal page vs portal on "signed".** Real, and it was there before this task: `facts.ts:52`, `:68` read an `application`
  authorization that F1-2d never writes. The portal's `signedAt` (from the signing request) is the one that matches F1-2d. C433 to F1-6b.
- **4. Class grants name lenders.** I agree. The read uses the same test `package_check` uses before the file goes to a lender
  (`20261011004306_lender_hub_gate.sql:97-105`), so a lender that holds the file under the client's class grant is one the client
  authorized. Naming only by id or name would name no lender for any online applicant. Suggest §13.5's words say "(by name, or by its
  class, as the file is sent)".
- **5. `itemsAcceptedAt` counts this link's items only.** Fine: the portal shows this link's items. See M3.
- **6. `signed` lists revoked permissions.** See M4.
- **7. Specialist name from user metadata.** Fine. The same read appears in earlier migrations (`20261013190247_signing_multi.sql:212`,
  `20261025213333_round_robin_groups.sql:630`). It is trimmed, capped at 200 characters, used for display only, and null when the deal
  moved to another contact.
- **Lender-hub gate (PL17, the implementer's own addition).** Fine, and it errs on the side of showing less. The same rule exists already
  (`20261011025921_plans_final_fixes.sql:573`, `:600`), and a funding intake needs `lender_hub` anyway. One edge: a client whose plan loses
  the hub would see its route step back (accepted and sent read as none), the same way offers disappear. `from_lender` and the stip's
  `due_on` still show without the hub. They name no one, so that is acceptable.

## What I checked and found fine

- **Token check:** both public reads find the link only through `private.document_link_by_token`. Its newest body is
  `20261107135809_funding_f1_intake.sql:137-147` (never re-created), and it checks four things: the link is not turned off, its own hash is
  within 14 days, or a token row is live, and the client matches. A dead link gives null or no rows. `portalView` sends only
  `tokenHash(token)`, and `scopedDb` adds the resolved link's client.
- **Form and grants:** both reads are stable definers with `search_path ''`, revoked from public, anon and authenticated, and granted to
  the service role only. `private.link_lender_name` is revoked from every API role. The pgTAP checks these in the catalog.
- **Held read vs step 2 (R2-m2):** the held read leaves rows out exactly as step 2 does: the same link and contact key, and
  `captured_at >= created_at` (`..._fix_2.sql:243-253`). No evidence and no id; the result type is pinned.
- **Lender rule:** the same as `package_check` (by id; by name in a grant naming no ids; by class words). It goes through
  `authorization_in_force`, so a revocation withdraws the name. Another contact's grant names nothing (S11).
- **Nothing extra in the view:**
  - no staff notes, money figures, identity numbers or emails;
  - `custom` gives only `funded_on`, and only as a date;
  - the owner's name, never their sign-in address;
  - the privacy link http(s) only;
  - the logo as `/b/` reads it (`payment_settings.logo_url`);
  - the business hours as `HoursRange`.
- **Deal moved to another contact:** `file` is null and the specialist name is null.
- **Each bar item, (a) to (j):**
  - signedAt needs the applicant's own signed signer row;
  - sent leaves out a packaged submission;
  - firstSentAt and accepted match the deal page's `facts.ts`;
  - the stage order is by position.
- **(i) and (d):** the `/s/[token]` page shows hand-off only for `"ok"` (`page.tsx:196`), so a funding application shows nothing. C425
  applies only when the signer's first event (ordered by id, `steps.ts:257-260`) is `portal`.
- **Types:** `database.types.ts` gains only the two functions.
- **Tests I ran:**
  - pgTAP `funding_f1_reads.test.sql` alone: 49/49 PASS.
  - Unit `tests/unit/vault/link.test.ts` 24/24, `tests/unit/signing/pdf.test.ts` 38/38, `tests/unit/signing/hand-off.test.ts` 2/2.
  - Mutants (each in a rolled-back transaction): 1 control killed, 3 survived (M1). I1's fix body tried as above.

## What I did not check

- Integration files, the whole unit and db suites, typecheck, lint and gen:types: not run. I trust the report's counts.
- The implementer's 35 mutants: not re-run, except one control.
- Lane 2's code, beyond the `page.tsx` call and the preferences label.
- Any screen, e2e, staging.
- Whether F1-4's step 5 shows the application answers before Sign (M2 depends on it).

## Re-review 1 (fix round 1, EN684: 1609f72a..0a1613b5)

**Verdict: ready to merge.** I1, M1 and M2 are closed, and I found nothing new. M3 and M4 moved to F1-5b (C434); I did not reopen them.

The package `task-f1-2e-package-fix-1.diff` matches the branch: 6 files, +135 -22. The first F1-2e migration (`20261108083845`) is untouched.

- **I1, closed as proposed.** `supabase/migrations/20261108091750_funding_f1_held_read_fix.sql` re-creates `link_preferences_set`.
  - I compared it line by line with its only earlier body (`20261107135809_funding_f1_intake.sql:1086-1107`). The loop is the only
    change, and it is exactly the proposed one.
  - Everything else is kept: `document_link_take`, the null check, "write only when the newest row says otherwise", and the evidence text.
  - On lane 1's database: a security definer with `search_path ''`, execute for the service role only (anon and authenticated: false).
    The migration sorts after the newest one, 20261108083845.
  - A "no" writes `voice marketing revoked` only while a voice box is held for this link and contact. A "yes" writes no calls row (Dee's
    "yes" keeps her voice box held). A contact with no calls box held gets no calls row on "no" (Ann). A "no" on a second link that holds
    no box writes no calls row (Pia2).
  - Pia's old expectation in `funding_f1_intake.test.sql:566` is corrected. The new Ivy integration case covers the route and step 2.
- **M1, closed.** Each of my three mutants now fails tests (each run in a rolled-back transaction against both pgTAP files):
  - consents on record of any contact: 3 failed;
  - another contact's held row on the link: 3 failed;
  - another contact's grant in `signed`: 1 failed.
  The fixtures are sound. Ann's held row on Dee's link is a calls box, so the consent filter cannot hide it from the mutant. Ann's
  privacy-notice grant is inserted after the request insert that looks up Dee's grant, so that lookup still finds one row.
- **I1's mutants (mine, rolled back):**
  - the old body: reads 2 failed, intake 1 failed;
  - the held check keyed on the contact only, not the link: reads 3 failed;
  - voice revoked on every "no" or whenever a box is held: reads 4 failed, intake 1 failed;
  - voice revoked on "yes" too, keyed on the contact only: reads 4 failed.
  Afterwards the database still had the three committed bodies (checked).
- **M2, closed.** `src/lib/signing/pdf.ts:497` reads "Shown the application on the page before signing". The unit test also checks that
  "Read the application" is gone.
- **Ran:**
  - pgTAP `funding_f1_reads.test.sql` 59/59 and `funding_f1_intake.test.sql` 195/195, each alone;
  - unit `tests/unit/signing/pdf.test.ts` 38/38.
- **Not run:** the integration file, the whole suites, typecheck and lint. I relied on the report's counts for these.
- **Note (no finding):** §11.4 item 3 still says the save "writes the revoked row". The one sentence about both channels is a spec-pass
  item, which the implementer listed in their notes for later briefs.
