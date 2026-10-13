# Task 84c review: server-issued tokens for document, offer and stip links (EN153)

Base b827c69, head 11f9264 (cf2985b fix, 11f9264 test). Review was read-only. No suites were re-run.

1. **Spec Compliance:** ✅ for EN153. EN154 was ruled after the build and is not in yet. Its two items are listed under Issues as required fixes, not as findings against the implementer.
   - ⚠️ The gate counts in the report (test:db 4238, unit 4548, int 389, e2e 42, build, lint, typecheck) were not re-run here. They are unverified.
   - ⚠️ The guard reads `current_setting('role')` to see a member inside the definer `offer_publish`. I checked this by reasoning only: SECURITY DEFINER does not change the `role` GUC, and the earlier guard already relied on the same thing. No test was run for it. Even if it were wrong, `offer_publish` writes its own random hash, so it would still be safe.

2. **Strengths.**
   - **Bodies are faithful.** The three re-created bodies match their newest versions line for line:
     - `offer_publish` matches 20261011025921:358.
     - `stip_ask_client` matches 20261010171544:368.
     - `document_link_create` matches 20261009221504:47.
     The only differences are the hash, the `p_expires_at` "no expiry, no new link" switch, the return type and the 22023 message. Grants are restated. Each old signature is dropped, and pgTAP checks for one signature each.
   - **The guard covers both paths.**
     - A member's INSERT, direct or through any function, always stores a random hash.
     - `token_hash` changes only when the caller is not a member and the transaction-local `trifecta.link_token` marker equals the row's id.
     - A member who sets the marker is refused. So is a raw service-role UPDATE.
     - Every other branch is unchanged from 20261009222445.
   - **`document_link_issue_token`** is service-role only, a definer with `search_path=''`. It checks:
     - the hash is 32 bytes;
     - the expiry is in the future, with the table's 1-year ceiling applying (23514);
     - the link is the client's (`p_client_id` is injected by scopedDb);
     - the link is not revoked.
     Re-issuing replaces the old token, as EN152 does for signers.
   - **Nothing else is touched.** The migration does no UPDATE of stored hashes, so existing links resolve. The /d/ routes, the `link_*` functions and the funding guards (CR020/CR024/CR033) are not touched.
   - **No other entry points.** No other `document_links` hash setter exists: `grep token_hash` over the newest bodies shows only the `link_*` readers, which are service-role. No other TS caller of the three RPCs exists besides the actions, seed-demo and the tests.
   - **Tests attack the right things:**
     - the old signatures are gone;
     - no function anon or authenticated can execute takes `p_token_hash`;
     - a member cannot insert, update or issue a chosen hash, even with the marker;
     - a member-chosen hash never resolves (integration, for all three kinds);
     - create, then issue, then resolve works.
   - **TS change is small and mirrors 84a.** `issueDocumentLink` mirrors `issueSigningLink`, the error carries only the code, and the allow-list entries are justified.

3. **Issues**

   **Critical:** none.

   **Important** (the EN154 required fixes):
   1. **Proposal links (/p/) still take a caller-chosen hash.** This is EN154 item 1.
      - **Where:** `supabase/migrations/20261009031131_proposal_functions_hardening.sql:9` (`proposal_send(..., p_new_token_hash bytea)`, granted to authenticated, newest body); `src/lib/actions/proposals.ts:77-82` (send) and `:105-108` ("New link" writes `link_token_hash` directly with the owner's session); `20261009024521_proposal_tables.sql:101-107` (insert and update policies). No proposals trigger guards `link_token_hash`: `freeze_proposal_columns` only freezes client, deal and author.
      - **Why:** an owner or admin who chooses the token holds a working prospect link and can act as the prospect.
      - **Fix:** the same pattern as 84a and 84c:
        - Drop `p_new_token_hash` (drop the old signature, no overloads) and store a random hash.
        - Add a before insert/update guard on `proposals`: a member's insert or update gets or keeps a random hash, and the hash changes only under a `proposal_issue_token` marker outside a member's session.
        - Add `proposal_issue_token(p_client_id, p_proposal_id, p_token_hash, p_expires_at?)` for service_role only. It checks the 32-byte hash, ownership and not revoked, and keeps the existing `link_expires_at` bounds.
        - Change `sendProposal` and the "New link" action to the member step followed by `issue` through scopedDb.
        - In `supabase/tests/link_tokens.test.sql`, widen the pgTAP check to any argument named like `%token_hash%`, so `p_new_token_hash` is caught.
   2. **A failed issue step leaves a dead link that is reused.** This is EN154 item 2.
      - **Where:** `src/lib/actions/links.ts:221`, `src/lib/actions/offers.ts:54-56` (`newLinkPath`) and `src/lib/vault/link.ts:25-30`.
      - **Why:** if `document_link_issue_token` fails after the member's call committed, the link is open with a hash nobody holds. `offer_publish` and `stip_ask_client` pick "the deal's newest open link" (link_tokens.sql:180-186 and :290-296), so every later offer or stip goes onto that dead link until staff turn it off. The client never sees them.
      - **Fix:** when the issue step fails, turn that link off before rethrowing. Use the same scopedDb: `update document_links set revoked_at = now() where id = linkId and revoked_at is null`, which the guard allows.
        - Then return a refusal in words. For an offer or stip that is already published or asked, it should say what happened and how to recover: the stip may need setting back to "requested" to ask again.
        - Add one unit test per action: issue fails, the link is revoked, and the result is a refusal.
      - **Alternative (stronger):** an `issued_at` column (backfilled for existing rows), with the open-link lookups requiring it. This also covers the case where the revoke itself fails.

   **Minor:**
   1. **An expired link can be revived.** `supabase/migrations/20261013175307_link_tokens.sql:347-348`: `document_link_issue_token` accepts an expired link that was never turned off, and gives it a new expiry within the 1-year ceiling. `signing_issue_token` requires an open signer. No caller does this today and the function is service-only. Adding `and l.expires_at > now()` would make it match "an open link" in its own error text.
   2. **Pre-fix links keep working.** Links made before this migration, including any with a member-chosen hash on staging, keep working by design (the brief requires stored hashes to stay). Optional: the controller may revoke staging document links made before the deploy if this hole could have been used there.

4. **Assessment**

**Task quality:** Needs fixes

**Reasoning:** The EN153 fix is correct, faithful to the newest bodies, and well tested. The two EN154 items (proposal links still taking a caller-chosen hash, and a failed issue step leaving a dead link that later offers and stips reuse) must land in the fix round before approval.
