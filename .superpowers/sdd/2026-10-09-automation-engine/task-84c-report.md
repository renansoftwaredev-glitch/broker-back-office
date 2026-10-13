# Task 84c report: only the server issues document, offer and stip link tokens (Ruling EN153)

**Status:** DONE_WITH_CONCERNS (the concerns are notes for later tasks, not open defects in this one)

## Commits
- cf2985b fix(links): only the server issues document, offer and stip link tokens (EN153)
- 11f9264 test(engine): CR023 from the re-created offer_publish is a member refusal, never a run's reason (Task 84c)

## What was built, file by file

### Migration `supabase/migrations/20261013175307_link_tokens.sql` (made with `npx supabase migration new link_tokens`)
I found the member-callable functions with `grep -rn "p_token_hash" supabase/migrations`, then confirmed them with a pgTAP query over every `public` function that has a `p_token_hash` argument and is executable by `authenticated` or `anon`. Exactly three were found. The `link_*` functions behind the /d/ routes are already service-role only.

The changed functions follow. Each body was copied from the function's newest body and diffed line by line against that body. The only differences are the ones listed here.

| Function | Old signature (newest body from) | New signature |
|---|---|---|
| `public.document_link_create` | `(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_token_hash bytea, p_expires_at timestamptz, p_items jsonb, p_due_at timestamptz) returns bigint`, invoker (20261009221504_document_link_reminder_guard.sql) | `(p_client_id bigint, p_contact_id bigint, p_opportunity_id bigint, p_expires_at timestamptz, p_items jsonb, p_due_at timestamptz) returns bigint`, invoker |
| `public.offer_publish` | `(p_offer_id bigint, p_disclosure_document_id bigint, p_no_disclosure_reason text, p_token_hash bytea default null, p_expires_at timestamptz default null) returns boolean`, definer (20261011025921_plans_final_fixes.sql) | `(p_offer_id bigint, p_disclosure_document_id bigint, p_no_disclosure_reason text, p_expires_at timestamptz default null) returns bigint`, definer |
| `public.stip_ask_client` | `(p_stip_id bigint, p_token_hash bytea, p_expires_at timestamptz, p_due_at timestamptz) returns boolean`, invoker (20261010171544_funding_polish.sql) | `(p_stip_id bigint, p_expires_at timestamptz, p_due_at timestamptz) returns bigint`, invoker |
| `private.document_links_guard_update()` (trigger, before insert or update) | 20261009222445_document_link_guards_null_safe.sql | same signature, `create or replace` |
| `public.document_link_issue_token` | did not exist | `(p_client_id bigint, p_link_id bigint, p_token_hash bytea, p_expires_at timestamptz) returns void`, security definer, `search_path=''` |

How each one changed:
- **The three member functions.** Each old signature is dropped and the new one created, so no overloads are left. Each stores `extensions.digest(extensions.gen_random_bytes(32), 'sha256')`, a hash nobody holds. Every other check is unchanged.
- **Grants.** They are restated exactly as before: revoke from public and anon, grant to authenticated.
- **Return values.** `offer_publish` and `stip_ask_client` now return the new link's id, or null when the item went on the deal's open link. They used to return true or false. The server needs the id to issue the token.
- **offer_publish without an expiry.** The old rule was "no token, no new link" (a 3-argument call publishes onto the open link only, as seed-demo does). It is now "no expiry, no new link", so the behaviour is the same.
- **stip_ask_client's internal 22023 message.** It now reads 'a new link needs a future expiry'. It was 'a new link needs its token and a future expiry'. The message is not in `STIP_REFUSALS` and users never see it: they get the generic words.
- **The link guard** has two changes:
  - A link a member inserts (role authenticated, directly or through the three functions) gets a hash nobody holds.
  - `token_hash` changes only when the role is not authenticated and the marker `trifecta.link_token` equals the link id. Only `document_link_issue_token` sets that marker. A member who sets the marker is still refused, and so is a raw service-role UPDATE without it (42501). Every other branch is identical.
- **`document_link_issue_token`** is revoked from public, anon and authenticated, and granted to service_role. It checks four things:
  - the hash is 32 bytes (22023);
  - `p_expires_at > now()`, the creation bound (22023), with the table's 1-year ceiling `document_links_expiry_ceiling_check` still applying (23514);
  - the link is the client's;
  - the link is not turned off (22023).

  It then sets the hash and the expiry. Issuing again replaces both, so the earlier token stops working.
- **Stored links** keep their hashes. Service-role inserts (the e2e and integration fixtures) keep the hash they give.

### TypeScript
- `src/lib/vault/link.ts`: `issueDocumentLink(db: ScopedDb, linkId, expiresAt): Promise<string>`. It makes the token with `newLinkToken()`, calls `document_link_issue_token` through scopedDb, and returns `/d/<token>`. On failure it throws an Error that carries only the database's code, as `issueSigningLink` does.
- `src/lib/actions/links.ts`: `createDocumentLink` makes the link with the member's session (all checks unchanged), then returns `issueDocumentLink(scopedDb(createAdminSupabase(), client_id), linkId, expiresAt)` with the same expiry it sent.
- `src/lib/actions/offers.ts`: `askClientForStip` and `publishOffer` send only the expiry. When the database returns a link id, `newLinkPath` issues the token, and the path is returned once as before. When it returns null, there is no new link and no issue call.
- `src/lib/database.types.ts`: regenerated with the three new signatures and `document_link_issue_token`.
- `scripts/seed-demo.ts`: the demo link is made with the member's session, then issued with the service role. The token is still dropped.
- `tests/unit/admin-client-guard.test.ts`: `src/lib/actions/links.ts` and `src/lib/actions/offers.ts` were added to the ruling 53/54 allow-list with a Task 84c comment. This is the same pattern as `actions/signing.ts` in 84a.

### Tests
- New `supabase/tests/link_tokens.test.sql`, 29 tests:
  - the old signatures are gone and each function has exactly one signature;
  - no function that anon or authenticated can execute takes `p_token_hash`;
  - the issue function's grants, definer setting and search_path;
  - a member makes each kind of link as before, and each stores a 32-byte hash of its own;
  - a member's direct insert never stores the hash they chose;
  - a member cannot change a hash, even with the marker set, and cannot call the issue function;
  - the service role issues each kind of token, and issuing again replaces the hash and the expiry;
  - the issue function refuses a short hash, a past expiry, an expiry beyond a year, another client's link and a turned-off link;
  - a raw service-role UPDATE of a hash is refused.
- `supabase/tests/document_links.test.sql`, still 230 tests:
  - A helper `pg_temp.link_create` makes the link as the member, then issues the named token as service_role, which is the app's two steps.
  - The 31-byte test now expects the issue function's 22023.
  - The member-insert tests find the x25 link by its author and expiry, because its hash is no longer x25's.
  - The grant test uses the new signature.
- `supabase/tests/submissions.test.sql`, still 263 tests:
  - A helper `pg_temp.issued(link, hash)` is the server step.
  - Calls use the new signatures, and booleans are read as `is not null`.
  - The grant and definer checks use the new signatures.
- `tests/unit/actions/links.test.ts` and `tests/unit/funding/offers.test.ts`:
  - The member's call never carries `p_token_hash`.
  - `document_link_issue_token` gets `{ p_client_id, p_link_id, p_token_hash: tokenHash(returned token), p_expires_at: the expiry sent }`.
  - There is no issue call when the item went on an open link.
- `tests/integration/offers.test.ts`:
  - New test: a member makes a document, an offer and a stip link with the new RPCs. For each one, the member's own hash is refused by the issue RPC (42501) and by a direct UPDATE (42501), and `resolveDocumentLink` returns null for it. After `issueDocumentLink`, the link resolves to the right id.
  - The existing tests now use the new signatures and issue the token through `issueDocumentLink`.
- `tests/unit/automation/describe.test.ts`: CR023 was added to NOT_REASONS. The engine-source scan reads every migration from 20261011050731 on, and the re-created `offer_publish` carries CR023, its disclosure-gate refusal for members.

## TDD evidence
RED, before the migration and the code:
- **pgTAP** `link_tokens.test.sql`: planned 29, ran 5, all 5 failed. Tests 1–3: the old signatures still exist. Test 4 (no overloads): the issue function was missing. Test 5 named the three member functions that take `p_token_hash`. The run then died on the missing `document_link_issue_token`.
- **Integration** `offers.test.ts`: 1 failed (PGRST202, the new signatures don't exist), 4 passed.
- **Unit** `links.test.ts` and `offers.test.ts`: 4 failed (the token test in links, the stip open-link test, the stip FC44 test, publishOffer), 98 passed.

GREEN:
- After `supabase migration up`: `link_tokens.test.sql` 29/29, `document_links.test.sql` 230/230, `submissions.test.sql` 263/263.
- Unit (links, offers, admin guard): 114/114. Integration (offers, document-link): 12/12.

## Gate (exact counts, after the final code)
- `npx supabase db reset && npm run seed:packs && npm run demo:seed`: OK. seed:packs seeded 13 packs. demo:seed made the funding demo's link and issued its token.
- `npm run test:db`: 79 files, 4238 tests, PASS.
- `npm test`: 175 files, 4548 tests passed. The first run had 1 failure, the describe.test CR023 scan, fixed in 11f9264.
- `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096): 39 files, 389 tests passed.
- `npm run typecheck`: clean. `npm run lint`: clean.
- `npm run gen:types`: no diff (line endings only).
- `npm run build`: OK.
- E2E (`npx playwright test`): 42 passed (3.9 min) across document-link, submissions (stips and offers), funding-hq, funding-money, lenders and public-links.
  - The whole e2e suite was not run. No e2e helper, layout or config changed; `vault/link.ts` only gained an export.
- `npm run demo:reset`: done.

## Deviations
- **One generic issue function** for the three kinds, `document_link_issue_token`, instead of one per kind. All three are `document_links` rows; the brief allows "one generic".
- **Return types.** `offer_publish` and `stip_ask_client` now return the new link's id (or null), where they used to return a boolean. The app's behaviour is unchanged.
- **Admin client location.** It is created in the two action files, which are on the allow-list, as in 84a, rather than inside `src/lib/vault/**`.

## Concerns for later tasks
1. **The same pattern remains for proposal links (/p/), outside EN153's scope.**
   - `proposal_send(p_proposal_id, p_content, p_valid_until, p_new_token_hash)` takes a hash from the caller.
   - `src/lib/actions/proposals.ts` ("New link") updates `proposals.link_token_hash` directly with the owner's session.
   - Both are for owners and admins only (agency level), but a member who chooses the token can open the prospect's proposal link. If the proposal can be accepted on that link, they could accept it as the prospect.
   - This needs its own ruling and task. The new pgTAP check only covers arguments named `p_token_hash`.
2. **A failed issue step leaves a dead link.** If the service-role issue call fails after the member's call succeeded (a database failure), the action throws and the member gets an error.
   - The link exists with a hash nobody holds.
   - For an offer or a stip, the item is already on that link. Later asks reuse the deal's newest open link, which is that dead link, until staff turn it off.
   - This is rare and fails safe (no one gets in). A later task could show "turn the link off and ask again" on the deal.
3. **No "send again" path exists for document links.** Turning a link off and making a new one is the existing way to get a new token, so nothing else needed changing.

## Fix round 1 (EN154: proposals, dead links; M1)

**Status:** DONE_WITH_CONCERNS (one deviation, explained below)

### Commits
- 3925bd5 fix(links): proposal links get server-issued tokens, a failed issue leaves no reusable dead link (EN154, M1)
- 94c126a test(engine): PR001 and PR002 from the re-created proposal_send are owner refusals, never a run's reason (Task 84c fix round 1)

### Migration `supabase/migrations/20261013182135_link_tokens_2.sql` (made with `npx supabase migration new link_tokens_2`)
Every function body was copied from its newest version.

| Function | Old | New |
|---|---|---|
| `public.proposal_send` | `(p_proposal_id bigint, p_content jsonb, p_valid_until date, p_new_token_hash bytea) returns jsonb`, invoker (20261009031131:9) | `(p_proposal_id bigint, p_content jsonb, p_valid_until date) returns jsonb`, invoker. The old signature is dropped and grants are restated. The PR003 check ("the first send needs a link") is gone, because no caller can fail it now. The first link stores a hash nobody holds. |
| `public.proposal_issue_token` | did not exist | `(p_client_id bigint, p_proposal_id bigint, p_token_hash bytea) returns void`, definer, `search_path=''`, service_role only. It checks a 32-byte hash, that the proposal is the client's, that it was sent (a hash exists), that it is not turned off, and `link_expires_at > now()`. It sets the hash under the marker `trifecta.proposal_token`. |
| `private.proposals_guard_token()` and a new trigger `proposals_guard_token`, before insert or update on `proposals` | did not exist | Security definer, revoked from every API role. Any hash a member writes becomes a hash nobody holds: an insert that names one, the send's first link, or "New link". A null stays null on insert. Any other change of the hash needs the issue marker and a caller outside a member's session, otherwise 42501. |
| `public.document_link_issue_token` | as in link_tokens.sql | Same signature, `create or replace`. M1: the update also requires `expires_at > now()`. It sets `issued_at = now()`. |
| `private.document_links_guard_update()` | as in link_tokens.sql | A member's insert gets `issued_at = null`. `issued_at` changes only together with the hash, under the issue marker and outside a member's session. |
| `public.offer_publish`, `public.stip_ask_client` | as in link_tokens.sql | Same signatures, `create or replace`, grants restated. The deal's open link must now be issued, or made in the last minute (see the deviation). |
| `document_links.issued_at timestamptz` | new column | Backfilled to `created_at` with `set_updated_at` disabled for the backfill, so `updated_at` is unchanged. The default is `now()`: a link the service role writes itself, naming its own hash, counts as issued. |

**Deviation: the one-minute grace.** EN154 says every open-link lookup "requires issued_at is not null". I applied that strictly first. It broke the existing Task 25 M3 integration tests:
- 6 concurrent `offer_publish` or `stip_ask_client` calls on a deal with no open link made 6 links instead of 1.
- The reason: the second caller waits on the deal lock and then sees the first caller's link before its issue step has run.

The lookups therefore accept an issued link, or one made in the last minute: `l.issued_at is not null or l.created_at > now() - interval '1 minute'`. Members cannot change `created_at`, because the guard sets it on insert and freezes it.
- A link whose issue step failed is turned off by the app, so the lookup skips it at once.
- A link whose issue never came (a crash, or a failed turn-off) stops being reused after one minute.
- The residual risk: if the issue fails and the turn-off also fails, a later offer or stip in that minute can land on the dead link.

### TypeScript
- `src/lib/vault/link.ts`: `issueDocumentLink` now returns `string | null`. When the issue RPC fails, it logs the code only and turns the link off through scopedDb (`revoked_at`, only if still null), then returns null. It throws only if the turn-off also fails.
- `src/lib/actions/links.ts`: when the issue fails, the member sees "The link could not be made, so it was turned off. Try again."
- `src/lib/actions/offers.ts`: `newLinkPath(..., off)` throws `fail(off)`. No message task is queued for a link the client cannot open. The words are new keys in `OFFER_WORDS` (`src/lib/funding/offers.ts`):
  - `offerLinkOff`: "The offer is published, but the client's new link could not be made, so it was turned off. Make a document link for this deal: the client sees the offer on it." Any live link on the deal shows its published offers (`linkOffers`).
  - `stipLinkOff`: "The condition is asked, but the client's new link could not be made, so it was turned off. Set the condition back to Requested, then ask again."
- `src/lib/actions/proposals.ts`: `issueProposalLink(clientId, proposalId, off)` issues the token through scopedDb with `proposal_issue_token`. On failure it turns the link off (`link_revoked_at`) and refuses with `off`.
  - `sendProposal` no longer sends a hash. When `new_link` is true it issues the token. On failure the owner sees "Version N is sent, but its link could not be made, so the link is off. Use New link to make one."
  - `newProposalLink`: the owner's step is `update({ link_token_hash: null, link_revoked_at: null })`. The guard stores a hash nobody holds, which kills the old token and turns the link on. The server then issues the new token. On failure the owner sees "The new link could not be made, so the link is off. Try New link again."
  - The select now also reads `client_id`.
- `tests/unit/admin-client-guard.test.ts`: `src/lib/actions/proposals.ts` added to the allow-list, with a reason.
- `src/lib/database.types.ts`: regenerated.
- `tests/e2e/users.ts`:
  - `seedSentProposal` writes the link with the proposal row.
  - `setProposalLink({ replaced })` uses `proposal_issue_token`, because a raw service-role hash update is now refused.
  - Only `proposals.spec.ts` and `plans.spec.ts` use these two helpers, and both were run.
- `tests/integration/db.ts`: gained `superuserExec`, for a DO block that returns no rows.

### Tests changed
- `supabase/tests/link_tokens.test.sql`: now 57 tests (was 29).
  - The argument check is widened to any name like `%token_hash%`.
  - New coverage:
    - `proposal_send` has one signature; `proposal_issue_token`'s grants and definer setting are checked.
    - A link the server writes counts as issued.
    - Member-made links are not issued, and a member cannot set `issued_at`.
    - An unissued link older than a minute is never reused; within the minute it is shared (M3); an issued aged link is reused.
    - M1: an expired link is refused.
    - Proposals:
      - an owner's insert or update of a hash stores one nobody holds;
      - the first send makes the link;
      - an owner cannot issue a token;
      - the service role issues;
      - the issue function refuses a short hash, another client's proposal, an unsent proposal, a turned-off link and an expired link;
      - a raw service-role update of the hash is refused;
      - "New link" kills the old token and turns the link on.
- `supabase/tests/proposal_functions.test.sql` (44 tests):
  - A helper `pg_temp.send` runs the owner's send, then the server's issue.
  - The PR003 test became "proposal_send takes no hash".
  - The superuser hash swap now goes through `proposal_issue_token`.
  - The signature strings are updated.
- `supabase/tests/proposals.test.sql`: 55 → 56 tests. An owner's write of a 1-byte hash is now accepted, and a 32-byte hash nobody holds is stored instead of raising 23514.
- Unit tests:
  - `links.test.ts`: one new test (issue fails → link off, words).
  - `offers.test.ts`: two new tests (stip and offer: issue fails → link off, words, no message task).
  - `proposals.test.ts`:
    - Send: there is no `p_new_token_hash`, and the issue payload is checked.
    - New link: the owner's write sends nulls, then the issue runs.
    - Two new failure tests.
    - The "never logs the token" test no longer reads a hash from the send payload, because none is sent now.
  - `describe.test.ts`: PR001 and PR002 were added to NOT_REASONS, because the re-created `proposal_send` is in the engine's migration range.
- `tests/integration/offers.test.ts`: two new tests.
  - An unissued (aged) link is not reused. A failed issue (a past expiry) returns null and turns the link off with `issued_at` null. After the issue, the next stip lands on the offer's link.
  - A proposal: the owner's own hash is refused by the issue RPC (42501), and `proposal_view` (anon) returns null for it. The server-issued token resolves.

### RED (before the migration and the code)
- **pgTAP** `link_tokens.test.sql`: planned 56, ran 6, 3 failed. Test 4: `proposal_send` still takes a hash. Test 5: `proposal_issue_token` missing. Test 6: `proposal_send(bigint,jsonb,date,bytea)` takes `%token_hash%`. The run then died on the missing `proposal_issue_token`.
- **Unit** (links, offers, proposals): 8 failed, 121 passed.
- **Integration** `offers.test.ts`: 2 failed, 5 passed. The unissued link was reused (`asked.data` was null), and `proposal_send` had the new arguments (PGRST202).
- **The strict issued_at lookup** then failed the 2 M3 concurrency tests (6 links instead of 1). That failure led to the grace minute.

### GREEN and the gate
- `npx supabase db reset && npm run seed:packs && npm run demo:seed`: OK. seed:packs seeded 13 packs. The demo's document link was issued.
- `npm run test:db`: 79 files, 4267 tests, PASS. link_tokens 57, proposal_functions 44, proposals 56.
- `npm test`: 175 files, 4553 tests passed. The first run had 1 failure, the describe.test PR001/PR002 scan, fixed in 94c126a.
- `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096): 39 files, 391 tests passed.
- typecheck: clean. lint: clean.
- gen:types: no diff (line endings only).
- build: OK.
- E2E: 83 passed (5.6 min) across proposals, plans, document-link, submissions (offers and stips), funding-hq, funding-money, lenders and public-links.
  - The shared `users.ts` changed only in two proposal helpers, whose two specs were run, so the whole e2e suite was not run.
- `npm run demo:reset`: done.

### Concerns
1. **The one-minute grace** (the deviation above). A link whose issue failed and whose turn-off also failed can receive offers or stips for up to one minute. After that minute it is never reused.
2. **Stale reminder task.** A document link turned off after a failed issue keeps its "Documents still missing" reminder task. Nothing new closes that task when a link is turned off; that behaviour is unchanged from before.
3. **Proposals sent before this migration.** They keep their stored hashes, including any an owner chose. The reviewer's optional note applies: the controller may revoke document and proposal links made on staging before the deploy.
