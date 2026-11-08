# Task F1-2d review: application signing (fresh reviewer)

Lane 1, `feat/automation-engine`, base `adee04fc`, head `057e0936` (5 commits, 16 files). Read: the brief, spec §12, §14.4, §18.2
(F1-2d), §19, §23's row, D15, I12, M13, M8, R2, rulings EN661, EN662, EN665, EN670, the report, every changed file in full, the
migration line by line, and the signing code it builds on (newest `signing_start`, `signing_create`, `signing_issue_token`,
`signing_consent`, `signing_open`, `signing_document_key`, `signing_in_person_start`, `signing_replace_signer`, both /s/ routes at
`adee04fc`).

## Verdict

**Fix round needed.** Two Important findings (both small). No Critical. The security core holds: the portal definers are the service
role's only and find the link through the token hash; the staff definer is never wider than `signing_create`; the signer token never
leaves the server; nothing reaches another client's link, document or deal.

Ran (lane 1 database, outside the lock, single files): pgTAP `funding_f1_signing.test.sql` 66/66 pass; unit
`application-pdf.test.ts` + `sign-route.test.ts` 15/15 pass.

## Findings

### Important

**I1. A hand-off or a signer replacement lets someone other than the applicant sign, and that still ends the portal's step.**
`supabase/migrations/20261108023709_funding_f1_signing.sql:235-249` (`private.signing_application_done`).
- What is wrong: the trigger fires on any signed `funding_application` request and matches links by the request's `contact_id`. But
  signing lets the signer hand the document to another person (`signing_hand_off`, from the /s/ page) and lets the sender, an owner or an
  admin replace the signer (`signing_replace_signer`, `20261015033710_signing_handoff.sql:118-164`). Both clear the signer's
  `contact_id` and put in a new name and email; the request's `contact_id` stays. Only partner documents refuse this (SG014).
- Failure: staff send the application to Dana. Dana opens the email and hands it to her bookkeeper (or the sender replaces the signer
  with any outside address). The bookkeeper signs. The request is signed, the trigger ends Dana's portal `application` request, step 2
  then refuses Dana's answers, and the deal page reads "signed" (`applicationState`). The lenders get "Signature of Dana Whitfield"
  certified by someone else. This breaks bar (a)'s rule (the signer is always the link's contact, EN662) and §12 ("the contact as signer").
- Fix (new migration; no signing definer changes): a trigger that refuses taking the place away from the contact on an application
  request, as SG014 does for partner documents:
  ```sql
  create function private.signing_application_signer() returns trigger
  language plpgsql security definer set search_path = ''
  as $$
  begin
    -- a hand-off or a Replace clears the contact and changes the address; a deleted contact (set null) keeps the address
    if old.contact_id is not null and new.contact_id is null and new.email is distinct from old.email
       and exists (select 1 from public.signing_requests r where r.id = new.request_id and r.purpose = 'funding_application') then
      raise exception 'The applicant signs their own application.' using errcode = 'SG017';
    end if;
    return new;
  end $$;
  -- revoke from every API role; before update of contact_id, email on public.signing_signers
  ```
  Add SG017's words to `SIGNER_ERRORS` and `CODE_MESSAGES`. As a second guard, make `signing_application_done` also require
  `exists (select 1 from public.signing_signers s where s.request_id = new.id and s.contact_id = new.contact_id and s.status = 'signed')`.
  pgTAP: a hand-off and a Replace on an application request are refused; a deleted contact still deletes. One mutant each.

**I2. A reopened deal keeps the old date, so its signed application can be disposed while the deal is open again.**
`supabase/migrations/20261108023709_funding_f1_signing.sql:272-273` and `:296-297`; the test pins it at
`supabase/tests/funding_f1_signing.test.sql:272-276` ("nor cleared by a reopen", "nor by the document's own recompute").
- What is wrong: `greatest(d.retain_until, identity date)` with an open deal gives `greatest(old, null)` = the old date. The vault's
  disposal (`20261009170649_vault_dispose_cursor.sql:18-24, 52-53`) disposes any stored document whose `retain_until` has passed and never
  looks at the deal. Identity documents, which §12 says these copies follow ("as identity documents are"), go back to no date on a reopen.
- Failure: deal closed lost on 2027-01-10, so both copies get 2029-01-10. The client comes back; staff reopen the same deal in December
  2028. On 2029-01-11 the nightly job disposes the original and the signed application of a live deal.
- Fix: keep "never shorter" for a close, but let a deal in use clear the date, as identity documents do. In `vault_deal_retain`:
  `when d.class = 'contract' and private.vault_application_document(d.client_id, d.id) then case when private.vault_basis(d.client_id,
  d.contact_id, d.opportunity_id, d.received_on) is null then null else greatest(d.retain_until, private.vault_retain_until('identity',
  …)) end`; in `vault_documents_retain`: apply `greatest(old, new)` for an application only when `new.retain_until is not null`. Flip the
  two test lines (a reopen clears; the next close gives the later of the two dates) and keep the "close never shortens" mutant.

### Minor

**M1. The reuse ignores the signer's expiry.** Migration `:171-177`. The reuse picks a signer with status `sent`/`viewed`/`consented` but
does not check `x.expires_at > now()`. `signing-expire` runs hourly, so for up to an hour after a reused request's link expired,
`signing_issue_token` (`signing_open`) refuses SG005, `issueSigningHash` throws and every Sign and send answers 500 "Try again". Fix: add
`and x.expires_at > now()` to the reuse select (then a new request is made). One pgTAP line.

**M2. The staff send never reuses or retires earlier unsigned requests (concern 5).** Migration `:203-227`, `src/lib/actions/applications.ts:71-98`.
Two presses with different answers leave two live emailed links. If the applicant signs the older one, the portal's step ends and the
deal page shows "sent" for the newer one, while a stale version is the signed record. Fix, smallest: in `funding_application_send`, when
an unsigned application request of the deal has the same SHA-256, return it (the action re-issues and emails its link); else stop the
older unsigned ones (`private.signing_stop` and status `voided`, as `signing_void` does, with `tellStopped`). Or record it as a carry for
F1-6b; say which.

**M3. A portal request left unsigned after a failure reads "sent" on the deal page.** `src/lib/funding/application-pdf.ts:173-183`.
Concern 6's leftover (no email ever sent, 1-day token nobody holds) counts as "sent and unsigned" for up to a day. Fix: select `sent_by`
in `getApplicationState` and count as `sent` only requests staff sent (`sent_by is not null`), or only those not first-evented `portal`.

**M4. "Changed since signed" compares PDF bytes, so any later code change flips every signed application.**
`src/lib/funding/application-pdf.ts:185`, `src/lib/actions/applications.ts:116`. A word fixed in `application-pdf.ts`, a `composePdf`,
`formatMoney` or `formatPhone` change, a pdf-lib upgrade, or a renamed client makes every signed deal read "changed since signed" and
invites a re-sign. It is the spec's definition, so not a bug today. Fix, cheapest: a golden SHA-256 unit test of one fixed answer set, so
any byte change fails CI and someone decides on purpose; later, if needed, compare a hash of `applicationText` lines instead.

**M5. The certification adds a promise the spec does not state.** `src/lib/funding/application-pdf.ts:15-16`. "…, and I will tell
{business} if any of them change while my application is open." puts a duty on the applicant. The spec's "…" may only mean the sentence
was not quoted in full. Fix: Renan picks the words (or end at "knowledge."); add it to the lawyer packet list either way.

**M6. Signed after the close keeps no date (concern 4).** Migration `:235-245`. A staff-emailed application signed after its deal
closed gets signing's rule (kept forever) until the deal changes again. Fix, small: in `signing_application_done`, when the deal is
closed, set both copies' `retain_until` with the same `greatest(…identity…)` expression.

**M7. The route composes the PDF before the definer's checks.** `src/app/(public)/d/[token]/sign/route.ts:72`. A link with no deal
(`opportunityId` null) or a deal whose contact is gone makes `composeApplication` throw, so the answer is 500 "Try again" instead of
CLOSED's words, and every refused post costs a PDF build. Fix: `if (link.opportunityId === null) return refuse("CLOSED", 409)` before
composing, and map `composeApplication`'s NOT_FOUND to CLOSED.

**M8. Carries for lane 2 (no lane 1 change).** (a) `src/components/signing-events.tsx` has no words for the `portal` kind (concern 2);
F1-5 or F1-6b adds "Signed in the portal, no email sent". (b) The certificate says "Opened the document before signing: No" (concern 3):
true; if step 5 shows the PDF in signing's frame, record `opened` as /s/ does. (c) Step 5 must show exactly
`disclosureText({ name: business, replyTo })`, since the route records that text's SHA-256 as the consent.

## The deviations from the brief

- **Token-hash signature** (`link_application_sign(p_client_id, p_token_hash, …)` instead of `p_link_id`): accepted, better. It re-runs
  the one link check (`private.document_link_take`, locked) inside the definer, as every F1-2a portal definer and §19 do; a bare link id
  would trust the route.
- **The four added database parts:** `link_application_document_begin` is needed (no service-role path starts a contract without a signer;
  `vault_secrets` is private), service role only, link re-checked, 10 MB cap; `funding_application_send` is needed (`signing_start` cannot
  set `purpose` in its insert), and is narrower than `signing_create` (no vault-grant branch); it skips SG006, the sender's "not an
  excluded document" tick, which is fair for a document the server composes; `signing_application_done` is needed (a staff-emailed
  signature must end the portal step) but needs I1's guard; `document_requests_one_record` is right for bar (h): insert only is enough,
  since `document_requests_guard` refuses any change of `kind`, `link_id` or `authorization_kind` for every role.
- **`application-server.ts`**: accepted. Server-only, no service role of its own (it takes a `ScopedDb`), shared by the route and both
  actions; a "use server" file would expose it as an action.
- **The Origin rule**: accepted. The other /d/ routes have no Origin check (only `smallBody`), and /d/ pages are served with
  `Referrer-Policy: no-referrer`, so the page's own posts send `Origin: null`. Refusing only another site's Origin is defence in depth;
  the real gate is the token in the path, which no other site has.
- **The certification's ending**: see M5.

## The seven concerns

1. **Last 4 to members without the vault grant: not a real exposure.** The premise is wrong: `vault_values.last4` is not vault-grant
   only. `vault_values_select` uses `private.accessible_client_ids()` (`20261009144235_vault.sql:137-138`), every member's contact page
   reads it (`src/app/(app)/clients/[clientId]/contacts/[contactId]/page.tsx:106`), and pgTAP pins it ("staff see the last four digits
   only", `supabase/tests/vault.test.sql:149`). Also, signing's documents page does not use `signing_document_key` for staff: the signed
   copy route goes through `vault_open` (owners, admins, vault grant, fresh MFA; `documents/[requestId]/signed/route.ts:48`), and there is
   no staff route to the original. A member can reach an unsigned original only by hosting in-person signing or by replacing the signer
   (I1); either shows the last 4 they already see. F12's rule (no sealed value merged) holds: only the last 4 is printed. No fix needed. If
   the controller still wants it narrower, the smallest change is to print "on file" with no digits (`application-pdf.ts:86` and its
   test), with no definer change; that needs a spec words change.
2. Event words for `portal`: lane 2 carry (M8 a).
3. "Opened: No": true as recorded; lane 2 carry (M8 b).
4. Signed after the close: M6.
5. The staff send never reuses: M2.
6. Failures after the request is made: accepted. A refusal before any write leaves nothing (checked: boxes, e-records box, name, every
   definer refusal; the begun document is removed). After the request is made, only failures and races remain: two signs at once serialize
   on the link row lock, one signs, the other gets "Something went wrong" or a 500 (its `link_authorize` on a box already done); the
   leftover is an unsigned request with a 1-day hash nobody holds, reused next time (but see M1, M3). Recording the permissions before the
   signature is the better order: after it, a failed `link_authorize` would leave a signed application whose permissions can never be
   recorded, since a retry is "already signed".
7. Staff can insert an `application` request on a staff link without `e_records`: harmless today (the portal sign then works for that
   link's own contact only, and the trigger keeps the two records apart); C421 decides.

## Checked and fine

- **(b) the move is pure.** `/s/[token]/consent` is the same steps; `/s/[token]/sign`'s body moved unchanged into `signStep` (diffed
  against `adee04fc`: `stampLast` identical but one type alias); the only addition is `portal`, default off, which leaves `own` and
  `replaces` exactly as before for every /s/ caller. Consent is still only called on /s/ when the signer has not consented.
- **Grants and definers.** `link_application_sign` and `link_application_document_begin`: revoked from public, anon, authenticated;
  service role only. `funding_application_send`: authenticated, never anon. Every private helper and trigger function revoked from every
  API role. Every definer `search_path = ''`, every name qualified (`extensions.gen_random_bytes`). pgTAP checks all of this.
- **`funding_application_send` is never wider than `signing_create`:** `require_client_access`, aal2, an open deal of this funding
  client, and only the member's own fresh staff upload that no request uses (the C2 branch without the vault branch). Deal access equals
  client access here (opportunities RLS is client level). A wrong `p_sha256` from a direct RPC call only makes signing refuse SG004.
- **The signer token:** made by `newLinkToken` in the route, only its hash goes to `signing_issue_token` (1 day + 1 minute, the
  definer's floor, R2); never in a response, log line or row; the done email carries a fresh copy token (`portal: true`), not the signer
  token; the pgTAP runs the real `signing_issue_token` and shows 15 minutes refused.
- **No invite email:** the portal insert has `remind_every_days = 0`, a `portal` first event with no address, no timeline line, and no
  message queued (pgTAP). The staff path keeps signing's `sent` event and request email.
- **Reuse and M8:** the reuse needs the same SHA-256, the deal, `purpose`, an open single signer who is the link's contact; the new hash
  replaces the emailed one and the old link stops (pgTAP `signing_viewed` SG005). Hash first, then begin and store; a duplicate begun in a
  race is left pending on no request and removed by the route (row and file); pending leftovers are also disposed after 2 hours by the
  vault job.
- **Cross-client:** the link by token hash and client; the document must be pending, source `signing`, on this deal and contact, on no
  request; answers read through `scopedDb` of the link's client; staff reads under RLS.
- **Deterministic PDF:** `composePdf` uses `PDFDocument.create({ updateMetadata: false })`; no clock or random value in the application
  code; unit test with a gap. The route and the staff path both compose with `clients.name`, so the same answers give the same bytes on
  both paths (M8's reuse works across them).
- **PDF words (§20, I6):** the business only; no tool, vendor or AI name; no promised result; "This is an application, not an approval…";
  "as you told us" on each stated figure; identity numbers only as a 4-digit last 4, anything else reads "not on file"; no date of birth;
  "State:" is a fact, not a rule.
- **(h):** F1-2a's link makers ask no `e_records`; the new trigger stops the one member path; existing records stay.
- **Next.js:** `RouteContext<"/d/[token]/sign">` with `await params` matches the route handler guide in `node_modules/next/dist/docs`;
  `applications.ts` exports only async functions.
- **gen:types:** only `purpose` and the three new functions.

## Not checked

- Integration, e2e, the whole unit suite and the mutants were not run (single files only, per the dispatch); I relied on the report's
  counts for those.
- The integration file was written after its code (the report says so); I did not judge whether its cases would have failed first.
- `vault_open`'s own rules beyond its pgTAP line ("staff without the vault grant is refused") and the signed route's comment.
- Lane 2's step 5 screen (not built yet).

# Re-review 1 (fix round 1, EN674)

Lane 1, `ae9cb294..49793365` (e517216a, 45404efa, 83e03be6, 49793365); new migration `20261108033508_funding_f1_signing_fix.sql`
(`20261108023709` untouched). Read: EN674, the report's "Fix round 1" section, the fix diff, every changed file in full, and the signing
bodies the fix leans on (`signing_void`, `signing_renew`, `signing_expire`, the hand-off route).

Ran (lane 1 database, outside the lock, single files): pgTAP `funding_f1_signing.test.sql` 79/79 pass (both F1-2d migrations applied
locally); unit `application-pdf.test.ts`, `sign-route.test.ts`, `tests/unit/actions/applications.test.ts` 19/19 pass.

## Verdict

**Ready to merge.** Every finding is closed as EN674 rules, and the round adds no new problem of Important weight. One Minor test gap
(R1), and the implementer's two concerns as carries.

## Each finding

- **I1, closed.** `private.signing_application_signer` (fix migration :23-37), before update of `contact_id, email` on
  `signing_signers`: on a `funding_application` request, clearing the contact while changing the address is refused with SG020. That
  catches `signing_hand_off` and `signing_replace_signer` (both set `contact_id = null` and a new email). A deleted contact (the foreign
  key's set null keeps the email) and Send again (`signing_renew` changes the email but keeps the contact) both still pass. pgTAP covers
  the hand-off, the Replace and the delete. The done trigger now ends the step only when a signed signer is the request's contact (:45).
  Words: `SIGNER_ERRORS.SG020` reaches the /s/ page through `signerCode` (hand-off route :49); `CODE_MESSAGES.SG020` reaches staff through
  `dbFailure`. SG020 instead of SG017 is right (SG017 to SG019 ship as the bulk send's codes).
- **I2, closed.** `vault_deal_retain` (:203-204) clears an application copy's date while its deal is in use and keeps `greatest` on a
  close; `vault_documents_retain` (:178) applies `greatest` only when there is a new date. The test lines are flipped, "the next close sets
  the date again" is added, and the stale-date guard (83e03be6) kills the document-recompute mutant.
- **M1, closed.** `x.expires_at > now()` in the portal's reuse (:76), with a pgTAP case.
- **M2, closed as EN674 rules.** `funding_application_send` is hash first: it re-sends an open, in-date, staff-sent request with the same
  SHA-256 for the deal's contact; else it makes the new request and voids each older unsigned staff-sent one through `public.signing_void`
  as it is. Refusing the whole send with CR007 when the member may not void one is a sound reading of "only through signing's existing
  void path": `signing_void` raises inside the same RPC, so the new request rolls back with it, and the action removes the stored PDF on
  any error. The re-send path is not wider than signing: `signing_renew` (Send again) lets any member with access and MFA re-issue a link
  too. The emailed link on a reuse says "replaces"; voided signers get signing's cancelled email (`tellStopped`). The portal's own
  leftovers (`sent_by` null) are neither reused nor voided by staff, which is right: nobody was emailed.
- **M3, closed.** `applicationState` counts only requests with `sent_by` as "sent"; `getApplicationState` selects `sent_by`.
- **M4, closed.** Golden SHA-256 unit test.
- **M5, closed.** `CERTIFICATION` ends at "knowledge." as EN674 rules.
- **M6, closed.** The done trigger dates both copies (identity rule, never shorter) when the deal is already closed at signing (:51-54).
  It writes only `retain_until`, so `vault_documents_retain` does not fire again; if `signing_complete` stores the signed copy's
  `received_on` after the request row, that later update dates it through `vault_documents_retain` anyway.
- **M7, closed.** CLOSED for a link with no deal before anything is composed, and for composeApplication's NOT_FOUND. A deal whose contact
  was deleted cannot reach the route: `document_links` cascades with its contact, so the token is already Not found.

## The re-created and re-made definers keep every guard

- `link_application_sign`: line by line the first body plus `x.expires_at > now()`: the link check through the token hash, the deal
  check, the SHA-256 length, the document-begun-for-this-link check, the 1-day portal insert; grants restated (service role only).
- `funding_application_send`: every first-body guard kept (`require_client_access`, aal2, the open funding deal locked, the member's own
  fresh unused staff upload before any insert), plus a SHA-256 length check before the reuse; dropped and created with
  `revoke … from public, anon` and `grant … to authenticated` (the first round's pgTAP grant line still checks it). Two presses at once
  serialize on the deal row lock; the second finds the first's request, and its stored PDF is removed (49793365's guard).
- `signing_application_done`, `vault_documents_retain`, `vault_deal_retain`: re-created from the F1-2d bodies with only the listed
  changes; revoked from every API role. Signing's own definers untouched.

## Findings

### Minor

**R1. The CR007 whole-send refusal has no test.** `supabase/migrations/20261108033508_funding_f1_signing_fix.sql:151-159`,
`src/lib/actions/applications.ts:99-110`. No pgTAP, unit or integration case covers a staff member who is neither the sender nor an
admin sending while another sender's unsigned request is live. The behaviour is right by construction (the RPC is one transaction;
`removeStored` runs on any error), but the one-mutant-per-rule practice wants it pinned. Fix: a pgTAP case (add a staff member to the
fixture: CR007, no new request, nothing voided) and one action case (OTHER_SENDER's words, the stored PDF removed); mutant: skip the void
for a request the member may not void. Test-only; it can ride with Merge F1-2d.

## The implementer's two concerns

1. **A portal sign with other answers leaves a staff-emailed request live: real, Minor, carry.** One effect the report does not name: that
   request has `remind_every_days = 3`, so signing's reminder tick keeps emailing the applicant "please sign" for the stale version every
   3 days until it expires (30 days), after they already signed in the portal. If they sign it too, the deal page shows the newer one
   (highest id) and the stale one is a second signed application. It cannot go through `signing_void` (the portal has no member, so
   CR007). Options for a ruling: (a) carry to F1-6b, where the deal page can show the live request and void it; or (b) the done trigger
   stops the deal's other unsigned application requests for that contact with signing's own private helpers (`private.signing_stop`,
   status `voided`, `private.signing_timeline`), and the portal route sends `tellStopped` after the signature. (b) is about 10 lines but
   is a second void path, which EN674 did not allow; so (a) unless the controller rules otherwise.
2. **The /s/ page still offers "Hand it to someone else" on an application: accept, carry.** The database refuses with SG020 and the page
   shows plain words, so nothing wrong can happen. Hiding the option needs `handOffAllowed` (`src/lib/signing/link.ts:247-261`) to read
   `purpose`, and the page (`src/app/(public)/s/[token]/page.tsx`, outside this task's file list) to word the new case; carry it to the
   next task that touches the signer page. The staff Replace button is in the same state (refused with `CODE_MESSAGES.SG020`).

## Not checked (re-review)

Integration, e2e, the whole suites and the mutants were not run (single files only); I relied on the report's counts for those.
