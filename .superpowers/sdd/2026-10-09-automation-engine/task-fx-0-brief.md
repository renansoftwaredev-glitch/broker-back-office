# Task FX-0: funding compliance and bug fixes (LANE: first free; M; review: fresh reviewer, then re-review: money, disclosures)

**Why now (EN633).** Renan put funding first. The inventory (`LEDGER\funding-inventory.md`, §5 and §6) found compliance and data bugs in
shipped funding code. They are fixed before any new funding feature.

**Read first:**
- `funding-inventory.md` (all of it, especially §5);
- `funding-market-research.md` §3 (state rules);
- the funding spec `docs/superpowers/specs/2026-10-09-funding-credit-pack-design.md` (the disclosure gate, fees, consent);
- progress.md EN631-EN633 and carries C395-C399;
- the code and tests the inventory cites at file:line.

**The bar:**
- (a) no offer reaches a client without the disclosure its state requires;
- (b) no fee is charged that the client did not agree to by its amount or rate;
- (c) nothing that works today breaks;
- (d) funding is never offered to consumers or by text.

**Scope (one failing-first test and one mutant per item):**
1. **C395:** merchant cash advance offers in FL, GA, KS, MO and UT must not pass with "no state rule". Fix the product-kind mismatch between the state rules list and the MCA code, so every MCA meets its state's rule. Add tests for each of the five states and one state with no rule.
2. **C396:** a disclosure is attached only to an offer from the same lender. Refuse another lender's disclosure in the action and in the definer.
3. **C397 and C398, Renan's answer "we decide per client what to charge them for all loans":**
   - Remove every automatic fee percent, including the 10% line on personal and consolidation loans.
   - Staff set the fee per client (an amount, or a rate with what it applies to) before the fee consent is sent.
   - The consent names that fee, and the fee invoiced after funding must match it; a mismatch is refused with a code.
   - Fees are billed only after funding (Florida, Georgia and Kansas ban advance fees).
4. **The two no-disclosure reasons accepted on staff's word** ("bank financer", "small provider"): each needs the evidence the inventory names (or a second person's confirmation). The inventory says what exists; take the smallest safe fix and say why.
5. **C399:** Funding HQ past 1,000 files drops the newest. Fix the query (order and paging, or a count with no cap), and test at 1,001 files.
6. **The smaller bugs in inventory §5, each only if small and safe, else left with a reason:**
   - a stip added to an existing link gives staff a link to send;
   - client uploads close their checklist tasks;
   - funding clients do not see the base Sales and Delivery pipelines.

   Deal stages and lender statuses drifting is out of scope unless one line fixes it.

**Extras at dispatch:**
- **Branch.**
  - Lane 1: in `C:\Users\Renan\Desktop\AI CRM Platform Automations`, stay on the local `feat/automation-engine` after `git fetch` and a fast-forward to origin feat. Ports 553xx, app 3100. Backup `origin/feat/lane1-fx-0`.
  - Lane 2: in `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, `git switch -c feat/lane2-fx-0 origin/feat/automation-engine`, then `npm ci`. Ports 563xx, app 3200.
  - Push only your backup branch: fast-forward only; never feat, main or staging; never force.
- **Migration**, only if needed: one, from `npx supabase migration new funding_fx0_fixes`, sorting after feat's newest. Never edit it after commit. Definers use `search_path = ''` and explicit grants.
- **Tests failing first,** with the failing counts recorded. One mutant per item, each killed.
- **Gate (EN501).** No whole gate before review. Hand back with:
  - your own files green;
  - test:db for any changed pgTAP and every funding pgTAP file;
  - the WHOLE unit suite once under the lock;
  - the funding integration files under the lock (NODE_OPTIONS=--max-old-space-size=4096);
  - the funding e2e specs under the lock;
  - typecheck and lint clean;
  - gen:types showing only your migration's change.
- **Lock (EN493).** `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`: take it atomically (noclobber) with a holder line.
  - Never overwrite or remove another's lock.
  - Wait for it with an until-loop in a background bash, and do not hand back while waiting.
  - Outside the lock, run single test files only.
  - An open failure goes to the controller before any push (EN525).
- **Never:**
  - `git add -A`;
  - stage `.superpowers/`, supabase/config.toml, tests/unit/scripts/demo-safety.test.ts, a line-endings-only `database.types.ts`,
    `client-audits/`, `reports/`, `research_notes/`, `.impeccable/`, `docs/design/slogan-options.png`, `docs/screenshots/` or
    `scripts/walkthrough/`;
  - read .env.local, .demo/login.md or client-audits/;
  - kill processes you did not start;
  - a bare git stash;
  - send messages to other sessions.
- **Commits.** Write each message in a no-BOM file and commit with `git commit -F`, ending with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Read the relevant Next.js guide in node_modules/next/dist/docs/ before
  writing Next.js code.
- **Report.** Write `LEDGER\task-fx-0-report.md`; if the write is refused, put the whole report in the hand-back. It covers:
  - commits;
  - each item (fixed or left, and why);
  - tests with exact counts;
  - failing-first evidence;
  - mutants;
  - the migration;
  - concerns.

  Package: `git diff <base>..HEAD --output=LEDGER\task-fx-0-package.diff -- . ":(exclude).superpowers" ":(exclude).claude"`.
