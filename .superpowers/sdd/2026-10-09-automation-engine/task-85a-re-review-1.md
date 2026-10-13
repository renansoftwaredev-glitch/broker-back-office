### Finding Verdicts

Scope: fix diff eece7d4..a260a3e (read in full), the "## Fix round 1" report section, and the new migration `supabase/migrations/20261013200806_signing_multi_fixes.sql` ("fixes.sql" below). I diffed every re-created function body against its previous newest body in `20261013190247_signing_multi.sql`. I ran no suites.

- **I1 (a team member entered by name and email, then hosted in person): ADDRESSED.**
  - The new helper `private.signing_member_email` is at fixes.sql:18-26. It matches `lower(u.email) = lower(btrim(p_email))` against members of the client's own agency only.
  - `signing_in_person_start` now refuses SG011 when `s.user_id is not null or private.signing_member_email(...)` (fixes.sql:331-334). That covers a member entered by name and email, a contact who is a member, and the host signing themselves.
  - `signing_create` refuses a name+email entry carrying a member's address at send (fixes.sql:148-151). The action words the refusal at `src/lib/actions/signing.ts:170`.
  - pgTAP `signing_multi_fixes.test.sql` covers both refusals with mixed-case addresses (`MIA@example.com`, `Sam@Example.com`).
- **I2 (copy page showed the last signer's time): ADDRESSED.**
  - `resolveSigningLink` selects the signer's own `signed_at` as `signerSignedAt` (`src/lib/signing/link.ts:76,161`), and `src/app/(public)/s/[token]/page.tsx:60` prints it.
  - The integration test asserts that the first signer's value equals their own `signed_at` and is earlier than the second signer's.
- **M1 (in-person start/issue race; a failed issue blocked the emailed link): ADDRESSED.**
  - `signing_in_person_issue` was dropped and re-created with `p_actor`. It requires `in_person_host = p_actor` (fixes.sql:349-369).
  - The new `signing_in_person_cancel` clears only a session whose `in_person_host = p_actor` (fixes.sql:373-380). Both functions are executable by the service role only; pgTAP checks the grant matrix.
  - `issueInPersonLink` cancels on any issue error (link.ts:39-43). `startInPerson` passes the session's `userId` (actions/signing.ts:243,249).
- **M2 (a drawing was not bound to its request): ADDRESSED.** The drawn branch now requires the PNG's `contact_id` and `opportunity_id` to match the request's (`is not distinct from`), and the PNG must be on no other signer. The request is read first (fixes.sql:207-219). pgTAP checks that a drawing begun for another request is refused.
- **M3 (duplicate signers): ADDRESSED**, in three layers:
  - `rolesSchema` (signers.ts:42) and the form (send-for-signature-form.tsx:128) check it in TypeScript.
  - The action refuses a name+email entry equal to the contact's address (actions/signing.ts:107-111).
  - In SQL, after the inserts and before commit: duplicate `lower(email)` or `user_id` raises 22023 'each person signs once' (fixes.sql:169-173), which the action maps (actions/signing.ts:171). The emails are already `btrim`med at every insert, so lower() is enough.
  - pgTAP covers the same member twice, the contact's address in another case, and the same address in two cases.
- **M4 (decline and paper wrote no event on the signers they stopped): ADDRESSED.** `private.signing_stop` inserts a `voided` event on every signer it stops (fixes.sql:29-37). `signing_void` dropped its own loop (fixes.sql:307), so each signer still gets one event. pgTAP covers decline, paper, and void's one event per signer.
- **M5 (a member could key-read a drawing): ADDRESSED.** `signature_document_id` counts as "on request" only when `p_actor is null` (fixes.sql:395-398). pgTAP checks that a member gets SG002 and the signer link (null actor) still reads it.
- **M6 (pending PNG left when stamping failed): ADDRESSED.** The last signer's stamping moved into `stampLast` (sign/route.ts:191). A throw while stamping or storing now removes this signer's drawing and rethrows (sign/route.ts:146-149). An integration test corrupts the first drawing and asserts a 500, no new pending row, and that the second signer is not signed.
- **M7 (done and cancelled emails for a Deleted client): ADDRESSED.** Both branches join `clients` and require `deleted_at is null` (fixes.sql:432-433, 438-439). pgTAP covers both.
- **M10 (form hidden when the contact has no email): ADDRESSED.**
  - The early return is removed. The contact option is disabled and labelled "has no email address" (send-for-signature-form.tsx:242).
  - Signer 1 defaults to the first team member, else to "Someone else", with role "Signer" (send-for-signature-form.tsx:27).
  - A unit render test checks both. No test or source still references the removed copy.
- M8 (no change), M9 (later carry) and M11 (merge note) were ruled out of this round. The report's correction ("nothing disposes pending rows" was wrong) is accurate.

### New Breakage in the Fix Diff

None blocking.

- **Newest bodies, grants, no overloads.** Every re-created function is its `signing_multi` body plus only the listed change. That covers `signing_stop`, `signing_create`, `signing_complete`, `signing_void`, `signing_in_person_start`, `signing_in_person_issue`, `signing_document_key` and `signing_message_begin`.
  - `create or replace` keeps the same signatures. Only `signing_in_person_issue` changed its arguments, and it went through drop + create (fixes.sql:349-353), so no overload is left.
  - Grants are restated after each function: revoke from public, anon and authenticated (and service_role for the private helpers), then grant to the intended role.
  - Callers are updated: TypeScript, `database.types.ts`, and the four `signing_signers.test.sql` lines.
  - The new pgTAP file has `begin`, `plan(17)` (17 assertions counted) and the guard block.
- **The member-email check cannot be fooled by case or space padding.** Both sides go through `lower()`; the input is `btrim`med, and GoTrue stores `auth.users.email` lowercased.
  - Tabs and other `[:space:]` padding are still refused later by `signing_create`'s format regex. The member check runs before the format check, but a padded address then fails the format check, so nothing slips through.
- **No leak about other agencies.** The helper joins `clients c on c.agency_id = m.agency_id where c.id = p_client_id`, and every caller has already passed `require_client_access`. A refusal only reveals that an address belongs to the caller's own agency.
  - The helper is in `private`, `security definer`, `search_path=''`, with execute revoked from every API role, service_role included.
- **The cancel path cannot kill another host's session.**
  - `signing_in_person_cancel` is executable by the service role only (pgTAP grant row).
  - Its only caller passes the session's own `userId`, and its `where` clause requires `in_person_host = p_actor`.
  - In a race, B's start overwrites the host. A's issue then fails the `p_actor` check, and A's cancel is a no-op because the host is now B. B's session survives.
  - A member *can* still supersede another host's session by starting their own. That is the round-0 design, not a new path (see below).
  - Test gap (Minor): no pgTAP shows cancel with a different actor leaving the session alone. Consider one `is(...)` line.
- **Whole e2e not re-run: acceptable.**
  - The changed UI is the send form (initial signer, duplicate check, mapping of signers-level errors), the copy page line and the sign-route refactor.
  - All three signing specs were re-run (15/15).
  - No shared helper, layout or e2e utility changed (`git diff --stat` touches only the sign route, the form and the copy page under `src`/`tests/e2e`).
  - No other spec references the removed "Add an email address…" copy.
- Overbreadth, accepted: a contact whose address is an agency member's can no longer be signed for in person. That is consistent with I18.

### Out-of-Scope Observations

- **Residual impersonation (lawyer line 9).** The exact-address check cannot catch a *variant* address: a plus-alias, a different domain, or, through a direct `signing_create` RPC (granted to `authenticated`), Unicode lookalikes or a trailing NBSP that the database's permissive regex accepts. Zod's `z.email()` blocks most of these in the action. A host can still sign in person as any outside signer they entered. The certificate shows the host and the exact address. Optional hardening: make the database email format ASCII-printable only (`^[!-~]+$` plus the current shape), so a direct RPC cannot store a visually identical address.
- **No path for an unassigned agency member who is a party.** They are refused as name+email (SG011, "Choose them as a team member"), and as a team member they get SG012. Rare; the wording could mention assigning them first.
- **Superseded sessions.** Any member who reaches the client can start in-person on the current signer and so supersede another member's live session (round-0 behaviour). Cancelled or superseded sessions leave an `in_person_started` event with no outcome. Both are acceptable; consider an "in-person ended" event later.

### Verdict

**Approved.** Every ruled-in finding (I1, I2, M1–M7, M10) is addressed with database-level enforcement and a test.

**Reasoning:** The fix diff re-creates functions from their newest bodies, with grants restated and no overloads. Nothing new breaks; the member-email check is case- and space-safe and scoped to the caller's own agency, and the cancel path is service-role only and bound to the session's own member.
