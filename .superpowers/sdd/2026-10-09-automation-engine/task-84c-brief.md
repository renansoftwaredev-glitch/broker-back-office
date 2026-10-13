### Task 84c: Server-issued tokens for document, offer and stip links (Ruling EN153)

**Why:** the 84a review found that member-callable definers take a caller-chosen `p_token_hash` for document links (`src/lib/actions/links.ts:211`) and offer/stip links (`src/lib/actions/offers.ts:155`, `:291`). A member who chooses the token holds a working public link and can act as the client (view their documents, upload, accept or decline an offer, record a stip). This is live on staging (funding features). Fix it the way Task 84a fixed signer links (C1): only the server ever knows a token.

**Files (guide):** a new migration (`npx supabase migration new link_tokens`), `supabase/tests/link_tokens.test.sql`, `src/lib/actions/links.ts`, `src/lib/actions/offers.ts`, any shared helper (e.g. a `issueLinkToken` beside `src/lib/signing/link.ts`'s pattern), the matching unit/integration tests, `src/lib/database.types.ts`.

**Interfaces:**
- Find EVERY member-callable function (granted to `authenticated`) that takes a token hash (`grep -rn "p_token_hash" supabase/migrations`, take each function's NEWEST body). For each: drop the `p_token_hash` argument (drop the old signature, create the new one — no overloads left), store `extensions.digest(extensions.gen_random_bytes(32), 'sha256')` (a hash nobody holds), keep every other check and code unchanged, grants restated.
- One service-role definer per link kind (or one generic, with the link kind checked): `<kind>_issue_token(p_client_id bigint, p_link_id bigint, p_token_hash bytea, p_expires_at timestamptz)` — revoke from public, anon, authenticated; grant service_role; checks the link belongs to the client, is not revoked/used, the hash is 32 bytes, and keeps the kind's existing expiry bounds; sets the hash. The actions create the link with the member's session (all existing checks), then issue the token through `scopedDb` and return the URL once.
- Any existing "send again"/"renew" path issues a fresh token the same way (the previous link stops working).
- Existing links keep working (their stored hashes are unchanged).
- pgTAP: authenticated cannot set or change a token hash on any of these tables (direct UPDATE and every RPC); only one signature of each changed function exists; a link created by a member alone does not resolve. Integration: create → issue → the public route resolves; a member-chosen hash never resolves.

**Usability acceptance:** nothing changes for the person using the app: creating a document link, an offer link or a stip link works exactly as before.

- [ ] Step 1: failing tests (pgTAP + integration above). Step 2: run → FAIL. Step 3: implement. Step 4: full gate (db reset + seed:packs + demo:seed, test:db, unit, test:int, typecheck, lint, gen:types, build, the e2e specs for document links, offers, stips and funding). Step 5: commit `fix(links): only the server issues document, offer and stip link tokens (EN153)`.
