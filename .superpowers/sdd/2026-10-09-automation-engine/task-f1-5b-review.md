# Task F1-5b review (fresh reviewer, 2026-11-08)

Lane 2, `feat/lane2-f1-5b`, base 9b2d2610, head 6168a46d (2 commits: e510a725 failing first, 6168a46d feat; 16 files, +1,396 -85).
`task-f1-5b-package.diff` is byte for byte `git diff 9b2d2610..6168a46d` without `.superpowers` and `.claude`. Read: the F1-5b brief with its
C436 section, the report and the package; `task-f1-5a-review.md`, `task-f1-7b-review.md` (M1, M2); C430, C431, C434 in progress.md; spec 1.7
§13.2, §13.3, §13.5, §13.6, §14.3, §17.0, §17.3, §17.6, §17.7, §20, §23 (F1-5b row, lane table); every changed file in full; lane 1 read
only: `src/lib/vault/link.ts` (`PortalView`, `portalView`, `linkView`), `src/lib/funding/phases.ts`, the SQL of `link_portal_view` and
`private.link_lender_name` (`20261108083845_funding_f1_held_read.sql`), `private.authorization_in_force`, the request guard and grant insert
(`text_id`); `src/components/booking/business-bar.tsx`, `src/components/funding/deal/node.tsx`, `src/components/calendars/shared.tsx` (`Modal`);
`tests/e2e/funding-hq.spec.ts` and `submissions.spec.ts` where they open a `/d/` link. Screenshots: offers 1440 and 390, documents 1440,
funded 1440, lost 390.

## Verdict

**Ready to merge, with one release condition.** No Critical finding. One Important finding (I1): bar (c)'s second half, a revoked permission
shown as stopped, is not met, and lane 2 cannot meet it, because the view does not say whether a permission was revoked. It needs a lane 1
read first. The page does not claim the permission is in force, so this can wait as a carry. It must be closed before feat goes to staging
or main, as F1-5a's M1 was. Two Minor findings (M1, M2) can go with the next lane 2 task that touches the page (F1-4), or in a short fix round
if the controller prefers. Everything else meets the brief: §13.5, §20, the route, C431, C434's date, C430 and C436.

## Findings

### Critical

None.

### Important

**I1. A revoked permission looks the same in What you signed as one still in force (bar (c), second half; implementer's concern 1).**
- Where: lane 1, `supabase/migrations/20261108083845_funding_f1_held_read.sql:136-141` (`signed` keeps every grant row with
  `a.status = 'granted'`) and `src/lib/vault/link.ts:313` (`PortalView.signed` has no revoked field). Drawn at lane 2
  `src/app/(public)/d/[token]/page.tsx:81-87` and `src/components/funding/portal-file.tsx:156-195`.
- What is wrong: a revocation is its own `authorizations` row (`status = 'revoked'`, `revokes_id` or a later capture of the same kind,
  `private.authorization_in_force`). It changes neither the grant row nor the request, which stays `done`. So `signed` still lists the
  grant, and the page draws the same card: title, agreed date, the green top rule and View. Bar (c) asks for "shows as stopped". The page
  avoids "in force" (unit and e2e check this), but it never says "stopped".
- Failure: Dana tells her specialist by phone to stop sharing with lenders. Staff press Stop sharing with lenders on the consent card. Dana
  opens her link the next day. "Sharing your application, Oct 30, 2026, View" looks exactly as it did before. She has no way to see that the
  sharing stopped, and she may think it is still on. The only change she can see is that the lender names under Still needed now read "A
  lender", because `link_lender_name` needs a grant in force.
- Fix (two steps, so it is a carry, not a lane 2 fix round):
  - (1) Lane 1: in `link_portal_view`'s `signed`, add `stopped_at`: the `captured_at` of the earliest revocation that withdraws this grant
    under `authorization_in_force`'s rule (`revokes_id = a.id`, or the same contact and kind captured after it), else null. Map it to
    `PortalView.signed[].stoppedAt`. Add a pgTAP case with one grant revoked by `revokes_id`, one by a later revocation of the same kind, and
    one still in force.
  - (2) Lane 2: `WhatYouSigned` shows "Stopped on {date}" for a card with `stoppedAt` (new LINK_COPY string, claims-checked) and drops the
    green top rule for it. Add a unit test in `portal-file.test.ts` and one e2e line in `funding-portal.spec.ts`: revoke data sharing with
    `stopSharing`, then the card reads "Stopped on".
  - Release condition: both steps land before feat goes to staging or main.

### Minor

**M1. After the client acts on the page, the sentence and the route still describe the page as it was before (it updates only on reload).**
- Where: `src/components/funding/link-page.tsx:505` draws `file.hero`, which the server built once. The callbacks at `:465` (upload),
  `:466` (agree) and `:473` (choose an offer) change only client state. The closing line at `:457` and `:511` is worked out from that
  client state, so it does update.
- What is wrong: the old page's Steps list followed the client's actions. The file view replaced it with the server-drawn sentence and
  route, and nothing asks the server to draw them again.
- Failure: Brightline is at Docs Needed with one document left. The client uploads it. The card says "We received it", and the closing line
  says "We received 2 of your 2 documents". The big sentence above still says "We need 1 more document", and the route still says "1
  document to go". Likewise, after "I choose this offer", the page still says "Two offers are ready for Brightline Plumbing LLC" and "Your
  turn to choose" until reload.
- Fix: in `LinkPage`, when `file` is set, call `router.refresh()` (from `next/navigation`) after a successful upload, agreement or choice.
  Client state survives a refresh: `asked`, `choices` and each item's own state are kept. Add one e2e line in `document-link.spec.ts`:
  after the upload, the first h2 reads "We are reviewing your file" with no reload.

**M2. On a funded file, another lender's open item is still asked, with an Upload button (implementer's concern 4).**
- Where: `src/app/(public)/d/[token]/page.tsx:108` (`neededGroups(view.documents, portal.items)` keeps every unaccepted item, including
  ones lenders asked for). See `file-funded-1440.png`.
- What is wrong: after Mark funded, no lender decides anything more. Yet "Bayview Revenue Partners (Demo) asked for these before it decides"
  still asks for a voided business check. The root cause is in the data: no rule takes a stip off the link when its submission ends
  (nothing updates `document_requests` when a submission is declined, withdrawn or passed over). The page can at least stop asking once the
  file is funded.
- Failure: Brightline is funded by Harbor. The client sees "Funded on Nov 8", then a request from Bayview due Nov 11, and uploads a voided
  check from their business bank account for a lender they will not use.
- Fix: in `page.tsx`, when `file.status === "won"`, drop items with `fromLender` before `neededGroups` (one line). Add a unit or page test
  showing that a funded file has no lender group and keeps "We still need". Carry the data rule to lane 1: a stip whose submission is
  declined or withdrawn, or a stip of another lender once a submission is accepted, leaves the link (§14.3's "every open stip"). That rule
  also covers Closing, which the page alone cannot tell apart.

## Concerns 1-6

1. **Revoked permission, no "in force" words.** Honest enough to merge into feat: each card states only things that stay true (the date
   signed and the exact text). Not enough to ship: bar (c) asks for "stopped", and a client can read an unchanged card as still on. See I1:
   a carry with a release condition.
2. **The application's card has no View.** Right to leave it out. The view has no application text. The deal's custom fields are today's
   values, not what was signed, so they would not be "the exact text agreed" (§13.2). The card says only the signed date, which is true.
   Carry to lane 1, with F1-4's signing work: give the signed application's text version, or its answers as signed, to `PortalView`.
3. **Apply stage, no application on the link, Documents title.** I agree with the departure. "Finish your application" would point at a
   step this page does not have, and the documents titles are true. The controller should record it as a ruling (a note in §13.3). One side
   effect to rule on as well: the route keeps "You are here" on "You applied", with an empty line, beside a sentence about documents
   (`portal.test.ts` pins `current` 0). If the controller wants the two to agree, `fileSummary` can treat Apply taken from the stage alone
   as done on this page, which puts You are here on "Documents in". That is one line and one test change.
4. **Lender items after funding.** Real; see M2.
5. **funding-hq.spec.ts not run.** The risk is low but real. I checked it statically: its two client visits (`funding-hq.spec.ts:202-226`
   and `:291-300`) use the permission boxes as articles, Confirm, the "Your authorizations" region's status, Agreed on each box without
   a reload (`asked` keeps them shown), the "Bank statements" list item, and the offer article with "$50,000.00", View the lender's
   disclosure and I choose this offer. The file view keeps all of these, and `submissions.spec.ts`, which takes the same steps, passed.
   It must run in the merge gate.
6. **Header Call is 36 px on a phone.** It meets WCAG 2.2 AA (2.5.8 needs 24 px). §17.3's full-width Call is the specialist card's 44 px
   phone link, right under the sentence. `BusinessBar` is the booking page's shared component and outside this brief. Leave it, or note
   it for the design pass.

## The controller's other questions

- **C431, the whole preferences control hidden on non-funding links.** Right. The preferences route takes both answers. Posting a texts
  answer alone would mean sending an email-marketing answer the client never gave, or changing the route (lane 1). Today the only
  non-funding links are credit-repair links, and credit repair is on hold. When it comes back, its links will need a texts-only choice
  (a route change). STOP still works meanwhile.
- **C434.** "Documents in" never shows a date (`portal.ts:112-114`; unit test plus mutant M4), so no date can move backwards. The other
  dates come from `min(signed_at)`, `min(submitted_at)` and `funded_on`, which do not move back in normal use.
- **C436.** M1: `disabled={busy}` on the card's opt-out buttons (`consent-opt-outs.tsx:87`), and the e2e closes the dialog while the action
  runs, then checks every opt-out button is disabled (mutant M24 killed). That meets the brief's option (a), and is enough for F1-7b's bar
  (d) in effect. A refusal always shows: in the dialog if it is open, else on the card. No second opt-out can open a dialog to catch the
  first one's answer. In Chrome a second Escape can still close the dialog, so (d)'s first clause holds only for the first Escape. Option
  (b) (Modal reopens itself) would close that too, but it touches `shared.tsx` and its 14 callers outside this scope; not needed. M2: the
  Revoke wrapper and its status line render only while in force (`consent-card.tsx:103-108`; unit test and e2e line).

## Checked and fine

- **§13.5.** A lender is named only through `link_lender_name` (a data-sharing grant in force that covers it): the Still needed titles and
  "Closing with {lender}". Otherwise it reads "A lender" or "your lender". No commission, fee internals or unpublished offer. The cheque
  shows the published offer's own net disbursed figure. The client part gets the hero as server-rendered markup, the group titles, request
  ids, due dates and helper lines. No token, no raw hours, no item keys, no grant ids. No new log, route or URL. `privacyUrl` is
  http(s)-only and `logoUrl` https-only (SQL). The specialist is the deal owner's name and the broker's phone and email.
- **The View text is the one signed.** The request's `text_id` cannot change after the request exists (request guard), and the grant is
  inserted with that same `text_id`. So the body (from the request) and "Text version N" (from the grant) always belong together.
- **§20.** New strings: no AI, tool or vendor name, no promise, no state words, nothing says "portal". `claimProblems` runs on every
  title, line and section word in unit tests (`portal.test.ts`, `portal-file.test.ts`) and on `main`'s text at each phase in e2e. The
  funding question shows on funding links only. Funding is offered by email only.
- **The route.** Five stops from `clientStopWords`; `aria-current="step"` and "You are here" on exactly one; done stops behind it with
  "Signed {date}", "Sent {date}", "Funded {date}" or "Done"; no passed state (unit, mutant M5, e2e `not.toContainText(/passed/i)`). A lost
  file greys every stop and marks none. A funded file's last stop is done and still You are here, and its screen-reader text says both.
  The list is an `ol`, and each stop's state is read out in words.
- **Status words.** Records first through `clientPhase`, matching §13.3's table, including the count of lenders sent (never 0), the
  lender's ask, "Two offers are ready for Brightline Plumbing LLC", "Closing with", "Funded on" and the lost line with the specialist
  phone.
- **Sections.** Current phase first; Still needed grouped Trifecta first, then each lender; an accepted item is not asked again; a received
  item reads "We received it"; due chips; helper lines; permissions still to agree to asked with Still needed; nothing asked on a lost file.
- **C431 and C430.** `canClose` = funding and an open deal; preferences start from the newest consent row of each choice (unit tests both
  ways, plus an e2e reload after saving).
- **Bar (f).** The unfinished application keeps today's page; the empty link and the dead link are unchanged (page unit test, e2e).
- **WCAG at 390 and 200%.** One h1 (the business line), the sentence as h2, then sections h2 and items h3. Phone actions are 44 px
  (e2e `phoneButtons` on `main`, plus the specialist card's links). View and the privacy link are at least 24 px, and View is 44 px on a
  phone. No sideways scroll at 390, 320 and 200% (e2e `fits`). axe is clean at both widths for all five phases (report; e2e calls `axe`).
  The screenshots match: no overflow at 390, and the cards stack.
- **Tests.**
  - I ran the five unit files at 6168a46d: 70/70 passed (29 + 22 + 7 + 9 + 3, as reported).
  - The failing-first claim is credible from the code: the new imports are missing at base, and `portal-file.tsx` does not exist there.
  - The regex change in `link-page.test.ts` does not weaken the test. It now finds each radio of the group, in any attribute order, and
    reads the value of the checked one. That is the same check, now independent of attribute order.
  - The e2e fixture is sound:
    - it agrees to the boxes and makes the offer choices through the link's own routes;
    - it replaces the data-sharing request rather than updating it, as `document_requests_guard` requires;
    - it reads "Text version N" from the database rather than a fixed 1;
    - it cleans authorizations before and after the run (they block the client's deletion).
  - document-link.spec's new lines replace the Steps checks with the route and the closing line, which cover the same behaviour.
- **Lanes.** All 16 files are lane 2's: the page, `src/components/funding/**` (C436's two files included), `portal.ts`, `link-copy.ts`,
  e2e and unit tests. No lane 1 file, migration or types file changed. `BusinessBar` and `Node` are imported, not changed.

## Not checked

- No e2e, typecheck, lint or whole unit run (not allowed here). I relied on the report's counts.
- I did not rerun the unit tests on the base source to watch them fail.
- No browser or screen-reader run. I looked at 5 of the 11 screenshots, not the 200% one.
- funding-hq.spec.ts was checked by reading only.
