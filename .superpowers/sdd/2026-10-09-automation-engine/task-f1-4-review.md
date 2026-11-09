# Task F1-4 review (fresh reviewer, 2026-11-08)

Lane 2, `feat/lane2-f1-4`, base 6e302303, head 70069391 (4 commits, 31 files, +3,009 -36). Read: the F1-4 brief, the report and the
package; spec revision 1.7 §10, §11 (all), §12, §13.1, §13.2, §13.4, §17.4, §17.7, §20, §23 (the F1-4 row and the lane table); EN662,
EN665, EN667, EN673, EN684, C417, C419, C425; every changed file in full; lane 1 read only: the `/apply/[client]/send`, `/d/[token]/sign`,
`/preferences` and `/details` routes, `intake.ts`, `intake-server.ts`, `sensitive.ts`, `proposals/modules.ts`, `footer.ts`,
`src/lib/vault/link.ts` (`resolveDocumentLink`), `src/lib/signing/disclosure.ts`, `mail.ts` (`businessEmail`), `steps.ts` (`consentStep`),
`link_preferences_set` as re-created by `20261108091750_funding_f1_held_read_fix.sql`, `tests/unit/funding/email-paths.test.ts`,
`tests/unit/vault/link.test.ts` (the word-list guard), `tests/unit/admin-client-guard.test.ts`. Screenshots: step 1 at 390, steps 2 and 5
at 1440, steps 2 and 4 at 390, the preferences with held boxes at 390. Also the dev build's client chunks in lane 2's `.next/dev`.

## Verdict

**Fix round needed: one Important finding in lane 2's own files (I1), plus three small Minors (M1, M3, M4) in the same files.** I2 is
real but is not lane 2's to fix: it needs a controller ruling, and it can be a carry with a release condition (before feat goes to
staging or main). M2 is a lane 1 carry. Everything else is well built: C417 holds (one submit, the same page for every outcome, no token
to the submitting browser), C425's lines are exactly `disclosureText` and the e2e proves their hash is the recorded consent, the held
boxes work in the right order, §13.4 shows only the last 4, and nothing typed reaches a URL or a log.

## Findings

### Important

**I1. Step 2's preferences save restates the answers on record from page load, so it can undo a choice the applicant just made in the
footer, including turning texts or marketing back on after a "no".**
- Where: `src/components/funding/apply/application-steps.tsx:147-157` (line 150 reads `p.footer.preferences`, the server's values at page
  load); `src/components/funding/portal-footer.tsx:50-56` (a footer save reports back only the held boxes it kept, line 56);
  `src/app/(public)/d/[token]/page.tsx:77,100` (the values are read once). Nothing refreshes them after a footer save.
- What is wrong: `link_preferences_set` takes both answers and writes a row whenever the newest row differs. When step 2 has a held box
  unticked, it sends the other question's answer as it was at page load. If the applicant changed that other answer in the footer's Email
  and text preferences in the same visit, step 2 writes the old answer back over it.
- Failure (re-grant after an opt-out): step 1 ticked only the marketing box, so texts are not held. Texts are "granted" on record when the
  page loads (an earlier visit's footer Yes, or staff on the consent card). The applicant opens Email and text preferences, chooses No for
  texts and saves: an sms revoked row. Then on step 2 they untick the marketing box and press Continue. Step 2 posts
  `{ emailMarketing: false, texts: true }`, and `link_preferences_set` writes sms **granted** with "portal preferences" evidence. Status
  texts start again to a person who said no a minute earlier. The same happens to email marketing when only the texts box is held
  (marketing emails after an opt-out). The milder form: nothing on record, the applicant says Yes to texts in the footer, then unticks the
  held marketing box on step 2, and step 2 writes texts revoked, silently dropping the yes. §10 says opt-outs are honored at once, and
  EN665 says a consent row needs the person's own act; here a row is written that the person never chose.
- Fix: keep the on-record choices in `ApplicationSteps` state. `PortalFooter` (and `Preferences`) report the choices a save sent, for
  example `onSaved(choices)` beside `onHeldSaved`, and `ApplicationSteps` stores them; `onBusiness` sends from that state, and the footer's
  radios start from it too (after step 2 hides the held boxes, the questions currently start from the page-load values). Put the state
  change in a pure helper with a unit test and a mutant (the project's component tests are static renders). In `funding-apply.spec.ts`,
  the fixture already allows the e2e case: untick texts in the footer and save, answer Yes to the texts question that then appears and
  save, untick marketing on step 2 and continue, then check sms is still granted.

**I2. Step 5's "What this means" tells the applicant to choose "Ask for paper instead", but the portal has no such control. (Needs a
controller ruling; not a lane 2 code fix.)**
- Where: `src/components/funding/apply/sign-step.tsx:145-160` shows `disclosure`, which is `disclosureText(...)`
  (`src/lib/signing/disclosure.ts:15`, lane 1), exactly as C425 requires. The `/d/[token]/` routes have no paper or decline route
  (answers, authorizations, close, details, files, new-link, offers, preferences, sign). Only `/s/[token]` has "Ask for paper instead".
- What is wrong: the disclosure's second line reads: you can change your mind before you sign "by choosing 'Ask for paper instead'",
  "this link will stop working", and "Declining stops this document for everyone who signs it". None of that exists on step 5 (the
  screenshots `step-5-1440.png` and `step-5-390.png` show none). The consent event records this text's SHA-256 as what the signer agreed
  to, so the record says the signer was told of a procedure the page did not offer. The withdraw-after-signing line ("reply to ...") does
  work.
- Failure: an applicant reads What this means, looks for "Ask for paper instead" and cannot find it. If the e-sign consent is ever
  questioned, the recorded disclosure names a paper option that was not on the page. This touches every portal-signed application.
- Fix: a controller ruling. Either lane 1 gives the portal its own disclosure text (a new version with its own pinned hash, saying how to
  ask for paper on this page, for example by replying to the email or calling the specialist), or the portal gets an "Ask for paper
  instead" that stops the application and tells staff (a lane 1 route, then a lane 2 button). Lane 2 should not change the words, since
  C425 requires exactly `disclosureText`. If it is not done in this round: a carry with a release condition, before feat goes to staging
  or main.

### Minor

**M1. A UTM value the schema refuses blocks step 1, with nothing marked on the page.**
- Where: `src/app/(public)/apply/[client]/page.tsx:17` puts any query UTM value (cut to 100) into hidden inputs; `step-one.tsx:24-29`
  checks them with `step1Schema`, whose `utm_*` fields refuse a number that looks like an SSN or a card (`intake.ts:65-67`).
- What is wrong: the error lands on a hidden field. `focusFirstInvalid` finds nothing, and the status says "Check the answers marked
  below." with nothing marked. The applicant can never send from that address. Checked here: `utm_campaign=4111111111111111` and
  `utm_campaign=123-45-6789` both fail the schema ("Keep identity and card numbers out of this field").
- Failure: an ad or a shared link carries such a value (or someone sends a link built to break the form). Every applicant who opens it is
  stuck on step 1.
- Fix: in page.tsx, keep a UTM value only when the schema's own field accepts it, for example
  `step1Schema.shape.utm_source.safeParse(value).success ? value : ""`, with a unit case. Tracking values are optional, so dropping one
  costs nothing.

**M2. The `/d/` and `/apply` scripts now carry `proposals/modules.ts` and `sensitive.ts` (concern 2), which lane 1's guard keeps out of
the link page's script.**
- Where: `intake.ts:9-10` imports `fold` from `modules.ts` and `findSensitive` from `sensitive.ts`; `step-one.tsx:5`,
  `application-steps.tsx:7` and `fields.tsx:5` import `intake.ts`. Lane 1's guard, `tests/unit/vault/link.test.ts:577-585` (added in
  c286ab1f, "word lists out of the /d/ page's script"), walks only from `link-page.tsx` and `error.tsx`, so it stays green.
- What is wrong: in lane 2's dev build, the `/d/` route's client chunk (`src_0dnw7xx392a7z._.js`) holds `link-page.tsx`,
  `application-steps.tsx`, `modules.ts` and `sensitive.ts` together, and the `/apply` chunk holds `modules.ts` and `sensitive.ts`. So
  every private link's script now ships the module registry (for example the string "AI receptionist", roadmap words, evidence file
  paths). No secret, no server-only code and no vendor name in a string literal. Nothing is shown on screen.
- Fix: lane 1 carry. Move `fold` into an import-free module that `modules.ts` re-exports, then decide whether the guard should also walk
  from `application-steps.tsx` and `step-one.tsx` (`sensitive.ts` holds only patterns, which the server checks anyway). No lane 2 change.

**M3. The preferences panel's words do not match what it does while boxes are held.**
- Where: `portal-footer.tsx:63-64` (`preferencesLead`, `link-copy.ts:133`), `link-copy.ts:261` (`heldHint`), `portal-footer.tsx:56` with
  `application-steps.tsx:368`.
- What is wrong: with both boxes held, the panel says "Choose yes or no for each." over no yes-or-no question
  (`preferences-held-390.png`). The held hint says "the rest start when you continue", but a footer save with a box ticked writes it as
  granted at once. After that save, the kept box still shows as "not confirmed yet" (it stays in `held`).
- Failure: on a consent screen, the applicant is told something different from what the save does.
- Fix: show `preferencesLead` only when a question is asked; give the footer its own held hint (for example "Untick any you do not
  want, then save."); drop a box from `held` once a save has written it. Every new string goes through the claims check.

**M4. The staff form's second press reuses the parts saved by the first, even when staff changed them.**
- Where: `src/components/funding/apply/staff-form.tsx:112-131`.
- What is wrong: after "The company was saved, but the contact was not" (or the deal was not), `made.current` keeps the saved ids. If
  staff then correct the legal name or the contact's fields and press again, the saved company and contact keep their first values,
  while the deal takes the new legal name. Nothing says the edits did not apply. Also, `createContact` and `createOpportunity` enforce the
  client's own required custom fields (`contacts.ts:41`), which this form never asks; such a client gets the same refusal on every press,
  leaving a company (and maybe a contact) with no deal.
- Failure: a deal named "Phonecall Bakery LLC" on a company named "Phonecal Bakery LLC", or orphan companies from a client with a
  required field.
- Fix: forget a saved part when the fields that made it change (or update it), and when the actions refuse a field the form does not
  show, say which field in words and that it is set on the record's own page. The words stay LINK_COPY's.

## Concerns 1-7

1. **Reply-to read in lane 2 versus a CHECKS_ONLY line.** Today the copy matches `businessEmail` line for line (the same two reads, the
   same "connected and has an account_ref" test, "" otherwise), and the e2e proves the hash for the Resend-connected path. But nothing
   ties the two: if `businessEmail` ever changes how it picks the reply-to address, `consentStep` hashes new lines while the page shows the
   old ones, and the record says the signer agreed to words they never saw. Only an e2e on that exact path would catch it. **The import
   plus one CHECKS_ONLY line is safer.** `src/app/(public)/s/[token]/page.tsx` is already listed for exactly this reason ("reads the
   reply-to address for the page"), and `emailSenderFor` only builds an object, with no I/O. It is a lane 1 test file, so it needs a named
   one-time exception (as EN679). The cleanest long-term form is a lane 1 `replyToAddress(db)` in `signing/mail.ts` that `businessEmail`,
   `consentStep` and the page all call, with no list entry needed.
2. **Bundles.** No secret, no server-only module and no service-role path reaches the browser. I followed every value import of the
   client components (`step-one`, `application-steps`, `fields`, `held-boxes`, `secure-details`, `sign-step`, `staff-form`,
   `portal-footer`): zod, libphonenumber, `format`, `record`, `modules.ts`, `sensitive.ts`, `itin`, `link-copy`, `thresholds`, `money`,
   `match` (with `proposals/figure`, `vault/files`, `time`), `vault/crypto`, `link-post`. `vault/link` and `intake-server` reach only
   server files (type imports are erased; `intake-server` is `server-only`). The staff form's actions are server actions. Confirmed in the
   dev chunks. The one cost is M2: the module registry and the sensitive patterns now ship in every `/d/` link's script, against the
   intent of lane 1's guard.
3. **Too many tries points to the footer.** Acceptable. The footer line always shows under the message, and a missing footer gets "try
   again in an hour" with no number. One edge: `fundingFooter` needs only an address, so a broker profile with no phone and no location
   phone gives "call us at the number below" with no number. §11.5's exact words need `intakePage` to return the phone (lane 1 carry). I
   agree "the day's limit" in §17.4 is the link's 3-a-day email limit (§11.4 item 4); the 5-an-hour and 200-a-day take limits keep §11.5's
   own answer.
4. **One statements card.** Within the spec: §17.4 says one card per month "or 'Last 3 months'". The link holds one `bank_statements`
   request, and the card says "last 3 months, all pages". Per-month cards would need per-month requests from lane 1; not needed now.
5. **Both answers on every save.** Neither case is a consent error under §10, §11.4, EN665, EN667 and EN684, but I1 is. (a) With nothing
   on record, the step 2 path writes a revoked row for the channel the applicant was not asked about. That is a "no" on the safe side,
   though the row claims a portal choice the person did not make; the footer always asks the question, so it happens only on step 2. (b)
   A held box kept ticked is written as granted from the portal before step 2. That is the inbox reader's own act on the emailed link
   (Continue, or Save my preferences), which is EN665's test, and §11.4 and §13.2 name this save as the way to untick. Two costs to carry:
   the evidence is "portal preferences, link #N", with no words, version, IP or browser, so an sms opt-in confirmed this way has a weaker
   record than step 1's; and the marketing box ends with email marketing on portal evidence and voice marketing on step 1's. A lane 1
   option, if Renan wants step 1's evidence kept: `link_preferences_set` takes null as "leave as it is", or its evidence names the words'
   version.
6. **The staff form.** No DBA: a known gap. The online path writes the DBA as company custom `dba` straight in SQL, and `createCompany`
   refuses unknown keys, so phone files lose it (a deal note or a lane 1 field would fix it later). Three actions, not one transaction: a
   partial failure leaves an orphan company, or a company and a contact with no deal. That is not wrong data, and a second press finishes
   it, except for M4's two cases. Active lenders only: right for "Lenders you work with" (§11.3), and each row's status words still say
   when there is no agreement. No consent rows: right for a phone file.
7. **`nav.ts` and `users.ts`.** Both safe. `nav.ts`: one `also` entry, so the Funding HQ item lights up on `/funding/apply`; `nav.test.ts`
   requires it, and no lane 1 branch in flight (F1-2b, F1-2c) touches `nav.ts`. It is in neither lane's column, so the controller should
   record it as a stated exception, as EN653 (5) did for F1-6a. `tests/e2e/users.ts` is in lane 2's own column ("every e2e file and
   `tests/e2e/users.ts`"). `connectResendSender` is split out of `seedSigningSender`, whose four writes stay the same and in the same
   order.

## Checked and fine

- **C417:** one form, one submit, no Save and finish later on step 1. Every route outcome is a 303 to `?sent=1` (or `?busy=1`, keyed on
  IP and client, never on the email). The page follows the redirect and shows only "Check your email" and EN673 (5)'s line. No token is
  issued at submit (the e2e checks the token table is empty and no `/d/` link is on the page). Field errors come from the schema only, the
  same for every email.
- **C419:** step 2 and the footer show both held boxes ticked, in INTAKE_WORDS (the texts box with §10's rates and STOP words). On step 2,
  an unticked box is posted as a no before `/answers` (the e2e checks the order and the rows: email and voice marketing granted, sms
  revoked). Unticking marketing also revokes held voice marketing (EN684).
- **C425:** the page passes `disclosureText({ name: link.business, replyTo })`; `link.business` and signing's business are both
  `clients.name`. The component shows the lines unchanged, and the e2e hashes the shown lines against `signing_events.detail.disclosure_sha256`.
- **§13.4:** SSN, ITIN, DOB and EIN fields with `autocomplete="off"` in a `method="post"` form posted as JSON. A number on file is only
  said to be on file. What was just typed comes back as "ending 1234" (DOB as "Saved.") and the field is emptied. Refusals use LINK_COPY
  words; no `console` call in lane 2's new code; no query string is read but the UTMs.
- **§11.5:** the honeypot sits off screen, `aria-hidden`, `tabIndex=-1`, with password managers told to skip it. UTMs are cut to 100.
- **§10, §20:** the business-purpose box on step 3; funding is offered only to the business, never by text; the intro is §20's sentences
  without the goal names; no AI, tool or vendor name, no promise, no state rule; templates.test.ts claims-checks every new LINK_COPY string.
- **Accessibility:** the route is an ordered list with `aria-current="step"`; the dots are `aria-hidden` beside "Step N of 5"; a step change
  focuses its h2; errors set `aria-invalid` and are named in `aria-describedby`, and focus moves to the first one; notes are tied to their
  answers; phone buttons are `h-11`; the 390 screenshots show no sideways scroll.
- **Lanes:** no lane 1 file changed. Only `nav.ts` is outside the lane table (concern 7).
- **Tests:** the failing-first commit is real (5 files could not load, link-page 2 of 24 failed). The mutants match the rules. The e2e
  checks what it says (the post order, the consent rows, the hash, the URL never changing, the full SSN never on the page). I ran
  apply-steps, apply-page, application-steps, staff-apply, portal-page, link-page, email-paths, vault/link and nav here: 9 files, 204/204.

## Not checked

- No `next build`, no e2e run (read only), no screen reader.
- 320 px on steps 2 to 5 (§17.7 asks it for the portal; the e2e checks 320 on step 1 only).
- A link with `fee_terms` on step 5 (unit only, as the report says).
