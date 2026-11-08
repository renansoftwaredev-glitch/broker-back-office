# Task F1-2d report: application signing (lane 1)

Implementer: fresh opus, lane 1 (`C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, stack 553xx).
Base: `adee04fc` (origin feat `5195d027` plus the controller's two ledger commits). Status: DONE, for review.

## Commits (on adee04fc)

| Hash | Subject |
|---|---|
| `ca16f814` | refactor(signing): F1-2d moves signing's consent and sign steps into src/lib/signing/steps.ts |
| `dfa7819d` | test(funding): F1-2d application signing tests, failing first |
| `94ae378e` | feat(funding): F1-2d application signing: the portal's sign route, the staff send, the deal page's read |
| `7f914c7b` | test(funding): F1-2d mutant guards: a closed file, other answers, a document of another deal or contact, another person's upload |
| `057e0936` | test(funding): F1-2d email paths pin: the consent step's reply-to read moved to signing/steps.ts; applications.ts checks a sender |

16 files, +2,056 −309 (package `task-f1-2d-package.diff`, `adee04fc..HEAD`, `.superpowers` and `.claude` excluded).

## The bar, item by item

- **(a) Migration** `supabase/migrations/20261108023709_funding_f1_signing.sql` (from `npx supabase migration new`, sorts after feat's
  newest `20261107211425`):
  - `signing_requests.purpose text check (purpose is null or purpose = 'funding_application')`, set only in the one insert
    (`private.funding_application_request`), never by an update (M13).
  - `public.link_application_sign(p_client_id bigint, p_token_hash bytea, p_document_id bigint, p_sha256 bytea, p_page_count int) returns jsonb`,
    service role only, `search_path = ''`. **Shape choice:** the brief writes `p_link_id`; every F1-2a link definer takes
    `(p_client_id, p_token_hash, …)` and finds the link through `private.document_link_take` (the one check, re-run under the definer),
    which is what §19 asks ("each finds the link through private.document_link_by_token"); I followed that shape (stronger than a bare link
    id). Refuses (22023, nothing written) unless the link is live (`link not found`: turned off, expired, another client's), the client is on
    the funding pack (`not a funding file`), the deal is the link's contact's and open (`no open file`), and the link has an open
    `application` request (`no application to sign`; `already signed` when it is done). The signer is the link's contact (EN662). No invite
    email is queued, reminders are 0, and the first event is the new kind `portal` with no address (m8).
  - **Reuse (M8) and the orphan rule: "hash first".** The route calls `link_application_sign` with `p_document_id` null first: an unsigned
    application request of the deal whose document has the same SHA-256 (status sent/viewed, its one signer the link's contact and open) is
    reused and nothing is stored; otherwise it answers `{"request_id": null}` and only then is the PDF begun, sealed and stored, and the
    definer called again with it. The route then issues the new signer hash through signing's own `signing_issue_token`, so any link staff
    emailed for a reused request stops working. A document begun before a reuse was found (two signs at once) or then refused is left
    pending on no request by the definer and removed by the route (`removeSigned`: row and file).
  - New, beside it: `public.link_application_document_begin(p_client_id, p_token_hash, p_size, p_wrapped_key, p_kek_version)` (service role):
    the portal's original as a pending contract on the deal (source `signing`), its wrapped key and an upload log row, as
    `signing_document_begin` starts a signed copy. Needed because no service-role path starts a contract without a signer (vault_secrets is
    in schema private; `link_document_begin` only takes document/stip requests).
- **(b) Signing's steps moved once:** `src/lib/signing/steps.ts` (`consentStep`, `signStep`), code moved unchanged from the two /s/ routes;
  `/s/[token]/consent` and `/s/[token]/sign` call them. One option, `portal` (default off): the portal signer's signed-copy email gets a
  fresh copy link (as an in-person signer's does) without "This link replaces the one we sent before". No signing definer changed. Every
  signing test passes unchanged (pgTAP 13 signing files, integration 7 signing files, e2e 6 signing specs).
- **(c) `src/lib/funding/application-pdf.ts`**, pure, on `composePdf` (`src/lib/signing/pdf.ts`): "Business funding application", Letter,
  the parts in §12's order (the business; owners and shares; what you need; "What you told us" with "as you told us" on each figure;
  identity numbers "on file, ending 1234", only ever a 4-digit last 4, never a full number; the certification; one signature box for the
  applicant), plus "This is an application, not an approval. Each lender decides on its own and states its own terms." Producer and creator
  are the broker business (I6). No clock or random value: the same answers make the same bytes (unit test with a 1.1 s gap).
  **Certification sentence (the spec quotes only its opening):** "The facts above are true and complete to the best of my knowledge, and I
  will tell {business} if any of them change while my application is open."
- **(d) `POST /d/[token]/sign`** (`src/app/(public)/d/[token]/sign/route.ts`): the body cap and the link as the other /d/ routes. **Origin
  finding:** the other /d/ routes have no Origin check (only `smallBody`), and /d/ pages are served with `Referrer-Policy: no-referrer`, so
  browsers post `Origin: null`; the sign route refuses an Origin of another site and takes `null`, none, or the app's own. Then the boxes
  (every needed data_sharing, credit_pull and fee_terms request of the link ticked, each sayable in full, FR27; nothing else ticked), the
  e-records box (`eRecords: true`, recorded as signing's consent at `DISCLOSURE_VERSION`), the typed name (1 to 200, no control character).
  Every refusal comes before any write and answers `{ error, message }` in plain words. Then (a) as above; the permissions through
  `link_authorize` (the authorizations route's path, token hash, IP, browser); the signer token minted with `newLinkToken`, its hash issued
  through `issueSigningHash` for 1 day + 1 minute (R2; the token is never sent, logged or stored); then `consentStep` and `signStep` with
  `caller`'s IP and browser. Signing's done email sends the signed copy; the link's `application` request ends done (trigger, below).
- **(e) `sendApplicationToSign`** (`src/lib/actions/applications.ts`): the deal read with the member's own session (row-level security), a
  connected email sender (as `sendForSignature`), the PDF composed the same way, stored through the vault's own member upload
  (`vault_document_begin`/`_complete`, as `storeText`), then **new member definer `public.funding_application_send`** (chosen because
  `signing_create` → `private.signing_start` cannot set `purpose` in its insert without changing signing's definers): `require_client_access`,
  aal2, the member's own fresh upload that no request uses (signing_create's C2 check, **without** its vault-grant branch: never wider), an
  open deal of a funding client; the same insert as the portal's (`sent` event naming the address, reminders every 3 days). The signer's
  link is issued and emailed through `issueSigningLink` and `sendSigningRequest`. A refusal after storing removes the stored PDF.
- **(f) `getApplicationState`** in `applications.ts` (pure rule `applicationState` in `application-pdf.ts`): `none`, `sent` (a request newer
  than the newest signed one, still waiting), `signed`, `changed` (the current answers no longer make the signed document's SHA-256), with
  its request id. Sign again is (e) again.
- **(g) Retention (M11):** `private.vault_documents_retain` and `private.vault_deal_retain` re-created from their newest bodies
  (`20261010020151_lenders.sql`), every guard kept: the original and signed copies of a `funding_application` request
  (`private.vault_application_document`) get identity's date (2 years after the close, or after receipt if later) and never fall
  (`greatest`, as a lender agreement's; a reopen keeps the date); every other contract keeps signing's rule (no date).
- **(h) E-records finding:** F1-2a's only maker of application links, `private.funding_link_make`, asks no `e_records` (confirmed);
  staff links (`document_link_create`) can ask `e_records` but never an `application`. **One path did add it:** a member's direct insert into
  `document_requests` (the insert policy lets any member who reaches the client insert; `private.document_requests_guard` checks status,
  scope and fees, not the kind) could put an `e_records` authorization on a link that carries the application. Stopped by the new trigger
  `private.document_requests_one_record` (any role, insert only, so existing records stay): no `e_records` request on a link with an
  application, and no application added to a link still asking a needed `e_records`.
- **(i) Words:** plain; no AI, tool or vendor names (`claimProblems`, `vendorProblem` on the PDF text in the unit test); no promised result;
  no state rules. The certificate words the new event "Signed in the portal, no email sent" (`src/lib/signing/pdf.ts` EVENT_WORDS).
- **Signed ends the application:** new trigger `private.signing_application_done` on `signing_requests` (after update of status, signed, purpose
  funding_application): the application request of every link of that deal for that contact ends done, whichever path signed (so a staff
  email signed on /s/ also ends the portal's step, and step 2's answers are refused after it, F1-2a).

## Scope

All lane 1, per the brief: the migration; `src/lib/database.types.ts` (gen:types, only this migration's change); `application-pdf.ts`;
`src/lib/signing/steps.ts` and `pdf.ts` (one word line); the two /s/ routes (re-pointed only); `src/app/(public)/d/[token]/sign/route.ts`;
`src/lib/actions/applications.ts`; pgTAP, unit, integration. **One file beyond the list:** `src/lib/funding/application-server.ts`
(server-only, the answers read through scopedDb and composed): the route and both actions need it, `application-pdf.ts` must stay pure,
a "use server" file would expose an exported helper as an action, and a route file may export only its handlers. New file, no other lane
touches it. Two pins updated (lane 1 unit tests): `tests/unit/admin-client-guard.test.ts` (applications.ts reaches the service role, with
its reviewed line) and `tests/unit/funding/email-paths.test.ts` (the reply-to read moved from the /s/ routes to steps.ts; applications.ts
asks whether a sender is connected). No screen, no e2e file, no signing definer, no held consent touched.

## Tests

| Run | Result |
|---|---|
| pgTAP `funding_f1_signing.test.sql` (new) | 66/66 |
| test:db, 34 files (every signing, funding, vault and link file, plus F1-2a's set: access, authorizations, document_links, funding_f1_intake, funding_f1_signing, funding_f1_texts, funding_fx0, funding_hq, funding_money, funding_polish, funding_rules, lender_hub_gate, lenders, link_tokens, rls, schema, signing ×13, submissions, vault, vault_dispose, vault_removals, vault_removals_watch) | 34 files, 2,276 tests, all pass |
| unit, new: `application-pdf.test.ts` 8, `sign-route.test.ts` 7 | 15/15 |
| whole unit suite, under the lock | run 1: 9,741 passed, 1 failed (`email-paths.test.ts`, the pin of who reads a sender: my move); pin updated (`057e0936`); run 2: 410 files, 9,742 passed |
| integration, under the lock (NODE_OPTIONS=--max-old-space-size=4096): document-link, funding-hq-files, funding-intake, funding-money, funding-signing (new, 5), partner-documents, signing, signing-bulk, signing-fields, signing-handoff, signing-signers, signing-staff, signing-write, vault | 14 files, 91 tests, all pass |
| e2e, under the lock (.next cleared): signing, signing-signer, signing-signers, signing-write, signing-handoff, signing-fields, document-link, authorizations | 8 specs, 37 passed in one run (3.7 min). A first try never started: the dev server's `next/font/google` fetch failed (the web server timed out at 120 s); fonts answered 200 a minute later and the rerun passed. No ledger screenshot changed (C420: funding-deal.spec.ts was not in the set) |
| typecheck (.next cleared) | 0 errors |
| lint | 0 errors (2 warnings, both in `.superpowers/.../mock-src`, not mine) |
| gen:types | no diff after the feature commit (the commit holds only this migration's change: `purpose` and the three new functions) |

Lock held 02:58:47Z-03:13:12Z (no game running; CPU 24.6% over the minute before). Not run (EN501: no whole gate before review): db reset (the migration was applied with `supabase migration up` on feat's newest), the
whole test:db, the whole integration suite, build, demo:seed, the whole e2e.

## Failing first

- unit `application-pdf.test.ts`: before the module, the file failed to import (0 of 8 ran).
- pgTAP `funding_f1_signing.test.sql`: before the migration, 0 of 62 ran (the fixture's helper functions name the new definers).
- unit `sign-route.test.ts`: before the route, the file failed to import (0 of 6 ran).
- integration `funding-signing.test.ts`: written after the route and with the actions file; run with `applications.ts` moved aside, the
  file failed to import (0 of 5 ran). Said plainly: this one was not written before all of its code.
- The later guards (`7f914c7b`: pgTAP 62 → 66, unit 6 → 7, integration additions) were added to kill surviving mutants and pass on the
  feature commit; each mutant they kill is below.

## Mutants (all run under the lock, each alone, file put back)

SQL (each the migration's own body with one change, applied in a transaction that then runs `funding_f1_signing.test.sql` and rolls back;
baseline 64 ok, 0 not ok before the last two guards):

| # | Mutant | Result |
|---|---|---|
| S1 | purpose check dropped | killed (test 1) |
| S2 | refusal: not a funding file | killed |
| S3 | refusal: no open file | killed (after the guard) |
| S4 | refusal: link off or expired (own hash only, no check) | killed |
| S5 | refusal: no open application request | killed |
| S6 | refusal: already signed | killed |
| S7 | reuse: the SHA-256 check | killed |
| S8 | the portal's first event becomes `sent` naming the email | killed |
| S9 | no invite email: reminders on for the portal | killed |
| S10 | retention: a close shortens a later date | killed |
| S11 | retention: the document's own recompute shortens | killed |
| S12 | retention: no close + 2 years | killed |
| S13 | e-records trigger dropped | killed |
| S14 | signed ends the application: trigger dropped | killed |
| S15 | staff send: the own fresh upload check | killed (after the guard) |
| S16 | staff send: the aal2 check | **survived, equivalent**: `require_client_access` already refuses aal1 (`private.accessible_client_ids` reads only aal2), so the explicit check, kept to mirror `signing_create`, cannot fail alone |
| S17 | grants: link_application_sign to authenticated | killed |
| S18 | the document begun for this deal | killed (after the guard) |
| S19 | the signer is the link's contact | killed |
| S20 | the document begun for this contact | killed (new guard) |

TS (one textual change, the named file run):

| # | Mutant | Test | Result |
|---|---|---|---|
| T1 | every box must be ticked | unit sign-route | killed |
| T2 | the typed name's bounds | unit sign-route | killed |
| T3 | the e-records box required | unit sign-route | killed |
| T4 | the Origin check | unit sign-route | killed |
| T5 | hash first (store before the first call) | unit sign-route | killed |
| T6 | the 1-day expiry (15 minutes) | integration | killed |
| T7 | the token never in the clear (logged) | integration | killed |
| T8 | no invite email (the request email sent) | integration | killed |
| T9 | the token never sent (the done email carries it) | integration | killed |
| T10 | signing's consent step skipped | integration | killed |
| T11 | the unused document not removed | unit sign-route | killed |
| T12 | a permission not recorded | integration | killed |
| T13 | "replaces" line for the portal signer | integration | killed |
| T14 | a clock in the PDF | unit application-pdf | killed |
| T15 | a full number printed | unit application-pdf | killed |
| T16 | a newer open request read as signed | unit application-pdf | killed |
| T17 | the staff send leaves an unused contract | integration | killed |
| T18 | the certification left out | unit application-pdf | killed |

Totals: SQL 19 of 20 killed, 1 equivalent; TS 18 of 18 killed.

## The migration's definers

| Function | New or re-created |
|---|---|
| `private.funding_application_request` | new (the one insert of an application request) |
| `private.link_application_check` | new (the portal's refusals) |
| `public.link_application_document_begin` | new (service role) |
| `public.link_application_sign` | new (service role) |
| `public.funding_application_send` | new (authenticated; signing_create's checks) |
| `private.signing_application_done` | new (trigger on signing_requests) |
| `private.vault_application_document` | new |
| `private.vault_documents_retain` | re-created from `20261010020151_lenders.sql` (newest), every guard kept |
| `private.vault_deal_retain` | re-created from `20261010020151_lenders.sql` (newest), every guard kept |
| `private.document_requests_one_record` | new (trigger on document_requests, bar h) |

Also: the `signing_events_kind_check` list re-created from `20261015033710_signing_handoff.sql` plus `portal`. Every definer `search_path = ''`;
public ones revoked from public and anon (the service role's two also from authenticated), granted only to the role named; private ones
revoked from every API role (pgTAP checks both).

## Concerns

1. **Last 4 to members without the vault grant.** The PDF prints identity numbers' last 4 (§12, F12); any member who reaches the client can
   open a request's original or signed copy through signing's documents page (`signing_document_key`), while `vault_values.last4` is read
   only by vault-grant holders. A narrowing would need a signing definer change (out of scope) or a spec change. For the controller.
2. **Staff screen's event words:** `src/components/signing-events.tsx` (lane 2) has no words for the new kind `portal`, so the request page
   shows "portal" until lane 2 adds "Signed in the portal, no email sent" (F1-6b or F1-5). The certificate already says it.
3. **"Opened the document before signing: No"** on a portal signer's certificate: the applicant reads the answers on the page, not the PDF.
   True as recorded; if step 5 (lane 2) shows the PDF in signing's frame, the route could note `opened` (dest iframe) the way /s/ does.
4. **Signed after the close:** a staff-emailed application signed after its deal closed keeps signing's rule (no date, kept) until the
   deal's status or close date changes again; the close sets the date only for copies that exist then.
5. **The staff send never reuses:** each press makes a new request; an older unsigned one stays live with its own emailed link (the portal's
   sign reuses the newest of the same answers).
6. **Failures after the request is made** (a permission or the sign step failing, not a refusal) leave the unsigned request, reused on the
   next try, and the signer token's hash (never sent; 1 day). Two presses at once: the second may reuse the first's request and re-issue its
   token, so the first answers "Something went wrong" while the second signs.
7. **C421 note:** a member can still insert an `application` request straight onto a staff link with no `e_records` (the trigger only keeps
   the two apart); whichever task adds staff application links should decide that path.

## Package

`task-f1-2d-package.diff` (`git diff adee04fc..HEAD -- . ":(exclude).superpowers" ":(exclude).claude"`). Backup `origin/feat/lane1-f1-2d`.
