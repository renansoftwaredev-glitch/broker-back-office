# Task DS-2: demo data, types and the prospect loader (demo sprint; lane 2; under a day; review: fresh reviewer, then re-review: yes)

**Why now (EN808, EN809).** Renan needs a typed receptionist demo by Sat 14 Nov. DS-2 is the data side; DS-1 (brain) runs at the same
time in its own worktree; DS-3 (chat) and DS-4 (setup page) build on both.

**Read first:**
- `LEDGER\demo-sprint-spec.md` whole, especially §2 (D-a to D-h), §3 trades, §4.3, §4.4, §5, §8, §9's DS-2 entry, §12.
- `LEDGER\rx-receptionist-spec.md` (the data section and RXa-1, RXa-4, RXa-5 designs the spec reuses).
- The newest bodies of every function you call or re-create (`create_client_with_pack`, `client_internal_set`, `client_plan_set`,
  `call_record`, `import_contacts`, `receptionist_*`, `ai_step_facts`), and the receptionist tables' migrations.
- The supabase and supabase-postgres-best-practices skills.

**Scope:** exactly §9's DS-2 entry: one migration `…_demo_line.sql` (`npx supabase migration new demo_line </dev/null`) with
`demo_prospects` (RLS, the one-live-per-agency partial unique index), `receptionist_sessions.brain jsonb` (≤ 60,000 characters, no member
grant), `demo_prospect_save` and `demo_prospect_live` (owners, MFA, `require_client_access` first; save also upserts
`receptionist_settings`), `demo_chat_begin`, `receptionist_text_save`, `receptionist_session_end`, `receptionist_message_take` (service
role; `search_path = ''`; explicit grants; clients in Deleted skipped); codes DM001–DM004 in `CODE_MESSAGES`;
`supabase/tests/demo_line.test.sql`; `src/lib/database.types.ts`; `src/lib/demo/trades.ts`, `src/lib/demo/prospect.ts` (type and
`loadProspect(supabase, id)`); `tests/unit/admin-client-guard.test.ts` (allow `src/lib/demo/**` and `src/lib/actions/demo-*.ts`); a unit
test for trades.

**Flow (EN802):** the owner's form (DS-4) → `demo_prospect_save` writes the row and the receptionist settings → Make live
(`demo_prospect_live`) → a typed chat (DS-3) starts with `demo_chat_begin` (contact, answered call of provider `demo`, live session) →
each line saved by `receptionist_text_save` → `receptionist_session_end` writes the transcript and the call outcome → the call, contact,
visit and task show in the CRM. Nothing is sent to anyone (D-g).

**Done when:** the functions behave as §2 and §4.3–4.4 say; every pgTAP case in §9's DS-2 entry passes; the database push is local only
(staging waits for Renan's yes).

**Where:** lane 2, `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`. It is on feat/lane2-qf7 (QF-7 paused by EN809; its work is
committed and backed up; never touch that branch's commits). Check `git status` is clean, then `git fetch` and
`git switch -c feat/lane2-ds-2 refs/remotes/origin/feat/automation-engine`, then `npm ci`. Ports 563xx, app 3200. Backup
`origin/feat/lane2-ds-2`. Push only your backup: fast-forward only; never feat, main or staging; never force. If `docker info` fails,
stop and report it.

**Gate (EN501):** tests failing first with counts recorded; one mutant per rule (owner gate, one live, the gen check, idempotent end,
the 100-chat limit, the grants), each killed; under the lock (`C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`, atomic,
holder line `lane2 DS-2 <step> <UTC>`; never overwrite another's lock; wait in a background until-loop; quiet machine: VALORANT gone or
under half a core): test:db for your file and every receptionist, call and client pgTAP file, the whole unit suite once, the
receptionist integration files; typecheck and lint (clear `.next` first); gen:types showing only your migration's change.

**Never:** `git add -A`; stage `.superpowers/`, supabase/config.toml, tests/unit/scripts/demo-safety.test.ts or a line-endings-only
`database.types.ts`; read .env.local, .demo/login.md or client-audits/; any staging or linked database command; kill processes you did
not start; a bare git stash; subagents; messages to other sessions. Stop every waiter you start (EN789). C420: restore only rewritten
`.png` under `.superpowers/sdd/**/design/built/`, one path at a time.

**Commits:** `git commit -F` with a no-BOM message file, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Migration
never edited after commit.

**Report:** `LEDGER\task-ds-2-report.md` (if refused, put it in the hand-back): commits; each function (new or re-created from which
body); tests with exact counts; failing-first evidence; mutants; concerns (including whether `client_plan_set` accepts an internal
client). Package: `git diff <base>..HEAD --output=LEDGER\task-ds-2-package.diff -- . ":(exclude).superpowers" ":(exclude).claude"`.
