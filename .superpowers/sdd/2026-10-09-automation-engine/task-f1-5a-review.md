# Task F1-5a review (fresh reviewer, 2026-11-08)

Lane 2, `feat/lane2-f1-5`, base a4554263, head 30d68ca8 (3 commits, 16 files, +811 -128). Read: the F1-5 brief, EN677, EN679, C416,
C423, C430; spec §13, §17.7, §20, §23 (F1-5a row, lane table, stated exceptions); the report (both sections) and the package; every
changed file in full; lane 1 read only: `src/lib/vault/link.ts`, the `/d/[token]` route handlers (close, new-link, preferences, answers,
details, offers), and the SQL of `link_close_file`, `link_new_link_request`, `link_preferences_set`, `private.link_system_email`.

## Verdict

**Fix round needed: one Important finding (I1), a copy and markup change in lane 2's own files.** Everything else is Minor. The rest is well
built: C416 is clean, the dead-link page is the same for every token, the dialog is native and right, and nothing new reaches a URL or a log.

## Findings

### Important

**I1. The texts question turns texts on with no rates or STOP words.**
- Where: `src/lib/funding/link-copy.ts:135` (`prefTexts: "Texts about your file"`), drawn at `src/components/funding/portal-footer.tsx:15-18` and `:51-73`.
- What is wrong: "Yes" on this question makes `link_preferences_set` write an `sms` / `transactional` / `granted` consent row. So this is a
  text opt-in, and the client sees only four words. The spec's own opt-in for this same consent (§10, step 1) reads "Text me status
  updates about this application. Message and data rates may apply. Reply STOP to stop. Not required to apply." The portal's
  preferences are a third place to opt in, and the only one without those words. The funding-offer-policy memory says the text rules
  protect Trifecta's A2P approval, and carriers check opt-in wording.
- Failure: a funding client says Yes on the portal. Status texts start going to a number whose opt-in never said rates may apply or how
  to stop. A carrier or A2P audit of the opt-in flow finds a capture point that is missing the required disclosure.
- Fix: one new LINK_COPY line under the texts legend, tied to the fieldset with `aria-describedby`, for example "Status updates about your
  file only, never offers. Message and data rates may apply. Reply STOP to stop." Keep the legend as it is. Add a unit assertion that the
  form shows the line and that it passes the claims check (templates.test.ts already covers the claims check). No lane 1 change.

### Minor

**M1. The footer's funding question and Close my file show on credit-repair links (implementer's concern 2; carried as C430).**
- Where: `src/components/funding/link-page.tsx:456`, `portal-footer.tsx:147-163`, `page.tsx:35`. `isFundingPack` (src/lib/funding/authorizations.ts:30)
  gives the vault, and so `/d/` links, to credit-repair clients too.
- Failure: a credit-repair client's consumer opens a document link. They are asked "Emails about other funding options for your business".
  The funding-offer-policy memory says never offer funding to consumers. A Yes records an email-marketing consent under funding words.
  Close my file also moves a credit-repair deal to its first lost stage.
- Weighing: the page has no pack data today, and EN679 sent the pack check to F1-2e and F1-5b. Credit repair is on hold, and nothing
  reaches main or staging before Renan says so (EN383). So this is acceptable to merge **only with a release condition: F1-5b (C430) lands
  before feat goes to staging or main.** If the controller wants it closed now, page.tsx would need one `clients.pack_key` read. That is a
  new read, so it needs the controller's ruling (the brief says hand back for new data).

**M2. Close my file shows on a deal that is no longer open, and its refusal gives the wrong reason.**
- Where: `page.tsx:35` (`canClose = opportunityId !== null`); the refusal words come from `link-post.ts:22`.
- What is wrong: `link_close_file` only closes an open deal. On a funded (won) or staff-lost deal whose link still works, it returns
  22023, the route answers 404, and the dialog says "This link has expired or was turned off. Ask the person who sent it for a new one."
  But the page is plainly working.
- Fix: in F1-5b, show Close my file only while the deal is open (F1-2e gives the deal status). Nothing is needed now: no data changes.

**M3. The new posts have no catch, so a bad reply leaves the button stuck.**
- Where: `portal-footer.tsx:40`, `:104`, `:179`.
- What is wrong: `post()` catches network errors, but it awaits `response.json()` on any 2xx. A 200 that is not JSON (a proxy or
  firewall page) makes it throw. `busy` then stays true: the button stays disabled and no message shows. The older callers in
  link-page.tsx guard against this with `.catch` or try/catch; the three new ones do not.
- Fix: add `.catch(() => ({ ok: false as const, message: <the failed words> }))` as `Authorizations` does, or catch the JSON parse once
  inside `post()`.

**M4. The Close dialog can be dismissed while the close is posting.**
- Where: `portal-footer.tsx:116-139`.
- What is wrong: Escape and Keep my file open still work while `busy`. If the post then fails, the error lands in a closed dialog and the
  client sees nothing. If it succeeds, the page still shows the closed state, so that case is fine.
- Fix: add `onCancel={(e) => { if (busy) e.preventDefault(); }}` on the dialog and `disabled={busy}` on Keep.

**M5. A half answer does not show which question is missing.**
- Where: `portal-footer.tsx:51-58`; message at `link-copy.ts:138`.
- What is wrong: the missing group gets `aria-invalid` and focus, but there is no visible mark on it. Once focus moves away, nothing on
  screen says which of the two is unanswered (WCAG 3.3.1).
- Fix: a short visible line under the missing legend (for example LINK_COPY "Choose yes or no."), or a red legend when `aria-invalid`.

**M6. The closing line's count goes beyond EN677's split.**
- Where: `portal.ts:17-23` (`receivedLine`), `link-page.tsx:413`, `:453`.
- What is wrong: the closing line is part of bar (a), the file view, which EN677 gives to F1-5b. It is not in §23's F1-5a row. The words
  match §13.2, it is tested, and it does no harm. It also shows on credit-repair links.
- Fix: none needed. The controller rules whether to keep it now or move it to F1-5b.

**M7. Two test gaps.**
- (a) Nothing tests that `page.tsx:33` passes the portal's application and details flags. A mutant `nothingAsked(view, { application:
  { asked: false }, details: { asked: false } })` survives the unit and e2e suites. A link that asks only for the application would then
  say "Nothing to do here right now". Fix: one e2e or page-level case with an application-only link that does not show the words.
- (b) The new-link sameness test (document-link.spec.ts) posts only for an expired token and for "abc". "abc" is malformed, so it never
  reaches the database. A well-formed token that was never issued (the spec already has one, `Doc_link_fixture_token` padded) would test
  the database path too. Fix: add it to the loop at the test's last part.

**M8. The Preferences panel opens below Close my file.**
- Where: `portal-footer.tsx:151-159`.
- What is wrong: the destructive button sits between the toggle and the form it opens (see preferences-390.png).
- Fix: render the panel right after the toggle's row, or put Close my file after the panel. Low priority.

**M9. Stale comment at `tests/unit/funding/offers.test.ts:540`.** "The page still opens the disclosure first until F1-5 (C416)" is now
false. It is outside EN679's range, so it goes with the next lane 1 task that touches the file (already noted by the controller).

## The implementer's concerns, weighed

1. The offers.test.ts failure: closed by 30d68ca8. The hunk changes only old lines 549 and 552-555, inside EN679's 548-555. No other
   lane 1 file is touched.
2. Footer on credit-repair links: real (M1). Fine to merge only with the release condition.
3. Preferences cannot show what is on record: acceptable as built. Nothing is chosen for the client and both answers are explicit; the
   SQL writes a row only when an answer changes what is in force. The only risk: a client who forgot an earlier choice may flip it.
   F1-5b shows the state (C430).
4. "Acceptance itself happens with the lender" under the offers: fine for now; §13.2's sentence belongs to F1-5b.
5. "+1 555 555 0100": lane 1's `formatPhone`, as built.

## Checked and fine

- **(b)** An unfinished application keeps today's page. `nothingAsked` never counts a link that asks for the application or the identity
  numbers as empty (portal.ts:14, unit-tested, mutant M1 killed). Request kinds checked against the constraint (document, authorization,
  stip, offer, details, application): an `offer` request with no offer to show is correctly "nothing to do".
- **(c)** EN673's words exactly; the page drops steps and sections and keeps the footer.
- **(d) C416** `choiceFirst` and `offerDisclosureLead` are gone. Figures, the computed note and both choices show at once. View the
  lender's disclosure shows only with `hasDisclosure` and not on an expired offer. The server records a choice whether or not the
  disclosure was opened (offers/route.ts, EN661 m-7). The figures from the disclosure reply are no longer used. One nit, not a finding:
  the shared `busy` disables the choice for the second or two the disclosure takes to load.
- **(e)** The form posts only `{ emailMarketing, texts }` as booleans, which is exactly the route's zod schema. Nothing is pre-checked; a
  half answer is never posted (e2e watches POSTs); the consent rows are proven in e2e (`email marketing revoked`, `sms transactional
  granted`, source portal). No held boxes.
- **Close my file:** §13.6's words; a native modal dialog that starts on Keep my file open; Escape and Keep give focus back (e2e); it
  posts `{ confirm: true }` to the existing route; it shows only with a deal; the closed state takes focus. The deal turns Changed Mind,
  the link turns off, and a reload is the 404 page (e2e).
- **(g) C423** `portal: "Signed in the portal, no email sent"`, unit-tested.
- **(h)** not-found.tsx is the same page for every dead, expired, turned-off, never-issued or malformed token: a 404 status, the title
  "Documents", no business name, no word about why. The new-link route answers `{ ok }` whether or not anything was sent;
  `link_new_link_request` returns silently in every refused case, and `link_system_email` returns false at the daily limit without
  raising. Only a database failure gives a 500, for any token. No oracle found.
- **Security:** posts go to the existing routes under the page's own path, so no token is ever a prop. The `/d/` routes have no Origin
  check; the token is their only check, and that is unchanged. Bodies are size-capped before lookup. Errors show only LINK_COPY words;
  nothing is logged client-side. page.tsx passes the client only `empty` (a boolean) and the footer line, never `portalView`'s numbers or
  answers. The disclosure blob opens with `rel="noopener"`.
- **Next.js:** checked against node_modules/next/dist/docs. not-found.tsx takes no props and may render a client component; error.tsx's
  `retry` is this version's prop; page.tsx's `PageProps` and `cache` dedupe are unchanged.
- **React:** lazy state init, hoisted constants, no components defined inside components; `post` moved unchanged to link-post.ts;
  focus effects only where the DOM must update first.
- **Accessibility:** a radiogroup named by its legend; `aria-expanded` and `aria-controls` on the toggle; a status region for each
  result; phone buttons 44 px (e2e on every main button at 390); desktop targets 32 to 36 px; 320 px, 390 px and 200% text on the empty
  link; axe in every new e2e state. Heading order is right (h1, h2 sections, h3 items, h2 in dialog and status).
- **Words (§20, memories):** no AI, tool or vendor name; no promise; no state rule or warning; the email question says "for your
  business"; texts are about the file only; every new string is claims-checked by templates.test.ts. Nothing says "portal".
- **Tests:** I ran portal, link-page, signing-events and offers unit files: 4 files, 68/68 passed. The mutant list fits the rules, and M17
  removing dead code was the right call.
- **Lanes:** apart from offers.test.ts, every changed file is in lane 2's column or named by the brief (signing-events.tsx). The
  funding-hq.spec.ts change is in lane 2's column and needed by C416.

## Declined to judge

- `LINK_COPY.unavailable` on a live page's 404 ("expired or was turned off. Ask the person who sent it") does name a reason, but only
  to someone already holding a working page. It predates this task.
- The consent row's evidence string "portal preferences, link #N" records no text version. That is lane 1's SQL; I1 fixes only what the
  client reads.
- The new-link route's 500 for a database failure versus `{ ok }` for a malformed token is lane 1's, and gives no useful oracle.

## Not checked

- No e2e, typecheck, lint or whole unit run (not allowed here); I relied on the report's 38/38, 12/12 and 9,767/9,767.
- No browser or screen-reader run. I looked at 2 of the 10 screenshots (preferences-390, offers-390).
- 200% text on the open dialog and the preferences form (only the empty link is tested).
- The lane 1 SQL beyond the four functions named above.

## Re-review 1 (fix round 1, EN682; 30d68ca8..5ecb2f59)

Read: EN682; the report's "Fix round 1" section; the package diff; `portal-footer.tsx` in full, the `link-copy.ts` hunk, and the changed
tests (link-page, the new portal-page, funding-portal, document-link). Checked the refreshed `preferences-390.png`. Only 6 files changed,
all in lane 2. M1 and M2 (now F1-5b, C431), M6 and M9 were not reopened.

### Verdict

**Ready to merge.** I1, M3, M4, M5, M7 and M8 are closed as EN682 rules. The fix adds no new problem.

### Each finding

- **I1, closed.** `LINK_COPY.prefTextsHint` is exactly "Message and data rates may apply. Reply STOP to stop." It shows under the texts
  legend (portal-footer.tsx:63-67), and the texts radiogroup's `aria-describedby` names it (:59). The email question has no hint. The
  unit test pins the words and the tie, and the e2e test checks the line is visible. templates.test.ts claims-checks the new strings
  (I ran it: it passes).
- **M3, closed.** The preferences, close and new-link posts each end in `.catch(...)` with the page's own failure words (:42-44, :119,
  :199). The new e2e sends a 200 HTML page to all three: each shows its words and the button is enabled again.
- **M4, closed, and never stuck.** `onCancel` cancels Escape while busy (:134-136), and Keep my file open is disabled while busy (:152).
  `busy` always returns to false, because the post can no longer throw (M3). The e2e holds the close reply, presses Escape, sees the
  dialog stay open, then sees the failure words in it with both buttons enabled. If a request ever hung, Chromium still closes the
  dialog on a second Escape (the cancel is only cancelable once per user activation), and a reload also works. So nobody is trapped.
- **M5, closed.** An unanswered question shows "Choose yes or no." in red under its legend (:69-73). The line is in that group's
  `aria-describedby`, so it is in words as well as colour, and it goes away when the question is answered (the e2e checks both).
- **M7, closed.** (a) The new `portal-page.test.ts` awaits the real page.tsx with lane 1's reads mocked. An application-only link and an
  identity-numbers-only link are not empty; a link asking nothing is. The `find` helper returns undefined when it cannot find the
  page, which fails both tests, so they cannot pass vacuously. Mutant F4 is killed. (b) The new-link loop now also presses a well-formed
  token that was never issued, and still exactly one email is queued.
- **M8, closed.** The panel sits between the toggle and Close my file in one flex-wrap row: `basis-full` when open, and `hidden` when
  folded, which the e2e radiogroup count shows still works. In tab order and on screen it now opens straight under its toggle (see the
  screenshot). Closed, the two buttons share the row as before.

### Tests run here

link-page, portal-page, portal and templates unit files: 4 files, **43/43 passed** at head 5ecb2f59. I ran no e2e, whole suite,
typecheck or lint (not allowed here). For those I relied on the report: whole unit 9,771/9,771, e2e 25/25, typecheck and lint clean.

### New findings

None.
