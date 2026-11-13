# Task DS-1: receptionist brain behaviours and the text runner (demo sprint; under a day; review: fresh reviewer, then re-review: yes)

**Why now (EN808, EN809).** Renan needs a typed receptionist demo by Sat 14 Nov to close his first clients this month. DS-1 is the brain
side; DS-2 (data) runs at the same time on lane 2; DS-3 (the chat) joins them after.

**Read first:**
- `LEDGER\demo-sprint-spec.md` whole, especially §1, §2 D-f to D-h, §4.1, §4.2, §5, §7, §8, §9's DS-1 entry, §10, §12 risks 2 and 5.
- `LEDGER\rx-receptionist-spec.md` §7 (the brain) and RXc-3's text-runner design.
- `src/lib/receptionist/*` (brain.ts `step`, lines.ts, checks.ts, tools.ts), `src/lib/ai/step.ts`, the receptionist unit tests.
- The claude-api skill before touching any model call.

**Scope:** exactly §9's DS-1 entry: `brain.ts`, `lines.ts`, `checks.ts`, new `text-runner.ts`; `src/lib/ai/step.ts` (`site_facts`); new
`scripts/demo-receptionist-eval.ts`; tests in `tests/unit/receptionist/`. Behaviour as §4.1 and §4.2 say. The fee line is said only
when `Context.fee` is set (only the demo driver sets it; a unit test pins that), and the model's `AMOUNT` check is unchanged.

**Flow (EN802):** the demo's typed caller line → the text runner with the session's stored state → the brain's `step` → code-first
lines (urgent offer, gas, fee, robot) or the model with the LIVE tools → the reply and commands the chat (DS-3) shows and records.
Voice later drives the same `step` (§10).

**Done when:** §4.1 and §4.2 as written; the six behaviours pass through `runTurn` with a scripted fake model (the test list in §9's DS-1
entry); the existing receptionist unit suites pass unchanged except the named line changes; the eval script runs in a dry mode with no
key and no network and prints its cost estimate. **Never call the real model** (the live eval runs later with Renan's key).

**Where:**
- A new worktree, so lane 1 and lane 2 stay free: `git -C "C:\Users\Renan\Desktop\AI CRM Platform Automations" fetch`, then
  `git -C "C:\Users\Renan\Desktop\AI CRM Platform Automations" worktree add "C:\Users\Renan\Desktop\AI CRM Platform Worktrees\ds1" -b feat/ds-1 refs/remotes/origin/feat/automation-engine`, then `npm ci` there.
- No database stack is needed (unit work). Do not start Supabase or a dev server in this worktree.
- Backup `origin/feat/ds-1`. Push only your backup: fast-forward only; never feat, main or staging; never force.

**Gate (EN501):** tests failing first with counts recorded; one mutant per behaviour and guard (each killed); the whole unit suite once
under the lock (`C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`, taken atomically with noclobber and a holder line
`ds1 DS-1 <step> <UTC>`; never overwrite or remove another's lock; wait with an until-loop in a background bash; quiet machine: VALORANT
gone or under half a core); typecheck and lint clean (clear `.next` first).

**Never:** `git add -A`; stage `.superpowers/`; read .env.local, .demo/login.md or client-audits/; call the real AI API; kill processes
you did not start; a bare git stash; subagents; messages to other sessions. Stop every waiter you start before you hand back (EN789).

**Commits:** `git commit -F` with a no-BOM message file, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

**Report:** `LEDGER\task-ds-1-report.md` (if refused, put it in the hand-back): commits; each behaviour; tests with exact counts;
failing-first evidence; mutants; the eval's dry run; concerns. Package: `git diff <base>..HEAD --output=LEDGER\task-ds-1-package.diff -- . ":(exclude).superpowers" ":(exclude).claude"`.
