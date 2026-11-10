# Task F1-2h review (fresh reviewer, 2026-11-10)

Lane 1, local `feat/automation-engine`, base 839f47ac, code commits 8f8e58d5 to c6d07e10 (16 commits, 33 files, +1575 -55; six new
migrations). No code changed after c6d07e10 (325a7cc5 and df91467d are ledger only), and the package diff is byte for byte
`git diff 839f47ac c6d07e10 -- . ':!.superpowers'`. Read: the brief with EN744 and EN747 (C470 to C474), the report, spec 1.7 §12, §13.2,
§13.3, §14.1, §16.4, §17.2, §19, merge-f1-2g-report.md, task-f1-2g-review.md (choices 2 and 3), task-f1-10-review.md (M1),
task-f1-10-rereview.md (N1); every changed file in full; the bodies each migration re-creates from (diffed: only the stated lines change);
lane 2's band.ts, funding-deal-view.tsx, page.tsx and funding-deal.spec.ts on feat 014c8650.

## Verdict

**Fix round needed: one Important finding (I1), lane 1 SQL.** C474's shared request vanishes for the second lender when the first
lender's submission ends, and nothing tells staff. Everything else is Minor. C469, C465, C466, C470, C471 and C472 meet their bars;
C469's own search found no place the report missed. Security is clean (checked live on the lane 1 stack). Lane 2's code at 014c8650 keeps
working: the two sides share no file, and lane 2's one-condition-per-key stopgap means no request is shared through today's UI.

## Findings

### Critical

None.

### Important

**I1. When the first lender's submission ends, the second lender's condition is asked of no one, and the deal page says it is asked.**
- Where: `20261110064901_funding_f1_one_request_per_key.sql:100-137` (`stip_ask_client` puts the sharer on the first condition's request,
  `shared_request_id`); C442's rule `private.funding_stip_asked(r.client_id, r.stip_id)` reads only the request's own condition, in
  `link_portal_view` (`20261110063821...:55`, `:120`), `private.client_message_link_items` (`20261109174008...:39`) and
  `client_message_approve`; lane 1's `missingItems` (`src/lib/funding/missing.ts`) matches the request by its key.
- What is wrong: the shared request belongs to the first condition only. Once that condition's submission is declined or withdrawn (or
  another lender funds), C442 takes the request off the link. The second lender still waits, but its condition has no request of its own.
- Failure (reproduced on the lane 1 stack, in a transaction rolled back): Harbor and Bayview each ask for a voided check; one press puts
  one request on Dana's link, Bayview's condition shares it. The client picks Bayview's offer and staff withdraw Harbor, or Harbor
  declines. Then: the portal's items are `[]`; the email's items for `stip_requested` / `voided_check` are `[]`; the deal page still reads
  the request by key, so the card says "Asked on Dana's link" with Remind; pressing Remind is refused with FN010 "No open link of this deal
  asks for these items. Ask for them on the client's link first."; the band offers no Ask, because the item reads as asked. Bayview's
  condition stays `asked_of_client` with no card, no email and no reminder. If it is a condition to fund, funding stalls and staff believe
  the client was asked. Before C474 Bayview had its own request and was unaffected. (The pgTAP "Ends" case only checks that the condition
  can be asked again by hand; nothing prompts anyone to.) The same happens when staff clear Harbor's condition while Bayview waits: the
  email drops the request (the report's own edge), though the portal still shows it.
- Fix (lane 1, before F1-8 starts passing every condition of a key): when a shared request's own condition stops waiting while the request
  is open (its submission ends, or staff clear it), hand the request to a sharer that still waits: set `document_requests.stip_id` to that
  condition and clear its `shared_request_id`; the other sharers already point at the same request id, so they stay as they are. One
  private definer trigger (search_path '', no API role's) on `submissions` status and `submission_stips` status does it, and every reader
  stays as it is. pgTAP: Harbor declines, and separately Harbor is withdrawn after Bayview is accepted; each time the portal still shows one
  voided-check card, the email lists it, a Remind is approved, and one upload marks Bayview's condition received.

### Minor

**M1. A shared request shows only the first lender's due date on the portal.**
- Where: `link_portal_view`'s items, `20261110063821_funding_f1_portal_statements.sql:112` (`'due_on', st.due_on`, where `st` is the
  request's own condition).
- What is wrong: a sharer's due date is never read. The deal page (`missingItems`) shows the earliest due date of the item's conditions,
  so staff and client see different dates.
- Failure: Harbor wants the voided check by Nov 20, Bayview by Nov 12. The client's one card says "Due Nov 20"; she sends it on Nov 15 and
  misses Bayview's date. Staff see "due Nov 12".
- Fix: the item's `due_on` is the earliest of the request's own condition and the conditions sharing it that still wait. One pgTAP case.

**M2. The C465 and C466 rules do not reach a request the client answered; "a photo ID for each owner" is still one file.**
- Where: `missing.ts` (an `accepted` request makes the item accepted whatever `held` says); `client_message_link_items` (the request's
  own status); a link request takes one file (`link_document_complete`).
- What is wrong: C466 makes a staff-stored ID count per owner, but the client's own path is one request, one file. Once staff accept that
  file, the item reads accepted on the deal page, in the email and on the portal, whatever the owner count.
- Failure: a two-owner deal. Dana uploads her own photo ID on the portal and staff accept it. Nobody is asked for Sam's ID, though `held`
  correctly says `owner_id` is not held. The bar's "a two-owner deal with one ID still asks for the second" holds only for staff's files.
- Fix (a decision for the controller, not a fix now): either the link asks one `owner_id` request per owner the application names, or
  the spec says that accepting the request is the person's judgement for every owner (then the accept step should name the owner count).

**M3. A gap among the newest three months read reads as a continuous range.**
- Where: `link_portal_view`, `20261110063821...:72-84` (`first_month`, `last_month` of the newest 3 distinct months read).
- What is wrong: only the first and last month leave the database, so July, August and October read as "July to October".
- Failure: the portal's closing line tells the client "We read your bank statements for July to October" when September was never read
  (the deal page flags that gap for staff).
- Fix: also give the months themselves (at most three "YYYY-MM", still no figure), or lane 2 words the line so it does not claim a range
  ("your 3 newest months, through October").

**M4. "The month a statement ends in" is not pinned by any test.**
- Where: `funding_f1_items_held_latest.test.sql`, `funding_f1_portal_statements.test.sql`, `funding_f1_vault_held*.test.sql`: every fixture
  period is a whole calendar month.
- What is wrong: a mutant that counts `period_start` instead of `period_end` (in `funding_items_held` or in `link_portal_view`) survives
  every pgTAP file.
- Failure: none today; a later edit could count a Sep 15 to Oct 14 statement as September, and the latest-3 window would hold or drop the
  item a month off, unseen.
- Fix: one case each with a mid-month period (Sep 15 to Oct 14 counts October).

## The implementer's concerns, weighed

1. **funding-deal.spec.ts:188-190, fixed months: lane 2 carry, with a date.** It passes until 06:00Z on Dec 1 (Chicago's midnight), then the
   C463 case (`:659`, the Review deal's statements count as given) fails in every e2e gate. Lane 1 cannot edit it. It must land before
   Dec 1, in F1-8 or as a controller one-liner if F1-8 is late.
2. **Co-owners need one ID each: lane 2 check, no fix now.** No e2e file seeds a share (`ownership_percent` appears in no `tests/e2e` file
   on feat), so the Review deal stays a one-owner deal unless another file posts step 2 owners onto Dana's company. The merge gate's
   funding-deal run settles it; the demo is F1-8's.
3. **The Send dialog after C474: lane 2 carry.** With today's stopgap (one condition per key) the dialog and the email agree. When F1-8 passes
   every condition of a key, `stipsEmail` must count each key once, including a key already open on the link. It should wait for I1.
4. **The smaller limits: acceptable.** The link task's title lagging a month turn until its next file or read is display only. The shared
   card naming the first lender only is acceptable; with I1's hand-off it names a lender that still waits. Older confirmations reading null
   exist only in test databases.
5. **C472 optional `shown`: safe now.** No regression: a page that posts no hash signs as before, so M1's race stays open exactly as today
   until F1-8 posts it. Carry for lane 1 after F1-8: make `shown` required (a tab loaded before that deploy then gets a reload instead of an
   unchecked sign).

## Lane 2 follow-ups (F1-8)

1. **Before Dec 1, 06:00Z:** `funding-deal.spec.ts:188-190` reads statement months relative to the client's month (the 3 before it), not
   Aug, Sep and Oct 2026.
2. **C472:** page.tsx computes `shownHash(application.text, disclosure)` on the server from the very arrays it renders as `document` and
   `disclosure` (not from a second compose), passes it to the sign step, and posts it as `shown` with Sign and send (64 lowercase hex, as
   `shownHash` gives). On 409 `CHANGED`, show the route's message and refresh the step. Then tell lane 1 to make `shown` required.
3. **C474 (after I1 lands):** drop the one-condition-per-key stopgap and pass every live condition of the key in the press (EN748), and make
   `stipsEmail` count each key once (a key already open on the link and this press's conditions of it are one line).
4. **C470:** the closing line reads `portal.statements`: months as month names from "YYYY-MM"; `confirmedAt` through `portalDate` in the
   client's zone; no "confirmed" clause while it is null; mind M3's gap wording.
5. **C471:** Review says "Changed" only when the newest proposal differs from `statement_figures.proposed`; a null `proposed` (rows from
   before the column) keeps today's rule.
6. **C466:** check the e2e and demo deals whose applicant's company has contacts with a share; store one photo ID per owner where a test
   expects the item held.

## Checked and fine

- **C469.** `private.client_today` is the client's date in its own zone, invoker, search_path '', revoked from every API role (live check).
  `link_application_answers` differs from its newest body (intake_fix_2) in exactly the three lines and the one declaration. `brokerFigures`
  counts on the client's day; `loadBroker` reads the zone itself, a member can read it (`clients_select`), and its read reaches 30 days
  back so UTC+14 is covered. `saveAnswers` takes the client's today at 12:00Z, as the page does. The fixed-clock tests hold: 23:30Z and
  00:30Z in Chicago (unit and integration), Tokyo at 00:30Z, Kiritimati and Etc/GMT+12 in pgTAP, `client_today` stubbed 40 days on and to
  fixed month edges. **My own search:** every live body in `public` and `private` for `current_date`, `now()` casts, `date_trunc(... now())`,
  timestamps cast to dates, and date columns compared with `now()`; and the funding TS (lib/funding, the funding actions, data/lenders,
  vault/link, components/funding, the /d/ routes and lane 2's files on feat) for UTC slicing, `getUTC*` and `/ DAY_MS`. Every funding
  comparison of "today" uses the client's zone or two instants; the rest are the report's left places (`received_on = current_date`,
  `requested_on`, `tellFooterMissing`), display or dedupe only. Nothing missed. (`vault/files.ts` `pastDate` checks a date of birth against
  UTC's today; not a funding count, harmless.)
- **C465.** Held only by read periods ending in the 3 months before the client's month; unread files count none; the Mar 1 / Feb 28 /
  Apr 1 edge cases pass. "It counts once read, or not at all" means statements staff store are not held until someone runs the reader (a
  vault-grant, lender-hub press), so the client keeps being asked meanwhile. That is the brief's rule, recorded here so the controller sees it.
- **C466.** The owner count matches `applicationAnswers` (the applicant's company, `Number.isSafeInteger` as "a JSON number with no
  fraction, at most 2^53 - 1"); the twin test holds the pgTAP literal to the fixture. No company, another company's contact, no contact
  and an ID stored before the owners were named all behave (the last one stops holding once step 2 names a co-owner, as it should).
- **C470.** The confirmation date follows `figuresWaitingFrom` exactly (newest saved-or-discarded read, `>=`, all six); the months are the
  newest 3 end months of `status = 'read'` reads, as `proposeFigures` and `dealPeriods` use; null with no read period or a moved deal.
  `link_portal_view` differs from its newest body only by the `statements` block.
- **C471.** `proposed` is written on insert and on confirm again; select is the table's G1 policy (no member without the vault grant reads a
  row); no API role can update the column (live check). The action sends the server's proposal (unit test).
- **C472.** The check comes after the boxes and the compose and before `link_application_sign`, so a refusal writes nothing. The hash is
  reproducible: both sides compose on the server through the same `composeApplication` and `portalDisclosure` with the link's own business
  name; contacts are ordered by id, `vault_values` is unique per contact and kind, and the disclosure's email and phone come from one row
  each; `JSON.stringify` of two string arrays has no line-ending or whitespace freedom. A change to the answers, owners, business name, phone
  or email account between load and sign is refused, which is the point. The route signs the very `doc` and `disclosure` it hashed.
- **C474 (apart from I1).** One press makes one request and one card; the email counts the key once; an upload or an acceptance marks every
  waiting sharer received; a dead link's sharer is asked again and shares again; title-only conditions never share; the opportunity lock
  serializes presses. `shared_request_id` is member-writable, but a member can already set `status`, so it gives nothing new.
- **Security.** All seven re-created or new functions have search_path ''; definers and grants as before (live: `link_portal_view` and
  `link_application_answers` service role only; `statement_figure_confirm` and `stip_ask_client` authenticated only; `client_today`,
  `funding_items_held` and `stip_request_received` no API role). Nothing new is logged; the new 409 carries fixed words only; no token,
  value or hash goes in a URL.

## Not checked

- No e2e, no db reset, no whole suite (not allowed here). The pgTAP and integration counts are the report's.
- Lane 2's rendering of `statements`, `proposed` and `shown` (not built yet).
- The demo data's co-owners (F1-8).

## Tests run here

- Unit, at c6d07e10: programs, answers-route, sign-route, statement-confirm, owner-twin and vault/link: **6 files, 100/100 passed.**
- Lane 1 stack (55322, migrations through 20261110064901): live privileges and settings of the seven functions and the `proposed` column;
  live function bodies searched for UTC dates; I1 reproduced with fixture rows inside one transaction that was rolled back (nothing kept).
