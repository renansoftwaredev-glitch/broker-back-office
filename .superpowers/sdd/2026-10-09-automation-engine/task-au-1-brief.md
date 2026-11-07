# Task AU-1: Data and three states (LANE 1; M; review: fresh reviewer, then re-review; spec `audit-upgrade-spec.md` revision 4)

**Why now (EN624).** Renan approved the audit upgrade spec and plan on 2026-11-06 and said "Yes, start". AU-1 comes first: lane 2's screens
(AU-4 on) start only once it merges. Nothing else is in flight: lane 2 is idle, and no branch edits `business_audit_check_save`,
`business_audit_claim` or `business_audit_start_impl` (controller check at feat 8a7536ee).

**Read first:**
- the plan `LEDGER\audit-upgrade-plan.md`: the header, Global Constraints, Review Focus 2, and "Task AU-1" (its steps are your checklist);
- in the spec:
  - §8 (three states: 8.1 data and old audits, 8.2 the confirm path and the twins, 8.4 the facts check, for context only; AU-5 builds it);
  - §9.1–§9.3 (items, for `AuditItemInput`);
  - §5.6 (twins and `met_by`);
  - §13 (data, functions, codes, TypeScript by lane);
  - §14, §15 and §16 (the AU-1 tests);
  - §18 (the task row, the lane file table and the two exceptions);
- the merged code: `src/lib/business-audit/checks.ts`, `load.ts`, `industries.ts`, `people.ts`, `answer-rules.ts`,
  `src/lib/actions/business-audits.ts`, `src/lib/actions/common.ts` (CODE_MESSAGES), the `business_audit_*` migrations (the definers
  `business_audit_check_save`, `business_audit_claim`, `business_audit_start_impl`, `business_audit_review`, the evidence trigger, the
  contracts v1 and v2), and their pgTAP and unit tests.

**The bar:**
- (a) every `reader = 1` audit, old or new, reads and freezes exactly as today;
- (b) no definer gains access a member does not have;
- (c) a person's answer is never overwritten or deleted by an automatic save;
- (d) `ok` and `unsure` rows always carry evidence (BA014).

**Scope:** exactly the plan's Task AU-1 and spec §18's AU-1 row:
- the migration `business_audit_three_states`, which sorts after feat's newest, `20261105150100`;
- the TS listed for AU-1 in §13;
- BA014;
- generated types;
- pgTAP in `supabase/tests/business_audit_three_states.test.sql`;
- unit tests;
- the fixture `tests/fixtures/business-audit/booking-twins.json`;
- the named one-time edits to lane 2 files (§18 "The two stated exceptions", first bullet).

No screens, no reading rules (AU-2), no speed changes (AU-3).

**Extras at dispatch:**
- **Branch.** In the lane 1 worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, stay on the local branch
  `feat/automation-engine`, which holds the controller's ledger commits.
  - `git fetch origin`, confirm the branch contains origin feat 8a7536ee, then `npm ci`.
  - Lane 1 uses ports 553xx and app 3100. Lane 2 is idle.
  - The ledger (`.superpowers/`) is the controller's: never stage, edit or restore it, except your report file.
  - Push only the backup `origin/feat/lane1-au-1`: fast-forward only; never feat, main or staging; never force.
- **Tests failing first.** Record the failing counts before the code.
  - Mutants, each killed: the claim gate, the origin-only delete, the `reader = 2` gates, the twin move by basis, clearing `met_by` on a
    direct answer.
- **Gate (EN501).** No whole gate before review. Hand back with:
  - your own files green;
  - test:db for the new pgTAP file, plus every existing `business_audit*` pgTAP file;
  - the WHOLE unit suite once under the lock;
  - the audit integration files (`tests/integration/audit-*.test.ts`) under the lock, with NODE_OPTIONS=--max-old-space-size=4096;
  - typecheck and lint clean;
  - gen:types showing only this migration's change.
- **Lock (EN493).** `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`: take it atomically (noclobber) with a holder line.
  - Never overwrite or remove another's lock.
  - Wait for it with an until-loop in a background bash, and do not hand back while waiting.
  - Outside the lock, run single test files only.
  - An open failure goes to the controller before any push (EN525).
- **Never:**
  - `git add -A`;
  - stage `.superpowers/` (except your report), supabase/config.toml, a line-endings-only `database.types.ts`, `client-audits/`,
    `reports/`, `research_notes/`, `.impeccable/`, `docs/design/slogan-options.png`, `docs/screenshots/` or `scripts/walkthrough/`;
  - read .env.local, .demo/login.md or client-audits/;
  - kill processes you did not start;
  - a bare git stash;
  - send messages to other sessions.
- **Commits.** Write each message in a no-BOM file and commit with `git commit -F`, ending with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Read the relevant Next.js guide in node_modules/next/dist/docs/ before
  writing server action code (AGENTS.md).
- **Report.** Write `LEDGER\task-au-1-report.md`; if the harness refuses the write, put the whole report in the hand-back. It covers:
  - commits;
  - what was built against each §13 row;
  - tests with exact counts;
  - failing-first evidence;
  - mutants;
  - the migration's name and what it changes;
  - the one-time lane 2 edits;
  - concerns.

  Package: `git diff 8a7536ee..HEAD --output=LEDGER\task-au-1-package.diff -- . ":(exclude).superpowers" ":(exclude).claude"`.
