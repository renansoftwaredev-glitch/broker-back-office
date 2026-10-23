# Release 7 report (2026-10-22, Ruling EN369)

Status: **DONE_WITH_CONCERNS.** The branch is cut and merged cleanly (no conflict), no re-stamp was needed, and the gate ran once under the lock. db reset, seed:packs, demo:seed, test:db, unit, int, typecheck, lint, build, gen:types and `npm audit --omit=dev` passed. The whole e2e had **1 failure** (a sign-in timeout in `design.spec.ts:540`, which stopped its serial group's 8 later tests): it passes alone 3/3 and its file passes 41/41, but the run's CPU average was 81%, so EN321 does not call it load. It needs the controller's ruling before the push request (see "Gate").

The release notes are written. Nothing is pushed. Renan approves before any push.

## Branch

- Worktree: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\release-1` (stack `AI_CRM_Platform_Release`, 573xx, app 3300), new local branch `release/r7` (not pushed). The worktree was on `release/r6-1` (`b9522937`); that branch stays. `.design-scratch/` was kept, and the untracked `.superpowers/` copies there (9 e2e screenshots under `design/built/33`) were left where they are: nothing was moved or deleted.
- `git fetch origin` first: origin/feat/automation-engine = **4e4a4b16be0d01059fac652587c881816202b3a3** (as EN369 names), origin/main = **b95229376af2754848ef91b5290d687b01b67991** (hotfix 6.1; Renan's "deploy release 6.1" is not on main yet).
- **How the branch was cut without touching the untracked copies.** A plain `git switch -c release/r7 4e4a4b16` would have had to write `.superpowers/` over the untracked copies. So the three release commits were made with git's plumbing (a temporary index file in the scratchpad, `commit-tree`, `merge-tree --write-tree`), the branch was pointed at the result, and only then the worktree switched to it. The result has no `.superpowers/` path, so the switch left the untracked copies alone. Same commits, same contents as a normal `rm --cached` / `revert` / `merge`:
  - `40661e1a` chore(release): drop the build ledger and the SDD skill from the release (4e4a4b16's tree minus `.superpowers/` (1324 files) and `.claude/skills/subagent-driven-development/` (7 files): 1331 paths, no other path). Every `chore(sdd) … (drop before merge)` commit in the range (20 of them, 9ed3bd64 … d3980f57) touches only `.superpowers/`, so this drops all their files.
  - `32728702` Revert "chore(local): engine worktree ports" (reverts dca4a380, which is in feat's history; a three-way merge with dca4a380 as base, clean; it changes only `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts`, back to main's versions).
  - `169dbe88` Merge origin/main (b952293, hotfix 6.1, next 16.4.2) into release/r7 — **clean, no conflicts.** The merged tree is identical to `32728702`'s tree: the identical next 16.4.2 patch is on both sides (b9522937 on main, 4e4a4b16 on feat), so the merge changed no file.
- **release/r7 head: `169dbe88`** (full: `169dbe880ac40ea1d5d3cb13881fc758acd69f9f`). This is the sha main fast-forwards to (see Step 0 if "deploy release 6.1" lands first).
- Checks:
  - origin/main is an ancestor of release/r7 (`merge-base --is-ancestor`): main can fast-forward. 115 commits ahead (112 from feat since Release 6, plus the 3 above).
  - No `.superpowers/` or `.claude/` path is on the branch (0 paths). `git diff 4e4a4b16 release/r7`, ledger and SDD skill excluded, is only `supabase/config.toml` and `demo-safety.test.ts` (the dca4a380 revert): the release carries exactly feat 4e4a4b16's code.
  - `origin/main..release/r7`: 154 files, +9802 −581.
  - **`package.json` and `package-lock.json` are unchanged against origin/main** (both have next and eslint-config-next 16.4.2). `npm ci` was run in the release worktree before the gate (exit 0; `node_modules/next` 16.4.2).
- Local-only, never committed: `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` keep the release stack's ports (skip-worktree, as before). They were copied to the scratchpad before the switch and are byte-identical after it; the branch's versions equal b9522937's, so the switch did not touch them. Compared with the branch: they differ only in ports, `project_id`, the 3300 URLs and the inspector port. `.env.local` is the existing one and was not read.

## Contents (origin/main..release/r7)

- **Conversations AI:** R4c-1 Suggest reply (composer button, "Suggested by AI", 10 a minute per member, the staff mark on a sent suggestion); R4c-2 Auto-pilot with handover (Settings → Business hours and AI replies, the unlock at 20 suggested replies sent, the single-use suggestion nonce, auto-suggest, the pause per conversation; EN354, EN358, EN363, EN364).
- **Calls:** R4b-4 (the green top-bar phone button and Make a call, "Call <first name>" in every thread header, Settings → Phone numbers: names, the default number, call settings, Add a number); EN350/EN353 call destinations (US and Canada geographic numbers and the US territories only); C169 forward numbers checked on save and skipped at ring time, and the owner-only "Allow calls to other countries" (EN361: every +1 number outside the US and Canada stays refused; C174 fix round 1: the ITU global codes are always refused).
- **Money safety:** C164 (carries batch: C144–C147, C150, C151, C159–C162), C166 the claim lease (EN343/EN347), C170 Remove and Void take the lease.
- **Hygiene:** C142 (accessibility and small UI fixes), C171 (Health new-job grace C165, the shared axe helper C168, the npm audit finding EN355), C173 foreign browser errors, C167 and C175 dated tests, next 16.4.2 (already on main as 6.1).

## Migrations (EN13)

- Staging's newest migration is the last one Release 6 applied: `20261018184731_subscription_plan_ref.sql` (release-6-report.md; the hotfix 6.1 had none). origin/main's newest is the same file.
- No migration of main is missing from the branch, and none was changed: `git diff --name-status origin/main release/r7 -- supabase/migrations` lists only `A` rows (11).
- **11 migrations are new to staging.** Every one sorts after `20261018184731`, so **no re-stamp was needed**. Apply order:

1. `20261018230736_reply_suggest.sql` (R4c-1; `messages.ai_assist` new nullable column with check `messages_ai_assist_check`; `private.reply_suggest_hits`; `reply_suggest_take(bigint)`)
2. `20261019032208_vault_removals_watch.sql` (C164: C150/C151; trigger `vault_documents_list_files` (after delete, per statement); `private.health_check()` re-created (`create or replace`, same signature) with one more problem, `vault_removals_behind`)
3. `20261019192940_phone_numbers_default.sql` (R4b-4; `phone_numbers.label`, `number_type`, `is_default boolean not null default false`; partial unique index `phone_numbers_one_default`; `private.number_buy_claims`; the default triggers; **backfill `private.phone_numbers_default_backfill()`: each client's oldest number becomes its default**; `phone_number_label_set`, `phone_number_default_set`, `number_buy_claim`, `number_buy_release`)
4. `20261019221923_call_destinations.sql` (R4b-4 fix rounds; `private.call_destination_refused(text)`; `call_start` and `call_connect` re-created, same signatures: a refused contact number CL010, a refused own cell CL011)
5. `20261019221924_invoice_claim_lease.sql` (C166; `invoices.claim_until`, `claim_request_id`; **check `invoices_claim_lease_check` (claim_until is null or provider_tried_at is not null), validated at once, on the new empty column**; `invoice_claim(...)`; `invoice_remove_draft(bigint, bigint, uuid)` re-created, same signature)
6. `20261019221925_invoice_send_wait.sql` (C166 re-review; `invoice_send_wait(bigint, bigint, timestamptz)`)
7. `20261019225124_health_check_new_job_grace.sql` (C171/C165; `private.cron_jobs_seen`; `private.health_check()` re-created from 2's body with the new-job grace)
8. `20261020000632_ai_replies.sql` (R4c-2; `client_business_hours`, `client_ai_replies`, `conversation_suggestions` (RLS, select policies), `private.ai_reply_queue`; `messages_ai_assist_check` dropped and added again with `'auto'` as **NOT VALID then `validate constraint` in the next statement** (the column is 1's, empty everywhere); `messages.ai_nonce`, `ai_sources`; `scheduled_messages.ai_assist`, `ai_nonce`; `conversations.ai_pause`, `ai_paused_at`; `message_begin` and `scheduled_message_edit` re-created, same signatures; the Auto-pilot queue and handover functions)
9. `20261022143306_invoice_remove_void_lease.sql` (C170; **`invoice_remove_draft(bigint, bigint, uuid)` dropped** and re-created with a trailing `p_lease timestamptz default null`)
10. `20261022144221_call_abroad.sql` (C169; `messaging_settings.calls_abroad boolean not null default false`; `private.call_refused(text, boolean)`; `calls_abroad_set`; `private.audit_settings()` re-created; **`public.ring_to(phone_numbers)`: the forward list as a call rings it, leaving out refused numbers**; `number_calls_set` (11 args), `call_start`, `call_connect` re-created, same signatures)
11. `20261022173009_call_refused_global.sql` (C174 fix round 1; `private.call_refused` re-created: the 10 ITU global codes always refused)

- **NOT VALID:** none is left after the push. The only `not valid` (8) is validated in the very next statement, on a column the same push adds (1), so it reads only nulls. Every other new check is on a new column (empty or its default): `phone_numbers_label_check`, `phone_numbers_number_type_check`, `invoices_claim_lease_check`, `messages_ai_sources_check`, `scheduled_messages_ai_assist_check`, `scheduled_messages_ai_check`, `conversations_ai_pause_check`, `conversations_ai_paused_check`. No check is added to a column that already holds rows.
- **Dropped functions:** one, `invoice_remove_draft(bigint, bigint, uuid)` (9). The drop names exact argument types, so it fails if staging's function differs; Step 4.2 checks it.
- **Re-created with `create or replace`** (same signature; a different signature on staging would make a second function instead of an error, so Step 4.2 checks all of them): `call_start`, `call_connect`, `number_calls_set`, `message_begin`, `scheduled_message_edit`, `invoice_remove_draft` (5), `private.health_check`, `private.audit_settings`. After `db reset` each name has exactly one function (no overload).
- **Backfills (what runs inside the push):** one: the default number (3), each client's oldest number (by `created_at`, then id). Nothing else updates existing rows: `calls_abroad` takes its default (off), and the new AI columns stay empty.
- **Refused numbers already stored (R4b-4 n7, C169):** the push refuses nothing already stored, but after the deploy a stored forward number the rule refuses is **not rung** (`ring_to`; Phone numbers shows "Not rung" and why, and an admin must remove it before that number's call settings save again), and a person whose My calls cell is refused gets CL011 on every ring-my-phone call. Step 4.3 lists both on staging (as postgres, the rule written out inline because `private.call_destination_refused` arrives with the push; checked on the release stack against the real function on 15 numbers: identical).
- **Cron:** no `cron.schedule`, `unschedule` or `alter_job` in the 11: **26 jobs**, the same list as Release 6. **The R4c-2 Auto-pilot sweep runs inside `engine-tick`**, not as its own job: `/api/engine` → `runEngine` → `drainAiReplies` (`src/lib/automation/run.ts` line 218, after Send later's drain), every 30 seconds.
- **Realtime:** unchanged; after `db reset`, `supabase_realtime` lists `public.conversations` only.
- **Vault:** no new trigger that deletes Vault secrets, so go-live §4's block is not needed again.
- **Old app on the new database** (between Renan's push and the deploy), from reading the 11 migrations and origin/main's code:
  - `invoice_remove_draft` gains a trailing argument with a default: origin/main's named call (`src/lib/actions/payments.ts` 734) resolves to the new function. Remove keeps working.
  - `message_begin` and `scheduled_message_edit` keep their signatures; the new `ai_assist` path runs only when the send carries it, which the old app never does.
  - `call_start` and `call_connect` now refuse numbers outside the US and Canada (and premium, N11, Caribbean); the old app shows its general call error for those. `number_calls_set` refuses a refused forward number (CL013); the old app shows its general save error. Both are the intended new rule, a few minutes early.
  - The old voice route reads `forward_to` itself, so it still rings a stored refused forward number until the deploy.
  - The new triggers (the default number, the vault removal list) run on the old app's writes harmlessly. `health_check` gains a problem and the new-job grace.
  - Not tested on staging.
- **Packs:** no file under `packs/` changed (`git diff origin/main release/r7 -- packs` is empty). Staging stays at Release 6's versions: ai-agency 17; roofing 16; appointment, hvac, job-estimate, plumbing, visit 15; b2b, consult, funding, law-firm, membership 14; credit-repair 13. `seed:packs` would print `Seeded 0 new pack(s); 13 already up to date`.

## Gate

Release stack, after `npx supabase db reset`; each step once, all inside one hold of `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock`. One background script took the lock with an **exclusive create** (`[IO.File]::Open(…, CreateNew)`, retried every 15 s while it existed; never overwritten), wrote "holder: Release 7 (release/r7, release-1 worktree, 573xx/3300)", checked before each step that the lock still named it, and stopped at the first failing step keeping the lock for the EN321 look. The lock was free: taken at **16:04:53 EDT (20:04:53Z)** with no wait, removed at **17:30:35 EDT (21:30:35Z)** after the EN321 re-runs, `demo:reset` and `npm audit`, when it still named Release 7. CPU is Win32_Processor LoadPercentage, one sample every 30 s (15 s in the re-runs). Unit and e2e never ran at the same time. Logs: scratchpad `r7-logs\` (`gate.log`, one log per step, `cpu*.log`).

| Step | Result |
| --- | --- |
| `npm ci` (release worktree; lock file unchanged) | exit 0 |
| `npx supabase start` / `npx supabase db reset` | OK, **326 migrations** applied from scratch (Release 6's 315 + 11), newest `20261022173009` |
| `npm run seed:packs` | `Seeded 13 new pack(s); 0 already up to date` |
| `npm run demo:seed` | exit 0 |
| `npm run test:db` | PASS, **148 files, 7183 tests** (4.0 min, CPU avg 68%) |
| unit (`npx vitest run`) | **258 files, 5833 passed** (39 s); includes `go-live-lists.test.ts` (the cron drift test) |
| `npm run test:int -- --reporter=verbose` (NODE_OPTIONS 4 GB) | **81 files, 855 passed** (22.2 min, CPU avg 80%). Verbose log copied to `LEDGER\release-7-int.log` |
| `npm run typecheck` | clean (`next typegen && tsc --noEmit`) |
| `npm run lint` | clean, exit 0 (plain `eslint`; the untracked `.superpowers/` copies are 9 PNGs) |
| `npm run build` | OK, **Next.js 16.4.2** (Turbopack), compiled, 34/34 static pages (65 s) |
| `npm run gen:types` | no diff (`git diff --quiet`; the file restored with `git checkout` for line endings) |
| `npm run demo:reset` | exit 0, before the e2e and after the re-runs |
| whole e2e (`npx playwright test --reporter=list`, NODE_OPTIONS 4 GB) | **431 tests: 422 passed, 1 failed, 8 did not run** (48.5 min, exit 1; CPU avg 81%, 93 samples, min 42, 18 at 99–100%). `npx playwright test --list`: "Total: 431 tests in 64 files". The failure: `design.spec.ts:540` (finding below); the 8 that did not run are the rest of that file's serial group. Everything else passed, including `csp.spec.ts` 3/3, `calls-dialer`, `conversations-autopilot` and `grants.spec.ts:51` (C172: no recurrence) |
| EN321 re-run, the failed test alone with its group's setup, `--repeat-each=3` | **6/6 passed** (setup 3, the test 3; 1.0 min, CPU 69–82%) |
| `tests/e2e/design.spec.ts` whole file alone | **41/41 passed** (2.3 min, CPU avg 66%): covers the 8 that did not run |
| `npm audit --omit=dev` | **found 0 vulnerabilities** (EN355) |
| `select … from cron.job` (local, after reset) | **26 jobs**, each once, all active: the same list as Release 6 |
| `pg_publication_tables` (local) | `supabase_realtime`: `public.conversations` (unchanged) |
| packs (local, after seed) | ai-agency 17; roofing 16; appointment, hvac, job-estimate, plumbing, visit 15; b2b, consult, funding, law-firm, membership 14; credit-repair 13 (the same as Release 6) |
| curl on the built app (`next start -p 3300`, the release stack's `.env.local`, stopped after) | `POST /api/engine`: 401 `{"error":"Unauthorized"}`. `POST /api/x`: 404, `content-type: application/json`, `cache-control: no-store`, `{"error":"Not found"}`. `POST /api/shell`: 307, `location: /login`. `/login`: 200, `X-Frame-Options: DENY`, `Permissions-Policy: microphone=(self)`. The three new pages (`settings/phone-numbers`, `business-hours`, `ai-replies`) with no session: 307 to `/login` |

No production-build `csp.spec.ts` run this time: `src/proxy.ts` and `next.config.ts` are unchanged against origin/main, so the policy did not change (the spec passed in the whole e2e).

**Finding (EN321): one e2e timeout in the sign-in, not classed as load.**
- `tests/e2e/design.spec.ts:540` ("client switcher: aria-expanded follows the menu, and typing a name selects that client") failed at about 16:55 EDT: "Test timeout of 30000ms exceeded while running "beforeEach" hook", in `loginWithMfa` → `submitCode`, `locator.fill` waiting for `getByLabel('6-digit code')`. The password step had reached `/mfa`; the code field did not appear in the time left. No assertion value was wrong: a timeout only. No page snapshot was saved.
- The test is a serial group's, so its 8 later tests did not run (covered by the whole-file run above, 41/41).
- EN321's three tests: timeout only — **yes**; run CPU average ≥99% — **no** (81%; the samples around the failure read 71, 76, 97); alone at normal load with `--repeat-each=3`, 0 failures — **yes** (6/6 with the group's setup). So EN321 does **not** call it load, and I did not accept it. It is not shown to be a real failure either: it passes alone and in its own file, and nothing in this release touches sign-in or MFA (`git diff origin/main release/r7` touches no `(auth)` page; `tests/e2e/helpers.ts` changed only in C171's axe helper).
- A procedural note: my first alone re-run used the line filter (`design.spec.ts:540 --repeat-each=3`) and failed 3/3 with "element(s) not found" for the client switcher: the filter skips the serial group's "setup: two clients, one seeded" test, so `clientA` stays 0. That run is not evidence either way; the second re-run included the setup.
- It is the second sign-in failure under a full run in recent gates (C171's gate had `grants.spec.ts:51` "Could not sign in right now", C172), with a different symptom. **It needs the controller's ruling before the push request**; suggestion: add it to C172's watch (find where the sign-in waits under a full run).

## Release notes for Renan

What this release brings to staging:
- **Calls where you expect them (R4b-4).** A green phone button in the top bar opens **Make a call**: search a contact, or type a number on the keypad. Every conversation has **Call <first name>** in its header. **Settings → Phone numbers**: each number with a name you choose, one **Default** number (calls and new conversations start from it), its **Call settings**, and **Add a number** (search Twilio by area code or city and buy it).
- **Safer calls (EN350, EN353, C169).** Calls go only to US and Canada numbers (and Puerto Rico, the US Virgin Islands, Guam and the other US territories). Premium (900, 976), 211–911, and the Caribbean country codes that look like US numbers are never called. Forward numbers follow the same rule. An owner can switch on **Allow calls to other countries** for one client.
- **AI replies for texts (R4c-1, R4c-2).** **Suggest reply** in the message box writes a reply you can edit before you send it. **Settings → Business hours** and **Settings → AI replies**: **Auto-pilot for texts** answers texts during business hours and hands the conversation to a person (a task and the tag Needs a person) when it should. It stays locked until the team has sent 20 suggested replies. **Suggest a reply when a text comes in** puts a ready reply above the message box. Both are off by default, and never on for funding, credit repair, healthcare or demo clients.
- **Money safety (C164, C166, C170).** Two people pressing Send on the same invoice at once can never send it twice; Remove and Void wait for a send in progress. Fixes for split invoices, the estimate step, and vault file removal (with a new Health check).
- **Fixes (C142, C171, C173).** Screen-reader and small layout fixes, Health no longer calls a brand-new job late, browser errors from extensions or injected scripts are counted apart.
- **Next.js 16.4.2** (the security fix you already have as 6.1).

Release sha: **`169dbe880ac40ea1d5d3cb13881fc758acd69f9f`** (`169dbe8`), branch `release/r7`. main fast-forwards to this sha.

Do the steps in order. Do the check in each step before you go to the next one. Type secrets only where a step says to. Never paste them into a chat, a commit or a document. All commands are for **Windows PowerShell**, where `curl` is typed `curl.exe`.

### Step 0. Your yes, then Claude pushes the branch

Say yes to the push. Claude first looks at main:
- If main is still `b952293` (no "deploy release 6.1" commit yet), Claude runs `git push origin release/r7`.
- If your "deploy release 6.1" commit is on main, Claude first merges it into `release/r7` (it changes no file) and tells you the new sha. Every later step then uses that sha instead of `169dbe8`.

This only uploads the branch: nothing goes live.

Good to know: if you have not deployed 6.1 yet, staging still runs the Next.js with the security hole. Release 7 carries the same fix, so deploying Release 7 also closes it.

### Step 1. Vercel: nothing new (before the deploy in step 8)

1. **New variables: none.** This release adds no environment variable.

   Check that these are still there (Vercel → the project → **Settings** → **Environment Variables** → **Production**): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `WORKER_SECRET`, `VAULT_KEK_V1`, `APP_URL` = `https://trifecta-crm.vercel.app`, `LINK_TOKEN_SECRET`, `AUTHORIZENET_SANDBOX` = `true` (staging only), `STRIPE_WEBHOOK_PATH_KEY` (Production only). The Stripe and Google variables stay "add when you offer that provider".

   - `LINK_TOKEN_SECRET` now also marks a sent suggested reply. Without it, sent suggestions do not count toward the 20 that unlock Auto-pilot.
   - `ANTHROPIC_API_KEY`: **Suggest reply and Auto-pilot need it** (and the call summaries from Release 6). If it is not there, the **Suggest reply** button does not show and Auto-pilot cannot answer. Add it if you want to try AI replies on staging.

   **Must never be in Production** (delete any you find before step 8; unchanged from Release 6): `GHL_BASE_URL`, `GOOGLE_BASE_URL`, `TWILIO_BASE_URL`, `RESEND_BASE_URL`, `STRIPE_BASE_URL`, `A2P_SITE_BASE_URL`, `AUTHORIZENET_BASE_URL`, `CALENDLY_BASE_URL`, `ANTHROPIC_BASE_URL`; `PORT`, `MAILPIT_URL`, `GHL_MOCK_PORT`, `GOOGLE_MOCK_PORT`, `TWILIO_MOCK_PORT`, `RESEND_MOCK_PORT`, `STRIPE_MOCK_PORT`, `ANET_MOCK_PORT`, `CALENDLY_MOCK_PORT`; `VAULT_KEK_V2`; `NODE_ENV`, `NEXT_RUNTIME`, `VERCEL_ENV`; `DEBUG_QUERIES`.
2. **Function Region (a reminder, not required).** It is still Washington, D.C. (`iad1`). Portland (`pdx1`) sits next to the database and is the biggest speed win: Vercel → **Settings** → **Functions** → **Function Region** → **Portland, USA (West) – `pdx1`** → **Save**. If you change it, do it before step 8. If you leave it, nothing breaks.

Check: the Production list has the "still there" names and none of the "never" names.

### Step 2. Back up the staging database (before the push)

Docker Desktop must be running. The last full copy is `20261019-0901`, from Release 6. Open PowerShell and paste:

```powershell
cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
$stamp = Get-Date -Format "yyyyMMdd-HHmm"
$dir = "C:\Users\Renan\Desktop\AI CRM Platform Backups\staging-db\$stamp"
New-Item -ItemType Directory -Force $dir | Out-Null
npx supabase db dump -f "$dir\roles.sql" --role-only
npx supabase db dump -f "$dir\schema.sql"
npx supabase db dump -f "$dir\data.sql" --use-copy --data-only
Get-ChildItem $dir
```

Check: three files are listed, none of them 0 bytes, and `data.sql` is the largest. The copy holds client data. Keep it in the Backups folder and never send it to anyone.

### Step 3. Put the Staging folder on the release

Same window:

```powershell
cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
git status --short
git fetch origin
git checkout --detach origin/release/r7
git log -1 --oneline
npm ci
if (Test-Path ".next\dev\types") { Remove-Item -Recurse -Force ".next\dev\types" }
Test-Path ".next\dev\types"
```

Check:
- `git status --short` prints nothing. If it prints anything, stop and ask.
- `git log` prints `169dbe8 Merge origin/main (b952293, hotfix 6.1, next 16.4.2) into release/r7` (or the new sha from step 0).
- `npm ci` ends with no line starting `npm error`. No new library this time; if the folder was still on "deploy release 6", it installs Next.js 16.4.2. Lines starting `npm warn` are fine.
- The last line prints `False`.

### Step 4. Checks before the push (SQL editor; they change nothing)

Supabase → the staging project → **SQL editor**. Run each one alone.

1. **Release 6's next-day check (still pending).** If you have not sent it yet, run it now and send Claude a screenshot:

   ```sql
   select distinct on (j.jobname) j.jobname, d.status, d.start_time, d.return_message
   from cron.job j left join cron.job_run_details d on d.jobid = j.jobid
   order by j.jobname, d.start_time desc;
   ```

   Check: **26 rows**, every job says `succeeded` with a recent start time, including `invoice-catch-up`. If a job says `failed`, stop and ask before the push.
2. **The database functions the push replaces.** The push makes these again; one of them (`invoice_remove_draft`) it removes first:

   ```sql
   select p.oid::regprocedure::text as fn
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where (n.nspname = 'public' and p.proname in ('call_start', 'call_connect', 'number_calls_set', 'message_begin', 'scheduled_message_edit', 'invoice_remove_draft'))
      or (n.nspname = 'private' and p.proname in ('health_check', 'audit_settings'))
   order by 1;
   ```

   Check: exactly **8 rows**:
   - `call_connect(bigint,bigint,text)`
   - `call_start(bigint,bigint,bigint,text,boolean,text)`
   - `invoice_remove_draft(bigint,bigint,uuid)`
   - `message_begin(bigint,bigint,jsonb)`
   - `number_calls_set(bigint,bigint,boolean,text[],integer,text,jsonb,uuid,boolean,text,boolean)`
   - `private.audit_settings()`
   - `private.health_check()`
   - `scheduled_message_edit(bigint,text,text,text[],text[],timestamp with time zone)`

   If a row differs, is missing, or there are more than 8, stop and ask.
3. **Cells and forward numbers the new call rule refuses (R4b-4, C169).** After the deploy, a forward number outside the US and Canada (or a premium or Caribbean one) is **not rung**, and a person whose My calls cell is one cannot use Call with My phone. This lists them now, so you know before:

   ```sql
   with rule as (
     select array['900', '976', '211', '311', '411', '511', '611', '711', '811', '911', '242', '246', '264', '268', '284', '345', '441', '473', '649', '658', '664', '721', '758', '767', '784', '809', '829', '849', '868', '869', '876', '500', '533', '544', '566', '577', '588', '700'] as codes
   ), nums as (
     select 'My calls cell' as kind, (select a.email from auth.users a where a.id = u.user_id)::text as who, u.cell_e164 as e164
     from public.user_call_settings u where u.cell_e164 is not null
     union all
     select 'forward number', c.name, f
     from public.phone_numbers n join public.clients c on c.id = n.client_id cross join lateral unnest(n.forward_to) as f
   )
   select nums.kind, nums.who, nums.e164
   from nums cross join rule
   where nums.e164 !~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$' or substr(nums.e164, 3, 3) = any (rule.codes) or substr(nums.e164, 6, 3) = '976'
   order by 1, 2;
   ```

   Check: "Success. No rows returned" is the expected answer. If rows come back, write them down and go on (the push is not stopped by them):
   - a **forward number**: after the deploy it is not rung, and **Settings → Phone numbers** shows it as "Not rung" with why. Remove it from that number's call settings (an admin's next save of those settings needs it removed anyway).
   - a **My calls cell**: that person changes their cell in **Settings → My calls** to a US or Canada cell.
4. **What the push fills in: the default number (R4b-4).** Each client's oldest number becomes its **Default**. Before, calls to a contact who never texted used the number that sorts first. Write the rows down:

   ```sql
   select c.name as client, count(*) as numbers,
     (array_agg(n.e164 order by n.created_at, n.id))[1] as becomes_default,
     (array_agg(n.e164 order by n.e164))[1] as used_before
   from public.phone_numbers n join public.clients c on c.id = n.client_id
   group by c.name, n.client_id
   order by c.name;
   ```

   A client with one number: nothing changes. Where `becomes_default` and `used_before` differ, calls to a contact who never texted and new conversations start from `becomes_default` after the deploy. You can pick another one on **Settings → Phone numbers** (row menu → **Make default**).
5. **Vault files waiting to be removed (C164).** The push adds a Health problem when a file has waited more than 3 days to leave Storage:

   ```sql
   select count(*) from private.vault_removals r
   where r.created_at < now() - interval '3 days'
     and not exists (select 1 from public.vault_documents d where d.storage_path = r.storage_path);
   ```

   Check: **0**. If it is more, the push still goes; after the deploy HQ Health shows "Vault files waiting to leave Storage have waited more than 3 days." with what to do.
6. **Release 4's money check, still pending.**

   ```sql
   select count(*) from public.connections where provider = 'authorize_net' and hook_key is null;
   ```

   Check: **0**. Release 4's step 9 (Stripe's keyed webhook addresses, the restricted key's Invoices permission, the Authorize.net reconnect and sandbox check) stays pending until you first connect Stripe or Authorize.net on staging.

There is no "not valid" rule to check this time: every new rule is on a new, empty column.

### Step 5. Push the database (before main moves)

1. List the migrations:

   ```powershell
   npx supabase migration list
   ```

   Check:
   - Every row up to and including `20261018184731` has a time under Remote.
   - Exactly **11** rows have Remote empty: the first is `20261018230736`, the last is `20261022173009`:
     `20261018230736`, `20261019032208`, `20261019192940`, `20261019221923`, `20261019221924`, `20261019221925`, `20261019225124`, `20261020000632`, `20261022143306`, `20261022144221`, `20261022173009`.
   - No row with Remote empty sits above a row with a time.

   If anything differs, stop and ask.
2. Dry run (changes nothing):

   ```powershell
   npx supabase db push --dry-run
   ```

   Check: it lists the same 11 files and nothing else. If it suggests `--include-all`, stop and ask.
3. The real push:

   ```powershell
   npx supabase db push
   ```

   It asks `Do you want to push these migrations …? [Y/n]`. Check the list is the same 11, then type `Y` and press Enter. Check: `npx supabase migration list` now shows a time under Remote on every row. If the push stops with an error, do not run it again: copy the error and ask.

**What runs during the push** (seconds on staging):
- **One fill-in (backfill):** each client's oldest number becomes its default number (step 4.4).
- Nothing else changes stored rows. "Allow calls to other countries" starts **off** for every client. The AI replies switches start off, with no business hours set.
- `invoice_remove_draft` is removed and made again with one more optional piece (step 4.2).
- No new scheduled job.

**Between this step and step 8, the old app runs on the new database.** Checked by reading the migrations and the old code, not tested on staging: Remove, sending, and saving call settings keep working. The only change you could see: a call to a number outside the US and Canada (or a premium or Caribbean number), or saving a forward number like that, now fails with the old app's general error. That is the new rule, a few minutes early.

Go straight on through steps 6 to 8.

### Step 6. Right after the push (SQL editor)

1. The scheduled jobs:

   ```sql
   select jobname, schedule, active from cron.job order by jobname;
   ```

   Check: **26 rows**, each listed once, all `true`. **Nothing is new or changed** (the same list as after Release 6). Auto-pilot has no job of its own: it runs inside `engine-tick` (every 30 seconds). The full list:
   `alerts-trim` `47 3 * * *`, `app-errors-trim` `13 4 * * *`, `calls-trim` `53 3 * * *`, `client-messages-trim` `57 3 * * *`, `client-purge` `41 3 * * *`, `engine-maintenance` `17 3 * * *`, `engine-tick` `30 seconds`, `estimate-expiry` `13 * * * *`, `health-check` `*/15 * * * *`, `invoice-catch-up` `23 * * * *`, `invoice-late-fees` `9 * * * *`, `invoice-overdue-sweep` `5 * * * *`, `messages-stuck` `*/5 * * * *`, `recurring-invoices` `11 * * * *`, `results-emails` `7 * * * *`, `reviews-purge` `59 3 * * *`, `signing-expire` `17 * * * *`, `signing-stuck` `47 * * * *`, `signing-written-sweep` `11 4 * * *`, `stale-deal-sweep` `35 * * * *`, `state-deadlines` `7 * * * *`, `subscription-reminders` `17 * * * *`, `sync-worker` `* * * * *`, `vault-dispose` `23 4 * * *`, `vault-orphans` `5 4 * * *`, `workflow-purge` `27 3 * * *`.

   If a row is missing or `false`, stop and ask.
2. One default number per client:

   ```sql
   select client_id from public.phone_numbers group by client_id having count(*) filter (where is_default) <> 1;
   ```

   Check: "Success. No rows returned". Anything else: stop and ask.

### Step 7. Your OK, then main moves

Say OK. Claude then fast-forwards main to the release:

```
git push origin 169dbe880ac40ea1d5d3cb13881fc758acd69f9f:refs/heads/main
```

(or the new sha from step 0). This is a fast-forward: main (`b952293`, the 6.1 fix) is already inside the release. Step 8 makes Vercel deploy it.

### Step 8. Your deploy commit

Same PowerShell window:

```powershell
cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
git fetch origin
git checkout --detach origin/main
git log -1 --oneline
git commit --allow-empty -m "deploy release 7"
git push origin HEAD:main
```

Check:
- Before the commit, `git log` prints `169dbe8 …` (or the new sha from step 0).
- After the push, Vercel → **Deployments** shows a new Production deployment, "deploy release 7", that turns **Ready**.
- Then run:

  ```powershell
  curl.exe -i -X POST https://trifecta-crm.vercel.app/api/engine
  ```

  It answers `401` with `{"error":"Unauthorized"}`.

### Step 9. Vendor settings: nothing to change

- **Twilio: nothing to set, no reconnect, no button.**
  - **Settings → Phone numbers** reads the numbers the app already has; it calls Twilio only when you search or buy, with the client's existing connection.
  - A number bought there joins the client's texting at once. It takes calls only after you tick **Take calls here** in its **Call settings**.
  - **Calls in the browser** are unchanged since Release 6 (the app still makes its Twilio pieces the first time they are needed).
  - **Only if an owner turns on "Allow calls to other countries":** the client's own Twilio Console must allow each country too (Twilio → Voice → Settings → **Geo permissions**). Those calls are billed to the client's Twilio account.
- **Anthropic:** only the `ANTHROPIC_API_KEY` from step 1, if you want AI replies on staging.
- **Stripe, Authorize.net, Resend, Calendly, "Webhooks in":** no change. The money safety work (C164, C166, C170) is inside the app. Release 4's step 9 stays pending (step 4.6).

### Step 10. Packs: no change this time

No pack changed in this release, so `seed:packs` is not needed (if you run it anyway, it prints `Seeded 0 new pack(s); 13 already up to date`). Check (SQL editor):

```sql
select key, max(version) as newest from public.packs group by key order by key;
```

Expected: 13 rows, the same as after Release 6:
- `ai-agency` `17`
- `roofing` `16`
- `appointment`, `hvac`, `job-estimate`, `plumbing`, `visit` `15`
- `b2b`, `consult`, `funding`, `law-firm`, `membership` `14`
- `credit-repair` `13`

If any row differs, stop and ask.

### Step 11. Checks after the deploy

Use a test client that is not funding, signed in as the owner, and a contact that is you (your own phone).

1. **Addresses** (PowerShell):

   ```powershell
   curl.exe -i -X POST https://trifecta-crm.vercel.app/api/engine
   curl.exe -i -X POST https://trifecta-crm.vercel.app/api/x
   ```

   Check:
   - `/api/engine` (no secret): `401` with `{"error":"Unauthorized"}`.
   - `/api/x` (no such address): `404`, with the body `{"error":"Not found"}`.
2. **The green phone button and the dialer.** Open the test client. Check: the top bar has a green **Call** button (a phone icon on a narrow window).
   1. Press it. **Make a call** opens, with the cursor in **Search contacts or type a number**.
   2. Type the first letters of your contact's name. Check: your contact shows with its own **Call** button. Do not press it yet.
   3. Clear the field and type a number that is not a contact, for example a friend's cell (or use the keypad button). Check: a button **Call (xxx) xxx-xxxx** shows. Press it. Check: it asks **Add (xxx) xxx-xxxx as a new contact and call?** with **Add and call** and **Cancel**. Press **Cancel** if you do not want the call.
   4. If the client has no Twilio number, the panel instead says what is missing ("Connect a phone number in Settings, Phone numbers" or "Add your cell in Settings, My calls"). That is expected.
3. **The call icon in a thread.** Open **Conversations** → your contact's conversation. Check: the header shows **Call <your first name>** beside Star, Mark unread and Archive. If the client has a Twilio number and your cell is in My calls, press it: your cell rings (as in Release 6). If not, pressing it says what is missing.
4. **Settings → Phone numbers.** Open **Settings**. Check: **18** links in 7 groups (Release 6 had 15). New: **Business hours** under Business; **Phone numbers** and **AI replies** under Messages and connections. On the Trifecta Funding client: **20** (Business hours is new there; Phone numbers and AI replies are not shown for funding).
   1. Open **Phone numbers**. Check: each number has a row, the default first with **Default**; the row menu (**⋯**) has **Rename** and **Make default**; **Call settings** opens the number's call settings (moved here from Connections).
   2. **Add a number:** type an area code and search. Check: up to 10 numbers with their town and Twilio's monthly price. **Do not press Yes, buy it** unless you want a new number: it buys one on the client's Twilio account (about $1.15 a month [A]).
   3. If the client has no Twilio number, the page says so. That is expected.
5. **"Allow calls to other countries" (owners only).** Same page, its own card. Check: it says **Off: calls and forwarding go to US and Canada numbers only.**, with a **Turn on** button (you are the owner). Leave it off. (A team member who is not an owner sees **Only an owner can change this.** and no button.)
6. **Settings → Business hours.** Set Monday to Friday, 9:00 AM to 5:00 PM, the weekend **Closed all day** → **Save hours**. Check: it saves, and a reload shows the same hours.
7. **Settings → AI replies.** Check:
   - **Auto-pilot for texts** is switched off and cannot be switched on, with a lock and **0 of 20 suggested replies sent. Auto-pilot unlocks at 20, so the team sees how suggested replies read first.**
   - **Suggest a reply when a text comes in** is off. Leave both off.
   - If instead the page says "This business's plan has no AI…", the client's plan has no AI: use a client whose plan has AI.
8. **Suggest reply on a conversation** (needs `ANTHROPIC_API_KEY` from step 1 and a plan with AI). Open your contact's conversation, choose **Text**, press **Suggest reply**. Check: it reads **Writing a reply…**, then the message box fills and **Suggested by AI** shows beside Message. Nothing is sent. Change a word: the label goes away. Clear the box. (If you do send one to your own phone, the count in step 7 becomes 1 of 20.) If the button is not there, the key or the plan's AI is missing.
9. **An invoice Remove.** **Payments** → **New invoice** for your contact → **Save draft** (do not send). On that draft press **Remove**. It asks "Remove the draft …? Its number is not used again." Confirm. Check: "The draft … was removed." and it is gone from the list.
10. **Agency HQ → Health** (owner): "No problems found", or you have done each problem's "What to do". A brand-new scheduled job is no longer reported late before it has had time to run.

    Optional (it helps close an old browser-error question, C153), read-only:

    ```sql
    select route, name, code, count, first_at, last_at, stack like '%/_next/%' as has_app_frame, split_part(stack, E'\n', 1) as top_frame
    from public.app_errors where source = 'browser' and name = 'TypeError' order by last_at desc;
    ```

    Send Claude a screenshot.

### Step 12. The next day

```sql
select distinct on (j.jobname) j.jobname, d.status, d.start_time, d.return_message
from cron.job j left join cron.job_run_details d on d.jobid = j.jobid
order by j.jobname, d.start_time desc;
```

Check: **26 rows**, every job says `succeeded` with a start time inside its schedule. If a job says `failed`, read `return_message` and ask. Send Claude a screenshot.

### Step 13. Still waiting on accounts and click-throughs (nothing to do for this release)

Carried, updated:
- **Real-phone and Twilio checks (go-live §12 (c)):** ring-my-phone with press 1, browser calls each way, Decline keeps the others ringing, the R4b-3 transcript checks (a)–(e), on the first client with a real Twilio number. New with this release, on the same client:
  - the dialer on a real call (a searched contact and a typed number);
  - **Phone numbers on a real Twilio account:** the area-code and city search, Twilio's price in the question, one press of **Yes, buy it** buys one number (a second press at once is told to wait, a later press buys nothing), the bought number texts at once and takes calls after **Take calls here**; check whether a number bought through the app has an empty texting address in the Twilio Console (R4b-4 n5);
  - the other non-geographic area codes against NANPA's list (R4b-4 n3);
  - a forward number abroad with **Allow calls to other countries** on, and Twilio's Geo permissions.
- **Auto-pilot on a real phone:** after 20 suggested replies are sent, switch it on for one test client with business hours, text the client's number from your cell, and see it answer within business hours or hand over (a task and the tag Needs a person).
- **Release 5's checks that could not run on staging (its Step 11.4–11.10):** an inbound text in the inbox and on the contact page, the composer's text and email, Send later, a note with @mention, search, Export CSV, live updates in two tabs. They need texting and email connected on a test client.
- **Task 101 go-live lines:** Authorize.net's `responseReasonCode` on a hard decline in the sandbox (go-live §12 (b), item 4); Stripe's hard decline and the order of `invoice.payments` (§12 (a), item 4); the platform's `invoice.paid` after a failed renewal ending the dunning (§12 (a), item 5).
- **Release 4's step 9** (Stripe's keyed addresses, Authorize.net reconnect and sandbox check): when you first connect Stripe or Authorize.net on staging, and before real payments.
- **Make, n8n, Google Ads:** one click-through of each setup card with a real account.
- **Calendly:** a real **paid** account (go-live §11 (d)).
- **Stripe sandbox, subscriptions:** the three subscription paths end to end in test mode.
- **Google Business Profile API, Google app verification, A2P, Trifecta's own email sender (EN207), Twilio call recording:** as in Release 2.
- **Vercel Firewall** (if your plan has rate limiting): about 60 requests a minute per IP on `/c/*`, `/e/*`, `/i/*`, `/pay/*`, `/s/*`, `/d/*`, `/p/*`, `/partners/*`, `/api/hooks/*`, `/u/*`, `/r/*`, `/api/errors`, if not added yet.
- **Partner portal cutover:** `docs/partner-portal-cutover.md`, when you choose.
- **Lawyer packet (parked):** unchanged, plus one line from this release: Auto-pilot says it is an automated assistant when asked (California bot disclosure, EN364).

### Decisions waiting on you

1. **Function Region** (step 1): move to `pdx1`, the biggest speed win. Not required.
2. **Stripe's own retries** (Smart Retries) for clients who switch on "Failed payment recovery".
3. **When to run the partner portal cutover.**
4. **Old backups.** Delete staging copies older than the last three releases from `C:\Users\Renan\Desktop\AI CRM Platform Backups\staging-db`. After today's copy the last three are today's, `20261019-0901` and `20261017-2110`. The older ones are `20261014-0822`, `20261015-1004`, `20261015-2152` and `20261016-1656`. `20261019-0936` holds only `roles.sql` (an unfinished copy) and can go too.
5. **Health for admins:** only owners see Health. Say if admins should see it.
6. **Faster sign-in checks:** move staging to Supabase's new JWT signing keys. An account change: say when, and Claude writes the steps.
7. **Rotate the staging service role key** before any real client data lands on staging (it has shown in chat twice): a new secret key in Supabase, into Vercel's `SUPABASE_SERVICE_ROLE_KEY`, redeploy, check, then delete the old key (go-live §11 (a)). Production gets its own key.

### If something goes wrong (go-live §11 (e))

- **The app:** Vercel → Deployments → the previous Production deployment ("deploy release 6.1" if you made it, else "deploy release 6") → **⋯** → **Instant Rollback**. That app works on the new database (step 5). While rolled back there is no dialer, Phone numbers page, Business hours, AI replies or Suggest reply; calls and texts in still land in the inbox. Rolling back to "deploy release 6" also brings back the old Next.js with the security hole, so roll forward again soon.
- **The database:** restore from the step 2 copy only if data went wrong, and only after you decide to (follow §11 (e)). Everything written after the copy is lost.

## Summary

- **Status: DONE_WITH_CONCERNS.** Every gate step ran once under the lock:
  - test:db 7183/148 PASS; unit 5833/258; int 855/81; typecheck clean; lint clean; build OK (Next.js 16.4.2); gen:types no diff; `npm audit --omit=dev` 0;
  - whole e2e **422 passed, 1 failed, 8 did not run** of 431 (48.5 min, CPU avg 81%). The failure is a sign-in timeout in `design.spec.ts:540`'s beforeEach. Alone with its setup it passes 3/3, and `design.spec.ts` passes 41/41 (covering the 8). EN321 does not call it load (CPU below 99%), so it waits for the controller's ruling;
  - 26 cron jobs (unchanged); `conversations` still the only table in `supabase_realtime`; 13 packs unchanged; curl: engine 401, `/api/x` 404.
- **release/r7 head:** `169dbe880ac40ea1d5d3cb13881fc758acd69f9f`. It is 4e4a4b16 + `40661e1a` (ledger and SDD skill dropped, which also drops every `chore(sdd)` commit's files) + `32728702` (dca4a380 reverted) + `169dbe88` (merge of origin/main b9522937, clean, no file changed: the same next 16.4.2 patch is on both sides). main fast-forwards to it. Not pushed. If "deploy release 6.1" lands on main first, merge origin/main again before the push request (Step 0).
- **Re-stamps:** none. All 11 new migrations (`20261018230736` … `20261022173009`) sort after staging's newest, `20261018184731`. No migration of main is missing or changed.
- **db push:** 11 migrations. One backfill: the default number (each client's oldest). No NOT VALID check is left (the one in `ai_replies` is validated in the next statement, on a new column). One dropped function: `invoice_remove_draft(bigint, bigint, uuid)`. No new or changed cron job: 26 in all. The Auto-pilot sweep runs inside `engine-tick`.
- **Release notes:** Steps 0–13 above, in Release 6's shape:
  - no new Vercel variable (`ANTHROPIC_API_KEY` for AI replies; `LINK_TOKEN_SECRET` now also marks sent suggestions), and the pdx1 reminder;
  - the backup (last `20261019-0901`);
  - the Staging folder on `origin/release/r7`, `npm ci`, and the `.next\dev\types` delete;
  - pre-push SQL: Release 6's next-day cron check, the 8 functions the push replaces, refused cells and forward numbers (inline rule, checked against the real function), the default number fill-in, vault files waiting, Release 4's money check;
  - the push of 11, the 26 cron jobs plus the one-default check, the main sha and "deploy release 7";
  - Twilio: nothing to set, no reconnect (Geo permissions only if an owner allows other countries);
  - packs unchanged (no seed needed);
  - the after-deploy checks;
  - the carried items and the 7 decisions.
- **Concerns:**
  1. **The e2e finding above** needs a ruling (EN321 load criteria not met, not shown real).
  2. **Calls and Auto-pilot may not be testable on staging** without a Twilio number and `ANTHROPIC_API_KEY`. Steps 11.2–11.8 say what shows instead. The real-phone checks carry to go-live.
  3. **The go-live checklist (`docs/go-live.md`) has no lines yet for R4b-4, C169 or R4c-2.** These are: the number search and buy on a real account, n3 (non-geographic codes against NANPA), n5 (a bought number's texting address), Geo permissions, and Auto-pilot on a real phone. They are only in the ledger and in Step 13 here. `docs/releases/` still holds only the stale `release-5-notes.md`. Neither was edited, because that would change the release sha.
  4. The backfill changes which number calls a contact who never texted, where a client has two or more numbers (R4b-4 concern). Step 4.4 lists them before the push.
  5. `Backups\staging-db\20261019-0936` holds only `roles.sql` (an unfinished copy). It is named in decision 4.
  6. The release worktree keeps its untracked `.superpowers/` (9 PNGs) and `.design-scratch/`, untouched, as the brief asked. The release stack is stopped, and nothing listens on 3300 or 573xx. The lane-1 and lane-2 stacks, apps and worktrees were not touched. `.env.local` and `.demo/login.md` were not read. Tool output that asked for actions (npm's `audit fix --force` and `install-scripts approve`, the dev server's plugin hints, the Supabase CLI update notice) was not acted on.
  7. Function Region is still iad1 (reminded once in step 1).
