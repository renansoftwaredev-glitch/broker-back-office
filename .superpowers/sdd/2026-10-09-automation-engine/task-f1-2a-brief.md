# Task F1-2a: intake and portal data (LANE 1; L; review: fresh reviewer, then re-review: public definers, identity numbers, tokens)

**Why now (EN638).** F1-1 is merged (origin feat 33368150). F1-2a builds the data and the public routes under the online application
and the client portal. Lane 2's portal (F1-5) and application (F1-4) screens are drawn on it, and F1-2d (signing) follows it.

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.5:
  - §11 whole (the online application: where it lives, fields, live guideline warnings, what step 1 does, abuse guards);
  - §13 whole (the portal: link tokens, resend and dead links §13.1; what it shows §13.2; status words §13.3; secure details §13.4; client vs staff §13.5; Close my file §13.6);
  - §14.1 (the items catalogue), §15.5 (the two system emails, the named exception to FN003);
  - §18.2's F1-2a part (every table, column, definer and job), §18.4 (codes), §18.5 (retention);
  - §19 (G3, G4, G5 especially), §20, §21 (the F1-2a tests, including the C1 case and mutant), §22;
  - §23's F1-2a row, the lane file table, and the controller checks under it;
  - the revision notes at the top (I2, I13, I16, R3, R4, C1) where they touch F1-2a;
- memories: funding-offer-policy (businesses only; never by text), funding-no-state-rules;
- today's code: `supabase/migrations` (the six link definers and `document_link_by_token`'s callers; the newest body of each), `src/lib/vault/link.ts`, `src/lib/connectors/client-messages.ts` (after F1-1: the footer runs through `sendOneOff`; the plain-name and `{when}` text rules), `src/proxy.ts`, `next.config.ts`, the vault's sealing (`vault_values`), `src/lib/rate-limit.ts`, the booking form's honeypot;
- the Next.js guide in node_modules/next/dist/docs/ for route handlers, proxy and `next.config.ts` headers before writing them.

**The bar:**
- (a) **C1:** a submit with the email of an existing contact (with or without an open deal) issues no token to the caller, changes nothing on the existing contact, and only sends that contact the continue email; identity numbers are never overwritten (a review row and a staff task instead);
- (b) every public route finds its link only through `private.document_link_by_token`; an expired, turned-off or unknown token gets the same dead-link answer;
- (c) identity numbers appear only on the portal's secure step, sealed server-side, never logged, shown back masked (G4);
- (d) the public application has its honeypot, the SQL rate limits per IP and per client, no identity numbers, and the same answer whether or not an email has a file (G3);
- (e) the two system emails (`application_continue`, `link_new`) go by email only, with the footer, through `sendOneOff`; every token insert pushes the link's expiry (R3);
- (f) the sweep touches only online-application deals made after this migration, in business funding stages before Submitted (I13); staff-entered and personal funding deals are never swept;
- (g) nothing that works today breaks (today's links, uploads, authorizations, offers and disclosures keep working on the new token table).

**Scope:** exactly §23's F1-2a row (lane 1 side of the file table): migration `funding_f1_intake` (§18.2's F1-2a part, all of it), `items.ts` with its fixture, `intake.ts`, `intake-server.ts`, `POST /apply/[client]/send`, `src/proxy.ts` and its test, `next.config.ts` (`/apply/:path*` headers, I11), `src/lib/vault/link.ts` (`resolveDocumentLink` on both token places, portal reads, answers, details, close, preferences, new link), the `/d/[token]/…` route handlers `answers`, `details`, `close`, `preferences`, `new-link`, the two system emails' templates, queue path and send path in `client-messages.ts`, codes, pgTAP (with the C1 case and mutant), unit, integration (the system email end to end).

**Out of scope:** every screen (lane 2: F1-5 portal, F1-4 application), signing (F1-2d), HQ reads (F1-2c), stips and approved messages beyond the two system emails (F1-2b).

**Carries for this task:** C410 if you re-create `message_begin` (refuse a template key with a system mark or a receptionist session); otherwise leave it.

**Controller check done at dispatch (§23):** no task in flight edits the six link definers, `next.config.ts` or `src/lib/connectors/client-messages.ts`. Lane 2's F1-6a (in its fix round) touches only `src/components/funding/**`, the deal page, `src/lib/funding/{phases,headline,submissions}.ts`, `contact-sections.tsx` and e2e files.

**Extras at dispatch:**
- **Branch.** Lane 1: in `C:\Users\Renan\Desktop\AI CRM Platform Automations`, stay on the local `feat/automation-engine` after `git fetch` and a fast-forward to origin feat (33368150). Ports 553xx, app 3100. Backup `origin/feat/lane1-f1-2a`. Push only your backup branch: fast-forward only; never feat, main or staging; never force.
- **Migration:** one, sorting after feat's newest. Never edit it after commit. Definers use `search_path = ''`, explicit grants, service role only where §18.2 says so; each re-created definer from its newest body with every guard kept.
- **Tests failing first,** with the failing counts recorded. One mutant per rule (C1 each part, the one token check, each rate limit, the honeypot, the sealed value never logged, the expiry push, the sweep's limits, the system emails' channel and footer), each killed.
- **Gate (EN501).** No whole gate before review. Hand back with: your own files green; test:db for every changed and every funding, vault and link pgTAP file; the WHOLE unit suite once under the lock; the funding, vault, link and client-messages integration files under the lock (NODE_OPTIONS=--max-old-space-size=4096); the e2e specs that use links (document-link, authorizations, funding-money, submissions, client-messages, funding-deal) under the lock; typecheck and lint clean (clear `.next` before typecheck); gen:types showing only your migration's change. **If a lane 2 e2e fails because a link's behaviour changed, stop and tell the controller** (no lane 1 edit to an e2e file).
- **Lock (EN493).** `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`: take it atomically (noclobber) with a holder line. Never overwrite or remove another's lock. Wait with an until-loop in a background bash; do not hand back while waiting. Outside the lock, single test files only. An open failure goes to the controller before any push (EN525).
- **Never:** `git add -A`; stage `.superpowers/`, supabase/config.toml, tests/unit/scripts/demo-safety.test.ts, a line-endings-only `database.types.ts`, `client-audits/`, `reports/`, `research_notes/`, `.impeccable/`, `docs/design/slogan-options.png`, `docs/screenshots/` or `scripts/walkthrough/`; read .env.local, .demo/login.md or client-audits/; kill processes you did not start; a bare git stash; send messages to other sessions.
- **Commits.** Write each message in a no-BOM file and commit with `git commit -F`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Report.** Write `LEDGER\task-f1-2a-report.md` (if refused, put it in the hand-back): commits; each scope item; tests with exact counts; failing-first evidence; mutants; the migration (each definer: new or re-created from which body); concerns. Package: `git diff <base>..HEAD --output=LEDGER\task-f1-2a-package.diff -- . ":(exclude).superpowers" ":(exclude).claude"`.
