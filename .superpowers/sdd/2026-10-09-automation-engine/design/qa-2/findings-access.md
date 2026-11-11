# QA-2 sec-access: access control and tenant isolation (agent 1, 2026-11-11)

Saved by the controller from the agent's hand-back (the harness refused the agent's write).

Target: the production build on http://localhost:3300 (release-1, release/r8 a5d1de2f) and its local stack (API 57321, database 57322). Staging was not touched. Every finding was reproduced on the local stack. The exact requests and answers are in the evidence lines and in the scratchpad files listed at the end.

## Summary

| Severity | Count | Findings |
|---|---|---|
| Critical | 0 | none |
| High | 1 | SA1 |
| Medium | 2 | SA2, SA3 |
| Low | 2 | SA4, SA5 |
| Info | 3 | SA6, SA7, SA8 |

- **SA1 (High):** any agency owner or admin can add another agency's existing user (an owner or admin there) to their own agency from the Team page. The victim is not asked and gets no email. They then cannot create clients in their own agency, lose their Team and Audit pages, and see the attacker's clients in their app shell.
- **SA2 (Medium):** an access token keeps full data access for up to 60 minutes after the user signs out (scope global). The database checks the token's `aal` and the membership, never whether the session still exists.
- **SA3 (Medium):** `vault_open` writes a `failed_attempt` row into the item's client's vault access log before checking that the caller belongs to that client's agency. Any signed-in user of any agency can write into every other tenant's vault access log, without limit.
- No finding reads or changes another tenant's records. All 257 security-definer functions check the caller (proved below). So do the REST tables, the server actions tried, the signed-in route handlers, Storage, Realtime and the partner portal.

## How the 257 definer functions were proved

**Grouping.** I read each function's body in the local database (the same 257 as the staging advisors) to find the permission helper it calls first. Every helper also requires `aal2`: `private.accessible_client_ids`, `admin_client_ids`, `agency_ids_with_role`, `is_agency_member`, `money_client_ids`, `vault_client_ids`. `require_client_owner` checks `aal2` last (see SA4).

| Group | Count | Check (helper) | Who passes |
|---|---|---|---|
| Client access | 123 | `require_client_access` / `has_client_access` / `accessible_client_ids` (client_ids_of: owner/admin of the client's agency, or an assignment; client not deleted; aal2) | owner, admin, assigned staff |
| Owner/admin | 73 | `require_client_admin` / `is_client_admin` / `admin_client_ids`; `phone_number_reached` and `enrollments_act` filter on `admin_client_ids` | owner, admin |
| Record-scoped | 16 | `appointment_for_member` / `appointment_for_change`, `conversation_mine`, `note_mine` (author only), `scheduled_message_mine`: the record is read only where its client is in `accessible_client_ids` | as client access |
| Owner only | 12 | `require_client_owner`, `agency_ids_with_role(['owner'])` (`deleted_clients`, `vault_legal_hold_set`), `dnc_open_import` | owner |
| Money | 19 | `require_money` / `money_client_ids` (admin, or the money grant); money figures in `funding_scorecard`, `results_month`, `funding_hq_route` only when `v_money` | owner, admin, staff with money grant |
| Vault | 8 | `vault_client_ids` + `mfa_fresh` (TOTP within 300 s); `vault_open` returns NO_ACCESS / STEP_UP | owner, admin, staff with vault grant |
| Team change | 3 | `lock_team_member` (admin of the member's agency; owner role only by an owner, CR012; last owner kept, CR011) | owner, admin |
| Platform owner | 2 | `agency_ids_with_role(['owner'])` of `platform_agency_id()` | Trifecta's own owner |
| Self only | 1 | `staff_cell_verify`: `auth.uid()` + aal2 | the caller |
| Overlay: own account | 41 of the above | `require_own_account` / `require_trifecta_account` (OB001/OB018) after the access check | Trifecta's own account |

**Calls.** I called every one of the 257 in 16 modes, the way PostgREST runs them: `set local role authenticated`, with `request.jwt.claims` set to the claims of a real token from the local Auth API. Each mode ran in one transaction that was rolled back, so demo records could be targets without changing. Arguments were filled by name with real ids of the target: `p_client_id` is the target client, `p_contact_id` one of its contacts, and `p_id` depends on the function (appointments, calendars, conversations, and so on).

| Mode | Caller | Target ids | Refused | OK (all reviewed) |
|---|---|---|---|---|
| F1, F5, F6 | owner of agency B | demo clients 1, 5, 6 and their records | 239 each (42501: 194, BK006, CV001, BK002 ...) | 18: empty, false, 0 or `{"ok":false,"code":"NO_ACCESS"}` |
| FB | owner of demo agency A | agency B's client and records | 239 | the same 18 empty answers |
| FBs | staff of A | agency B | 239 | the same 18 |
| X1, X6, XA | owner of B | `p_client_id` = B's own client, every other id from the demo agency | 204 | 53. Each acted on B's own client only. The ones carrying a demo record id did nothing: `business_audit_delete` deletes `where id = p_audit_id and client_id = p_client_id`, `commission_rule_clear` likewise, `send_gate_preview` answered GATE_ERROR, `enrollment_*` returned 0 |
| XB, XBs | owner / staff of A | `p_client_id` = demo client 6, every other id from B | 204 / 218 | 53 / 39, same review |
| U1, U5, UA | staff of A (assigned to client 6 only) | unassigned demo clients 1 to 5 | 239 | the same 18 empty answers |
| R6s | staff of A, no grants | its own client 6 | 210 (CR007 85) | 47: what staff may do; money and vault refused |
| R6a | admin of A | client 6, owner-only functions | 192 | 65. Owner-only calls refused: `client_delete`, `client_restore` CR007; `vault_legal_hold_set` 42501; `agency_set_alert_client` CR007; `client_internal_set` PL003; `dnc_import_*` and `state_setting_save` CR007 |
| L6 | owner of A, **aal1** token | its own client 6 | 240 | 17 empty answers |

I then replayed four of these modes for real over HTTP (`POST /rest/v1/rpc/<fn>`, real tokens, committed): FB, XA, UA and L6. In each, 257 of 257 answers matched the rolled-back sweep. `vault_open` was not replayed against the demo agency because of SA3.

Money, vault and team functions over HTTP, as agency B's staff member on its own funding client with no grant:
- `payment_record_manual` 403 42501, `payment_void_manual` 400 CR007, `invoice_installments_make` 403, `coupon_redeem` 403, `commission_record` 403, `payout_void` 403.
- `funding_hq_money` 400 CR007 ("Only owners, admins and staff with money access see the money").
- `results_month` 200, with `revenue` null and `fees_cents` null (the owner gets 0).
- `client_fee_default_set` CR007; `vault_open` `{"ok":false,"code":"NO_ACCESS"}`; `vault_legal_hold_set` 42501; `grant_set` (self, money) CR007; `GET invoices` of the funding client [].

Role changes over HTTP:
- B's admin: `set_member_role(B owner, staff)`, `set_member_role(self, owner)` and `remove_member(B owner)` all 400 CR012.
- B's staff: `grant_set(self, vault)` and `set_client_assignments(self, [b1, b2])` 400 CR007.
- A's owner on B's members: `remove_member`, `changeMemberRole`, `setAssignments` all "Only owners and admins can do this."

## Findings

### SA1 (High): an agency admin can silently add any other agency's existing user to their agency and lock them out of their own

**Steps** (through the app's own Team page, Playwright on 3300):
1. Sign in as the owner of agency B (`e2e-qa2-access-bowner`), open /agency/team, choose Invite member.
2. Enter the email of agency A's owner (`e2e-qa2-access-aowner@example.com`, an existing account), role Staff, tick B's client b2, and send.
3. Sign in as A's owner. The app shell lists B's client. Try to create a client in A at /clients/new.
4. Repeat steps 1 and 2 with A's admin's email and role Admin. Sign in as A's admin and open /agency/team.

**Evidence:**
- Step 2, page text: "e2e-qa2-access-aowner@example.com was added. Tell them they can sign in with their existing password." No email is sent for a confirmed account. Database afterwards: `agency_members 46|5|staff|e2e-qa2-access-aowner@example.com` and `client_assignments 24|5|12|<A owner's uid>`.
- Step 3: "A owner's app shell lists B's client e2e-qa2-access-b2: true". Creating a client in A answers "Your account belongs to more than one agency, which is not supported yet." and stays on /clients/new.
- Step 4: "e2e-qa2-access-aadmin@example.com was added.", then A's admin's Team page says "Your account manages more than one agency. This page works for one agency at a time". The Audit page shows the same. The victim cannot remove themselves from B in the UI, because the page that would do it is the one now refused.
- The message in step 2 also tells the attacker whether an account exists for any email (account enumeration).

**Code path:**
- `src/lib/actions/team.ts:48-56`: `inviteMember` runs `requireAgencyAdmin`, then `inviteToAgency` with the service role.
- `src/lib/team/users.ts:79-99`: an existing account is reused, `add_agency_member` is called, and no email is sent when `email_confirmed_at` is set.
- `supabase/migrations/20261009070917_audit_log.sql:316-340`: `add_agency_member` checks the inviter's role, never the invitee's consent or other memberships.
- Where the victim is blocked: `src/lib/actions/clients.ts:78`, `src/lib/actions/common.ts:573`, `src/app/(app)/agency/team/page.tsx`, `src/app/(app)/agency/audit/page.tsx`. The message is in `src/components/invite-member-form.tsx:16`.

**Fix:**
- Make adding an existing account a pending invite that the invited person accepts (an `accepted_at` column that every access helper requires).
- Or, while one agency per account is the rule, refuse in `add_agency_member` when `p_user_id` already belongs to another agency: `if exists (select 1 from public.agency_members where user_id = p_user_id and agency_id <> p_agency_id) then raise ...`.
- Answer the inviter with the same words whether or not the account exists.

### SA2 (Medium): the access token keeps working for up to an hour after sign-out

**Steps:**
1. Sign in A's owner with password and TOTP (aal2).
2. `GET /rest/v1/contacts?client_id=eq.6`.
3. `POST /auth/v1/logout?scope=global` with the same token.
4. Repeat the read and an RPC with the same token.

**Evidence** (`doors-auth.tsv`):
- Before logout: `200, 3 rows`. Logout: `204`.
- After logout: `GET contacts` `200, 3 rows`; `rpc ai_status(6)` `200 {"tier":null,"addon":false,"cap_cents":2000,...}`.
- Auth itself refuses the token: `GET /auth/v1/user` `403 session_not_found`; refresh `400 refresh_token_not_found`.
- Token lifetime: `exp - iat = 3600`.

A stolen token (a copied cookie, a shared machine) keeps reading and writing the victim's clients for up to 60 minutes after the victim signs out. A removed member is cut off at once (see the door table), so this concerns only sign-out and stolen tokens.

**Code:** the helpers (`private.accessible_client_ids`, `agency_ids_with_role`, `is_agency_member`, `money_client_ids`, `vault_client_ids`; first defined at `supabase/migrations/20261009064258_client_assignments.sql:61`, redefined later) check `auth.jwt() ->> 'aal'` and membership, never the session. `supabase/config.toml:168` sets `jwt_expiry = 3600`.

**Fix:** either require a live session in the helpers, through one shared private function: `exists (select 1 from auth.sessions s where s.id = (auth.jwt() ->> 'session_id')::uuid)`. Or cut `jwt_expiry` to 5 to 10 minutes on staging and production (Renan: Supabase dashboard, Auth, JWT expiry). The refresh token keeps users signed in either way.

### SA3 (Medium): any signed-in user can write rows into another tenant's vault access log

**Steps:** as A's owner, with no tie to agency B, call `vault_open('document', <B's document id>, 'review', '')`. Either the app's server action `openVaultItem` or `POST /rest/v1/rpc/vault_open` works.

**Evidence:** the answer is `{"ok": false, "code": "NO_ACCESS"}`, which is correct. But B's log then holds rows written by the outsider (client 11 is B's):
- `43|11|value|1|failed_attempt|NO_ACCESS|e2e-qa2-access-aowner@example.com`
- `44|11|document|26|failed_attempt|NO_ACCESS|e2e-qa2-access-aowner@...`
- `49|11|document|26|failed_attempt|NO_ACCESS|e2e-qa2-access-aowner@...`

Ids are sequential, so one script can walk every vault document and value id and add rows to every tenant's log. There is no rate limit. This buries real failed opens in the log owners read and grows the table without bound. No content leaks: the answer is the same for an unknown id.

**Code:** `supabase/migrations/20261009164124_vault_dispose.sql:213-232`. The item's client is looked up, the refusal is decided, and `insert into public.vault_access_log` runs for every refusal, including NO_ACCESS from someone outside the client's agency.

**Fix:**
- Return NO_ACCESS without a log row when `v_client_id not in (select private.accessible_client_ids())`.
- Keep logging refusals from people who do reach the client: staff without the vault grant, STEP_UP, REASON.
- Add a per-user rate limit on failed opens.

### SA4 (Low): a password-only (aal1) session learns which client ids belong to its agency and whether it is the owner

**Evidence:** with A's owner's aal1 token, `client_delete(6, ...)` and `client_restore(6)` answer `42501 MFA required` (L6). The same calls on another agency's client answer `42501 client not found` (F6), and an admin gets `CR007 Only an owner can ...` (R6a). The cause: `require_client_owner` checks membership and the owner role before `aal`.

**Code:** `supabase/migrations/20261012194253_client_trash_grants.sql:48-62` (the aal check is at line 60).

**Fix:** check `aal2` first. Also: `dnc_import_*` and `state_setting_save` reuse this helper, so a non-owner reads "Only an owner can delete or restore a client." for a DNC upload or a state setting. Give them their own message.

### SA5 (Low): an admin can change a client's pack directly through REST

**Evidence:** B's admin sent `PATCH /rest/v1/clients?id=eq.12 {"pack_key":"ai-agency"}` and got `200, 1 row`; the client was hvac.
- No screen does this. The client keeps the old pack's pipelines, workflows and gates.
- Only a move away from funding or credit repair is refused (`private.pack_key_freeze`, `supabase/migrations/20261010171544_funding_polish.sql:254`).
- `deleted_at` changes are correctly refused (`403 Only Delete client and Restore change this`).
- The reach is limited: only an admin, and only within their own agency.

**Fix:** grant `authenticated` UPDATE only on the columns of `clients` the app edits, leaving out `pack_key`, `pack_version` and `agency_id`. Or freeze every pack change for `authenticated`.

### SA6 (Info): staff powers for Renan to confirm as intended

- Staff with no grant, on an assigned funding client (R6s), can call `authorization_revoke` (revokes a borrower's authorization), `lender_set_status` and `workflow_restore_version`.
- The same staff can call `vault_document_begin` and `vault_value_set`. These are write-only: they cannot open what they store.
- Admins can remove or demote other admins; `remove_member` and `set_member_role` only protect the owner role.

All of these follow the design stated in the code.

### SA7 (Info): PostgREST tells any signed-in user which GRANT it lacks

`GET /rest/v1/webhook_endpoints?select=*` answers `403 {"hint":"Grant the required privileges to the current role with: GRANT SELECT ON public.webhook_endpoints TO authenticated"}`. The same happens for `connections`, `receptionist_sessions`, `vault_value_reviews`, `partner_sessions`, `partner_login_links` and `partner_sign_in_tries`. This is schema detail only, no rows. For sec-leaks.

### SA8 (Info): a foreign record under one's own client is a 200 page that says 404

As A's owner, `GET /clients/6/contacts/<B's contact id>` and `/clients/6/opportunities/<B's deal id>` return HTTP 200 with "404 This page could not be found" and none of B's data. The same paths under B's client id return a real 404. Cosmetic.

## Every door tried

| Door | Who → what | Result |
|---|---|---|
| REST read, all 167 public tables | A owner → agency B (`client_id=eq.11`, `agency_id=eq.5`) | 0 rows everywhere; 7 column-restricted tables 403; `packs` (catalog) 5 rows |
| REST read, all 167 tables | A staff → unassigned demo clients 1 to 5 | 0 rows; own agency row and team list visible (by design) |
| REST read, all 167 tables | anon (publishable key) | 401 on all 167 |
| REST read, all 167 tables | A owner, aal1 token, own client 6 | 0 rows everywhere |
| REST write | A owner → B: PATCH contact, DELETE task, PATCH client, deal, lender; POST contact into B | 200 with 0 rows, or 403 RLS |
| REST write, mixed | A owner: task and deal of own client 6 pointing at B's contact; PATCH B's contact filtered to client 6 | 409 23503 (composite keys); 0 rows |
| REST write | A owner moves own client 6 to agency B | 403 RLS |
| REST write, membership | A staff: insert/patch `agency_members` (role owner), insert `client_assignments`, `client_grants`; patch client; insert billing | 403 (no privilege, or RLS) |
| REST write | A owner inserts itself as owner of B | 403 |
| REST write | B admin: soft-delete client, agency offer | 403; pack change 200 (SA5) |
| RPC, 257 functions × 16 modes | rolled back, real token claims | every cross-tenant, unassigned, role and aal1 call refused or empty |
| RPC, 257 functions × 4 modes over HTTP | FB, XA, UA, L6 | 1,028 calls, all equal to the sweep |
| RPC money, vault, team | B staff without grants, on its own funding client | all refused; money figures null |
| RPC team | B admin vs B owner; B staff self-grant and self-assign | CR012; CR007 |
| Server actions (production build, real session, `Next-Action` replay) | A owner with B's ids: `openVaultItem` (value, document), `updateContact`, `deleteContact`, `completeTask`, `moveOpportunity`, `voidInvoice`, `invoiceLink`, `recordPayment`, `voidManualPayment`, `setCouponActive`, `recordCommission`, `setLenderStatus`, `setNumberLabel`, `stopTexts`, `createDocumentLink` (B's client; own client with B's contact), `removeMember`, `changeMemberRole`, `setAssignments`, `readStatements` | all `{"ok":false,...}` ("not found", "You cannot open this item", "You do not have access", "A linked record does not exist for this client", "Only owners and admins"); control call on own client `ok:true` |
| Server actions | B staff: vault open (value, document), B's unassigned client (read, update contact), self-assign. A staff: unassigned demo client | refused |
| Route handlers | A owner on B: voicemail, conversation export (POST), invoices export, year-end payouts, template PDF, signed copy | 404, 404, 404, 403, 403, 404 |
| Route handlers | B staff: template PDF 403, year-end 403 (no money grant), unassigned b2 invoices export 404. A staff: client 1 voicemail and invoices export 404 | refused |
| Pages | A owner: B's contacts, contact, Funding HQ. A staff: client 1 | 404 |
| Storage | A owner and B owner: list, GET, authenticated GET, sign, upload in `vault`; list buckets, `audit-evidence`. anon: public URL | list 0, GET/sign 404, upload 403 RLS, buckets 0; anon "Bucket not found". The vault is reached only through the server, after `vault_open` |
| Realtime (`postgres_changes` on conversations, as the inbox joins) | B owner (control), A owner filtered on B, A owner unfiltered, A owner aal1, anon; the service role changed B's conversation twice | control heard 2; A owner, A unfiltered and aal1 heard nothing; anon refused at subscribe |
| Partner portal | P1's session (program of b1) on another program's home, earnings, statement, referrals, documents | 307/303 to that program's sign-in, no data; sign-in link reuse refused; cross-site confirm 403 |
| Auth: aal1 | REST read, RPC | 0 rows; 42501 |
| Auth: MFA at aal1 | enroll a second factor; unenroll the verified one | 403 `insufficient_aal`; 422 `insufficient_aal` |
| Auth: sign-out | same access token after global logout | still reads and calls (SA2) |
| Auth: removed member | B staff's live token after `remove_member` | 0 rows and `ai_status` 42501, at once |
| Invites | B owner/admin invites A's owner and admin by email | added silently (SA1) |
| anon RPC | `proposal_view` with a random 43-character token, and with '' | `null`. `ai_status`, `client_powers`, `is_platform_owner`, `trifecta_client_ids`, `deleted_clients`: 401 permission denied. Service-only functions not exposed |
| GraphQL | anon introspection; A owner query on B | "pg_graphql extension is not enabled" |
| Vault access log | A owner opens B's items | refused, but logged into B's log (SA3) |

## What was not covered

- The 41 `require_own_account` functions beyond their access check. The local stack has no platform agency (the demo agency is is_demo), so they all stop at OB001. Their access check comes first and was proved.
- Server actions: 37 of 390 were replayed (the money, vault, team, contact, deal, invoice, link and statement ones). The rest go through the same RLS and definer checks.
- Actions that send texts, email or calls, or call the model (`suggestReply`), were not replayed with foreign ids.
- Staging was look-only. Its JWT expiry (SA2) and invite behaviour were not checked there.

## Clean-up (done)

**Removed:**
- Agency B (id 5) with its clients 11, 12 and 14 and every record in them.
- The Storage object under `vault/11/`.
- The six users `e2e-qa2-access-*`, and the temporary `-btemp`.
- The 8 vault-log rows of client 11 (that table has no cascade).
- The three `member.invited` audit rows (392 to 394) that my members left in the demo agency's log.
- The forced memberships from SA1 had already been removed.

**SQL check after clean-up:** users 0, agencies 0, clients 0, contacts 0, deals 0, messages 0, vault-log rows of 11/12/14 0, partner rows 0, members of agency 5 0, audit rows of agency 5 0, demo audit rows about members 37 to 47 0, Storage objects 0, OAuth states 0. No table with a `client_id` holds 11, 12 or 14.

No demo record was changed: every call aimed at demo records either ran in a rolled-back transaction or was refused.

**Evidence files**, in `C:\Users\Renan\AppData\Local\Temp\claude\27cd7bf7944ab9e4\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\qa2-access\`:
- `sweep-<mode>.tsv` and `.calls.tsv` (16 modes), `http-<mode>.tsv`
- `doors-rest.tsv`, `doors-writes.tsv`, `doors-auth.tsv`, `doors-storage.tsv`, `doors-anon.tsv`, `doors-realtime.tsv`, `doors-partner.tsv`, `doors-staffmoney.tsv`
- `doors-ui-aowner.tsv`, `doors-ui-bstaff.tsv`, `doors-ui-astaff.tsv`
- `ui-invite.log`, `ui-victim2.log`, `ui-invite-admin.log`, `victim-team.png`
- `groups.json`, `defs.txt`, `policies.txt`
