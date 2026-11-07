# Task C392: the receptionist's C384 leftovers K2, S5, K9 (LANE 2; S; review: fresh reviewer; spec `rx-receptionist-spec.md` revision 2.2)

**Why now (EN625).** Lane 2 is free while lane 1 builds AU-1. Lane 2's audit screens start only after AU-1 merges. These leftovers touch
only the receptionist; touch no `business-audit` file. K2 is a bar (c) hole: an SSN said with the letter O or "oh" is read back. No
receptionist call can be taken before RXa-0b (Renan's setup), so this is hardening, not a hotfix.

**Read first:**
- `LEDGER\task-c384-review.md`: re-check 1 (K2 to K6) and re-check 2 (S5, K7 to K9);
- `task-c384-report.md`, fix rounds 1 to 3: what SSN_SAID, spokenDigits, saidDigits, readNumbers and the CHANGE and "than" guards now
  do;
- progress.md rulings EN613 to EN617;
- the code: `src/lib/receptionist/brain.ts` (`saidYes`, `addressTurn`, the read-back), `checks.ts` (`sensitiveSaid`, `findSensitive`,
  `SSN_SAID`, `maskTurn`), `numbers.ts` (`WORD_DIGITS`, `spokenDigits`, `saidDigits`, `readNumbers`), and their unit tests.

**The bar (EN568, unchanged):**
- (a) no path books or saves an address the caller did not confirm;
- (b) no caller mid-booking is cut to a message by a misread;
- (c) no card or SSN shape is read back or stored.

Every fix keeps all three. When a fix would break one, leave that item and say why.

**Scope (one failing-first unit case and one mutant per item):**
1. **K2 (bar c): "oh" or the letter O as a zero inside a sensitive run.** These are refused like any SSN and stored masked:
   - "my social is O 7 8 0 5 1 1 2 0";
   - "my social is oh 78051120";
   - "my social is 7 8 0 oh 5 1 1 2 0".

   "Oh" or "O" counts as a zero only inside or right before a run of digits or digit words. "Oh, 12 Main Street" and "oh okay" stay as
   they are, and "O'Hare Drive 12" stays an address. A plain phone number said with "oh" ("three one two five five five oh one oh oh")
   is no SSN.
2. **S5: genuine yeses.** "weekend" and "lunch" count as a change only after a lead-in, as the time words do now ("can we do this
   weekend", "after lunch instead"), never after "have a ...". These book the time read back:
   - "Yes, have a nice weekend";
   - "Yes, thanks, have a good weekend";
   - "Yes, I'll be home after lunch" (to a 2 PM read-back);
   - "Yes, see ya later";
   - "Yes, I'll be there, I'm at work until noon".

   "Yes, but can we do this weekend instead?" still goes to the model.
3. **K9:** "Yes, that's later than I hoped but fine" books on HOME, with the held address kept. The "but" rule (EN571 BL2) still sends
   "Yes, but it's 14 Elm" to the address question.

Leave K3 to K8 and C391 as carries.

**Extras at dispatch:**
- **Branch.** In `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`: `git fetch origin`, then
  `git switch -c feat/lane2-c392 origin/feat/automation-engine` (8a7536ee or later), then `npm ci`. Lane 2 uses ports 563xx and app 3200.
  Push only `origin/feat/lane2-c392`: fast-forward only; never feat, main or staging; never force.
- **Lane 1 is on AU-1** (the audit data migration). Touch no `src/lib/business-audit/`, `business_audit_*` or audit test file. Lane 1
  holds the lock for its own runs: wait your turn.
- **Gate (EN501).** No whole gate before review. Hand back with:
  - your own files green;
  - the WHOLE unit suite once under the lock;
  - the receptionist integration files under the lock;
  - typecheck and lint clean;
  - mutants run, one per item, each killed.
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
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Report.** Write `LEDGER\task-c392-report.md`; if the harness refuses the write, put the whole report in the hand-back. It covers:
  - commits;
  - each item (fixed or left, and why);
  - tests with exact counts;
  - failing-first evidence;
  - mutants;
  - concerns.

  Package: `git diff <base>..HEAD --output=LEDGER\task-c392-package.diff -- . ":(exclude).superpowers" ":(exclude).claude"`.
