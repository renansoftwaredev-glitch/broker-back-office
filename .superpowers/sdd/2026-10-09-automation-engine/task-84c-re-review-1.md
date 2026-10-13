# Task 84c re-review 1: fix round 1 (EN154 I1, I2; M1)

Fix base 11f9264, head 94c126a (3925bd5 fix, 94c126a test). Review was read-only. No suites were re-run, so the report's gate counts (test:db 4267, unit 4553, int 391, e2e 83) are unverified.

### Finding Verdicts

- **I1, proposal links: ADDRESSED.**
  - **Hash argument dropped.** `supabase/migrations/20261013182135_link_tokens_2.sql:307-380`:
    - The old `proposal_send(bigint, jsonb, date, bytea)` is dropped and re-created without the hash.
    - Diffed against the newest body (20261009031131:9-82), the only differences are the signature, the removed PR003 check (it can no longer fail), and `coalesce(link_token_hash, <random hash>)`. Grants are restated.
  - **New guard on proposals.** `:279-305` adds `private.proposals_guard_token`, a before insert or update trigger:
    - a member's insert that names a hash gets a random one;
    - a member's change of the hash becomes a random one;
    - any other change needs `trifecta.proposal_token` equal to the row id, outside a member's session (42501 otherwise).
    The trigger function is revoked from all API roles.
  - **Issue function.** `:385-403` adds `proposal_issue_token`, for service_role only, a definer with `search_path=''`. It checks a 32-byte hash, that the proposal is the client's, that it was sent, that it is not turned off and not expired. It leaves the expiry alone.
  - **App path.** In `src/lib/actions/proposals.ts:24-35`, `:99-103` and `:118-127`, send and "New link" now do the owner's step, then issue through scopedDb. The owner's "New link" write of null becomes a random hash, which kills the old token.
  - **pgTAP check widened.** `supabase/tests/link_tokens.test.sql:92` now matches any argument like `%token_hash%`.
  - **Nothing else writes the hash.** I grepped src, scripts and tests. The only other writer of `link_token_hash` is the e2e seed, which inserts as service role and is allowed.
- **I2, dead links: ADDRESSED.** One residual window is accepted below.
  - **New `issued_at` column** (`link_tokens_2.sql:17-23`), backfilled to `created_at` with `set_updated_at` disabled during the backfill. The backfill runs under the previous guard, which ignores `issued_at`, so it passes.
  - **The guard** (`:39`, `:46-47`) forces a member's insert to `issued_at = null`. `issued_at` changes only with the issue marker, outside a member's session. pgTAP line 154 refuses a member's set.
  - **The issue function** sets `issued_at` (`:263`).
  - **The open-link lookups** in `stip_ask_client` (`:106`) and `offer_publish` (`:213`) require an issued link, or one made in the last minute. Otherwise these bodies are identical to link_tokens.sql, with grants restated.
  - **The app side.** `src/lib/vault/link.ts:26-34` turns the link off on a failed issue and returns null. `links.ts:221-223` and `offers.ts:55-61` then refuse with recovery words (`src/lib/funding/offers.ts:182-185`), and no message task is queued.
  - **Tests.** pgTAP lines 127-139 and 199-205; one integration test; three unit tests.
- **M1: ADDRESSED.** `link_tokens_2.sql:264` adds `and l.expires_at > now()`, tested at pgTAP 186.

**The one-minute grace (deviation): sound, and the gap is acceptable.**
- **Why it is needed.** M3's "concurrent calls share one link" needs the second caller (waiting on the deal lock) to accept the first caller's committed link before its issue lands. A strict `issued_at is not null` breaks that.
- **Why it is safe.**
  - `created_at` cannot be moved by a member: the guard sets it on insert and freezes it.
  - The grace never makes a link openable, because the hash is still unknown. It only affects where items are placed.
  - Outside the minute, an unissued link is never reused.
- **The gap is wider than the report states.** It is not only "issue AND turn-off both fail".
  - If A's issue fails, a concurrent caller B that already joined A's link within that minute ends up with its offer or stip on the link A then turns off.
  - B's action reports success with `link: null`, so B is not told.
  - This needs an issue failure plus a second call on the same deal within seconds. It is rare, and it is no worse than before the fix, where the same items stayed on the dead link forever. Acceptable.
  - Optional hardening, not required: A's turn-off path could say "other items on this link were also turned off". It could also count `document_requests` on the link and include that in the words.

### New Breakage in the Fix Diff

None found.
- **Newest bodies.** `proposal_send`, the document link guard, `stip_ask_client` and `offer_publish` each diff cleanly against their newest bodies. The only differences are the intended ones, and grants are restated.
- **No hash argument left for members.** No member-callable `%token_hash%` argument remains in `public`. The widened pgTAP check covers this at run time; I did not run it.
- **`issued_at` cannot be set by members**, on insert or update.
- **Existing links still resolve.** No stored `token_hash` or `link_token_hash` is updated by the migration, and `proposal_view` (20261012170749:669/685) and the `link_*` readers are unchanged. The proposals trigger is created after any data step and does not touch existing rows.
- **The turned-off link's reminder task: no breakage, one wart.**
  - A failed issue after `document_link_create` or a new-link `stip_ask_client` leaves that link's "Documents still missing" task open. The member is told to try again, which makes a second link and a second task. So a failed issue leaves one stale reminder task.
  - Nothing closes a reminder when a link is turned off, here or in the existing `turnOffDocumentLink`, so this is unchanged behaviour. The report flags it.
  - Minor, optional: in `issueDocumentLink`'s failure path, also close the link's `reminder_task_id` task through the same scopedDb.

### Out-of-Scope Observations

1. **Dead links show as on.** The deal page (`src/app/(app)/clients/[clientId]/opportunities/[opportunityId]/page.tsx:59`) lists links by `revoked_at` only. An unissued link left by a crash shows as "on" although nobody can open it. Staff can turn it off. Showing "not issued" there would be clearer.
2. **The delete-client branch.** `feat/delete-client` (the other checkout, not inspected) may write `document_links.token_hash`, `issued_at` or `proposals.link_token_hash` (anonymise or restore). After merge, both new guards refuse such writes without the issue markers. Check this at merge time.
3. **Staging links made before the deploy** keep their stored hashes, including any chosen by a member or owner. Revoking them is the controller's call, as already noted.

### Verdict

**APPROVED.** I1, I2 and M1 are addressed with tests. The one-minute grace is a sound way to keep M3, and its residual window (a concurrent item landing on a link whose issue then failed) is rare, fails safe and is no worse than before. The stale reminder task is a minor follow-up, not a blocker.
