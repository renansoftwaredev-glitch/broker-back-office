# Task F1-4 report (EN701): the online application, lane 2

**Lane 2**, `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch `feat/lane2-f1-4` made at exactly 6e302303 (FETCH_HEAD of
`git fetch origin feat/automation-engine`). Backup: `origin/feat/lane2-f1-4` = 70069391 (a new branch, fast-forward pushes only, no force).
feat, main and staging untouched. No untracked ledger file blocked the checkout, so nothing was moved. `npm ci`, then
`supabase db reset --local` (exit 0) and `seed:packs` (14 packs); `demo:seed` not run (the e2e fixtures draw every screen).

## Commits

| Hash | Subject |
|---|---|
| 274618c2 | test(funding): F1-4 (EN701) failing first: the online application, step 1 and steps 2 to 5, the held boxes, the staff form, C444 |
| 0a465322 | feat(funding): F1-4 (EN701) the online application: step 1 on the public page, steps 2 to 5 in the client's link, the held boxes, the staff form |
| 9537d44e | fix(funding): F1-4 (EN701) the gate's three guards: no service role on /apply, no email sender on /d, a menu home for FUND/apply |
| 70069391 | test(funding): F1-4 (EN701) the application at 320 px and at 200% text; the secure details say the numbers were saved |

Package: `task-f1-4-package.diff` (`git diff 6e302303..HEAD -- . ':!.superpowers' ':!.claude'`): 31 files, +3,009 -36, all lane 2 (the two pages, the layout and not-found, `src/components/funding/apply/*`, `link-page.tsx`, `link-post.ts`, `portal-footer.tsx`, `link-copy.ts`, the staff page, `src/lib/nav.ts`, e2e and unit tests). No lane 1 file, migration
or types file. One file outside the lane table's named lane 2 files: `src/lib/nav.ts` (one `also` entry, below).

## Bar items

| Item | Met | Where |
|---|---|---|
| (a) `/apply/[client]`: intro and step 1, layout, not-found; one submit; "Check your email" | Yes | `src/app/(public)/apply/[client]/page.tsx`, `layout.tsx` (own title, `noindex`), `not-found.tsx`; `apply/step-one.tsx`. The h1 "Apply for business funding" and §20's intro lines; About you (first and last name, email, phone with §11.4's call line, share owned), the two optional boxes unticked in INTAKE_WORDS' exact words, the hidden honeypot, the page's UTM values (each cut to 100). One form, one submit (Continue), no Save and finish later (C417). The form is checked by `step1Schema` first, then posted as a form to lane 1's `/apply/<slug>/send`, whose 303 the page follows. `?sent=1` shows only "Check your email" and EN673 (5)'s line, for every outcome the route answers that way (new email, email on file, honeypot, turned-off link, the link's 3-a-day email limit). Nothing links into a file; the e2e checks no `/d/` link and no token row for the browser that submitted (EN662). `?busy=1` (§11.5's take limit): see concern 3. A slug that is not a funding client's is the 404. |
| (b) Steps 2 to 5 in the portal link, same layout, the route, dots, one card per step, notes, Back and Continue, Save and finish later | Yes | `/d/[token]/page.tsx`: while the application is unfinished on an open funding file, the page is `ApplicationSteps` (`apply/application-steps.tsx`) in the same frame as step 1 (`apply/apply-frame.tsx`). At 1440 the five steps run down the side with §17.4's hints (About you "Done", Your business "6 questions", What you need "3 questions", Bank statements "Last 3 months", Review and sign "About 2 minutes"), the current one `aria-current="step"`; under the large breakpoint, five dots and "Step N of 5" at the top of the card. Each card has its title (h2, focused on a step change), one line, the questions (`apply/fields.tsx`) and §11.3's notes under the answers they concern (`answerNotes`: `intakeWarnings` asked one answer at a time, tied by `aria-describedby`), then Back (not on step 2) and Continue. Steps 2 and 3 are checked by the same schemas, then saved through lane 1's `/answers`. Save and finish later is in the bar on steps 2 to 5 and posts `/new-link` (the same answer either way). The opening step is the first one still to do (`startStep`). A closed file with an unfinished application now shows the file view's closed file, not steps it can no longer save. |
| (c) C419, EN673 (4): held boxes on step 2 and on the preferences; §10's opt-in words | Yes | `apply/held-boxes.tsx`, `apply/held.ts`, `heldGroups` in `apply/steps.ts`. Step 1's marketing box (the email and voice rows) and texts box (the sms row), each ticked, in INTAKE_WORDS (the texts box ends "Message and data rates may apply. Reply STOP to stop. Not required to apply."), with "You ticked these when you started / They are not confirmed yet. Untick any you do not want; the rest start when you continue." On step 2's Continue, an unticked box is first saved as a no through `/preferences` (`link_preferences_set` writes the revoked row), and only then are the answers posted, so step 2 confirms only what is still ticked. The e2e checks the order (`new-link, preferences, answers`) and the rows after (email and voice marketing granted, sms revoked). The footer's Email and text preferences show the same boxes ticked in place of their yes-or-no questions and save them the same way (`portal-footer.tsx`), on every funding page (file view included). |
| (d) Step 4: upload cards and the secure details; nothing secret in a URL, log or error | Yes | One card per item the link asks (the statements first, each with its `items.ts` helper line), on the existing sealed upload (`DocumentItem`, now exported). See concern 4 for "one per month". The secure details card (`apply/secure-details.tsx`, "Your identity numbers (secure)"): SSN, ITIN, date of birth, EIN, `autocomplete="off"`, posted as JSON to lane 1's `/details` (the form is `method="post"`, so no value reaches a URL even without script). A number on file is never shown, only "We already have this on file. Enter it again only if it changed."; what was just typed comes back as "Saved, ending 6789." and the field is emptied. The e2e checks the page never holds the full number and the URL never changes. Every refusal is in LINK_COPY's words; nothing is logged. |
| (e) Step 5: the page to sign; C425 | Yes | `apply/sign-step.tsx`: "Application for business funding" over a rule, "{business} · {amount}", Review answers (a disclosure listing the answers), the permissions signed with it (the link's `data_sharing`, `credit_pull` and `fee_terms` requests, each in its published words with its scope), the e-records box "I agree to use electronic records and signatures for this application." with What this means, the typed full name in the heading face's italic over a rule labelled "Signature: type your full name", the date in the client's zone, the small print, Sign and send (posts lane 1's `/sign`; on success the server draws the file view: "We have your application"). **C425:** What this means shows exactly `disclosureText({ name: link.business, replyTo })`. Unit: the lines shown equal `disclosureText(...)` and their SHA-256 equals `disclosureSha256` (`application-steps.test.ts`); the page passes those lines (`portal-page.test.ts`). E2e: the lines the page showed hash to the `disclosure_sha256` signing recorded in the consent event (reply-to address included). |
| (f) The staff form `FUND/apply` | Yes | `src/app/(app)/clients/[clientId]/funding/apply/page.tsx`, `apply/staff-form.tsx`, `apply/staff.ts`. The same questions (About the applicant, The business, What the business needs), checked by the same schemas, with §11.3's notes and, beside them, each Active lender in or out on its first failing rule in `matchLenders`' words ("Out: needs $20,000 a month in revenue; this file shows $15,000 a month"). No rate limit; nothing is sent. Save makes the company, the contact (with its share) and a business funding deal at New Application through `createCompany`, `createContact` and `createOpportunity`, then opens the deal. Menu home: Funding HQ. See concern 8. |
| (g) C444 | Yes | `document-link.spec.ts:186-188`: both checks wait `PAGE_LOAD_MS`. `funding-portal.spec.ts:328` "choosing an offer on the page redraws the sentence and the route": chooses Harbor on the file view, then checks the first h2 goes from "Two offers are ready for Brightline Plumbing LLC" to "A lender needs one more item" (Bayview's open item: §13.3's row with no offer open) and the Offers stop from "Your turn to choose" to "Lenders are reviewing", with no reload. |
| (h) WCAG 2.2 AA, phones, words | Yes | axe clean on every screen at 1440 and 390 (step 1, Check your email, steps 2 to 5, the preferences with held boxes, the staff form). No sideways scroll at 390, at 320 (step 1) and at 200% text (step 1 and a step's card). Phone buttons 44 px (checked on every visible button in `main`, the header's Save and finish later is `h-11` too). Errors are tied to their fields (`aria-invalid`, `aria-describedby`; focus moves to the first). `claimProblems` is clean on every page's text, and lane 1's `templates.test.ts` claims-checks every new LINK_COPY string (it passes). No AI, tool or vendor name, no promised result, no state rule or warning; funding is offered only to the business, never by text. The impeccable detector: no finding on `src/components/funding/apply`. |

## Failing first, mutants

**Failing first** (274618c2, before any implementation): 6 test files failed. Five could not load, their modules not existing yet
(apply-steps 11, apply-page 6, application-steps 13, staff-apply 5, portal-page 10: 45 tests not run); link-page.test.ts ran 24: **2 failed,
22 passed**. The e2e lines were committed with them and not run red (the unit failures cover each rule; mutant M27 below is the e2e's red).

Test fixes after that commit (named in 0a465322's message): React writes `autoComplete` in camel case; regexes without the `s` flag
(typecheck); the Check your email page has no control to hydrate; the second submit ticks both boxes (a later submit drops an unticked one,
EN667); a note's id is on its paragraph; 240 s for the step 1 and staff tests; the authorizations signing records are deleted before the
client. 9537d44e moved two unit mocks (no service role on /apply; the reply-to read through `scopedDb`).

**Mutants** (one per rule, each applied alone, the test file run, the file restored; all killed):

| # | Mutant | Killed by |
|---|---|---|
| M1 | a link always opens on step 2 | apply-steps, 1 failed |
| M2 | the notes not under the answer they concern | apply-steps, 2 |
| M3 | the held texts box without §10's opt-in words | apply-steps, 1 |
| M4 | an unticked held box saved as yes | apply-steps, 1 |
| M5 | commas in dollars not read | apply-steps, 1 |
| M6 | a done step keeps its hint | apply-steps, 1 |
| M7 | step 1's answer not in EN673 (5)'s words | apply-page, 1 |
| M8 | C417: Save and finish later on step 1 | apply-page, 1 |
| M9 | the honeypot shown to assistive tech | apply-page, 1 |
| M10 | UTM values not cut to 100 | apply-page, 1 |
| M11 | an unfinished application keeps the old page | portal-page, 1 |
| M12 | C425: the disclosure for another reply-to address | portal-page, 1 |
| M13 | every permission signed with the application | portal-page, 1 |
| M14 | C419: the file view's footer without the held boxes | portal-page, 1 |
| M15 | C419: a held box's question still asked as yes or no | link-page, 2 |
| M16 | C419: held boxes shown unticked | application-steps and link-page, 2 |
| M17 | C425: What this means not all of disclosureText | application-steps, 1 |
| M18 | the secure details form not a post | application-steps, 1 |
| M19 | staff form: Not sure gets a product | staff-apply, 1 |
| M20 | staff form: money sent as cents | staff-apply, 1 |
| M21 | staff form: open advances not read by the matcher | staff-apply, 1 |
| M22 | the route marks no current step | apply-page and application-steps, 5 |
| M23 | the open-advances note not under its answer | application-steps, 1 |
| M24 | a number on file not said to be on file | application-steps, 1 |
| M25 | step 5 without the e-records line | application-steps, 1 |
| M26 | Bank statements skipped with an item still needed | apply-steps, 1 |
| M27 | C419: step 2 posts its answers with no no for the unticked box first | e2e funding-apply, 1 failed (`posts` missed `/preferences`), under the lock |
| M28 | C425: the connected email account never read | portal-page, 1 |
| M29 | past the limit, no pointer to the number | apply-page, 1 |
| M30 | FUND/apply with no menu home | nav, 1 |

## Gate (EN501, EN688)

Lock `e2e.lock`, taken atomically with noclobber, holder line "lane2 F1-4 <UTC>": 02:10:53Z-02:30:35Z (my own e2e runs while building, and
M27), 02:37:13Z-02:48:18Z (the gate), 02:54:15Z-02:56:16Z (the last funding-apply run). Each time I waited for lane 1's F1-2b lock without touching it, and
removed only my own. Run under EN688 (no quiet-machine wait).

- **My files:** apply-steps 11, apply-page 6, application-steps 13, staff-apply 5, portal-page 10, link-page 24: **69/69**.
- **Whole unit suite, run 1** (02:37:19Z-02:38:02Z, on 0a465322): 427 files, **9,902 passed, 4 failed**. Three were real: guards my feature
  crossed (`admin-client-guard`: /apply read the business's phone with the service role; `funding/email-paths`: /d used `businessEmail`, which
  makes a sender; `nav`: FUND/apply had no menu home), fixed in 9537d44e (concerns 2 and 3). One a load flake (below).
- **Whole unit suite, run 2** (02:41:29Z-02:42:09Z, on 9537d44e): 427 files, **9,906/9,906**.
- **Typecheck** (`.next` cleared, `npm run typecheck`): exit 0. **Lint** (`npm run lint`): exit 0, 0 errors, the 2 known warnings in untracked
  `.superpowers` mock files.
- **E2e** (`.next` cleared, `--workers=1`, 02:42:17Z-02:48:05Z, on 9537d44e): **33/33 passed** first run: authorizations 2, document-link 9,
  funding-apply 3, funding-portal 7 (C444's new test included), submissions 12.
- **E2e after 70069391** (`.next` cleared, funding-apply alone, the only spec it touches): 02:54:20Z-02:56:09Z, **3/3 passed** first run (step 1 now also at 320 px and 200% text, a step card at 200%).
- **C420:** the gate's e2e rewrote 5 tracked f1-5a screenshots (`close-dialog-390`, `closed-390`, `offers-1440`, `offers-390`,
  `preferences-390`); all restored with `git checkout --`, nothing committed. The last run changed no tracked file.

## Flakes (EN688)

| Test | What failed | Rerun alone |
|---|---|---|
| `statement-scan.test.ts` › "a small file whose stream inflates to 512 MB is refused quickly, by the worker's own memory" | whole unit run 1 at about 02:37Z: "expected 5879 to be less than 5000" (its time limit under load) | file passed 27/27 at 02:40:29Z; green again in whole run 2 |

The same file F1-5b and Merge F1-2c listed as a load flake. No e2e flake.

## Screenshots

`LEDGER\design\built\f1-4\` (copied from the e2e run in lane 2):
- `step-1-1440.png`, `step-1-390.png`
- `check-email-1440.png`, `check-email-390.png`
- `step-2-1440.png` (held boxes ticked), `step-2-390.png` (the texts box unticked, the notes under Started in and Average monthly sales)
- `preferences-held-390.png` (the footer's preferences with the held boxes)
- `step-3-1440.png`, `step-3-390.png`, `step-3-200-percent.png` (640 px at 200% text)
- `step-4-1440.png`, `step-4-390.png` (an upload received, the numbers saved)
- `step-5-1440.png`, `step-5-390.png`
- `staff-apply-1440.png`, `staff-apply-390.png`

## Untested or not checked

- No screen-reader run; states and ties are checked through roles, `aria-*` in unit tests and axe.
- 320 px is checked on step 1 only; the link's steps at 390 and at 200% text.
- The staff form's partial-save path (company saved, contact refused) is not exercised by a test; its words are LINK_COPY's.
- A link with a `fee_terms` box (staff set the fee) on step 5 is unit-tested only through the kinds filter; the e2e client has no fee set.
- `funding-hq.spec.ts` was not run (not named by the brief); it does not open an unfinished application.

## Concerns for the controller

1. **The application's browser code carries intake.ts's imports.** Step 1, steps 2 and 3 and the staff form check answers with
   `step1Schema`/`step2Schema`/`step3Schema` and work out the notes with `intakeWarnings` in the browser, as §11.2 and §11.3 say ("used by the
   page", "computed in the browser"). intake.ts imports `sensitive.ts` and `proposals/modules.ts`, so the /apply and /d routes' scripts carry
   them. Lane 1's guard (`tests/unit/vault/link.test.ts`: link-page.tsx and error.tsx reach no word-list module) stays green: the footer's held
   pieces live in `apply/held.ts`, which imports nothing. If those lists must stay out of every portal script, lane 1 would need a
   word-list-free schema module.
2. **The reply-to address (C425) is read in lane 2, as `businessEmail` reads it.** Importing `businessEmail` trips lane 1's
   `funding/email-paths.test.ts` (a file that gets a sender must be listed there; `/s/[token]/page.tsx` is, as "reads the reply-to address for
   the page"). I did not edit that lane 1 test. The page now reads `messaging_settings` and the connection the same way, with no sender, and
   the e2e proves the lines shown hash to the consent signing recorded. If the controller prefers one source: a one-line CHECKS_ONLY entry
   for `src/app/(public)/d/[token]/page.tsx` in that lane 1 test, and the import back.
3. **Too many tries (§11.5) cannot name the phone yet.** The /apply page may not use the service role (lane 1's `admin-client-guard`) and
   `intakePage` returns no phone, so past the limit it says "Too many tries. Please try again in an hour, or call us at the number below."
   over the footer line, which carries the broker's number (or "…try again in an hour." with no footer). §11.5's exact words need
   `intakePage` (lane 1) to return the phone. I read bar (a)'s "the day's limit" as the link's 3-a-day email limit, which the route already
   answers with Check your email; the take limit keeps §11.5's own answer.
4. **Step 4 has one statements card, "Last 3 months".** The online application's link holds one `bank_statements` request, and a request
   takes one upload, so one card per month needs per-month requests (lane 1's `funding_link_make`).
5. **The preferences save always writes both answers** (`link_preferences_set` takes both). On step 2, for a question with no held box it
   sends what is on record (granted is yes, anything else no), so with nothing on record it writes a revoked row for that channel. A held box
   kept ticked when the other is unticked is written as a granted row from the portal before step 2 (evidence "portal preferences"), not
   step 1's evidence plus the confirm. The footer's save of a ticked held box does the same.
6. **Coming back to the steps:** other owners are not shown again (the view returns none; posting step 2 again adds none unless typed);
   "Not sure" and "Working capital" both come back as "Not sure" (both save no product); the business-purpose box comes back ticked once
   step 3 was saved.
7. **`link-post.ts`** now returns a refusal's status, code and body (for 400 and 409) beside the message; callers that read only `message`
   are unchanged.
8. **The staff form:** no DBA question (companies have no DBA field in the pack, and `createCompany` refuses unknown keys); three actions,
   not one transaction (a second press reuses what was saved, and the message says which part was saved); no consent rows (a phone file has
   no boxes); only Active lenders are listed; the notes' summary comes from `intakePage` (lane 1, the service role, by the client's booking
   slug) after `getClient` shows the viewer reaches the client. Nothing links to FUND/apply yet: Funding HQ's New deal moves there with F1-9.
9. **`src/lib/nav.ts`** is in neither lane's file list. `tests/unit/nav.test.ts` needs every app page to have a menu home, so Funding HQ
   gained `also: [/funding/apply]`.
10. Lane 1 code read only, never edited: `intake.ts`, `intake-server.ts` (`intakePage`), `match.ts`, `signing/disclosure.ts`,
    `automation/needs.ts` (`connectionProviders`), the `/d` routes, the members' actions.

## Fix round 1 (EN707)

Same implementer, lane 2, from 70069391, after `task-f1-4-review.md` and rulings EN707 and EN708. I2, M2 and concern 3 are lane 1 carries
(C448 for I2), not touched here; `nav.ts` is recorded as a stated exception.

**Commits** (backup `origin/feat/lane2-f1-4` fast-forwarded 70069391..9bf5651c, no force)

| Hash | Subject |
|---|---|
| f71a3b5d | test(funding): F1-4 fix round 1 (EN707, EN708) failing first: a footer No stands on step 2, held boxes leave once written, bad UTM values dropped, the staff form saves edits, the reply-to from businessEmail |
| 9bf5651c | fix(funding): F1-4 fix round 1 (EN707, EN708): a footer No stands on step 2, held boxes leave once written, bad UTM values dropped, the staff form saves edits, the reply-to from businessEmail |

Package: `task-f1-4-package-fix-1.diff` (`git diff 70069391..HEAD -- . ':!.superpowers' ':!.claude'`): 17 files, +240 -75. All lane 2
except the one line EN708 names in lane 1's `tests/unit/funding/email-paths.test.ts`.

**Each item**

| Item | Fix | Where |
|---|---|---|
| I1 | `ApplicationSteps` keeps what is on record for the two choices in state (`onRecord`, from the page's values at load). The footer's save now reports what it sent and which held boxes were ticked (`onSaved`); the page stores it (`recordAfterSave`). Step 2's preferences save states the current record for a question with no held box (`recordedAnswers(onRecord)`), and moves it too; once step 2 confirms the boxes still ticked, they are granted on record (`recordAfterConfirm`). The footer's questions start from the record again each time it changes (each fieldset is keyed on it). Unit: the helpers, and the review's case end to end (texts granted at load, footer No, step 2 unticks marketing: texts No is sent). E2e (`funding-apply.spec.ts`): texts are agreed on record (staff's consent card stands in), the footer starts on Yes, the applicant says No and saves; step 2 unticks the marketing box and continues; the posts are footer preferences, new-link, step 2 preferences, answers; **no sms or email-marketing grant is written after the footer's No**; at the end email marketing, sms and voice marketing are all revoked (EN684). | `apply/held.ts`, `apply/application-steps.tsx`, `portal-footer.tsx` |
| M1 | /apply keeps a UTM value only when step 1's own schema field takes it (`step1Schema.shape[key].safeParse`); a card or SSN shape is dropped, the others go with the form. Done in lane 2. | `src/app/(public)/apply/[client]/page.tsx` |
| M3 | "Choose yes or no for each." shows only over a question the panel asks. The footer's held boxes say "They are not confirmed yet. Untick any you do not want, then save." (step 2 keeps "…the rest start when you continue."). A box a save wrote leaves the held list (`heldAfterSave`): a save writes the texts row and the marketing box's email row either way and the voice row only with a no (EN684), so only a ticked marketing box's voice row stays held, for step 2 to confirm. `HeldGroup` gains its `channels`. Words through lane 1's claims check (templates.test.ts passes). | `held.ts`, `held-boxes.tsx`, `portal-footer.tsx`, `steps.ts`, `link-copy.ts` |
| M4 | Re-save the edits: a second press keeps a saved company or contact while its answers are the same and saves staff's edits on that same record otherwise (`staffPlan`; `updateCompany`, `updateContact`), so the deal never goes out with a company or contact staff have since corrected. The review's second half (a client's own required custom fields the form does not ask) is not in EN707's M4 and is unchanged. | `apply/staff.ts`, `apply/staff-form.tsx` |
| Concern 1 (EN708) | `/d/[token]/page.tsx` imports lane 1's `businessEmail` for the reply-to address again; the lane 2 copy is deleted. The named one-time exception: exactly one CHECKS_ONLY line, `"src/app/(public)/d/[token]/page.tsx": "reads the reply-to address for step 5's e-records disclosure (Task F1-4, EN708)"`, in `tests/unit/funding/email-paths.test.ts`; no other lane 1 edit. The e2e that hashes the shown lines against the recorded consent passes. | the page, the test line |

**Tests (exact counts)**
- **Failing first** (f71a3b5d): 7 files run, 6 failed; **13 failed, 69 passed (82)**. The e2e step was committed with them; its red is mutant
  Y7 below.
- **My unit files after:** apply-steps 16, apply-page 7, application-steps 13, staff-apply 8, portal-page 10, link-page 25, email-paths 3,
  plus templates, vault/link and admin-client-guard: 10 files, 159/159.

**Mutants** (one per fix, each applied alone and restored; all killed)

| # | Mutant | Killed by |
|---|---|---|
| Y1 | I1: a save's texts No not kept on record (`recordAfterSave` always grants texts) | apply-steps, 2 failed |
| Y2 | M1: a UTM value the schema refuses still goes with the form | apply-page, 1 |
| Y3 | M3: "Choose yes or no for each" over no question | link-page, 1 |
| Y4 | M3: a box a save wrote stays held | apply-steps, 1 |
| Y5 | M4: a saved part kept after staff edited it | staff-apply, 1 |
| Y6 | EN708: the disclosure's reply-to not businessEmail's | portal-page, 1 |
| Y7 | I1 in the page: step 2 states the record from page load again | e2e funding-apply, 1 failed (an sms grant written after the footer's No), under the lock |

A seventh unit mutant (dropping the `businessEmail` call but keeping its import) survived `email-paths.test.ts`, as it should: that lane 1
guard keys on the name in the source, not on the call. It is not one of this round's rules and is not counted.

**Scoped gate** (lock "lane2 F1-4 fix 1 2026-11-09T03:18:40Z", taken with noclobber when free, held without a gap through the last e2e run,
released 03:27:47Z; run under EN688)
- Before the e2e: `supabase db reset --local` (exit 0), `seed:packs` (14 packs), `.next` cleared, port 3200 free.
- **Whole unit suite, once** (03:19:22Z-03:20:05Z): 427 files, **9,916/9,916**.
- **Typecheck** (`.next` cleared): exit 0. **Lint:** exit 0, 0 errors, the 2 known warnings in untracked `.superpowers` mocks.
- **E2e** (`.next` cleared, `--workers=1`, about 03:21Z-03:26:16Z): **19/19 passed** first run: document-link 9, funding-apply 3,
  funding-portal 7.
- Then mutant Y7 under the same lock (funding-apply alone: 1 failed as wanted, 1 did not run, 1 passed); the file restored.
- **C420:** the runs rewrote 3 tracked f1-5a screenshots (`close-dialog-390`, `closed-390`, `preferences-390`); restored with
  `git checkout --`, nothing committed.

**Flakes (EN688):** none.

**Screenshots:** `LEDGER\design\built\f1-4\` refreshed from these runs; `preferences-held-390.png` now shows the footer's own held hint and
no "Choose yes or no for each".

**Notes**
- The e2e now reaches step 2 with the texts box no longer held (texts agreed on record), so it unticks the marketing box there; the path
  where step 2 confirms a box left ticked is covered by unit tests (`recordAfterConfirm`, `preferencesToSave`) and lane 1's pgTAP, no
  longer by this e2e.
- The review's M4 second half (refusals for a client's own required custom fields the form does not ask) stays as it was: EN707 named only
  the edits.
