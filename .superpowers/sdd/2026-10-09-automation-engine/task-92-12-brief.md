### Task 92-12: Flaky and false-pass tests (LANE 2; Ruling EN254)

**Why.** Every full run now costs a rerun and a judgement call ("known flake"). Release gates must be green on the first run. Fix the cause of each flake. Never just raise a timeout, unless a timeout is the cause and you say why.

**Branch.** In C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2 (563xx, app 3200), run `git fetch origin`, then `git switch -c feat/lane2k origin/feat/lane2j`. The base must be d077a605. Then db reset, seed:packs and demo:seed.

**Source of truth:** the rows in LEDGER\task-92-plan.md:
- C76: the workflows "Move to…" focus test.
- C86: `loginWithMfa` under load.
- C90: the tax-change false pass in `invoice_money_fixes.test.sql:48`. Make it able to fail: prove it fails with the bug put back.
- C94: the partners send-to-all focus test.
- C95: a random `ref_code` contains a refused word. Use digits only.
- C96: the workflows 375 px step sheet.
- C99: the invoice Repeat click is lost while the editor loads. This one is a product fix: reserve the space for the tax-rate and saved-item blocks above "How it is paid", so nothing shifts, and keep the test's wait.
- C116: the engine split test. Find the race, or show it can't recur.
- C128: `partners.spec:792`, focus return.
- C129: the partner-referrals random hex stamp. Use digits only.
- C133: the loading 300 ms check is CPU-sensitive. Make it relative, or run it in its own Playwright project with workers=1. Keep what it proves.
- `tests/unit/**/what-if.test.ts` times out at 30 s in full runs and passes alone. Find what makes it slow under load: a real timer, a big fixture, or a db call. Fix that.
- C127: cap the `\S*` runs in both redact twins (`src/lib/automation/redact.ts:16-30` and SQL `redact_text`), e.g. `\S{0,2048}`. Add a test that a 49 KB run of "http://" finishes in under 100 ms in TS. Make the SQL twin's migration with `npx supabase migration new`, from `redact_text`'s NEWEST body.

**Proof for each flake:**
- name the cause in one line;
- run the spec or test 5 times in a row under load, while `npm run test:int` runs alongside, and record the passes;
- for false passes, prove the test fails with the bug put back.

**Rules:**
- Do not touch the engine SQL other than `redact_text`.
- Do not touch the funding deadline files. Lane 1 is on 92-9.
- Do not touch the release worktree (573xx).
- Never run `git add -A`.
- Never stage `supabase/config.toml` or `tests/unit/scripts/demo-safety.test.ts`.
- Use one commit per row or group.

**Gate, run each once:**
- test:db
- unit
- int
- typecheck
- lint
- build
- the FULL e2e suite

Every item must pass on the FIRST run. A failure is a finding, not a rerun. Then run demo:reset.

**Report:** LEDGER\task-92-12-report.md, with a table of row | cause | fix | proof (5x results). Push feat/lane2k when the gate is green.
