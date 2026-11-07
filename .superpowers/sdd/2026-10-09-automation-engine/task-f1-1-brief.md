# Task F1-1: funding texts, footers and consents (LANE 1; S; review: fresh reviewer, then re-review: the send gate, footers on every funding email)

**Why now (EN638).** FX-0 is merged (origin feat 95de0931). F1-1 goes first in lane 1 because the footer and the text rule bind
every funding message built after it.

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.5:
  - §7 (consent ledger), §9 (footers), §10 (businesses; texts for status only);
  - §18.1 (`funding_f1_texts`), §18.4 (codes FN001 and FN002);
  - §19, §20, §21;
  - §23's F1-1 row, the lane file table and the controller checks under it;
- memories: funding-offer-policy (never offered by text), funding-no-state-rules (no state work);
- the newest bodies: `private.send_gate` (`supabase/migrations/20261105045807_receptionist_texts.sql`) and `public.message_begin` (same
  file); confirm no later migration re-creates either;
- `src/lib/consents.ts`, `src/lib/actions/dnd.ts`, `src/lib/connectors/client-messages.ts`, `src/lib/automation/step.ts` (the email
  branch), `src/lib/signing/mail.ts`, `src/lib/automation/one-off.ts`, the broker profile (`MIG/20261010020151_lenders.sql:231`, `:234`).

**The bar:**
- (a) no funding text goes out unless it is a `status_update` or `appointment_reminder` from its fixed template, with text consent; every other funding text falls back to email (FN002);
- (b) the template key cannot be set by any caller except `client-messages.ts` from the queued row's template;
- (c) every funding email carries the footer when the broker profile has an address; without one, transactional mail still goes (warning, one owner alert a day [A], a "needs you" fact), and marketing mail is refused with FN001;
- (d) credit repair's gate 2a and every non-funding client are exactly as today;
- (e) nothing that works today breaks (the funding e2e specs that send email keep passing).

**Scope (§23's F1-1 row, lane 1 side of the file table):**
1. Migration `funding_f1_texts` (`npx supabase migration new funding_f1_texts`), per §18.1:
   - `private.send_gate` drop and re-create with a new last argument `p_template text default null`, from its newest body;
   - in gate 2a, the funding rule: `sms` for a funding-pack client passes only with `p_template` in (`status_update`, `appointment_reminder`), else `FUNDING_TEXT_NOT_ALLOWED` with the email fallback;
   - gates 3 and 4 unchanged;
   - only `public.message_begin` is re-created, to pass `p_send ->> 'template'`; every other 10-argument caller is left alone and still resolves;
   - `search_path = ''`, grants restated, every guard of the newest bodies kept.
2. `content.ts` (§10: no word list; a unit test holds the two templates' words free of links, amounts and offer words).
3. `src/lib/funding/footer.ts`: `fundingFooter(facts)` returns the footer line or null (§9).
   - Wire it into the three email builders: engine emails (`step.ts` email branch), client messages (`client-messages.ts`), signing emails (`signing/mail.ts`).
   - The rule is warn, and refuse only marketing.
4. `src/lib/data/funding-consents.ts`: one loader that merges `consents` and `authorizations` with `consentsInForce` (§7.1). Only the data; the card is F1-7's.
5. The four staff opt-out actions in `src/lib/actions/consents.ts`, on the existing `recordConsent` and `setDnd` (§7.2): "Stop emails about other funding", "Stop texts", "Stop calls", "Stop sharing with lenders".
6. Codes FN001 and FN002 in `CODE_MESSAGES` (FN numbers are free; FX-0 used CR codes).
7. Tests: pgTAP for the gate (a funding client: each allowed template passes with consent, each other class or missing key falls back; credit repair unchanged; a non-funding client unchanged; the 10-argument callers still work), unit (the footer, the template-key pin: no engine step, one-off or booking path sets `template`, the template words), integration (a funding status text end to end; an email with and without the address).

**Out of scope:** the consent card, the broker profile preview and the partner footers (F1-7, lane 2); the portal preferences route (F1-2a); any state rule (EN640).

**Controller check done at dispatch (§23):** no task in flight edits `send_gate` or `message_begin`. F1-3a (lane 2, in flight) touches only `src/lib/ai/statement.ts`, `step.ts` exports, `src/lib/funding/statements.ts`, `statement-scan.ts` and their tests and fixtures. **If F1-1's gate run finds a lane 2 e2e asserting a funding text, stop and tell the controller** (no lane 1 edit to an e2e file).

**Extras at dispatch:**
- **Branch.** Lane 1: in `C:\Users\Renan\Desktop\AI CRM Platform Automations`, stay on the local `feat/automation-engine` after `git fetch` and a fast-forward to origin feat (95de0931). Ports 553xx, app 3100. Backup `origin/feat/lane1-f1-1`. Push only your backup branch: fast-forward only; never feat, main or staging; never force.
- **Migration:** sorts after feat's newest (20261107053451). Never edit it after commit.
- **Tests failing first,** with the failing counts recorded. One mutant per rule (the funding sms rule, each allowed key, the key pin, the footer present, warn vs refuse), each killed.
- **Gate (EN501).** No whole gate before review. Hand back with:
  - your own files green;
  - test:db for the changed pgTAP and every send-gate, messaging and funding pgTAP file;
  - the WHOLE unit suite once under the lock;
  - the messaging, client-messages and funding integration files under the lock (NODE_OPTIONS=--max-old-space-size=4096);
  - the funding e2e specs that send email (document-link, submissions, funding-hq, funding-money, authorizations, client-messages) under the lock;
  - typecheck and lint clean;
  - gen:types showing only your migration's change.
- **Lock (EN493).** `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`: take it atomically (noclobber) with a holder line. Never overwrite or remove another's lock. Wait with an until-loop in a background bash; do not hand back while waiting. Outside the lock, single test files only. An open failure goes to the controller before any push (EN525).
- **Never:** `git add -A`; stage `.superpowers/`, supabase/config.toml, tests/unit/scripts/demo-safety.test.ts, a line-endings-only `database.types.ts`, `client-audits/`, `reports/`, `research_notes/`, `.impeccable/`, `docs/design/slogan-options.png`, `docs/screenshots/` or `scripts/walkthrough/`; read .env.local, .demo/login.md or client-audits/; kill processes you did not start; a bare git stash; send messages to other sessions.
- **Commits.** Write each message in a no-BOM file and commit with `git commit -F`, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Read the relevant Next.js guide in node_modules/next/dist/docs/ before writing Next.js code.
- **Report.** Write `LEDGER\task-f1-1-report.md` (if refused, put it in the hand-back): commits; each scope item; tests with exact counts; failing-first evidence; mutants; the migration; concerns. Package: `git diff <base>..HEAD --output=LEDGER\task-f1-1-package.diff -- . ":(exclude).superpowers" ":(exclude).claude"`.
