# Task F1-3a: the bank-statement reader core (LANE 2; M; review: fresh reviewer, then re-review: the AI data path, prompt-injection guards)

**Why now (EN638).** Renan put funding first and chose "Our own AI reader" for bank statements, with a person confirming
each number. F1-3a builds the reader's core with no database, so it is ready when lane 1's F1-3b (data and worker) starts.

**Read first:**
- the funding spec `LEDGER\funding-f1-spec.md` revision 1.5:
  - §16 whole (the flow, what the model reads, what is kept and what code computes, the model, call and guards, page labels, "Check this" flags, the data path, cost and caps, the accuracy check, the vendor slot);
  - §19 (security and privacy), §20 (words), §21 (tests), §22 (costs);
  - §23's F1-3a row and the lane file table;
  - §24 and §28 where they touch the reader;
- `src/lib/ai/step.ts` (the `runAiStep` guards and the AI spend limit) and `src/lib/ai/prices.ts`;
- `scripts/eval-outreach-check.ts` (how an eval script is shaped here);
- the claude-api skill before writing the call (model id, structured output, effort, PDF input, token counting);
- the cost-aware rules in the global CLAUDE.md.

**The bar:**
- (a) every number the reader proposes carries its source page, and code (not the model) does the arithmetic;
- (b) text inside a statement never changes what the reader does (prompt-injection guards, with fixtures that prove it);
- (c) statement data goes nowhere but our AI provider, and no transaction lines are kept (spec §16.2, §16.6);
- (d) the call stays inside the spend limit and the per-file caps of §16.7;
- (e) a client-facing word names no AI, tool or vendor.

**Scope: the files in §23's F1-3a row, and only those (lane 2 side of the file table):**
1. `src/lib/ai/statement.ts`: the call (the spec's model and effort), the output schema, the guards, the timeout estimate.
2. The one-line exports in `src/lib/ai/step.ts`.
3. `src/lib/funding/statements.ts`:
   - `proposeFigures` (the six numbers from §16.2: true monthly revenue, average daily balance, NSFs, negative days, existing positions or stacking, fraud flags, as the spec defines them);
   - the windows, the flags and the masking;
   - the PDF checks before the call, with the plain words for a 413 or a too-dense PDF;
   - the `pdfjs-dist` text-layer scan (already a dependency, 6.3.289; add none).
4. `scripts/statement-fixtures.ts` and `tests/fixtures/statements/**`.
   - Synthetic statements only: no real person or business.
   - Include the hidden-instruction fixture, the omitted-NSF fixture and the dense-file fixture.
5. `scripts/statement-eval.ts`, the accuracy check of §16.8.
   - **Do not run it against the real API.** Hand back with the eval ready, a dry run that makes no network call, and its cost estimate from §16.7.
   - The controller gives the go for the one paid run.
6. Unit tests for all of the above. The model call is mocked in unit tests.

**Out of scope:** any migration, `database.types.ts`, the worker route, actions, screens, `hq.ts` (all lane 1's F1-3b or later lane 2 tasks).

**Extras at dispatch:**
- **Branch.**
  - Lane 2: in `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, run `git fetch`, then `git switch -c feat/lane2-f1-3a refs/remotes/origin/feat/automation-engine` (62430029), then `npm ci`. Ports 563xx, app 3200.
  - Backup `origin/feat/lane2-f1-3a`.
  - Push only your backup branch: fast-forward only; never feat, main or staging; never force.
- **Tests failing first,** with the failing counts recorded. One mutant per guard (masking, the injection guard, each PDF check, the arithmetic, the cap), each killed.
- **Gate (EN501).** No whole gate before review. Hand back with:
  - your own files green;
  - the WHOLE unit suite once under the lock;
  - typecheck and lint clean;
  - no gen:types change (you add no migration).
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
  - call the real AI API;
  - kill processes you did not start;
  - a bare git stash;
  - send messages to other sessions.
- **Commits.** Write each message in a no-BOM file and commit with `git commit -F`, ending with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Report.** Write `LEDGER\task-f1-3a-report.md`; if the write is refused, put the whole report in the hand-back. It covers:
  - commits;
  - each scope item;
  - tests with exact counts;
  - failing-first evidence;
  - mutants;
  - the eval's dry run and cost estimate;
  - anything in §16 the code could not follow, and why;
  - concerns.

  Package: `git diff <base>..HEAD --output=LEDGER\task-f1-3a-package.diff -- . ":(exclude).superpowers" ":(exclude).claude"`.
