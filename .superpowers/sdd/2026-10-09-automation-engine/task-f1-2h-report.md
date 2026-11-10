# Task F1-2h: lane 1 follow-ups (EN746, EN747): report

**Status: DONE for review.** Gate green (below): test:db 37 files 2,135/2,135; whole unit 441 files 10,142/10,142; funding, vault and lender integration 9 files 63/63; typecheck and lint clean; no flakes. Lane 1, `C:\Users\Renan\Desktop\AI CRM Platform Automations`, local
`feat/automation-engine`, base `839f47ac`. Backup `origin/feat/lane1-f1-2h` (fast-forward pushes only). Nothing pushed to feat, main or
staging. No ledger file committed.

## Commits (base 839f47ac, oldest first; the controller's ledger commits may sit between them)

| Commit | Subject |
|---|---|
| 8f8e58d5 | test(funding): F1-2h C469 failing first: a submission and the application's dates count on the client's own day |
| 20ba7805 | test(funding): F1-2h C469 failing first: one helper for the client's today, and a month's edge at any hour |
| 3d0f3f01 | fix(funding): F1-2h C469 a submission and the application's dates count on the client's own day |
| 41d6955e | test(funding): F1-2h C465 failing first: the statements item is held only by the latest 3 months, read |
| 2f022089 | feat(funding): F1-2h C465 the statements item is held only by the latest 3 months, read |
| 4e74dccd | test(funding): F1-2h C466 failing first: a photo ID for each owner the application names |
| 0c3b974a | feat(funding): F1-2h C466 a photo ID for each owner the application names |
| cb80f031 | test(funding): F1-2h C470 failing first: the portal's statements line, months and a date only |
| 2ffc3fce | feat(funding): F1-2h C470 the portal's statements line: the months read and the day the figures were confirmed |
| 252be349 | test(funding): F1-2h C471 failing first: each confirmation keeps the proposal it was made against |
| ccd72572 | feat(funding): F1-2h C471 each confirmation keeps the proposal it was made against |
| 24f1852b | test(funding): F1-2h C472 failing first: the sign route refuses a page whose shown lines changed |
| b6d2be8e | feat(funding): F1-2h C472 the sign route refuses a page whose shown application or disclosure changed |
| b7dbd240 | test(funding): F1-2h C474 failing first: one request per item key on a link |
| cf96ef01 | feat(funding): F1-2h C474 one request per item key on a link |
| c6d07e10 | test(funding): F1-2h C472 the unit's fake client typed as scopedDb's (typecheck) |

Head after the controller's ledger commit: `325a7cc5`, pushed as `origin/feat/lane1-f1-2h` (fast-forward pushes only).

Six migrations, each from `supabase migration new`, sorting after feat's newest (`20261109183146`), none edited after its commit:
`20261110062230_funding_f1_client_day`, `20261110062941_funding_f1_statements_latest`, `20261110063547_funding_f1_owner_ids`,
`20261110063821_funding_f1_portal_statements`, `20261110064218_funding_f1_figures_proposed`, `20261110064901_funding_f1_one_request_per_key`.

## Each item and where it is met

### (a) C469: the client's own day

- **`brokerFigures`** (`src/lib/funding/programs.ts`) takes the client's zone (third argument, default `"UTC"` so every old call keeps
  its shape) and counts each submission on the client's day (`localDate`). The old `ponytail` comment is gone.
- **`loadBroker`** (`src/lib/data/lenders.ts`) keeps its shape `(db, clientId, today)`: it reads `clients.timezone` itself in its
  `Promise.all` and passes it on, so lane 2's three callers (HQ, profile, programs pages) need no change. Its submissions read now starts at
  00:00Z 30 days before today (was 29): a client east of UTC starts its 30th day back up to 14 hours before UTC's (the Tokyo case).
- **The answers route** (`src/app/(public)/d/[token]/answers/route.ts`) passes `link.timeZone`; **`saveAnswers`** (`src/lib/vault/link.ts`)
  checks steps 2 and 3 on the client's today, as the page does (`new Date(\`${localDate(...)}T12:00:00Z\`)`, application-steps.tsx's
  form). New optional fourth argument, default UTC.
- **SQL, migration `funding_f1_client_day`:** `private.client_today(p_client_id)` (new; `search_path ''`; revoked from every API role):
  the one place SQL takes a client's today from now on. `public.link_application_answers` re-created from its newest body
  (`20261107193227_funding_f1_intake_fix_2.sql`), every guard and grant kept; three lines change: `needed_by < v_today` (was
  `current_date`), the month started `<= to_char(v_today)` (was `now()`), and `months_in_business` counted to `v_today` (was `now()`).
- **Fixed-clock tests on both sides of UTC midnight:** unit `programs.test.ts` (Chicago at 23:30Z and 00:30Z: a file sent at 18:20
  Chicago time counts at once; 23:30 on Oct 10 Chicago time is 30 days back, out, though its UTC day is the 30th); unit
  `answers-route.test.ts` (new: fake clock at 23:30Z and 00:30Z, Nov 9 in Chicago is still "today"; Nov 30 23:30Z and Dec 1 00:30Z,
  December has not started in Chicago); integration `lenders.test.ts` (loadBroker against the real tables on the same clocks, and a Tokyo
  client at 00:30Z for the read's reach); pgTAP `funding_f1_client_day.test.sql` (UTC+14 and UTC-12 clients, whose dates differ from UTC's
  at every hour of a run, plus `client_today` stubbed 40 days on, so a month's edge is tested whatever the hour).
- **funding-hq.spec.ts:392** reads Funding HQ through `loadBroker`, so it now counts the submission made a minute before on Chicago's day
  at any hour. I did not run the e2e: it was 06:15Z when I started (Chicago's day had turned), so a run then proves nothing the fixed
  clocks do not (EN501 allowed it; not needed).

**Every today-versus-UTC place checked** (funding code, TS and SQL; the live function bodies were read from the database, so only the
newest body of each re-created function counts):

| Place | Verdict |
|---|---|
| `programs.ts` `brokerFigures` submissions | **fixed** (C469) |
| `programs.ts` funded window, months in business, insurance | right: calendar dates against the caller's (client's) today |
| `data/lenders.ts` `loadBroker` submissions read | **fixed** (zone read here; 30-day reach) |
| `data/lenders.ts` funded read (`funded_on >= today - 89`) | right: a calendar date against the client's today |
| `vault/link.ts` `saveAnswers` (steps 2 and 3) | **fixed** (client's today) |
| `vault/link.ts` `offerViews` expired | right: `localDate(now, zone)` |
| `intake.ts` `step2Schema`, `step3Schema`, `monthsInBusiness`, `intakeWarnings` | right as functions: they take `today` from the caller; UTC is only the default. Every caller now passes the client's today (link.ts fixed; lane 2's application-steps.tsx and staff-form.tsx already did) |
| `hq.ts` `stuckReasons`, `fundingTiles`, `upkeepAlerts`, `hqNeeds` | right: `localDate` per file or the route's client `today` |
| `hq.ts` `figuresWaitingFrom` | right: instants against instants |
| `money.ts` `payoutState` / `payoutWords` | right: `today` from callers (the client's) |
| `deadlines.ts` | right: `today` from callers |
| `footer.ts` `tellFooterMissing` | left: a once-a-day dedupe key on UTC's day (documented ponytail; at worst a second alert near the client's midnight); no count |
| `offers.ts` submission timeline days | right: elapsed 24-hour days between two instants, not a calendar window |
| `actions/money.ts` funded on at most the client's today + 1 | right |
| `actions/lenders.ts:353` verified on at most UTC today + 1 | right: the day's slack covers every zone |
| `actions/offers.ts`, `links.ts`, `applications.ts`, the sign route: expiries and due times | right: instants plus intervals |
| `statement-server.ts` `retryAt` | right: instants |
| `statements.ts` (lane 2) windows | right: calendar dates of statement periods, no "today" |
| SQL `link_application_answers` | **fixed** (C469) |
| SQL `funding_items_held` | the new C465 window takes `private.client_today` |
| SQL `funding_files`, `funding_hq_route`, `funding_hq_money`, `funding_scorecard`, `funding_lender_stats`, `funding_money_stats` | right: `(now() at time zone c.timezone)::date`, timestamps `at time zone` |
| SQL `deal_mark_funded`, `fee_invoice`, `payout_record` (+1 day slack), `link_disclosure_key`, `link_offer_choice` | right: client zone |
| SQL `program_mark_submitted`, `submission_mark_sent` (business days) | right: client zone |
| SQL `state_deadline_alerts`, `state_deadlines_open` | right: client zone |
| SQL `signing_complete` (date words) | right: client zone |
| SQL `link_vault_value_set` hits, client-message reminders | right: rolling windows on instants |
| SQL `received_on = current_date` (`link_document_complete`, `link_application_sign`, `signing_complete`, `vault_document_complete`, `vault_value_set`, `vault_value_review_decide`, `link_vault_value_set`) and `retain_until < current_date` (`vault_dispose_due`, `vault_mark_disposed`) | left: UTC day stamps compared only with UTC's `current_date` (retention of years), never with a client's today. A received date shown in a client's evening west of UTC can read one day ahead (display only) |
| `submission_stips.requested_on default current_date` | left: a UTC day stamp, shown only ("Requested Nov 10"); no count reads it. Same display caveat |

**Lane 2 places with the same bug:** none found. The HQ, profile and programs pages pass `localDate(now, client.timezone)`;
application-steps.tsx and staff-form.tsx pass the client's today at 12:00Z; lane 2's date-only arithmetic (statements.ts, review.ts,
hq/words.ts, portal.ts) works on calendar dates, not on "today" against a timestamp.

### (b) C465: the latest 3 months, read

Migration `funding_f1_statements_latest` re-creates `private.funding_items_held` from its newest body: `bank_statements` is held only
when the deal's **read** statements cover the 3 calendar months before the client's own month (`private.client_today`), each period by
the month it ends in. Older months hold nothing; a file not read yet counts no month. Every other rule is unchanged.
pgTAP `funding_f1_items_held_latest.test.sql` (new): old statements only (not held), the latest 3 (held, in three files or one), unread
files, the current month, a gap, a file counted once read, and the window at a month's edge (helper stubbed to fixed days).

### (c) C466: a photo ID per owner

Migration `funding_f1_owner_ids` re-creates `private.funding_items_held` again (from C465's body): `owner_id` is held only with as many
photo IDs on the deal as owners, counted as `applicationAnswers` counts them (`application-pdf.ts:67`): the applicant (one when the deal
has no contact) plus the applicant company's other contacts whose `ownership_percent` is a whole JSON number (a string is never cast).
pgTAP `funding_f1_owner_ids.test.sql` (new): nine share cases, a two-owner deal with one ID (asks for the second) then two (held), no
company, another company's contact, no contact. Unit `owner-twin.test.ts` (new) with `tests/fixtures/funding/owner-shares.json`: the TS
rule and the pgTAP literal both equal the fixture (the twins pattern).

### (d) Security

Every definer re-created keeps `security definer`, `search_path ''` and its grants (revoke from `public, anon[, ...]`, grant only where it
was); the private helpers (`client_today`, `funding_items_held`, `stip_request_received`) are revoked from every API role. Vault content
stays in the vault: `held` gives item keys; `statements` gives months and a date, never a number (§13.5); `statement_figures.proposed`
is under the table's G1 policy (vault holders only), checked in pgTAP.

### C470: the portal's statements line

Migration `funding_f1_portal_statements` re-creates `link_portal_view` from its newest body (`20261109174008`), every guard kept, with
`statements: { first_month, last_month, confirmed_at }` (first and last of the newest 3 months read; `confirmed_at` the newest
confirmation only while all six numbers are confirmed since the deal's newest read saved or discarded: Funding HQ's `figuresWaitingFrom`
rule, so the portal never says the team confirmed what staff see waiting, the F1-10 review's concern 1), null with no read statement or
once the deal is no longer the link contact's. `portalView` gives `statements: { firstMonth, lastMonth, confirmedAt } | null` (optional on
the type so lane 2's PortalView fixtures still type; always set). pgTAP `funding_f1_portal_statements.test.sql` (new, 9); unit
`link.test.ts` (mapping); `funding_f1_reads.test.sql`'s pinned keys gain `statements`.

### C471: the proposal kept at confirm

Migration `funding_f1_figures_proposed`: `statement_figures.proposed bigint` (null when nothing was proposed) and
`statement_figure_confirm` re-created from its only body writing `p_proposed` on insert and on confirm again. The action already sends the
server's proposal (m6). pgTAP `funding_f1_figures_proposed.test.sql` (new, 8: column, kept, kept on confirm again, null when none, G1);
integration `funding-statements.test.ts` (the kept proposal is the server's); unit `statement-confirm.test.ts` (new: the action hands the
definer the server's proposal, 2 or null, whatever the browser adds). Rows confirmed before the column read null (only test databases
hold any).

### C472: the sign route checks what the page showed

`shownHash(document, disclosure)` (`src/lib/funding/application-server.ts`): one hex SHA-256 of `JSON.stringify([document, disclosure])`.
`POST /d/[token]/sign` takes an optional `shown` (64 hex); when posted, it builds the application's lines and the disclosure again and
refuses a mismatch, before anything is written, with 409 `CHANGED` "This page changed. Reload it and check the application again." The
disclosure is built once, before the definer's first call. A page that posts no hash is not checked (backward compatible): lane 2's line
(post `shownHash(application.text, disclosure.lines)` from page.tsx) goes with F1-8. Unit `sign-route.test.ts` (3 cases) and integration
`funding-signing.test.ts` (amount changed by staff, then the business's phone: both refused, nothing written; the reloaded page signs).

## C474: one request per item key on a link (EN747, task-f1-10-rereview.md N1)

Migration `funding_f1_one_request_per_key`:
- `submission_stips.shared_request_id bigint` (no foreign key on purpose: a second relationship between these two tables would make the
  API's `submission_stips(document_requests(...))` embed, used by `loadDealLenders` and lane 2, ambiguous). A member can write it like any
  column of a condition they reach; it gives nothing a status update does not.
- `stip_ask_client` re-created from its newest body (`20261109170854`), every guard kept: a condition with a catalogue key shares the
  link's open request of that key when another asked condition with a live submission put it there (no second request). "Already asked"
  also covers the shared request while it waits. When the first condition's submission ends, its request leaves the link (C442) and the
  other condition can be asked again on its own. Title-only conditions never share (they have no key; a condition can never hold `other`).
- `private.stip_request_received` re-created: an upload or a staff acceptance marks the request's own condition and every condition
  sharing it received (the trigger now also fires on `accepted`).
- `stips_ask_client`, `askClientForStips` and `askClientForStip` keep their shapes; lane 2's stopgap (one condition per key in the press)
  still works.

Tests: pgTAP `funding_f1_one_request_per_key.test.sql` (new, 16: one press of two lenders, one request and one card, counted once, the
sharer already asked, one upload or acceptance answers both, a dead link's condition re-asked shares, the first lender declines and the
second asks on its own); integration `funding-messages.test.ts` (one request, one card, "needs 2 more items", one upload marks both, the
next reminder names only the landlord letter).

## Failing first (counts at the test commit, against the code before the fix)

| Item | Test | Before |
|---|---|---|
| C469 | unit programs + answers-route | 47 tests: 4 failed, 43 passed |
| C469 | integration lenders.test.ts | 5: 1 failed (3 counted for 2), 4 passed |
| C469 | pgTAP funding_f1_client_day | 12: 2 failed, 10 passed; then the helper cases: 12 passed, 8 could not run of 20 |
| C465 | pgTAP funding_f1_items_held_latest | 10: 7 failed, 3 passed |
| C465 | pgTAP funding_f1_vault_held (updated) | 24: 1 failed; vault_held_fix 16/16 and funding-messages 9/9 pass before and after (adjusted to read their statements) |
| C466 | pgTAP funding_f1_owner_ids | 6: 2 failed, 4 passed; unit owner-twin 2/2 passes before (it pins the TS rule the SQL follows) |
| C470 | pgTAP funding_f1_portal_statements | 9: 9 failed; unit link.test.ts 33: 1 failed |
| C471 | pgTAP funding_f1_figures_proposed | 8: 1 failed, 3 passed, 4 could not run; integration funding-statements 9: 1 failed; unit statement-confirm 2/2 passes before (pins what is kept) |
| C472 | unit sign-route | 16: 3 failed; integration funding-signing 10: 1 failed |
| C474 | pgTAP funding_f1_one_request_per_key | 16: 7 failed, 9 passed; integration funding-messages 10: 1 failed |

## Mutants (one per rule; each run against its own test, then the real code restored and re-applied)

| Item | Mutant | Result |
|---|---|---|
| C469 | brokerFigures on UTC's day; a 29-day read; the zone not passed by loadBroker; saveAnswers on UTC; the route not passing the zone; `current_date`; `now()`'s month for "started"; `now()` for months in business; `client_today` on UTC | 9 killed |
| C465 | any 3 months; unread files counting; UTC's month; the window one month late | 4 killed |
| C466 | one ID for all; every company contact an owner; a fraction an owner; no 2^53 bound; another company's contacts; one ID too many | 6 killed |
| C470 | no waiting rule; a discarded read's months; every month; a discard's time ignored; the date dropped in portalView | 5 killed (the 4th first survived: the fixture's discard had no earlier read time; fixed so a discard is read before it is discarded, as in use) |
| C471 | proposal not updated on confirm again; the value kept instead of the proposal | 2 killed |
| C472 | no check; the disclosure out of the hash; any string taken; the lines joined with no boundary | 4 killed |
| C474 | no sharing; sharers not marked; acceptance not counted; a shared condition asked again; sharing a request whose first lender's submission ended | 5 killed; one more (sharing title-only 'other' keys) was equivalent: a condition can never hold `other`, so that check was dead code and was removed |

The mutant runner and its logs are in `C:\Users\Renan\AppData\Local\Temp\claude\8bcf8740ad7a16eb\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\f1-2h\`
(`mutate.sh`, `mutants-*.txt`).

## Gate (EN501, EN688)

All on the last code commit `c6d07e10` (no code changed after it; the controller's ledger commit `325a7cc5` sits on top). EN688: the
machine was not checked for games; nothing failed, so no rerun was needed.

| Step | Result |
|---|---|
| Own files | green as each item landed (counts in each fix commit's message) |
| db reset (lane 1 stack) | pass, 06:52Z; **seed:packs** pass: 14 new packs seeded, 0 already up to date |
| gen:types after the reset | no diff: `database.types.ts` holds exactly the two new columns (C471 `statement_figures.proposed`, C474 `submission_stips.shared_request_id`), committed with their migrations |
| test:db (every funding, vault and lender pgTAP file, plus `access`, `link_tokens`, `query_speed`, `rls` and `submissions`, which read the changed functions) | PASS: **37 files, 2,135 tests** (54 s) |
| typecheck (`.next` cleared first) | exit 0 (after `c6d07e10`, which typed one test's fake client; the first run's only error) |
| lint | exit 0: 0 errors, the 2 known warnings in ledger mock files |
| Lock | held by lane 2's Merge F1-10 (06:34:48Z) when the gate was ready at 06:56Z; waited. Taken atomically (noclobber) at 08:23:16Z as `lane1 F1-2h 2026-11-10T08:23:16Z`, held without a gap through both runs, removed at 08:25:13Z after checking the holder line was ours |
| WHOLE unit suite (under the lock) | **441/441 files, 10,142/10,142 tests**, 0 failed (08:23:17Z-08:23:59Z) |
| Integration under the lock (`NODE_OPTIONS=--max-old-space-size=4096`): funding-hq-files, funding-hq-reads, funding-intake, funding-messages, funding-money, funding-signing, funding-statements, lenders, vault | **9/9 files, 63/63 tests**, 0 failed (08:24:00Z-08:25:13Z) |
| Flakes | none (no file needed an alone run) |
| e2e | not run (EN501) |

The gate script and its logs: `scratchpad1-2h\gate.sh` and `scratchpad1-2h\gate\` (summary.txt, unit and integration JSON and logs).

**origin feat moved during the task** to `014c8650` (Merge F1-10, lane 2's fix round 2 included). This branch is still on `839f47ac`; origin
feat is not its ancestor. The two sides share no file (checked: `git diff --name-only` of both against `839f47ac`, outside `.superpowers`),
and feat added no migration, so a rebase should replay cleanly; the merge gate should still run lane 2's funding e2e (follow-ups 1 to 3
below).

## Lane 2 follow-ups (for F1-10, F1-8 or the controller; no lane 2 file edited)

1. **C465 and the e2e:** `tests/e2e/funding-deal.spec.ts:188-190` reads Aug, Sep and Oct 2026 for the Review deal. From C465 on, those hold
   the statements item only while the client's month is November 2026, so the C463 case (`:659`, "the vault's statements ... count as
   given") fails from December 1 (Chicago). It needs months relative to the client's month. `funding-hq.spec.ts:653` stores one statement
   (unaffected).
2. **C466 and the e2e:** any lane 2 deal whose applicant's company has other contacts with a share now needs one photo ID each; check the
   C463 case's Review deal and the demo (F1-8).
3. **C474 and the Send dialog:** at `839f47ac`, `stipsEmail` (`band.ts`) counted this press's conditions one per lender; the email now
   counts each item once. Feat's `014c8650` (F1-10 fix round 2: "one request per item", "live conditions in the preview") changed this
   area after I branched; check after the rebase that the preview counts each key once, and the stopgap can go once C474 is on feat.
4. **C472:** page.tsx (step 5) posts `shown: shownHash(application.text, disclosure.lines)` with Sign and send, and words the 409
   `CHANGED` answer (its message is given). Once it does, the route can require the hash (a one-line lane 1 carry).
5. **C470:** the closing line reads `portal.statements` (months as "YYYY-MM", `confirmedAt` an instant for `portalDate` in the client's
   zone; no date while null).
6. **C471:** Review reads `statement_figures.proposed` and says "Changed" only when the proposal now differs from it (null on rows from
   before the column: keep today's shortcut for those).

## Untested, and concerns

- No e2e was run (EN501); the window that proves C469 in `funding-hq.spec.ts:392` had closed when the task started (06:15Z).
- A held statements item can drop when the client's month turns (the latest 3 move). The portal and the send read it live; the link's
  "Documents still missing" task only recounts at its next file or read, so its title can stay one month behind until then.
- C474 edges left as they are: a shared request's portal card names the first lender only; if staff clear the first lender's condition
  while the second still waits, the email drops the request (the client_message rule reads the first condition's status) and the portal
  still shows it, and the second condition can be asked again on its own request. Two lenders asking the same key as a catalogue item
  (kind `document`) and a condition (kind `stip`) still make two requests (not N1's case; base items stay separate from conditions, F1-2g I1).
- C472's check runs only when the page posts the hash (backward compatible for lane 2 until F1-8).
- The paid statement eval was not run; no test called the real model.

## Fix round 1 (EN749)

**Status: I1, M1, M3 and M4 closed; M2 stopped (large, sized below).** Head `35b6708d`, pushed as `origin/feat/lane1-f1-2h` (fast-forward).
Package: `task-f1-2h-package-fix-1.diff` (`git diff c6d07e10..HEAD`, outside `.superpowers` and `.claude`).

| Commit | Subject |
|---|---|
| 6b784c3d | test(funding): F1-2h fix round 1 failing first: a shared request outlives its owner; due dates; months as a list |
| 35b6708d | fix(funding): F1-2h fix round 1: a shared request passes to a waiting condition; due dates; months as a list |

One new migration, `20261110084637_funding_f1_followups_fix` (from `supabase migration new`); no committed migration edited.

### Each item

- **I1, closed.** When the condition owning a shared request stops waiting while the request is open (its submission declined, withdrawn,
  or ended by another lender's funding, C442; or staff clear it), `private.stip_request_handoff` passes the request to a sharer that still
  waits (earliest due date, then lowest id): `document_requests.stip_id` becomes that condition and its `shared_request_id` is cleared; the
  other sharers already point at the request id. It runs from one security definer trigger function, `private.stip_request_handoff_fire`
  (search_path '', no API role's), on two triggers: a submission's status changing, and a condition leaving `asked_of_client`. Every reader
  then reads a waiting condition: the portal's card (named for the lender still waiting), the email, `client_message_approve` (Remind) and
  `missingItems`. With no condition waiting, nothing moves and the request leaves the link as before. The requests guard
  (`private.document_requests_guard`, re-created from its newest body `20261107020142`, every guard kept) refused any `stip_id` change in a
  member's session, and staff withdraw through `submission_set_status` in theirs, so the guard now lets the hand-off change `stip_id`, and
  nothing else, while the transaction-local `trifecta.stip_handoff` names that request (the guard's existing flag pattern). The old owner
  is left as it is. pgTAP: Harbor declines; Harbor withdrawn by staff (the action's definer, in a member's session) after the client picked
  Bayview's offer; Harbor's condition cleared; both lenders decline. Each time the card stays (now Bayview's), Remind is approved, the
  email lists the item, one upload marks Bayview's condition received; with both ended the request leaves the link. Integration
  (`funding-messages.test.ts`): North declines; Lea's file still shows the voided check, Remind is approved and emailed, one upload marks
  South's condition received. C474's own "Ends" case now expects the hand-off (Bayview's condition is asked, not asked again).
- **M1, closed.** `link_portal_view` (re-created from `20261110063821`, every guard kept) gives a card's `due_on` as the earliest of the
  request's own condition's and the waiting sharers' due dates (`least`, so a request nobody shares is unchanged). pgTAP: Harbor Nov 20,
  Bayview Nov 12: one card, due Nov 12.
- **M3, closed.** `statements` gains `months` (the newest 3 months read, oldest first, "YYYY-MM"); `first_month` and `last_month` are given
  only when those months run without a gap (`private.months_apart`, new, immutable, no API role's), else null, so the line never claims a
  range over a month not read. `portalView` gives `{ months, firstMonth | null, lastMonth | null, confirmedAt }`; `statements` stays
  optional on the type (lane 2 reads it in F1-8). pgTAP: a gap (list only) and a run (list plus first and last); C470's three shape cases
  gain `months`; the unit mapping is updated.
- **M4, closed.** pgTAP: three statements from the 15th to the 14th count the month each ends in, on the statements line and in the held
  rule. (The line's month is now `date_trunc(...)::date`, a date, as the held rule's.)
- **M2, stopped: large.** The ruled shape is "the link's request stays open, worded per owner count, until one ID per owner is accepted".
  Today a link request holds one file: `link_document_complete` sets its single `vault_document_id`, and the held rule knows a client's file
  was accepted only through that request's `vault_document_id` with status `accepted`. Keeping the same request open past one accepted ID
  needs: (1) a per-file acceptance record (a column on `vault_documents` or a small table) and `private.funding_items_held` re-created to
  read it; (2) `document_request_review` (or a trigger on it) reopening an `owner_id` request while owners outnumber accepted IDs, and
  rewording its title ("1 of 2 photo IDs"), which the requests guard forbids in a member's session (one more guard allowance); (3)
  `link_document_complete`, a public link definer, taking a further file on the reopened request without dropping the first; (4) the
  title and the open state kept in step when step 2 names more owners (`link_application_answers` re-created again) and when staff store
  an ID (a vault trigger); (5) `missingItems` and the email's received-skip counting accepted IDs against owners; (6) lane 2's card and
  deal-page words. That is four or five re-created definers (two public link definers), a schema change, a guard change, about 15 to 20
  pgTAP cases and two integration tests: a task of its own with a re-review. A smaller variant, if the controller prefers it: on an
  accepted `owner_id` request while owners outnumber accepted IDs, a definer trigger adds one more `owner_id` request to the link ("A photo
  ID for the next owner: 1 of 2 received"), and `missingItems` reads the item accepted only when `held` says so: one trigger, a `missing.ts`
  change and tests (about half a day), but it is a second request, not "the link's request stays open".

### Failing first (6b784c3d, against the code before the fix)

| Test | Before |
|---|---|
| pgTAP funding_f1_followups_fix (new) | 20: 13 failed, 7 passed (the M4 held-rule case and the cases that hold either way pass) |
| pgTAP funding_f1_portal_statements | 9: 3 failed (the shape cases gain `months`) |
| unit vault/link.test.ts | 33: 1 failed |
| integration funding-messages.test.ts | 11: 1 failed (the voided check gone from Lea's file) |

### Mutants (each killed)

| Fix | Mutant | Killed by |
|---|---|---|
| I1 | no hand-off (the stip_id update dropped) | followups_fix 2-5, 7-9, 11-12 |
| I1 | the guard's allowance missing | followups_fix 6, 8 (the member-session withdrawal is refused) |
| M1 | the owner's due date only (`coalesce` for `least`) | followups_fix 14 |
| M3 | first and last month given over a gap | followups_fix 15 |
| M4 | the start month on the statements line | followups_fix 17 |
| M4 | the start month in the held rule (C466's body, re-applied, then restored) | followups_fix 18 |

### Gate (EN501, EN688)

| Step | Result |
|---|---|
| db reset (08:49Z) and seed:packs | pass; 14 new packs seeded, 0 already up to date |
| gen:types after the reset | no diff (the migration adds private functions and re-creates two with the same signatures) |
| test:db: every funding, vault and lender pgTAP file plus access, link_tokens, query_speed, rls, submissions | PASS: **38 files, 2,155 tests** |
| typecheck (`.next` cleared) | exit 0 |
| lint | exit 0: 0 errors, the 2 known ledger mock warnings |
| Lock | free; taken atomically at 08:52:13Z as `lane1 F1-2h fix 1 2026-11-10T08:52:13Z`, held through both runs, removed at 08:54:07Z after checking the line was ours |
| WHOLE unit suite | **441/441 files, 10,143/10,143 tests**, 0 failed |
| Integration (funding-hq-files, funding-hq-reads, funding-intake, funding-messages, funding-money, funding-signing, funding-statements, lenders, vault; 4096 MB) | **9/9 files, 64/64 tests**, 0 failed |
| Flakes | none |

### Notes

- The hand-off fires on a submission status change (made by `deal_mark_funded`, `submission_set_status` and the like in their own
  transactions); it locks only the deal's open stip requests (no task row), so it adds no lock-order path to the link task.
- Lane 2's F1-8 follow-ups from the review stand; for M3, word the closing line from `months` whenever `firstMonth` is null.
- Not run: e2e (EN501); the paid statement eval; no test called the real model.

## Fix round 2 (EN751)

**Status: R1 and R2 closed; R3 recorded (no change, as ruled).** Head `d8228bfc`, pushed as `origin/feat/lane1-f1-2h` (fast-forward).
Package: `task-f1-2h-package-fix-2.diff` (`git diff 35b6708d..HEAD`, outside `.superpowers` and `.claude`).

| Commit | Subject |
|---|---|
| fb587007 | test(funding): F1-2h fix round 2 failing first: a received shared request is handed on; the owner is not deleted |
| d8228bfc | fix(funding): F1-2h fix round 2: a shared request is handed on whatever its status; its owner is not deleted |

One new migration, `20261110090537_funding_f1_handoff_fix` (from `supabase migration new`); no committed migration edited.

### Each item

- **R1, closed.** `private.stip_request_handoff` (re-created from `20261110084637`) hands on any stip request, whatever its status
  (received and accepted included), whose owner is cleared or whose submission ended (C442), to a sharer that is not cleared and whose
  submission is live: an asked one first, then the earliest due date, then the lowest id. The condition trigger now fires when a condition
  is cleared from any status (a received owner can be cleared). For "Please replace" to reach the email and Remind, the conditions the file
  answered must owe a new file: `private.stip_request_received` (re-created from `20261110064901`) now, on `replace`, sets the request's
  owner and its sharers that are `received` back to `asked_of_client` (its trigger fires on `replace` too). Without it the email read the
  replaced request as received (its condition was received) and Remind was refused, shared or not: that was so before C474 as well for a
  single lender's condition, so a replace now reaches the email for every condition, not only shared ones. pgTAP (the reviewer's sequence):
  Dana uploads, Harbor (the owner) declines, the received request passes to Bayview's condition; staff press Please replace; the card is
  back (Bayview's), Bayview's condition is asked again, Remind is approved, the email asks for the item, and a new upload marks it received.
  Also: an accepted request is handed on; a cleared sharer never takes a request.
- **R2, closed.** `private.submission_stips_guard` (re-created from `20261010061300`, every guard kept) refuses deleting the condition that
  owns a request while another lender's live, not-cleared condition shares it: "Another lender is waiting for this item. Mark it cleared
  instead." (22023). Clearing it hands the request on (R1). `deleteStip` shows those words (any other 22023 keeps its own). pgTAP: refused
  while Bayview's shares; allowed once Bayview's is cleared, and the request goes with it. Unit: the action's words.
- **R3, recorded, no change (as ruled).** Clearing the owning condition (condition, then request) and an upload or acceptance on the same
  request (request, then conditions) lock in opposite orders. If they meet, Postgres aborts one side after about a second (40P01): staff
  see an error or the client's upload must be retried; nothing is lost. Rare. If it shows in logs, the staff action can retry once on
  40P01 (never `skip locked`, which would skip a hand-off). With fix round 2 the hand-off fires only when a condition is cleared (and on a
  submission's status change), so the window is that pair only. The Please replace path (request, then the link task, then the conditions)
  takes the conditions last, as the upload path does.

### Failing first (fb587007, against the code before the fix)

| Test | Before |
|---|---|
| pgTAP funding_f1_handoff_fix (new) | 14: 7 failed (2, 4-7, 10, 12), 7 passed |
| unit offers.test.ts | 62: 1 failed |

### Mutants (each killed)

| Fix | Mutant | Killed by |
|---|---|---|
| R1 | only open requests handed on (`needed`, `replace`) | handoff_fix 2, 4-7 |
| R1 | only asked sharers take a request | handoff_fix 2, 4-7 |
| R1 | Please replace does not ask the conditions again | handoff_fix 5-7 |
| R2 | the delete refusal dropped | handoff_fix 12 |
| R2 | the action's words not passed on | offers unit |

### Gate (EN501, EN688)

| Step | Result |
|---|---|
| db reset (09:08Z) and seed:packs | pass; 14 new packs seeded, 0 already up to date |
| gen:types after the reset | no diff (the migration re-creates functions and triggers only) |
| test:db: every funding, vault and lender pgTAP file plus access, link_tokens, query_speed, rls, submissions | PASS: **39 files, 2,169 tests** |
| typecheck (`.next` cleared) | exit 0 |
| lint | exit 0: 0 errors, the 2 known ledger mock warnings |
| Lock | free; taken atomically at 09:10:14Z as `lane1 F1-2h fix 2 2026-11-10T09:10:14Z`, held through both runs, removed at 09:12:07Z after checking the line was ours |
| WHOLE unit suite | **441/441 files, 10,145/10,145 tests**, 0 failed |
| Integration (funding-hq-files, funding-hq-reads, funding-intake, funding-messages, funding-money, funding-signing, funding-statements, lenders, vault; 4096 MB) | **9/9 files, 64/64 tests**, 0 failed |
| Flakes | none |

Not run: e2e (EN501); the paid statement eval; no test called the real model.
