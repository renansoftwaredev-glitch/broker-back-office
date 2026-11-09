# Task F1-4 scoped re-review 1 (same reviewer, 2026-11-09)

Fix round 1 (EN707, EN708), lane 2 `feat/lane2-f1-4`, 70069391..9bf5651c (f71a3b5d failing first, 9bf5651c fix; 17 files, +240 -75).
Read: EN707, EN708 and the round's ledger lines; the report's "Fix round 1 (EN707)" section; the whole round diff; lane 1's
`link_preferences_set` (20261108091750) and `tests/integration/funding-intake.test.ts:244-296` again for the held boxes. Out of scope
as ruled: I2 (C448), M2 (C449), concern 3 (C450); `nav.ts` is a stated exception.

## Verdict

**Ready to merge.** I1, M1, M3, the first half of M4, and EN708 are closed, with no regression in the first review's checks. One Minor
test gap (N1) is worth closing before the merge with one e2e step, no code change (a test-only follow-up, as EN698 did for N2). N2 and N3
are lane 1 or later-task carries and do not hold the merge.

## Each item

- **I1: closed.** `ApplicationSteps` keeps `onRecord` in state. A footer save reports what it sent (`onSaved`), and the page stores
  `recordAfterSave(sent)`. That is exact, because `link_preferences_set` leaves each choice's newest row as sent. Step 2 states
  `recordedAnswers(onRecord)` for a question with no held box, moves the record the same way, and after `/answers` marks the boxes it
  confirmed as granted (`recordAfterConfirm`). The footer's radios remount from the record whenever it changes. I traced every order of
  footer saves (box ticked or unticked, radio Yes or No) and step 2 (all kept; one unticked; a prefs post that passes and then `/answers`
  fails; a retry). **No order of saves made on this page can turn a consent back on after a No.** Every non-held answer step 2 sends is
  the newest one this page wrote, so `link_preferences_set` writes nothing for it. The one gap left is a change made outside the page
  while it is open (N2). The new e2e catches the original bug (mutant Y7: an sms grant after the footer's No). The unit case walks the
  review's scenario.
- **M1: closed.** `utm()` keeps a value only when `step1Schema.shape[key].safeParse(value)` succeeds, so a value is dropped only when step
  1's own field would refuse it. Anything else goes with the form unchanged, still cut to 100. The test covers the card and SSN shapes.
- **M3, the words: closed.** "Choose yes or no for each." shows only when a question is asked. The footer's held boxes say "They are not
  confirmed yet. Untick any you do not want, then save.", which matches what a save does; step 2 keeps "the rest start when you continue."
  The claims check passes (`templates.test.ts` run here).
- **M3, which boxes stay held: right under EN665, EN667 and EN684.** A save always writes the sms row and the email-marketing row (as sent),
  so the texts box and the marketing box's email part are no longer held; the view leaves out any held row with a newer consent row.
  `link_preferences_set` writes the voice row only with a "no" to email marketing while voice is held (EN684). So after a save, the only
  thing still held is a ticked marketing box's voice row, which step 2 confirms with step 1's evidence (EN665). `heldAfterSave` models
  exactly that, and it matches lane 1's own integration test (after `{ emailMarketing: true, texts: false }` only `voice:marketing` stays
  held; after a "no", nothing does). Unticking it later sends a "no", which revokes email and the held voice row together. EN667 is
  untouched: a later on-file submit still drops held rows on the database side.
- **M4, the edits: closed, and it cannot reach a record staff did not mean to change.** `staffPlan` updates only the ids this form instance
  created earlier in the same visit (`made.current`), never a record staff picked. `updateCompany` sends only `name`.
  `updateContact` sends only the form's own fields (its `custom` is merged over what is stored), plus the same `company_id`. The worst case
  is a workflow or a colleague changing one of those same fields on the brand-new record between two presses; staff's current answer then
  wins, which is what staff typed.
- **M4, the second half (a client's own required custom fields): a carry, not a fix now (N3).**
- **EN708: closed.** The page imports `businessEmail` and the copy is gone. The only lane 1 edit is the one CHECKS_ONLY line (verified: the
  only file outside lane 2's column in the diff, +1 line). The unit mock gives the database a different address, so the page must use
  `businessEmail`'s (mutant Y6), and the e2e still hashes the shown lines against the recorded consent.
  **The guard keying on the name, not the call, does not matter.** The test says so on purpose ("the pin keys on where a sender is
  obtained, never on how its send is written"), and it errs on the safe side: a file that only imports the name must still be listed. An
  aliased import still names `businessEmail` on its import line. What any CHECKS_ONLY entry gives up is a later send written in that file;
  that is the same today for `/s/[token]/page.tsx`, and a page component sending email would stand out in review.
- **No regressions.** Step 1 is untouched apart from the UTM filter (C417 holds). The disclosure is still exactly `disclosureText` (C425).
  §13.4's card is untouched. The words pass the claims check. Ran here: apply-steps, apply-page, application-steps, staff-apply,
  portal-page, link-page, email-paths, templates, vault/link, admin-client-guard and nav: 11 files, **267/267**.

## Findings (new or still open)

### Minor

**N1. No e2e now covers step 2 confirming a box left ticked.**
- Where: `tests/e2e/funding-apply.spec.ts:211-276`. The I1 step makes texts not held and unticks the marketing box, so step 2 always posts
  `/preferences` first and nothing is confirmed from step 1's evidence.
- What is wrong: the server side is covered (lane 1's pgTAP, and the integration test posting `/answers` and checking
  `voice:marketing:granted:online application`). But lane 2's own branch (every held box kept, so no preferences post, only `/answers`) now
  runs end to end nowhere. The units test the helpers, not `onBusiness`. This is C419's main path.
- Failure: a later change that makes step 2 always post preferences (say, `kept.size <= held.length`) would still grant the ticked boxes,
  but with "portal preferences" evidence in place of step 1's, and every test would stay green.
- Fix: one e2e step, no code change. For example, a second new applicant who ticks only the texts box on step 1 continues on step 2 with
  it ticked; check that the posts are exactly `["/d/<token>/answers"]` and that the sms row is granted with source `online application`.
  Steps 3 to 5 are not needed for this one.

**N2. Step 2 still restates the answer for a question with no held box, so a change made outside the page while it is open can be
overwritten. (Carry, lane 1, F1-2f.)**
- Where: `application-steps.tsx:153-156`. `link_preferences_set` requires both answers.
- What is wrong: `onRecord` knows only this page's saves. Suppose texts are not held and email marketing is granted. The person then
  revokes email marketing somewhere else while the page is open (the unsubscribe link in an email, another tab, or staff on the consent
  card), and then unticks the held texts box on step 2. Step 2 sends `emailMarketing: true` and re-grants it. A STOP reply is still safe:
  the gate refuses a suppressed phone whatever the consent row says. The unsubscribe link writes only a revoked row, so email is the
  exposed case.
- Failure: rare, since it needs an outside opt-out between page load and step 2 while a held box is unticked. But when it happens,
  marketing email resumes after an unsubscribe.
- Fix: lane 1 lets `link_preferences_set` take null as "leave as it is" (and its route's schema accepts null too; today both answers must be booleans), and step 2 sends null for a
  question with no held box. That also closes the first review's concern 5 (a): no revoked row for a question the person was never
  asked. Lane 2's change after that is one line.

**N3. A client's own required custom field still blocks the staff form after the company is saved. (Carry, F1-9.)**
- Where: `staff-form.tsx:112-138`. `createContact` and `createOpportunity` enforce required custom fields and return them as
  `custom.<key>` field errors, which match no field on this form.
- Failure: for a client with such a field, every press stops after the company (or the contact) is saved, with the action's words and
  nothing marked. Staff cannot finish here, and an orphan company is left behind.
- Fix (carry): nothing links to FUND/apply until F1-9 moves New deal there, so F1-9 can show the client's required fields of the contact
  and the deal (or name them in words and point to the record), with an e2e for one required field. No wrong data in the meantime.
