# Task F1-2i report: a photo ID for each owner on the client's link (lane 1, EN753)

**Status: done.** All four bar items are met. Gate green. Branch: lane 1, local `feat/automation-engine`, base `a3c57068`, head
`a4623900`. Backup pushed as the new branch `origin/feat/lane1-f1-2i` (fast-forward; nothing pushed to feat, main or staging). Package:
`task-f1-2i-package.diff` (`git diff a3c57068..HEAD`, outside `.superpowers` and `.claude`; 6 files, +470).

## Commits

| Commit | Subject |
|---|---|
| ad4b46e8 | test(funding): F1-2i failing first: a photo ID for each owner on the client's link |
| b50db9cd | feat(funding): F1-2i a photo ID for each owner on the client's link |
| 4865bc34 | test(funding): F1-2i failing first: an acceptance with no photo ID on the deal asks for nothing |
| a4623900 | fix(funding): F1-2i ask for the next owner's photo ID only once one is held |

The second pair is EN726: my first fix turned `funding-intake.test.ts` red in the integration gate, so I fixed it test first. It adds a
second migration, because the first was already committed (never edit a committed migration). The brief asked for one migration; this
is the only departure.

## Migrations (no committed migration edited)

- **`20261110111624_funding_f1_owner_id_requests`**
  - `private.funding_owner_ids(client, deal) → (owners, ids)`: new; language sql, stable, search_path `''`, revoked from public, anon,
    authenticated and service_role.
    - Owners: C466's owner rule, moved here from the held rule unchanged: the applicant (one owner when the deal has no contact) plus
      the applicant company's other contacts whose share is a whole JSON number.
    - IDs: the photo IDs on the deal, by the held rule's file rule: stored on the deal, and either staff's or accepted on a request
      of any link.
    - One place now holds the owner count.
  - `private.funding_items_held`: re-created from its newest body (`20261110063547_funding_f1_owner_ids.sql`). `owner_id` is read
    from the helper (`ids >= owners`), and the `identity` class left the files CTE, which nothing else read. Every other rule and the
    revokes are kept.
  - `private.owner_id_requests_add()`: new security definer trigger function, search_path `''`, revoked from every API role. Its
    trigger `document_link_owner_ids` runs `after update of status` when the new status is `accepted`, kind is `document`, the item
    key is `owner_id` and there is no `stip_id`. It does nothing on a link that is off or expired, or once the deal is no longer the
    link contact's. Otherwise it adds `owners - ids - open` requests, where `open` counts the link's catalogue photo ID requests that
    are needed, received or replace. Each new request is:
    - titled `Photo ID, owner <ids+open+n> of <owners>`;
    - kind `document`, class `identity`, item key `owner_id`, status `needed`;
    - placed after the link's last item, and never past position 50.
  - Concurrency and lock order:
    - An advisory lock per link (`pg_advisory_xact_lock(hashtextextended('owner_id_requests:' || link, 0))`) makes two acceptances
      at once count each other.
    - The trigger's name sorts before `document_link_reminder_sync`, so the lock is taken before the link's reminder task row, which
      the inserts recount and reopen.
- **`20261110112555_funding_f1_owner_id_requests_fix`**: re-creates `private.owner_id_requests_add` from its only body, with one more
  check. It now acts only when the accepted request's own file is a stored photo ID on the deal. Before, a request set accepted by a
  raw update with no file asked for "Photo ID, owner 1 of 1". The review and the requests guard always accept a stored file. The
  function keeps security definer, search_path `''` and its revokes, and the trigger is unchanged.

## The bar

- **(a) Met.**
  - What it does: the trigger above, in the migration plus its fix.
  - pgTAP `funding_f1_owner_id_requests.test.sql` (new, 19 tests):
    - Two owners: one request "Photo ID, owner 2 of 2", catalogue-shaped, after the last item; no duplicate on a second acceptance;
      the second ID accepted asks nothing more, and the vault holds the item.
    - Three owners: "owner 2 of 3" and "owner 3 of 3"; accepting the third first adds nothing.
    - An ID staff stored counts: three owners with two IDs ask for "owner 3 of 3".
    - One owner (Solo): nothing more is asked.
    - A link turned off, a full link (the acceptance still goes through), and a raw acceptance with no file: nothing is added.
  - Owner names are never in the title. §13.5 does not list a co-owner's name among what the client sees, and `PortalView` gives
    "never ... another contact's record".
  - "Due as the first was": document requests have no due date of their own. The portal's `due_on` comes only from a lender's
    condition, so the new request reads as the first did (no date). It joins the same reminders because it carries the same item
    key.
- **(b) Met.**
  - Deal page: in `missing.ts`, when `held` is given and lacks `owner_id`, an accepted catalogue photo ID request no longer makes the
    item accepted. The requests still open decide (asked, received or replace), or "not asked" with none. Callers without `held` read
    the links as before. Unit `missing.test.ts` has the new F1-2i test with 10 checks.
  - Email: no code change was needed. The new request has item key `owner_id`, so `client_message_link_items` includes it:
    - the documents email counts it ("Documents still missing: 1 of 2");
    - its received-or-accepted skip waits for it;
    - once the vault holds one ID per owner, held reads every catalogue photo ID request as accepted, and the reminder skips.
  - Portal: `linkView` shows the new card ("Photo ID, owner 2 of 2", needed), `link_portal_view` lists it in `items`, and
    `items_accepted_at` stays null.
  - pgTAP covers the portal items, the approval and `client_message_items` (`owner_id:accepted,owner_id:needed`).
  - Integration (`funding-messages.test.ts`, the new F1-2i test) runs the chain with the real action `reviewDocumentRequest`:
    - the link asks for the second ID, and the portal shows it;
    - the deal page's `missingItems` with `deal_items_held` reads "asked";
    - the tick emails "Documents still missing: 1 of 2";
    - after the second ID is accepted: the item is accepted, nothing more is asked, and the next reminder is skipped (RECEIVED).
- **(c) Met.**
  - The trigger never fires on a stip request: kind must be `document` and there must be no `stip_id`. Shared requests and the
    hand-off are untouched.
  - pgTAP Lender case: accepting Harbor's photo ID condition answers it (the condition is received) and adds no catalogue request.
  - Unit: a lender's photo ID condition keeps its own request's state (accepted stays accepted; asked stays asked).
  - The existing F1-2h files pass: handoff_fix, followups_fix and one_request_per_key, inside test:db.
- **(d) Met.**
  - Both new functions use search_path `''` with explicit revokes from public, anon, authenticated and service_role. Only the
    trigger function is a definer, which its insert in the member's session needs.
  - pgTAP checks `prosecdef`, `proconfig` and that no API role can execute either function.
  - The insert passes the requests guard in the member's session: status needed, no stip, an accessible client.
  - No vault content leaves the vault: the helper gives counts to private SQL only, the titles carry a place number, and no file,
    value or name leaves.

## Failing first

| Commit | Test | Before the fix |
|---|---|---|
| ad4b46e8 | pgTAP funding_f1_owner_id_requests (18 planned then) | 7 ran, 6 failed (1-2, 4-7); then the file stopped at the second owner's review, because the request the fix adds did not exist |
| ad4b46e8 | unit missing.test.ts | 11: 1 failed |
| ad4b46e8 | integration funding-messages.test.ts | 12: 1 failed |
| 4865bc34 | pgTAP funding_f1_owner_id_requests (19) | 19: 1 failed (16, NoFile: two requests were added) |
| 4865bc34 | integration funding-intake.test.ts | 14: 1 failed (the F1-2e phases case), alone and in the gate |

## Mutants (each killed)

| Rule | Mutant | Killed by |
|---|---|---|
| no duplicate while one is open | `owners - ids` (open not subtracted) | owner_id_requests 7, 8, 10 |
| an ID staff stored counts | IDs counted only when accepted on a link | owner_id_requests 11; owner_ids 1, 3-6 |
| only an open link gains requests | revoked check dropped | owner_id_requests 13 |
| never past 50 items | cap dropped | owner_id_requests 14, 15 (the acceptance itself fails) |
| a lender's condition never fires it (c) | `kind = 'document'` and `stip_id is null` dropped from the trigger | owner_id_requests 16 (now 17) |
| held: one ID per owner | `ids > owners` | owner_id_requests 8; owner_ids 1, 3-6 |
| the trigger is a definer | `security invoker` | owner_id_requests: the member's acceptance fails ("permission denied for schema private"), file stops |
| only a held photo ID asks (EN726 fix) | the file check dropped (the body before a4623900) | owner_id_requests 16 (failing first, 4865bc34) |
| missing.ts: accepted base ID skipped while short | skip line dropped | unit F1-2i |
| missing.ts: a lender's condition keeps its state | skip applied to stip requests too | unit F1-2i |
| missing.ts: no `held`, as before | a missing `held` read as `[]` | unit F1-2i and the existing states test |
| missing.ts: only the photo ID | applied to every item key | unit F1-2i (articles) |

Test numbers in this table are those of the 18-test file the mutants ran against, before NoFile was added as 16. The SQL mutants were applied with `create or replace` and the pgTAP files run against them. The real bodies were then restored and
passed, and a db reset followed.

## Gate (EN501, EN688)

| Step | Result |
|---|---|
| db reset (11:28Z, after both migrations) and seed:packs | pass; 14 new packs seeded, 0 already up to date |
| gen:types after the reset | no diff (private functions and a trigger only); the line-endings-only rewrite was restored, not staged |
| test:db: every funding, vault and lender pgTAP file plus access, link_tokens, query_speed, rls, submissions | PASS: **40 files, 2,188 tests** |
| typecheck (`.next` cleared) | exit 0 (at b50db9cd; later commits are SQL only) |
| lint | exit 0: 0 errors, the 2 known ledger mock warnings |
| Lock | free; taken atomically at 11:21:30Z as `lane1 F1-2i 2026-11-10T11:21:30Z`, held without a gap through every unit and integration run, removed at 11:32:09Z after checking the line was ours |
| WHOLE unit suite | **443/443 files, 10,198/10,198 tests**, 0 failed (run before and after the EN726 fix, green both times) |
| Integration (funding-hq-files, funding-hq-reads, funding-intake, funding-messages, funding-money, funding-signing, funding-statements, lenders, vault; 4096 MB) | final: **9/9 files, 65/65 tests**, 0 failed |

- The first integration runs were red because of my change (EN726), not a flake: 1 of 65 failed (funding-intake, F1-2e phases).
  The whole set ran twice before I reran that file alone; it failed the same way all three times.
- Cause: the test sets the link's requests accepted by a raw update with no file, so the trigger asked for "owner 1 of 1".
- I fixed it test first (4865bc34, a4623900), then redid db reset, seed:packs, test:db, the whole unit suite and the integration set.
  All green.

**Flakes:** none.

## Untested

- Two acceptances racing on the same link. The advisory lock is reasoned, not raced on the stack. Under read committed, the second
  acceptance waits, then its next statements see the first one's committed requests and IDs. The lock is taken before the link task
  row: the trigger's name sorts before `document_link_reminder_sync`, and `checklist_task_received`, which runs earlier, locks only
  checklist tasks.
- No e2e (EN501). I did not run the paid statement eval, and no test called the real model.
- I did not read `node_modules/next/dist/docs/`: no route or server code changed (only a pure library function and SQL).

## Concerns

1. **Two migrations, not one.** The second is the EN726 fix of my own red. It re-creates only the trigger function.
2. **The place is a count, not a person.**
   - An ID is not tied to an owner, so "owner 3 of 3" means the third ID of three, not a named co-owner.
   - With a staff-stored ID, the remaining owner may in fact be the second person on the application.
   - Names are left out by design (§13.5, PortalView).
3. **When nothing is added:**
   - The trigger adds nothing when owners are added after the last acceptance, the link is full, or the link is off.
   - In those cases the deal page reads the item "not asked", and its press asks again with a new "A photo ID for each owner" request.
   - Accepting a file on that request adds the rest.
   - Meanwhile the documents email skips (RECEIVED), because nothing on the link is open. The three views agree.
   - Re-accepting an accepted request also re-runs the count. The review RPC allows accepted to accepted, but I did not check whether
     the UI offers it.
4. **A lender's photo ID condition on a short deal:** the deal page's merged `owner_id` item no longer takes "accepted" from the
   catalogue request while held lacks the item, so the condition's own request decides. Lender conditions still never count as held
   (I1).
5. **Pre-existing, unchanged:** `checklist_task_received` closes a checklist task titled "Collect A photo ID for each owner" on the
   first acceptance, though co-owners' IDs are still missing (it matches titles).
6. **Lane 2 (F1-8 or a follow-up):**
   - Portal: the new cards' titles already carry "Photo ID, owner 2 of 2", so no portal wording is needed.
   - Deal page band: the card is still titled "A photo ID for each owner", with the open request's state line ("Asked on Dana's link
     ...").
     - Words such as "1 of 2 photo IDs" there need an owner and ID count that `missingItems` does not carry.
     - If lane 2 wants it, lane 1 can expose the counts in a small member read (a carry, not done here).
   - Demo and e2e: on a co-owner deal, accepting one owner's link upload now adds a request. Any e2e that counts the link's items or
     expects "documents in" on such a deal must upload and accept one ID per owner, or store them as staff. This extends F1-2h's C466
     follow-up.

## Fix round 1 (EN754)

**Status: M1, M2 and M3 closed.**
- Head `73c6e5f3`, pushed as `origin/feat/lane1-f1-2i` (fast-forward `a4623900..73c6e5f3`).
- Package: `task-f1-2i-package-fix-1.diff` (`git diff a4623900..HEAD`, outside `.superpowers` and `.claude`; 4 files, +161 -5).

| Commit | Subject |
|---|---|
| b9c85621 | test(funding): F1-2i fix round 1 failing first: the link row lock, an answered condition, the open count |
| 73c6e5f3 | fix(funding): F1-2i fix round 1: the link row lock; an answered condition waits for the owners |

There is one new migration, `20261110115512_funding_f1_owner_id_lock`, made with `supabase migration new`. No committed migration was
edited.

### Each item

- **M1, closed.**
  - Change: `private.owner_id_requests_add` is re-created from its newest body (`20261110112555_funding_f1_owner_id_requests_fix`).
    The advisory lock line becomes `perform 1 from public.document_links l where l.client_id = new.client_id and l.id = new.link_id
    for update;`. That is the row lock `stip_ask_client` and `offer_publish` take before they read the link's last position. Every
    other rule is kept: security definer, search_path `''`, the revokes, and the unchanged trigger.
  - Two acceptances on one link still count each other.
  - The lock order (request, checklist task, link, link task) is the review's, with no cycle through the app.
  - Race on the stack (two sessions, committed fixtures, removed by the gate's db reset). A colleague session locks the link `for
    update`, appends at the next position and holds for 4 s; a member's real `document_request_review` on the link's photo ID starts
    1.5 s later.
    - Before the fix: the acceptance failed with `duplicate key value violates unique constraint "document_requests_position_key"`
      and nothing was accepted.
    - After the fix: the acceptance waited 2.6 s and succeeded. The link reads 1 photo ID (accepted), 2 articles (the colleague's), 3
      "Photo ID, owner 2 of 2" (needed).
  - pgTAP pins the change: no lock on the trigger's own advisory key is held after the acceptances in the file's transaction. The
    race itself cannot run in pgTAP.
- **M2, closed.**
  - Change in `missing.ts`: while owners are short (`held` lacks `owner_id`) and a catalogue photo ID request is needed, received or
    replace, a lender's accepted photo ID condition request no longer marks the item accepted. The open catalogue request decides.
  - Only a catalogue request counts as open: another lender's open condition leaves the answered one as F1-2h left it.
  - With nothing open on the link, or once one ID per owner is held, the item reads accepted as before.
  - Unit: the new M2 test in `missing.test.ts`:
    - the review's three-owner probe reads "asked" (it was "accepted");
    - two owners with the catalogue file received or sent back read "received" or "replace";
    - nothing open reads "accepted";
    - another lender's open condition reads "accepted";
    - one ID per owner held reads "accepted".
  - The earlier F1-2i case (an answered condition with no open catalogue request reads accepted) stays green.
- **M3, closed.** pgTAP `funding_f1_owner_id_requests.test.sql` now has 26 tests:
  - Resent, the review's sequence: Dana's ID accepted; Ravi's uploaded on "owner 2 of 2"; Dana's sent back and re-sent; Dana's
    accepted again. No new request while Ravi's is received, and none while Ravi's is sent back (replace).
  - Expired and Moved: a link past its expiry, or a deal now held by another contact of the company, gains nothing.
  - OtherDeal, NotId and NotStored: an accepted request whose file is on the contact only, of another class, or not stored asks for
    nothing.
  - Later: an owner added later is asked on the next acceptance, numbered after the request still open ("owner 3 of 3").
  - LenderOpen: a lender's open photo ID condition on the same link does not stop the second owner's catalogue request. This pins
    today's choice.
  - The M1 lock case.

### Failing first (b9c85621, against the code before the fix)

| Test | Before |
|---|---|
| pgTAP funding_f1_owner_id_requests | 26: 1 failed (the lock case; the M3 cases pass on the code and are proven by the mutants below) |
| unit missing.test.ts | 12: 1 failed (M2) |

Two test changes landed with the fix in 73c6e5f3:
- The first lock case counted every advisory lock this backend held. Other functions in the file take their own, so it stayed red
  after the fix. I narrowed it to the trigger's own key. It fails against the old body (mutant 9 below) and passes on the new one.
- One unit line pins "only a catalogue request decides" (it kills mutant M2-c below).

### Mutants (each killed)

| Rule | Mutant | Killed by |
|---|---|---|
| received and replace count as open (review mutant 1) | open count `needed` only | owner_id_requests 17, 18 (Resent) |
| the place counts the open requests (2) | title `v_ids + n` | 21 (Later) |
| an expired link gains nothing (3) | expiry check dropped | 19 |
| the deal must be the link contact's (4) | link-contact check dropped | 19 (Moved) |
| the file is on the deal (5) | `d.opportunity_id = v_deal_id` dropped | 20 |
| the file is a photo ID (6) | class check dropped | 20 |
| the file is stored (7) | stored check dropped | 20 |
| a lender's condition is not an owner's open request (8) | open count without `kind = 'document'` and `stip_id is null` | 23 (LenderOpen) |
| M1: the link row lock (9) | the advisory lock back in place of the row lock | 24 |
| M2-a | an answered condition counts again (`r.stipId === null` only) | unit M2 |
| M2-b | open means `needed` only | unit M2 |
| M2-c | an open lender condition counts as an owner's open request | unit M2 (the added line) |

The SQL mutants were applied with `create or replace` from the new migration's body and the pgTAP file run against each. The real body
was then restored and passed, and a db reset followed. Dropping the lock line entirely cannot be killed in one pgTAP session; the race
above covers it.

### Gate (EN501, EN688)

| Step | Result |
|---|---|
| db reset (11:57Z) and seed:packs | pass; 14 new packs seeded, 0 already up to date |
| gen:types after the reset | no diff (one private function re-created); the line-endings-only rewrite was restored, not staged |
| test:db: every funding, vault and lender pgTAP file plus access, link_tokens, query_speed, rls, submissions | PASS: **40 files, 2,195 tests** |
| typecheck (`.next` cleared) | exit 0 |
| lint | exit 0: 0 errors, the 2 known ledger mock warnings |
| Lock | free; taken atomically at 12:00:02Z as `lane1 F1-2i fix 1 2026-11-10T12:00:02Z`, held through both runs, removed at 12:02:13Z after checking the line was ours |
| WHOLE unit suite | **443/443 files, 10,199/10,199 tests**, 0 failed |
| Integration (funding-hq-files, funding-hq-reads, funding-intake, funding-messages, funding-money, funding-signing, funding-statements, lenders, vault; 4096 MB) | **9/9 files, 65/65 tests**, 0 failed |
| Flakes | none |

Not run: e2e (EN501) and the paid statement eval. No test called the real model.
