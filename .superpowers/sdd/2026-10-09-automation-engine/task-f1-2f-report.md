# Task F1-2f report: portal reads 2 (lane 1, EN720)

Implementer: fresh opus, lane 1 (`C:\Users\Renan\Desktop\AI CRM Platform Automations`, local `feat/automation-engine`, stack 553xx).
Base `06fb78c3` (origin feat, Merge F1-3b, holds Merge F1-4). The controller's ledger commits (`9e6ac9f8`, `cc7b3307`, `3ea21318`) landed on the
branch while I worked; none of mine touch `.superpowers/`. Status: DONE, for review.

## Commits (in order)

| Hash | Subject |
|---|---|
| `c08a002f` | test(funding): F1-2f C441 and C445 failing first: the text signed kept at sign, the portal's offer figures |
| `a9eaf4e5` | feat(funding): F1-2f C441 and C445: the text signed kept at sign and given back; the portal's offer figures |
| `f8a77a1c` | test(funding): F1-2f C448 failing first: portal signing's own e-records disclosure |
| `0744909d` | feat(funding): F1-2f C448: portal signing's own e-records disclosure, version 3 |
| `ad4fd0ee` | test(funding): F1-2f C449 failing first: no /d/ or /apply client module reaches the module registry or the tool words |
| `864876cd` | refactor(funding): F1-2f C449: fold in an import-free module, so /d/ and /apply scripts carry no module registry |
| `6d4fc3c7` | test(funding): F1-2f C450 failing first: the application page's facts carry the business's phone |
| `8a10c1b2` | feat(funding): F1-2f C450: intakePage returns the business's phone |
| `0f3dc96a` | test(funding): F1-2f C452 failing first: the preferences save takes null as leave it as it is |
| `1d24fbed` | feat(funding): F1-2f C452: the preferences save takes null as leave it as it is |
| `cb7ccb10` | test(funding): C459: the statement worker's temp check looks at its own temp folder only |

Package: `task-f1-2f-package.diff` (`git diff 06fb78c3..HEAD -- . ':!.superpowers' ':!.claude'`): 27 files, +1,021 -60.
Backup: `origin/feat/lane1-f1-2f`, a new branch pushed at `cb7ccb10` after the gate (no open failure). feat, main and staging untouched.

## Bar and carries, item by item

**(a) C441, the exact text signed, kept at sign.** Migration `supabase/migrations/20261109110024_funding_f1_signed_text.sql` (from
`npx supabase migration new funding_f1_signed_text`):
- `private.funding_application_texts (client_id, request_id, original_sha256, lines text[], kept_at)`, primary key and foreign key
  `(client_id, request_id)` to `signing_requests` (on delete cascade), 1 to 1,000 lines, no null line. In schema private, revoked from
  `public, anon, authenticated, service_role`: no API role reads or writes it; only its definer writes it and `link_portal_view` reads it.
- `public.link_application_text(p_client_id, p_token_hash, p_request_id, p_lines text[])`, service role only, `search_path = ''`: the link
  through `private.document_link_take` and `private.link_application_check` (the same refusals as `link_application_sign`: link not found,
  not a funding file, no open file, no application to sign, already signed); the request must be this link's own unsigned application
  request (its deal, its contact, that contact its one signer, status sent or viewed) or 22023 "not this link's application to sign"; each
  line 1 to 20,000 characters with no control character, at most 200,000 in all, or 22023 "not a text"; a sensitive number (SSN, ITIN,
  card) refused with CR020 through `private.sensitive_kind`. Upsert on the request: a later try of the same unsigned request (a reuse)
  keeps that try's text.
- `private.funding_application_text_frozen` (trigger before update): once the request is signed its text never changes, whoever writes.
  Deletes are left to the cascade.
- **What is kept** (the route, `src/app/(public)/d/[token]/sign/route.ts`, after `link_application_sign` and before `link_authorize`, the
  signer token, the consent and the signature, so no signature stands without its text; a failure to keep signs nothing):
  `signedApplicationText` (`src/lib/vault/link.ts`) of (1) the application's own words as its PDF prints them (`composeApplication` now also
  returns `applicationText`, the lines of the same answers whose bytes give the request's `original_sha256`; identity numbers only as
  "on file, ending 1234"), (2) each box ticked with it, in its published words (title, body by line, blank lines dropped) and its scope in
  words, (3) `LINK_COPY.eRecords`, `LINK_COPY.eRecordsMore` and the disclosure lines `consentStep` hashes (`portalDisclosure`), (4)
  `LINK_COPY.smallPrint`. Never the deal's current fields: it is composed once, at the sign. A needed box with no published words is now
  refused (BOXES), since the page cannot show it.
- **Reading choice (for the controller):** "the application page's text as step 5 showed it" is kept as the signed document's own words plus
  step 5's own parts, not lane 2's "Review answers" list. That list is rendered in lane 2's component and is a summary of the same answers;
  the document is what the signature binds and the only text tied to the PDF's SHA-256. See concern 2: step 5 does not show the
  certification the document carries.

**(b) The view.** `link_portal_view` re-created from its body in `20261109000100_funding_f1_stip_off_link.sql` (diffed: only the new
`applications` key and its variable are added; every guard kept). `applications`: each `funding_application` request of the deal signed by
the link's contact (exactly `file.signed_at`'s rule), oldest first, `{request_id, signed_at, text}` with `text` the kept lines or null for a
signature made before this task (no View). Only while the deal is still the link contact's (inside the same `v_deal` check as `file`), so a
client sees only their own link's applications. `PortalView.applications: { requestId; signedAt; text: string[] | null }[]`
(`src/lib/vault/link.ts`). Staff: nothing new; they see the application through the deal as today (the signed PDF).

**(c) C445, the portal's offer figures.** `OfferView.stated` (`src/lib/funding/offers.ts`): `lenderFeesCents, payoffCents, termText, factorRate,
aprBp, aprBasis ("stated" | "estimate" | null), holdbackBp`, raw as the lender states them, null when not stated. The link's read
(`OFFER_COLUMNS` in `link.ts`) adds exactly `STATED_COLUMNS`; never `basis_amount_cents` or any commission (none is on the offer; the
commission estimate needs the money grant's `lender_commission_rules`, which the link never reads). Existing `figures` unchanged.

**(d) Tests.** pgTAP `supabase/tests/funding_f1_portal_reads_2.test.sql` (new, 39: C441 1 to 31, C452 32 to 39) and
`funding_f1_reads.test.sql` (the view's keys gain `applications`). Unit: `tests/unit/vault/link.test.ts` (portalView's applications,
`signedApplicationText`, C449's guard, C452's route), `tests/unit/funding/offers.test.ts` (offerView and linkView's stated figures and
absences), `tests/unit/funding/sign-route.test.ts` (kept before any write, a failure signs nothing, a box with no words refused).
Integration: `funding-signing.test.ts` (the kept text through `portalView` after a real portal sign, tied to the request's SHA-256, no full
number), `offers.test.ts` (the stated figures read from the database; no basis amount). **pgTAP for the offer read:** the read is a
TypeScript select through the service role and no SQL changed for it, so its fields and absences are tested in unit and in integration
against the database, not in pgTAP.

**C448 (release condition), portal signing's own disclosure.** `PORTAL_DISCLOSURE_VERSION = 3` and `portalDisclosureText({name, email,
phone})` in `src/lib/signing/disclosure.ts`; version 2 (`disclosureText`) is unchanged for the signer link (/s/). Recorded and hashed as
today: `signing_consent` keeps the version and the SHA-256 of the lines (no SQL change: it accepts any version from 1). `consentStep` takes
the disclosure the caller showed; the portal's sign route passes the same lines it keeps in the signed text (C441), so the consent record,
the kept text and (once lane 2 shows them) the page are one text. `portalDisclosure(db, business)` (`src/lib/signing/steps.ts`): the email
is the reply-to address signing's emails use (as version 2's), the phone is the one the funding footer shows (the broker profile's, else the
first location's: `fundingPhone`, `loadFundingContact` in `src/lib/funding/footer.ts`). Version numbers are shared by the two texts, so a
recorded version names one text. Old signatures keep their recorded version and hash. No paper-request route was needed: the words say
what the portal does today. Lane 2's step 5 change is only showing the new lines (concern 1).

Before (version 2, `disclosureText`, what step 5 shows and the portal recorded until now):
1. You can have this document on paper instead of signing it electronically.
2. You can change your mind at any time before you sign by choosing "Ask for paper instead". There is no fee. {business} will then send you
   the document on paper, and this link will stop working. Declining stops this document for everyone who signs it.
3. Your agreement covers this document only.
4. To withdraw your agreement or to change the email address {business} has for you, reply to {reply-to address}. (With no address: "reply
   to the email that brought you this link".)
5. After you sign, {business} will give you a paper copy of the signed document free of charge if you ask for one.
6. You need a device with a current web browser, access to this email address, and a way to open and save PDF files.

After (version 3, `portalDisclosureText`, the portal's own; {ask} is "email {email} or call {phone}", or the one of the two that is set, or
with neither "reply to the email that brought you this link"):
1. You can have this application on paper instead of signing it electronically.
2. You can change your mind at any time before you sign: do not sign here, and {ask} to ask for paper instead. There is no fee. {business}
   will then send you the application on paper.
3. Your agreement covers this application only.
4. To withdraw your agreement or to change the email address {business} has for you, {ask}.
5. After you sign, {business} will give you a paper copy of the signed application free of charge if you ask for one: {ask}.
6. You need a device with a current web browser, access to the email address {business} has for you, and a way to open and save PDF files.

Example with both set: "…do not sign here, and email office@bright.example or call (407) 555-0100 to ask for paper instead. There is no
fee. Bright Plumbing will then send you the application on paper." Pinned hash (placeholders `{business}`, `{email}`, `{phone}`):
`1fd3a8601c865e7b2a6a2507768a604ff4041b63f6f488e69f5ce1268b46e9fc` (version 2's pin unchanged). What changed in meaning: nothing for paper,
its fee, the scope, withdrawal, the paper copy and what you need; removed are the control, the stopping link and "everyone who signs it",
which the portal does not have (one signer); added are the business's email and phone for each ask. The claims check passes on the lines.

**C449, word lists out of /d/ and /apply scripts.** `fold` moved from `src/lib/proposals/modules.ts` to the new import-free
`src/lib/fold.ts`; `modules.ts` re-exports it (so `normalise`, `claims.ts` and every other caller are unchanged) and `intake.ts` imports it
from `fold.ts`. The application's browser code no longer reaches the module registry. Guard (`link.test.ts`, C449): from the /d/ page, its
error page and the /apply page, every client module they render (found by the walk: step one, the steps, the sign step, the link page, the
footer and the rest) reaches neither `modules.ts` nor `claims.ts`. **Choice:** `sensitive.ts` stays in those scripts (concern 4).

**C450.** `IntakePage.phone` (`src/lib/funding/intake-server.ts`): the business's phone as its footer shows it (broker profile's, else the
first location's, formatted), null with neither, from the same single read of the broker profile (`loadFundingContact`).

**C452.** Migration `20261109111847_funding_f1_preferences_keep.sql` re-creates `link_preferences_set` from its body in
`20261108091750_funding_f1_held_read_fix.sql` (diffed: only the null refusal goes and the loop skips a null answer; the held calls box
follows the email answer, so it is left as it is too); same signature and grants; gen:types unchanged. The `/preferences` route takes
`boolean | null` for each answer (anything else is still Not found) and `savePreferences` passes it on. pgTAP: an opt-out made between page
load and save (the unsubscribe link's revoked row) stands when step 2 saves with that question null; both null writes nothing; a yes asked
for is written; a null is never written as a no.

**C459 (EN722, added mid-task, test-only).** `tests/integration/funding-statements.test.ts` asserted that nothing new appears anywhere in the
machine's temp folder while the worker runs, which another program's `labbot-preview-transcripts-*` folders broke. The worker call now
runs with the test's own empty temp folder: TMPDIR, TMP and TEMP point at a fresh `mkdtemp` folder (`os.tmpdir()` reads them on each call;
the test asserts `tmpdir()` is that folder), restored in a `finally`, and the folder must still be empty at any depth, then is removed. The
worker writes no temp file by design, so there is no worker prefix to filter on; the injected folder keeps the check's purpose. Mutant C1
(the worker writes the statement to `os.tmpdir()` during the read) fails the test (1 of 9); the files that mutant wrote into the real temp
folder from the file's other tests (14 `plain-<n>.pdf`, content "plaintext") and its one leftover `statement-worker-*` folder were removed,
nothing else.

## Scope

All lane 1: the two migrations; `src/lib/database.types.ts` (only `link_application_text`, merged into the committed file so no
line-ending change); the signing path's server code (`sign/route.ts`, `signing/steps.ts`, `signing/disclosure.ts`,
`funding/application-server.ts`); `src/lib/vault/link.ts`; `src/lib/funding/offers.ts`; the `/preferences` route; `intake-server.ts`;
`funding/footer.ts` (the shared phone); `intake.ts`, `proposals/modules.ts` and the new `src/lib/fold.ts` (C449); pgTAP, unit,
integration (C459's `funding-statements.test.ts` included). No lane 2 file, no screen, no e2e file, no signing definer, nothing staged
from `.superpowers/`.

## Tests (exact counts)

Run under EN688 (no quiet-machine wait). Migrations applied with `npx supabase migration up --local` on the lane 1 stack (no db reset).

| Run | Result |
|---|---|
| pgTAP, my files: `funding_f1_portal_reads_2` (new), `funding_f1_reads` | 39/39, 64/64 |
| test:db, 39 files: every funding, signing, vault and link file plus access, authorizations, document_links, link_tokens, rls and schema | 39 files, 2,278 tests, PASS |
| unit, my files: link 28, offers 55, sign-route 11, disclosure 7, portal-disclosure 2, intake-server 3; also email-paths 3, admin-client-guard 33, portal-page 10, apply-page 7, intake 10, claims 127, modules 22, application-pdf 9, mail-footer 5 | all pass |
| **whole unit suite, once, under the lock** (13:01:30Z-13:02:15Z) | 434 files, **10,008/10,008** |
| **integration under the lock** (NODE_OPTIONS=--max-old-space-size=4096, 13:02:19Z-13:04:28Z): document-link, funding-hq-files, funding-hq-reads, funding-intake, funding-messages, funding-money, funding-signing, funding-statements, offers, partner-documents, signing, signing-bulk, signing-fields, signing-handoff, signing-signers, signing-staff, signing-write, vault | 18 files, **124/124** |
| C459: `funding-statements.test.ts` alone under the lock (13:04:31Z-13:05:12Z) | 9/9; no `statement-worker-*` folder left in the temp folder |
| typecheck (`.next` cleared, `npm run typecheck`) | exit 0 (run after the last commit) |
| lint | 0 errors, the 2 known warnings in untracked `.superpowers` mock files |
| gen:types | only `link_application_text` (merged into the committed file; the C452 migration changes no type) |

Lock `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`: a background until-loop took it atomically (noclobber) with
"lane1 F1-2f 2026-11-09T13:01:23Z" once lane 2's Merge F1-9 released it; held without a gap through the unit and integration runs; removed
(mine only) at 13:05:15Z. No e2e run (EN501; the brief names none, and no screen or e2e file changed), so no C420 screenshots to restore.

**Flakes:** none. Every run passed first time.

**Not run:** db reset, the whole test:db, the whole integration suite, build, any e2e (EN501). Lane 2's e2e line that hashes the shown
disclosure will now fail (concern 1); I did not run it.

## Failing first

| Item | Before the code |
|---|---|
| C441, C445 (`c08a002f`) | pgTAP portal_reads_2 planned 29, ran 0 (`link_application_text` did not exist); funding_f1_reads 1 of 64 failed (keys); unit link 3 of 26, offers 2 of 55, sign-route 3 of 11 failed; integration funding-signing 1 of 7, offers 1 of 8 failed |
| C448 (`f8a77a1c`) | unit disclosure 3 of 7, portal-disclosure 2 of 2, sign-route 1 of 11 failed; integration funding-signing 2 of 7 failed |
| C449 (`ad4fd0ee`) | unit link 1 of 27 failed (`application-steps.tsx` reaches `modules.ts`) |
| C450 (`6d4fc3c7`) | unit intake-server 1 of 3, integration funding-intake 1 of 14 failed |
| C452 (`0f3dc96a`) | pgTAP portal_reads_2 5 of 37 failed (32, 34 to 37; 33 holds before and after); unit link 1 of 28 failed |

Later guards, each added with its implementation to kill a surviving mutant: pgTAP "the same applicant's request on another file" (S3),
"a request no longer open (expired)" (S4), "a question left null is never written as a no" (K2). One test fix after failing first: C448's
"no control the portal lacks" check matched the plain words "to ask for paper instead"; it now looks for the quoted button name.

## Mutants (one per rule; each alone, the file put back; SQL: the migration's own body with one change, applied in one transaction after
dropping what it made, then the pgTAP file, then a rollback; a baseline run with no change passes)

SQL, C441 (`funding_f1_portal_reads_2.test.sql`):

| # | Mutant | Killed by |
|---|---|---|
| S1 | the kept text granted to the service role | test 1 |
| S2 | the definer granted to members | test 2 |
| S3 | the request of the link contact's other file accepted (no deal check) | test 8 (after its guard) |
| S4 | a request no longer open accepted | tests 15, 16, 20 (after its guard) |
| S5 | an empty text taken | test 10 |
| S6 | a control character taken | tests 12, 16 |
| S7 | no sensitive-number check | tests 13, 14, 16 |
| S8 | a later try does not replace the unsigned text | tests 20, 25 |
| S9 | the freeze dropped | tests 23 to 25 |
| S10 | view: a signature from before this task left out | test 26 |
| S11 | view: a request someone else signed listed | test 26 |
| S12 | view: applications of a deal no longer the link contact's | test 30 |
| S13 | view: `r.status = 'signed'` dropped | **survived, equivalent**: an application has one signer, and the kept `g.status = 'signed'` clause (file.signed_at's rule) holds exactly when the request is signed |

SQL, C452:

| # | Mutant | Killed by |
|---|---|---|
| K1 | a null answer refused again | tests 32, 34 to 39 |
| K2 | a null read as a no | test 39 (after its guard) |
| K3 | a null read as a yes (the page's record) | tests 33, 37 |
| K4 | the held calls box revoked with an email answer left null | test 34 |

TS (one textual change, the named file run):

| # | Mutant | Test | Result |
|---|---|---|---|
| T1 | C441: the text kept after the permissions | unit sign-route | killed (2) |
| T2 | C441: a text not kept still signs | unit sign-route | killed |
| T3 | C441: a box with no words signed with | unit sign-route | killed |
| T4 | C441: the kept text without the disclosure | unit link | killed |
| T5 | C441: a box's blank lines kept | unit link | killed |
| T6 | C441: the kept text without the box's scope | unit link | killed |
| T7 | C441: the document's words not kept | unit sign-route | killed |
| T8 | C441: portalView drops the text | unit link | killed |
| T9 | C445: the APR basis passed through whatever it is | unit offers | killed |
| T10 | C445: offerView carries no stated figure | unit offers | killed (2) |
| T11 | C445: the link's read does not ask the stated columns | integration offers | killed |
| P1 | C448: the portal route consents to signing's own text | integration funding-signing | killed |
| P2 | C448: the text names the control the portal lacks | unit disclosure | killed (3) |
| P3 | C448: the portal's text keeps version 2's number | unit disclosure | killed |
| P4 | C448: the phone left out | unit portal-disclosure | killed |
| P5 | C448: consentStep ignores the disclosure it is given | unit portal-disclosure | killed |
| P6 | C448: no fallback to the first location's phone | unit portal-disclosure | killed |
| P7 | C448: with neither email nor phone, no way to ask | unit disclosure | killed |
| W1 | C449: intake.ts takes fold from the registry again | unit link | killed |
| H1 | C450: intakePage gives no phone | unit intake-server | killed |
| H2 | C450: the phone without its location fallback | unit intake-server | killed |
| R1 | C452: the route refuses null again | unit link | killed |
| R2 | C452: a missing answer taken as null | unit link | killed |
| C1 | C459: the worker leaves the plaintext in a temp file | integration funding-statements | killed |

Totals: SQL 16 of 17 killed, 1 equivalent; TS 24 of 24 killed. Not mutated (structural): the absence of the basis amount and commissions
(OFFER_COLUMNS names its columns and offerView builds a fixed shape; a select of `basis_amount_cents` alone would still not reach the view).

## Concerns

1. **Lane 2 shows the new disclosure; until then the page and the record differ.** The route now records version 3, while
   `src/app/(public)/d/[token]/page.tsx` still shows `disclosureText` (version 2). So (a) `tests/e2e/funding-apply.spec.ts:341-348` (the
   lines shown hash to the recorded consent) will fail on any feat holding F1-2f until lane 2 changes (line 312 still passes: it reads the
   page); (b) a portal signature made in that window records the portal text, not the one shown. Lane 2's change: pass
   `(await portalDisclosure(db, link.business)).lines` (from `@/lib/signing/steps`) as `disclosure`, drop the page's `businessEmail` read,
   update the e2e's line 312 words, and then the one `CHECKS_ONLY` line for that page in lane 1's `tests/unit/funding/email-paths.test.ts`
   becomes stale (it must go, a named exception like EN708). Best landed with Merge F1-2f or right after it, before any whole e2e; F1-10's
   brief already holds C448's lane 2 part.
2. **Step 5 does not show what the signed document says.** The PDF the applicant signs carries the owners and shares, "SSN/EIN: on file,
   ending 1234" and the certification ("The facts above are true and complete to the best of my knowledge."); step 5 shows only the
   heading, Review answers (a summary) and the boxes. The kept text is the document's words (what is signed), so View will show the
   certification the page never showed. For lane 2 (F1-10): show the document's lines on step 5 (they are `composeApplication(...).text`),
   or the controller rules the page's own summary is enough.
3. **Staff-sent applications keep no text.** An application staff email and the applicant signs on /s/ (signing's page, the PDF in its
   frame, signing's version 2) gets `text: null` (no View), like a signature before this task. Keeping it would mean the document's words at
   the staff send plus the /s/ consent's lines; not done (bar (a) defines step 5's text).
4. **C449: `sensitive.ts` stays in the /d/ and /apply scripts.** The steps' schemas refuse identity and card numbers in the browser
   (lane 2's staff form shows "Keep identity and card numbers out of this field", and the apply page drops a UTM value the schema refuses,
   F1-4's M1, both tested in lane 2). Those are the same patterns the server and the database run, not words. Dropping them from the
   browser would need lane 2 changes (the server would answer with field errors instead). The guard holds the two real lists out
   (`modules.ts`, `claims.ts`); the older link-page guard still keeps all three out of `link-page.tsx` and `error.tsx`.
5. **Two migrations** (C441 and C452), since a committed migration is never edited and C452 has its own commits (as EN702 accepted for F1-2b).
6. **Offer "number over text".** `OfferView.stated` holds the new numbers raw; their text counterparts (fees, holdback, rate as text, term in
   months) reach the page only as `figures` rows. F1-10's "number over text, as stated" can pair them by label, or ask lane 1 for the raw
   text fields too.
7. **Disclosure contacts.** The email is the connected account's reply-to (as version 2), not the broker profile's email the specialist
   card shows; the phone is the footer's. With neither set the text falls back to "reply to the email that brought you this link", as
   version 2 does.
