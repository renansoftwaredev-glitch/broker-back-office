# Task F1-2i review (fresh reviewer, 2026-11-10)

Lane 1, local `feat/automation-engine`, base a3c57068, head a4623900 (4 commits: ad4b46e8, b50db9cd, 4865bc34, a4623900; 6 files, +470;
two new migrations, `20261110111624_funding_f1_owner_id_requests` and its `_fix`). `task-f1-2i-package.diff` is byte for byte
`git diff a3c57068 a4623900` outside `.superpowers` and `.claude`. Read: the brief (bars a to d), the report, the package, every changed
file in full; spec revision 1.7 §13.2, §13.5, §14.1, §14.3, §19; `task-f1-2h-report.md` (C466, M2, fix round 2) and
`task-f1-2h-rereview.md`; on the lane 1 stack (55322, migrations through 20261110112555): `document_request_review`, the requests guard,
`checklist_task_received`, `document_link_reminder_sync` and `_recount`, `client_message_link_items`, `link_portal_view`,
`link_document_begin` and `_complete`, `stip_ask_client`, `offer_publish`, the triggers and constraints on `document_requests`; in the
app: `missing.ts`, `band.ts`, `funding-deal-view.tsx`, `link-panel.tsx`, `vault/link.ts`, `connectors/client-messages.ts`. Every SQL run
was inside a transaction that was rolled back.

## Verdict

**Ready to merge. No Critical or Important finding; three Minors.** The trigger does what bar (a) asks, the held rule keeps C466's owner
count exactly, `missingItems` is backward compatible, the email and the skip follow from the new request with no send change, and the
security is clean (one definer, `search_path ''`, no API role on either function, the requests guard untouched). The per-link lock works
as reasoned: I raced it on the stack and the second acceptance waits. M1 (a position race with the other two appenders) and M3 (test
gaps) are small lane 1 changes that fit one short fix round if the controller wants them; M2 can carry to F1-8.

## Findings

### Critical

None.

### Important

None.

### Minor

**M1. An acceptance can fail when a colleague adds to the same link at the same moment.**
- Where: `20261110112555_funding_f1_owner_id_requests_fix.sql:18, 38-42` (`private.owner_id_requests_add`: the advisory lock, then
  `max(r.position)`, then the insert). The two other functions that append to an existing link, `stip_ask_client`
  (`20261110064901...:72-81, 115`) and `offer_publish`, lock the deal and then the link row `for update` before they read
  `max(position)`. `document_requests_position_key` is unique on (client_id, link_id, position).
- What is wrong: the advisory key serializes the trigger only with other acceptances. It reads the link's last position without the link
  row lock the other appenders hold, so it cannot see a request they inserted but have not committed, and it picks the same position.
- Failure (raced on the stack): session 1 inserted a request at position 3 of a link and held its transaction open (standing in for
  `stip_ask_client` mid-call). Session 2, a member's real `document_request_review` on that link's photo ID, computed position 3 for
  "Photo ID, owner 2 of 2" and waited on session 1's transaction for that key (`pg_locks`: transactionid ShareLock, not granted, blocked
  by session 1). When session 1 rolled back, session 2 finished. Had it committed (a colleague asks a lender's condition or publishes an
  offer on that link at that moment), session 2 ends with a duplicate key error: the Accept click fails and nothing is accepted. A retry
  works and nothing is lost. Rare: two people on one link within the same fraction of a second.
- Fix: replace the advisory lock with the lock the other appenders take, one line in a new migration:
  `perform 1 from public.document_links l where l.client_id = new.client_id and l.id = new.link_id for update;`. It still makes two
  acceptances on one link count each other, and it lines the trigger up with `stip_ask_client` and `offer_publish`. The lock order becomes
  request, checklist task, link, link task: `stip_ask_client` and `offer_publish` take deal, link, link task, and the client's upload takes
  link, its own request, link task, so there is no cycle through the UI (the insert already takes a key-share lock on the link row today,
  so this adds no new pairing). If the controller prefers no change, record it as F1-2h's R3 was.

**M2. The deal page reads the photo ID as accepted when a lender's photo ID condition was answered, though an owner's ID is still
missing and the link still asks.**
- Where: `src/lib/funding/missing.ts:74-78`. The F1-2i skip applies only to catalogue requests (`r.stipId === null`); an accepted
  condition request still raises the merged `owner_id` item to accepted. The trigger, rightly by bar (c), does not run on that acceptance.
- What is wrong: bar (b) wants the deal page, the portal and the email to agree. With a lender's photo ID condition answered while the
  vault holds fewer IDs than owners and a catalogue photo ID request is still open on the link, the deal page says accepted while the
  portal shows the open card and the documents email counts it.
- Failure (probe of `missingItems`, no file changed): three owners; Dana's ID accepted on the link, so "owner 2 of 3" and "owner 3 of 3"
  are open; Harbor's photo ID condition is answered with Ravi's ID (2 IDs of 3, held lacks `owner_id`). `missingItems` gives `owner_id`
  "accepted", so the Missing band drops the card, while the portal asks for two more IDs (one is missing) and the email counts two. With
  two owners, the same happens when Harbor's condition is answered before the catalogue request (that case is as F1-2h left it). Staff may
  send the file to lenders believing every ID is in; the first sign is a lender asking again.
- Fix: while owners are short, let an open catalogue `owner_id` request decide over an accepted condition request: skip accepted stip
  requests too for the `owner_id` item when any catalogue `owner_id` request is needed, received or replace. The existing F1-2i unit
  case (an answered condition with no open catalogue request reads accepted) stays green, and the lender's own state still shows in the
  band's condition lines. Or carry it to F1-8 with the owner and ID counts read the implementer offered (concern 6). Not a merge blocker.

**M3. The tests leave several of the trigger's rules unguarded.**
- Where: `supabase/tests/funding_f1_owner_id_requests.test.sql`.
- What is wrong: I ran the file against nine mutants of `private.owner_id_requests_add`, each re-created inside the file's own
  transaction (rolled back). All nine pass all 19 tests: (1) `received` and `replace` dropped from the open count; (2) the open term
  dropped from the title number (`v_ids + n`); (3) the expiry check dropped; (4) the link-contact check dropped; (5) the "file on this
  deal" check dropped; (6) the file's class check dropped; (7) the file's stored check dropped; (8) the open count also counting a lender's
  condition requests; (9) the lock dropped (expected: pgTAP cannot race). The harness kills a title mutant, so it works. The report's own
  mutants are not repeated here.
- Failure: mutant 1 is a realistic regression. On the stack, "Dana's ID accepted; Ravi's uploaded on owner 2 of 2; Dana's sent back
  ('blurry') and re-sent; Dana's accepted again" gives no new request with the real code (correct), and a second
  "Photo ID, owner 2 of 2" with mutant 1. A later edit that drops `received` from the open count would ship green.
- Fix: three pgTAP cases: that sequence (no duplicate while the next owner's ID is received); an expired link gains nothing; an accepted
  request whose file is not a stored photo ID on the deal asks for nothing (the NoFile case has no file at all, so it cannot tell the
  file checks apart). Optionally one case pinning today's choice for a lender's photo ID condition open on the same link (the catalogue
  request is still added).

## The implementer's concerns, weighed

1. **Two migrations, not one: accept.** The second is the EN726 fix of the implementer's own red. Diffed against the first: it
   re-creates `private.owner_id_requests_add` from its only body with one added check (the accepted request's own file is a stored photo ID
   on the deal); definer, `search_path ''` and the revokes are kept; the trigger is unchanged.
2. **The place is a count, not a person: accept.** "Owner 3 of 3" means the third ID of three. Names stay out: §13.5 does not list
   another contact's name among what the client sees, and `PortalView` gives "never another contact's record". The denominator can go
   stale if owners are added later ("owner 2 of 2" stays while the deal now has three); the next acceptance adds "owner 3 of 3". If Renan
   wants names on the cards, that needs a §13.5 ruling first.
3. **Some cases add nothing (owners added later, a full link, a link that is off): accept.** In each the deal page reads the item "not
   asked" (`held` lacks it, the accepted catalogue request is skipped, nothing open), the band asks again, and the next acceptance adds
   the rest; the email skips RECEIVED and the portal shows nothing open, so the three views agree. Re-accepting an accepted request: the
   link panel offers Accept only on a received file (`link-panel.tsx:597`), so it is RPC only, and it re-runs the count with no duplicate
   (pgTAP 7).
4. **A lender's photo ID condition on a short deal: Minor, M2.**
5. **The checklist task closing on the first acceptance: accept; it does not arise with the shipped pack.** `checklist_task_received`
   compares the whole lower-case title. `business_funding` has no photo ID checklist task, and `personal_funding`'s is "Collect a photo ID"
   (`packs/overlays/funding.json:182`), which never matches "Collect A photo ID for each owner". Only a staff-typed task with that exact
   title is affected, and the new requests' titles match nothing.
6. **Lane 2 wording and the co-owner e2e impact.** Wording: carry to F1-8. The band's state line "Asked on Dana's link <day>" uses the
   earliest of the item's requests (`band.ts:63`), so it shows the first request's day, not the next owner's; "1 of 2 photo IDs" words
   need the count read the implementer offered. e2e: accept. No e2e accepts a photo ID through the UI, none gives a co-owner a share, and
   the raw SQL acceptances there carry no stored photo ID, so the fixed trigger adds nothing. The demo deals belong to F1-8 (C466's
   follow-up is already open).

## Checked and fine

- **(a) The trigger on the accept path.** pgTAP 19/19 on the stack. One request per missing owner, titled "Photo ID, owner N of M",
  catalogue-shaped (kind `document`, class `identity`, key `owner_id`, no stip, status needed), after the link's last item; none while
  one is open; none for one owner, a link that is off, a full link (the acceptance still goes through) or no stored file. Only one
  accept path exists (`document_request_review`; a member's raw update meets the same guard rule and fires the same trigger). Several
  rows accepted in one statement: each row's trigger runs after all are updated and counts the others' new requests as open, so no
  duplicates.
- **(c) A lender's condition never fires it.** The `when` clause needs kind `document` and no stip (the table's check already ties a stip
  to kind `stip`); pgTAP 17. The hand-off changes only `stip_id`, which fires no `update of status` trigger.
- **Concurrency, raced on the stack (race 1).** Session 1 held the link's advisory key; session 2, a member's real acceptance on that
  link, waited on it (`pg_stat_activity`: Lock/advisory, blocked by session 1) and finished correctly ("Photo ID, owner 2 of 2") when
  session 1 ended. Two acceptances that both commit could not be raced without committing fixtures; under read committed the trigger's
  later statements each take a fresh snapshot (a volatile PL/pgSQL function), and `funding_owner_ids` (stable SQL) runs inside a statement
  begun after the lock, so the second acceptance counts the first one's ID and request. The same request accepted twice at once is
  serialized by `document_request_review`'s `for update`; the second sees the first one's new request open. Gaps left: M1, and an
  acceptance racing a staff-stored ID (the second ID may get an extra request that the held rule then shows as accepted everywhere; harmless).
- **Trigger order (F1-2g R1's lesson).** After-update triggers on `document_requests` fire as `checklist_task_received`,
  `document_link_owner_ids`, `document_link_reminder_sync`, `stip_request_received`. The inserts fire `document_link_reminder_sync_insert`
  inside the trigger, after the lock; the foreign key check on the link (its trigger name sorts first) comes before the link task. So
  the order is request, checklist task, lock, link (key share), link task: the task is last, as on every other path, and the acceptance
  never locks the deal. One theoretical cycle exists only through a raw RPC accepting a request that is in `replace` while the client
  begins a re-upload on it; the UI never offers Accept there.
- **The re-created held rule.** Diffed against its newest body (`20261110063547_funding_f1_owner_ids.sql`; no migration in between
  re-creates it): the owner rule moved into `funding_owner_ids` word for word, the ID count keeps the same file rule, `identity` left the
  files CTE that only the owner count read, and bank statements, details and tax return are unchanged. Same revokes.
- **(b) `missingItems`.** Without `held` it reads the links as before (unit). With `held` lacking `owner_id`, an accepted catalogue
  request no longer marks the item accepted; the open requests decide. The only caller (`funding-deal-view.tsx:149`) always passes
  `held`, read from `deal_items_held`, which any member with access to the client can read, so the skip never runs on a missing read.
- **The email.** `client_message_link_items` is keyed by item key at send, so a chain approved before the first acceptance includes the
  new request; the skip is per message (`connectors/client-messages.ts:51`), so a reminder skipped as RECEIVED before the acceptance does
  not stop the later ones; once one ID per owner is held, every catalogue photo ID request reads accepted and the reminder skips. The link
  task's recount leaves out held catalogue items and reopens on the insert ("Documents still missing: 1 of 3").
- **(d) Security.** On the stack: `owner_id_requests_add` is the only definer; both new functions have `search_path=""` and
  `proacl {postgres=X/postgres}`; API roles have no usage on `private`. The definer reads only rows scoped to `new.client_id`. The
  requests guard is unchanged (F1-2h's body with `v_handoff`); the trigger never sets `trifecta.stip_handoff`; its insert meets the
  guard's member insert rule (status needed, no file, no stip, a client the member can reach), because the role setting stays
  `authenticated` inside the definer. The title carries a place number only; no file, value or name reaches the portal, and the "N of M"
  count is within §13.5's "a count of files received".
- **Closed deals.** The trigger, like `stip_ask_client` and `offer_publish`, does not check that the deal is open; emails skip with
  DEAL_CLOSED. Not a finding.

## Not checked

- No integration run, no e2e, no db reset (not allowed here). The integration, whole-unit and test:db counts are the report's.
- Two acceptances that both commit (see race 1).
- Lane 2's band and portal code beyond the lines named above.

## Tests run here

- pgTAP `funding_f1_owner_id_requests.test.sql` on the lane 1 stack, unchanged code: **19/19 passed** (rolled back).
- Nine SQL mutants (M3), each in a rolled-back transaction: all survived; a title mutant used as a control failed tests 1-2.
- Unit `tests/unit/funding`: **58 files, 1,255/1,255 passed** (`missing.test.ts` 11/11).
- Race 1 (the advisory wait) and race 2 (the position wait, M1), two sessions each, rolled back.
- The replace sequence of M3 on the real code (no new request) and on mutant 1 (a duplicate), rolled back.
- A `missingItems` probe from the scratchpad (M2), no repository file changed.
