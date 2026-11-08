# Task F1-2d: application signing (LANE 1; M; review: fresh reviewer; re-review: yes)

**Why now (EN638, EN668).** Merge F1-2a is done (origin feat 5195d027): the emailed link now carries an `application` request
(step 2 adds it), and step 2's answers are refused once the application is signed. F1-2d makes the signing itself: the server
composes the application PDF, the applicant signs inside the link's page (no email, no second link), and staff can send it to sign
by email. Screens are not in this task: portal step 5 is F1-5 or F1-4 (lane 2), and the deal page's **Send the application to sign**
button is F1-6b (C412). F1-2d gives them the route, the action and the read they call.

**Controller check (spec §23, before F1-2d): pass.** No task in flight edits signing's consent or sign routes: F1-7 (lane 2, in
review next) touches no `src/lib/signing/**` or `src/app/(public)/s/**` file, and lane 2's next tasks (F1-5, F1-4) draw screens only.

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.5:
  - §12 whole (the document, signing reuses Documents' records, how the applicant signs, the staff path, what signing does not do,
    retention);
  - §14.4 (the link's first requests: `application` is the signature step, and its e-records box is signing's own consent);
  - §18.2's F1-2d part, §18's migration rules, §21 for the link definers' shape;
  - §23's F1-2d row and the lane file table; decisions D15, the I12 and M13 rows, M8 of re-check 1, R2 of revision 1.3;
- `LEDGER\progress.md`, rulings EN661, EN662 (I-1 option B: every applicant continues from the emailed link, so the signer is
  always the link's contact) and EN665 (held consents: nothing here writes or clears them);
- signing today, read before moving anything: `supabase/migrations/20261013144804_signing.sql` (the request, the events, the
  `sent` detail at :267), `20261015033712_signing_handoff_fixes.sql:382-383` (`signing_issue_token`: 1 to 60 days),
  `src/lib/signing/link.ts` (`issueSigningHash`, `caller`, `signingRoute`), `disclosure.ts` (`DISCLOSURE_VERSION`), `pdf.ts`,
  `mail.ts`, `store.ts`, and both routes `src/app/(public)/s/[token]/consent/route.ts` and `sign/route.ts`;
- the link side: `src/app/(public)/d/[token]/answers/route.ts` and `authorizations/route.ts` (Origin check, body cap, how the
  permissions are recorded today), `src/lib/vault/link.ts`, `src/lib/actions/links.ts`, F1-2a's newest bodies of the link definers
  (`20261107211425_funding_f1_intake_fix_3.sql` and the two before it);
- the identity-document retention rule in `20261009144235_vault.sql` (`private.vault_retain_until`) and the pattern in
  `20261010020151_lenders.sql:369` (`greatest(...)`, never shorten a date);
- skills: `supabase`, `supabase-postgres-best-practices`, `security-review`, `test-driven-development`; the Next.js guide in
  node_modules/next/dist/docs/ before writing a route handler or server action.

**The bar:**
- (a) **Migration `funding_f1_signing`** (one, from `npx supabase migration new`, sorting after feat's newest): `signing_requests.purpose
  text check (purpose is null or purpose = 'funding_application')`; `public.link_application_sign(p_link_id bigint, p_document_id
  bigint, p_sha256 bytea, p_page_count int)`, service role only, `search_path = ''`. It refuses unless the link is live, on a funding
  deal, and has an open `application` request; the signer is always the link's contact. It makes the signing request on the deal
  (contact as signer, `purpose = 'funding_application'` set in the insert, never by a later update: M13) with **no invite email
  queued**, and the request's first event reads "Signed in the portal, no email sent" instead of the `sent` detail naming an email.
  If the deal has an unsigned `funding_application` request whose document has the same sha256, it reuses that one: the new signer
  hash replaces any signer link staff emailed for it, and that emailed link stops working (M8). Leave no orphan vault document in the
  reuse case (hash first, store only if nothing is reused, or remove the duplicate; say which).
- (b) **No change to signing's own definers.** Signing's consent and sign steps move once, in TypeScript only, into `src/lib/signing/`
  (one function each); `/s/[token]/consent` and `/s/[token]/sign` call them with no change in behaviour (every signing test stays
  green unchanged).
- (c) **`src/lib/funding/application-pdf.ts`**, pure, on `src/lib/signing/pdf.ts`: "Business funding application" as a Letter PDF
  from the deal's current answers, with exactly §12's parts: business facts; owners and shares; what you need; the stated figures
  with "as you told us"; identity numbers as "on file, ending 1234" (never the full number; F12's rule); the certification ("The
  facts above are true and complete to the best of my knowledge…", the spec's full sentence); one signature box for the applicant.
  It names the broker business only (I6), never a tool, vendor or AI. **The same answers make the same bytes** (no clock or random
  value in the file), so (a)'s reuse works.
- (d) **`POST /d/[token]/sign`** (`src/app/(public)/d/[token]/sign/route.ts`): Origin check and body cap as the other `/d/` routes;
  checks the link and every box: data sharing (the class grant), the soft credit check, Trifecta's fee terms only when staff set a fee
  (FX-0's text), and the one e-records box = signing's disclosure at `DISCLOSURE_VERSION`; the typed full name. It records the
  permissions through the same path `authorizations/route.ts` uses today; composes the PDF from the current answers; calls (a);
  mints a signer token server-side with `issueSigningHash` (a fresh token it never sends, logs or stores in the clear; expires in
  **1 day**, the shortest `signing_issue_token` accepts: R2); then runs (b)'s consent step and sign step with that token's hash, the
  typed name, IP and browser (`caller`). The applicant never leaves the link's page; signing's done email sends the signed copy; the
  link's `application` request ends done. Any refusal answers in plain words and changes nothing (no half-made request, no token).
- (e) **Staff action `sendApplicationToSign`** in `src/lib/actions/applications.ts`: the member needs what signing's own staff send
  needs (read it; never widen it) plus access to the deal; it composes the PDF the same way, makes the same kind of request with
  `purpose` in the insert, and emails the signing link through signing's own email (the staff press is the approval). If this needs a
  staff path in the database, it is new in your migration (signing's definers stay as they are); say which you chose and why.
- (f) **One read for the deal page** in `applications.ts`: the application's state for a deal, one of: none, sent and unsigned,
  signed, **changed since signed** (the current answers no longer make the signed document's sha256). Sign again is (e) again.
- (g) **Retention (M11):** when a funding deal closes, the original and signed copies of its `funding_application` requests get
  `retain_until` = close + 2 years, never shortening a later date; other contracts keep signing's rule.
- (h) **E-records:** a link that carries an `application` request asks no separate `e_records` authorization (signing's consent is the
  record; existing records stay). F1-2a's links already ask none: confirm no path adds an `e_records` request to such a link, and
  if one does, stop it there. Report what you found.
- (i) Words follow §20: plain, no AI, tool or vendor names, no promised results ("This is an application, not an approval. Each
  lender decides on its own and states its own terms."), no state rules or warnings (funding-no-state-rules).

**Scope (lane 1 only, per §23's file table):** the migration; `src/lib/database.types.ts` (only your migration's change);
`src/lib/funding/application-pdf.ts`; `src/lib/signing/**` (the moved steps); `src/app/(public)/s/[token]/consent/route.ts` and
`sign/route.ts` (re-pointed only); `src/app/(public)/d/[token]/sign/route.ts`; `src/lib/actions/applications.ts`; pgTAP; unit;
integration.

**Out of scope:** every screen and every e2e file (lane 2: portal step 5, the deal page's button and "changed since signed" line);
package_check's per-lender application authorization (unchanged, §12 "What signing does not do"); any change to signing's own
definers; the held consents (EN665); staff links that add an `application` request (none exist yet; C421).

**Tests:**
- pgTAP: the purpose check; `link_application_sign` granted to service role only; makes, then reuses on the same sha256; no message
  queued; the first event's words; reuse replaces the signer hash and the old emailed link stops; refusals (not funding, link off
  or expired, no open `application` request, already signed); the real `signing_issue_token` with the 1-day expiry (R2); the
  retention rule on close (and that it never shortens a date).
- unit: `application-pdf.ts` (each part, "ending 1234" and never a full number, the certification, no tool or vendor names, same
  answers same bytes); the sign route's input checks; (f)'s state for each case.
- integration: link to signed end to end (request signed, consent event with `DISCLOSURE_VERSION`, signed copy, done email queued,
  no invite email, the `application` request done, answers refused after); a refused sign leaves nothing behind; the staff action
  emails the signing link; `/s/[token]/consent` and `/sign` behave as before.
- One mutant per rule (the purpose check, each refusal, the reuse sha check, no invite email, the 1-day expiry, the token never
  stored in the clear, the e-records box required, retention never shortens), each killed. Failing first, with counts recorded.

**Extras at dispatch:**
- **Branch.** Lane 1: in `C:\Users\Renan\Desktop\AI CRM Platform Automations`, stay on the local `feat/automation-engine` (head
  a8232cca: origin feat 5195d027 plus the controller's ledger commit) after `git fetch`. Ports 553xx, app 3100. Backup
  `origin/feat/lane1-f1-2d`. Push only your backup branch: fast-forward only; never feat, main or staging; never force.
- **Migration:** one, sorting after feat's newest. Never edit it after commit. Definers use `search_path = ''`, explicit grants
  (revoke from `public, anon`, grant only where this brief says), each re-created definer from its newest body with every guard kept.
- **Gate (EN501).** No whole gate before review. Hand back with: your own files green; test:db for every changed pgTAP file and every
  signing, funding, vault and link pgTAP file; the WHOLE unit suite once under the lock; the signing, funding, vault and link
  integration files under the lock (NODE_OPTIONS=--max-old-space-size=4096); the e2e specs signing.spec.ts, signing-signer.spec.ts,
  signing-signers.spec.ts, signing-write.spec.ts, signing-handoff.spec.ts, signing-fields.spec.ts, document-link.spec.ts and
  authorizations.spec.ts under the lock; typecheck and lint clean (clear `.next` before typecheck and before the e2e); gen:types
  showing only your migration's change. **If a lane 2 e2e fails because signing or a link changed, stop and tell the controller** (no
  lane 1 edit to an e2e file).
- **C420.** A whole e2e on lane 1 rewrites 10 tracked ledger screenshots (`funding-deal.spec.ts` writes into
  `.superpowers/.../design/built/f1-6a/`): after any e2e, restore them with `git checkout --` on those paths; never commit them.
- **Quiet machine.** Run test:db, the unit suite, integration and e2e only with no game running and CPU under about 50% for a minute.
- **Lock (EN493).** `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`: take it atomically (noclobber) with a holder line.
  Never overwrite or remove another's lock. Wait with an until-loop in a background bash; do not hand back while waiting. Outside
  the lock, single test files only. An open failure goes to the controller before any push (EN525).
- **Never:** `git add -A`; stage `.superpowers/`, supabase/config.toml, tests/unit/scripts/demo-safety.test.ts, a line-endings-only
  `database.types.ts`, `client-audits/`, `reports/`, `research_notes/`, `.impeccable/`, `docs/design/slogan-options.png`,
  `docs/screenshots/` or `scripts/walkthrough/`; read .env.local, .demo/login.md or client-audits/; kill processes you did not
  start; a bare git stash; send messages to other sessions; run the paid statement eval.
- **Commits.** Write each message in a no-BOM file and commit with `git commit -F`, ending with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Report.** Write `LEDGER\task-f1-2d-report.md` (if refused, put it in the hand-back): commits; each bar and scope item and where it
  lives; tests with exact counts; failing-first evidence; mutants; the migration (each definer: new or re-created from which body);
  (e)'s and (a)'s choices; (h)'s finding; concerns. Package:
  `git diff <base>..HEAD --output=LEDGER\task-f1-2d-package.diff -- . ":(exclude).superpowers" ":(exclude).claude"`.

`LEDGER` = `C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine`.
