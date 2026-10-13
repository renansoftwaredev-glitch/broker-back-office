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
