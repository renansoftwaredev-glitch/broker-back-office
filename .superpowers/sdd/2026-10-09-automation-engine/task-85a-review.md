1. **Spec Compliance:** ✅ The Interfaces, Steps 1–2 tests and the 84b re-review carries (B1, B2, permanent vs passing refusals, request email vs reminder) are built. The deviations hold up: EN153 for in-person issue, the actor-only decline/paper record, endPage for decline and in-person, and the extra re-created functions.
   ⚠️ Not verified (no suites run, by instruction): the reported counts (test:db 4339, unit 4563, int 396, e2e 293), gen:types giving no diff, axe at 375 px, demo:seed. I read the review package diff in passes: migration, public routes with link/mail/pdf/store, actions with UI, then tests. I checked outside it only for the named risks listed below.

2. **Strengths.**
- Turn order is enforced in the database. `private.signing_open` raises SG009 for a `waiting` signer, so sign, consent, decline, paper, issue, the turn email and in-person all refuse out of turn. Only `signing_complete` moves the next signer from `waiting` to `sent`, with the request and both rows locked.
- Every re-created function was diffed against its newest body (signing_create 154314; signing_complete and signing_document_key 162311; signing_message_begin/finish, signing_due_reminders and signing_email_states 172607; the rest 144804). Only the intended lines changed. Changed signatures go through drop + create with grants restated, and pgTAP asserts one of each.
- Tokens: no member-callable function takes a hash (EN153). The in-person token is issued only by the service role. Unit pgTAP shows `authenticated` gets 42501 on `signing_in_person_issue`. The token is one use (cleared on completion, decline, paper, void and Send again), and the emailed link is refused while a session lasts, so in-person tagging is sound. The next signer's token is made in the previous signer's route and never returned to them. Earlier signers get a fresh copy link only once their done email may go.
- Legal record: each signer keeps `signed_name`, `method`, `signed_at` and the sealed PNG. The final copy prints every signer in order with the typed name or drawing. The certificate lists each signer's consent version and hash, whether they opened the document, method, time, IP and their own events, plus "hosted by <email>". Signers who already signed keep their record on decline, paper or void (deviation 3 is correct).
- The named risks check out:
  - A member signer cannot be hosted (SG011).
  - The stamped name is always the typed `signed_name`, never the account metadata.
  - A drawn PNG cannot be sent as a contract: `signing_create` and `signingContracts` require `application/pdf`.
  - The M17 copy test's globs cover the new routes and files; a manual grep is clean.
  - Every new `console.error` carries a code only.
- Changes to existing tests are justified, not weakened:
  - Ageing the `sent` event beside `sent_at` follows from reminders now counting from the signer's own link.
  - The 20-minute age in signing_staff reflects the 15-minute guard now counting from the latest link.
  - drawn→typed in signing.test.sql is because drawn now needs a stored PNG; drawn is covered anew in pgTAP and integration.
  - Every assertion is unchanged.

3. **Issues**

**Critical:** none.

**Important**

- I1. `supabase/migrations/20261013190247_signing_multi.sql:554-571` (signing_in_person_start) with `:220-231` (name+email signers). I18's goal ("staff could sign as the owner") can be bypassed.
  - What happens: a staff member adds the owner as "Someone else" with the owner's own name and email. When that signer's turn comes, the staff member clicks "Sign in person" and signs as the owner. `user_id` is null, so SG011 never fires, and the signed copy shows the owner's name. The certificate does say "hosted by <staff>", but the attribution I18 guards is lost. The same route lets a member host themselves.
  - Fix (one guard in the shared place): in `signing_in_person_start`, refuse SG011 when `lower(s.email)` equals the email of any `auth.users` row that is an `agency_members` user of the client's agency. Optionally, also refuse such a name+email entry in `signing_create` ("Choose them as a team member"). Add the pgTAP `in-person signing is refused for a team member entered by name and email`.
- I2. `src/app/(public)/s/[token]/page.tsx:60` with `src/lib/signing/link.ts:151`. The copy-mode page tells every signer except the last a false signing time.
  - What happens: `signedAt` is the request's `signed_at` (the last signature), but the page prints it next to this signer's own `signed_name`: "Signed <last signer's time> by Ann Lee". With a 60-day turn, that is off by up to 60 days. The PDF is right; the signer-facing statement is not.
  - Fix: select the signer row's own `signed_at` in `resolveSigningLink` and print that, as the request page already does per signer. Add one integration assertion on the first signer's copy page or link value.

**Minor**

- M1. `src/lib/actions/signing.ts:233-241`, `src/lib/signing/link.ts:127-128`. `signing_in_person_start` and `signing_in_person_issue` are two calls.
  - If issue fails, the started session (a hash nobody holds) still makes `hosted` true, so the signer's own emailed link returns 404 for 15 minutes. The EN154 pattern says to turn a dead link off.
  - Two hosts racing can leave host B recorded with host A holding the token.
  - Fix: on issue failure, clear the session through a service-role call, and have `signing_in_person_issue` require `in_person_host = p_actor` (pass the session's uid).
- M2. `…signing_multi.sql:373-379`. A drawn `signing_complete` accepts any pending `image/png` signing document of the client; nothing binds it to this signer or request. This is service role only and the route passes its own, so it is hardening: also require `d.contact_id`/`d.opportunity_id` to match the request (move the `select … into r` above it).
- M3. `src/lib/signing/signers.ts:34`, `…signing_multi.sql:194-245`. Duplicate signers (named risk): the same `user_id`, or the same email (including the contact's), can sit at two positions. Each row has its own link, so nobody signs "twice" with one act and order still holds. The person gets two turn emails, though, and the certificate lists them twice. Refuse duplicates (case-insensitive email, the same user) in `rolesSchema` and in SQL.
- M4. `…signing_multi.sql:106-112` vs `:537-539`. Void writes a `voided` event on every signer, but decline and paper (through `signing_stop`) write none on the signers they stop. Those signers' histories then end with no event that says why. Write the `voided` event inside `signing_stop`.
- M5. Drawn PNGs in the vault (named risk):
  - Anyone with the vault power can open them as standalone images. They can already open the signed copy that contains them, so this is a lawyer or UX point.
  - Separately, `signing_document_key` with a member actor now accepts a signature id for any member who reaches the client. In `sendForSignature` (actions/signing.ts:122) the bytes are unsealed on the server, then refused by `checkPdf`. Nothing leaks, but a `download` access row is logged in the member's name.
  - Fix: count `signature_document_id` as "on request" only when `p_actor is null`.
- M6. `src/app/(public)/s/[token]/sign/route.ts:101-174`. If stamping throws after `storeSignature`, the pending PNG stays. The vault sweep (`vault_dispose_due`/`vault_mark_disposed`, pending older than 2 h) does dispose it, so the report's "nothing disposes pending rows" is not right. Still, `removeSigned(drawing)` in a catch around the last path is a cheaper cleanup.
- M7. `…signing_multi.sql:656-668`. The `signing_done` and `signing_cancelled` branches skip the Deleted-client check for non-contact signers; the send gate covers only contact signers. This is a race only, since both are sent right after an action on a live client. Add `c.deleted_at is null`.
- M8. Member name from `raw_user_meta_data.full_name` (named risk). A member can edit it, but it only feeds the email greeting, the request page, alerts and history labels. The signed copy prints the typed `signed_name` and the `auth.users` email. No escalation; no change needed.
- M9. Held signed-copy and cancelled emails are not retried (as Task 84a's done email). An earlier signer's old link still serves the copy, but nobody tells them. Carry this to the reminders tick in a later task.
- M10. `src/components/send-for-signature-form.tsx:941`. The form refuses to render when the contact has no email, even though the action and SQL now allow sending when others sign. Show it, and default signer 1 to a team member or someone else.
- M11. 19bc26f alone cannot sign with a drawing, so the database commit is not bisectable on its own. Harmless once ece67c1 lands with it; note it for the merge.

4. **Assessment**

**Task quality:** Needs fixes

**Reasoning:** The core is sound: database-enforced turn order, server-issued tokens, a complete per-signer record and certificate, and justified test changes. But I18's attribution guard can be bypassed by entering a member as name and email, and the signer's copy page states the wrong signing time for earlier signers; both are small fixes.
