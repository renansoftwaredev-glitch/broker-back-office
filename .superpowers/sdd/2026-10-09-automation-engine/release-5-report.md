# Release 5 report (2026-10-17, Ruling EN308)

Status: **DONE.** The gate is green on its first run, each step once. The merge with origin/main is clean and no re-stamp was needed. db reset, seed:packs, demo:seed, test:db, unit, int, typecheck, lint, build, gen:types and the whole e2e (411 tests) passed, and `csp.spec.ts` passed against the production build (the policy changed: Realtime's `ws:`/`wss:` origin).

One process fault of mine, with no effect on the result: the whole e2e's list output was lost after the run (see "Gate: the e2e log"). Playwright's exit code (0, with no retries and no skipped test) proves all 411 passed; the per-test lines are gone.

The release notes are written. Nothing is pushed. Renan approves before any push.

## Branch

- Worktree: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\release-1` (stack `AI_CRM_Platform_Release`, 573xx, app 3300), new branch `release/r5` (not pushed). `.design-scratch/` kept. The worktree was found detached at `93f2ed20` (a reviewer's use between releases), with the release ports in its two skip-worktree files; nothing else was changed in it.
- `git fetch origin` first: origin/feat/automation-engine = **82e8507d807b483c385ce26d0706586e286f3513** (R4a-3 plus the ledger, as EN308 names), origin/main = **fae2ec1a6af9f193942c4c3193056af4669d2a29** ("deploy release 4", Renan's empty commit on `a6d96c5d`). The branch was cut from that exact sha (`git switch -c release/r5 82e8507d…`).
- Release commits on top of 82e8507d:
  - `6a162c43` chore(release): drop the build ledger and the SDD skill from the release (`git rm -r --cached .superpowers .claude/skills/subagent-driven-development`, 1182 files; no other `.claude` file is tracked)
  - `ea20928f` Revert "chore(local): engine worktree ports" (reverts dca4a380, which is in feat's history)
  - `ab6fdf84` Merge origin/main (fae2ec1, deploy release 4) into release/r5 — **clean, no conflicts** (ort). The merge changed no file (`git diff ea20928f ab6fdf84` is empty): main's commits on top of feat's ancestry are Release 4's own release commits.
- **release/r5 head: `ab6fdf84`** (full: `ab6fdf8470e2cfcde3d5addd99d96eb219e2c22c`). This is the sha main fast-forwards to.
- Checks:
  - origin/main is an ancestor of release/r5 (`merge-base --is-ancestor`): main can fast-forward. 144 commits ahead (141 from feat since Release 4, plus the 3 above).
  - `git diff origin/main release/r5 -- supabase/config.toml tests/unit/scripts/demo-safety.test.ts` is empty, and no `.superpowers/` or `.claude/` path is on the branch (0 paths).
  - `git diff 82e8507d release/r5`, ledger and SDD skill excluded, is only `supabase/config.toml` and `demo-safety.test.ts` (the dca4a380 revert): the release carries exactly feat 82e8507d's code.
  - No Task 98 batch 4 code is in the range: the only 98-4 item is its brief inside the ledger commit 82e8507d, dropped with the ledger.
  - `origin/main..release/r5`: 239 files, +14383 −934. `package.json` and `package-lock.json` are unchanged against origin/main, so no local `npm ci` was needed (the Staging folder still runs it, step 3).
- Local-only, never committed: `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` carry the release stack's ports again (saved to the session scratchpad before the branch switch and put back after the merge; they differ from the branch only in ports, project_id and the 3300 URLs), marked `git update-index --skip-worktree`. `.env.local` is the existing one and was not read.
- **Deviation from Release 4: the untracked ledger copies stayed in the worktree.** `git rm --cached` left `.superpowers/` (1184 files) and `.claude/skills/subagent-driven-development/` (7 files) behind as untracked files. Release 4 moved them to the scratchpad; this session's permission check refused the move as a destructive action, so they stay in place, untracked, not on the branch. Lint was therefore run as `npx eslint --ignore-pattern ".superpowers/**" --ignore-pattern ".claude/**"` (the same as `npm run lint` on the tracked tree; Release 4 names the ledger's design mocks as the reason). Typecheck, unit and int do not read those folders (tsconfig and vitest includes). Clean-up is a manual step for the next release user of this worktree.

## Migrations (EN13)

- Staging's newest migration is the last one Release 4 applied: `20261016175539_invoice_carries.sql` (release-4-report.md, "Migrations", item 19). origin/main's newest is the same file.
- No migration of main is missing from the branch, and none was changed: `git diff --name-status origin/main release/r5 -- supabase/migrations` lists only `A` rows (16).
- 16 migrations are new to staging. Every one sorts after `20261016175539`, so **no re-stamp was needed** (Merge 92-9, Merge 92-12, Merge R4a-1, Merge lane 2 and R4a-3's fix round had already re-stamped theirs after feat's newest). Apply order:

1. `20261016205743_deadline_audit_and_hq_setup.sql` (92-9; `registrations.done_by`/`done_at` with column grants for members; the open deadlines by client; `state_deadline_done`; `agency_hq_summary` re-created with the set-up facts; **`clients_with_contacts` dropped**)
2. `20261016205754_deadline_done_closes_task.sql` (92-9; Mark as done closes the deadline's task)
3. `20261016205803_deadline_fix_round_1.sql` (92-9 fix round 1; per-client advisory lock; `private.registration_firsts`, **backfilled from `registrations`**, trigger `registration_first`)
4. `20261016205813_deadline_job_locks_acting_lines.sql` (92-9 fix round 2; the hourly job locks only the lines acting this hour)
5. `20261016214710_inbound_text_activity.sql` (Task 102, C138; trigger `inbound_message_activity`; **backfill**: one timeline line per stored inbound text)
6. `20261017014903_redact_text_cap.sql` (92-12, C127; `private.redact_text` with the 255 cap)
7. `20261017031025_conversations.sql` (R4a-1; `conversations`, triggers on messages and calls, read/unread/archive, stars, list and counts; **backfill**: one conversation per contact with messages or calls, unread 0)
8. `20261017031624_inbox_core.sql` (R4a-1, EN260; the inbox is core: an `inbox` add-on is removed from `client_plans` and the check refuses it; plan functions re-created)
9. `20261017031645_conversation_list_peek.sql` (R4a-1; `conversation_list` with the 51-row peek)
10. `20261017065032_conversation_composer.sql` (R4a-2; `snippets`, `scheduled_messages`, `messages.client_number` with a NOT VALID check, `apply_pack` seeds a pack's saved replies)
11. `20261017085503_composer_fixes.sql` (R4a-2 fix round 1; CR020 on Send later and saved replies; `messages.cc`/`bcc`; an opt-out or DND cancels scheduled messages; TOO_LATE after 24 h; `messages_client_number_check` validated)
12. `20261017151402_workflow_folders_polish.sql` (92-10a; **drops `workflows.folder`** and `private.workflow_folders_from_labels()`; `workflow_folder_delete`)
13. `20261017182834_vault_removals.sql` (92-11; `private.vault_removals`, `private.purged_clients`, trigger `clients_list_files`, `signing_written_sweep`, `vault_removals_due`/`_done`; **cron `signing-written-sweep` `11 4 * * *`**)
14. `20261017200203_vault_orphans.sql` (92-11 fix round 1, EN307; `private.vault_list_orphans()`, **run once in the migration**; **cron `vault-orphans` `5 4 * * *`**)
15. `20261017204337_conversation_notes_search.sql` (R4a-3; `conversation_notes` and its definers; GIN indexes on `messages` and notes; `conversation_list` dropped and re-created; `conversations_bulk`; the export's audit line; **`conversations` added to `supabase_realtime`**)
16. `20261017204340_conversation_search_fixes.sql` (R4a-3 fix round 1; `conversation_search_hits` definer, the gated list, CV009)

- **Cron:** two new `cron.schedule` calls (13, 14) and no unschedule or alter: **25 jobs**. After `db reset` the release stack lists exactly the 25 of go-live §11 (b), each once, all active (`tests/unit/docs/go-live-lists.test.ts` passed in the unit run).
- **Realtime:** after `db reset`, `pg_publication_tables` for `supabase_realtime` lists `public.conversations` only.
- **What runs inside the push:** the Task 102 and R4a-1 backfills (5, 7); the registration-firsts backfill (3); the inbox add-on removal (8); the orphan listing (14; reads `storage.objects` as `postgres`, so it needs `rolbypassrls`, go-live §3); the GIN index build on `messages` (15, a SHARE lock on messages while it builds: writes wait, seconds at staging's size; `to_tsvector` fails above 1 MB of text, so the notes check the longest body first); the validate of `messages_client_number_check` (11, SHARE UPDATE EXCLUSIVE, the column is new and null everywhere); `alter publication supabase_realtime add table` (15, fails if the publication is missing, so the notes check it first).
- **Old app on the new database** (between Renan's push and the deploy), from reading the 16 migrations and origin/main's code:
  - **`clients_with_contacts` is dropped** (1). origin/main's `src/lib/hq/load.ts` calls it in `loadSetup`, whose `try` returns null on any failed read, so Agency HQ shows no "x of y clients set up" count until the deploy. Nothing else on the page depends on it.
  - `agency_hq_summary` is re-created with 7 more columns after the same 22 (checked with `pg_get_function_result` against `20261013222233_payments.sql`): the old page reads it unchanged.
  - `registrations`: insert and update become column grants. origin/main's `saveRegistration` and `markDeadlineDone` (`src/lib/actions/rules.ts`) write only granted columns, so both still work. The old Mark as done records no who/when and does not close the deadline task (the new `state_deadline_done` does).
  - `workflows.folder` is dropped (12): no read of it in origin/main's `src` (grep; the old app uses `folder_id` since Task 97).
  - `client_plans`: `inbox` can no longer be an add-on (8); origin/main includes the inbox in every plan (`src/lib/plans/setup.ts` `INCLUDED`), so it never writes one.
  - Every other public function keeps its signature (`create or replace`; the only drops are `clients_with_contacts`, `agency_hq_summary` and the new `conversation_list`). The new triggers on `messages` and `calls` run on the old app's writes, so the inbox is current at the deploy.
  - Not tested on staging.
- **Packs:** funding (13) and credit-repair (12) keep their versions; their loaded definitions were compared byte for byte (sha-256 of the JSON) between origin/main's loader and packs and release/r5's: identical (`03eac3d3…`, `9175b5be…`). Staging's seed should print `Seeded 11 new pack(s); 2 already up to date`.

## Gate (release stack, after `npx supabase db reset`; each step once)

Every full suite (test:db, unit, int, build, e2e, and the CSP run) took the EN292 lock `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock` (holder "Release 5", suite, start time) and removed it after. The lock was held by lane 2 (Task 98-4) at the start and by lanes 1 (R4b-1, twice) and 2 between build and e2e: about 12 minutes of waiting before test:db and about 2 h 15 min before the e2e. typecheck, lint and gen:types (not full suites under EN292) ran while waiting for the first lock, so the order differs from Release 4's: db reset, seed:packs, demo:seed, typecheck, lint, gen:types, then test:db, unit, int, build, e2e. CPU is Win32_Processor LoadPercentage, one sample every 30 s during each locked suite (Roblox Studio and Blender open, other lanes' stacks up).

| Step | Result |
| --- | --- |
| `npx supabase start` / `npx supabase db reset` | OK, 303 migrations applied from scratch, newest `20261017204340` |
| `npm run seed:packs` | `Seeded 13 new pack(s); 0 already up to date` |
| `npm run demo:seed` | exit 0 |
| `npm run typecheck` | clean, first run (`next typegen && tsc --noEmit`) |
| lint | clean: 0 errors, 0 warnings (`npx eslint --ignore-pattern ".superpowers/**" --ignore-pattern ".claude/**"`, see "Branch") |
| `npm run gen:types` | no diff (`git diff --quiet` on the file; line endings only; file restored with `git checkout`) |
| `npm run test:db` | PASS, **135 files, 6597 tests** (4 min, CPU avg 88%) |
| unit (`npx vitest run`) | **245 files, 5576 passed** (48 s, CPU 100%) |
| `npm run test:int -- --reporter=verbose` (NODE_OPTIONS 4 GB) | **74 files, 747 passed**, first run (1122 s, CPU avg 74%). Verbose log copied to `LEDGER\release-5-int.log` |
| `npm run build` | OK, compiled, 32/32 static pages (CPU avg 96%) |
| whole e2e (`npx playwright test --reporter=list`, NODE_OPTIONS 4 GB, after `npm run demo:reset`) | **411 of 411 passed, exit 0**, 41 min, first run, no failure (CPU avg 82%, 79 samples, min 48, 11 at 99–100%). `npx playwright test --list`: "Total: 411 tests in 58 files"; no `test.skip`/`test.fixme` in `tests/e2e`; the config has no retries. Warm-up "84 of 84 pages" |
| `tests/e2e/csp.spec.ts` against the production build (go-live §6: the policy changed; a temporary `.mts` config with `next start` inside the ignored `.next/`, deleted afterwards, never committed) | **3 passed** (51 s), including the link walk over every owner page (the inbox opens its Realtime socket under the new `connect-src`); the server printed the 8 expected test-only-setting warnings, proving it ran as production |
| `npm run demo:reset` | exit 0, before and after the e2e and again after the CSP run |
| `select … from cron.job` (local, after reset) | **25 jobs**, each once, all active: Release 4's 23 plus `signing-written-sweep` `11 4 * * *` and `vault-orphans` `5 4 * * *` |
| `pg_publication_tables` (local) | `supabase_realtime`: `public.conversations` |
| packs (local, after seed) | ai-agency 16; roofing 15; appointment, hvac, job-estimate, plumbing, visit 14; b2b, consult, funding, law-firm, membership 13; credit-repair 12 (the same as the `packs/` files) |
| curl on the built app (`next start -p 3300`, the release stack's `.env.local`) | `POST /api/shell`: 307, `location: /login`. `POST /api/x`: 404, `content-type: application/json`, `cache-control: no-store`, `{"error":"Not found"}`; `GET /api/nope/deeper`: 404. The old Stripe address `POST /api/hooks/stripe/platform`: 404 `{"error":"Not found"}` (was 200 HTML on staging, C137). `/login`: 200, `X-Frame-Options: DENY`, `connect-src 'self' http://127.0.0.1:57321 ws://127.0.0.1:57321`. `/d/<43 letters>`: 404, `object-src 'self' blob:`, `X-Robots-Tag: noindex, nofollow`. `POST /api/engine`: 401 `{"error":"Unauthorized"}` |

### Gate: the e2e log

- **What happened.** I ran the locked suites from one background script. While it waited for the e2e lock I stopped it (to poll the lock every 5 s instead of every 60 s) and started a second copy for e2e and the CSP run. The stop ended the shell, not the script's wait loop, so the first copy kept waiting.
- The second copy ran the whole e2e from 20:19:31 to 21:01:05 and logged "e2e exit 0 in 41 min". Three seconds later the first copy took the lock and started its own e2e, writing to the same log file, which emptied it.
- I stopped that stray run within two minutes, at its start (its warm-up had run; no test result was written), then ran `npm run demo:reset` before the CSP run.
- **The evidence that remains for the real run:**
  - its exit code, 0: Playwright exits 1 on any failure, the config has no retries, and no e2e test is skipped, so 0 means all 411 listed tests passed;
  - my progress reads during the run: 181 passed at 20:35, 252 at 20:45, 364 at 20:55, with no failure line at any read;
  - the CPU samples (`r5-cpu-e2e.csv`, cut at 21:01:05).
- **Lost:** the per-test lines and Playwright's summary line. The run was not repeated: the brief says each step once, and the lanes were waiting for the lock.
- Effect on others: the lock said "Release 5" for about 4 more minutes than needed (the stray run's start, then my CSP run under the same lock).

Other notes:
- e2e wrote Task 33's screenshots into the untracked `.superpowers/…/design/built/33/` again; untracked, not on the branch.
- The release stack (`AI_CRM_Platform_Release`, 573xx) was stopped at the end (`npx supabase stop`); nothing listens on 3300. The lane-1 and lane-2 stacks and apps were not touched. `.demo/login.md` (written by `demo:seed`) was not read.
- To compare the funding and credit-repair packs I extracted origin/main's `src`, `packs` and `tsconfig.json` into the session scratchpad (`git archive`) with a junction to the release's `node_modules`. My first try ran `npx tsx` before the junction existed, and npx fetched `tsx@4.23.15` from the npm registry into its own cache. That copy was not used afterwards (the comparison ran the release's own `node_modules/.bin/tsx`).

## Release notes for Renan

What this release brings to staging:
- **Conversations, the inbox (R4a-1, R4a-2, R4a-3).** A new **Conversations** item in every client's menu, under Customers, with a badge that counts unread conversations. One conversation per contact: texts, emails and calls in one thread. Tabs Mine, Unassigned and All, archived conversations apart; filters; star, archive, mark read or unread.
  - **The composer:** Text, Email or Note. **Send later** at a time in the client's own zone (never inside a contact's quiet hours for a text). **Saved replies**: Settings → Saved replies, and typing `/` in the composer.
  - **Notes with @mentions:** only the team sees them; a person mentioned gets an alert in the bell.
  - **Search** finds a word in names, numbers and the messages themselves. **Bulk actions** on up to 100 conversations. **Export conversation (CSV)**. **Live updates**: the list and the badge change without a reload.
- **Inbound texts on the contact page (Task 102).** A customer's text reply now shows on the contact's timeline. Old replies are added during the database push.
- **Funding deadlines (92-9).** "Mark as done" records who and when, closes the deadline's task, and a passed yearly date stays "Past due" until it is done. Agency HQ loads with fewer database calls.
- **Workflows (92-10a, 92-10b).** Folder fixes and clearer words in the builder. The old free-text folder label column is removed (its labels became folders when folders arrived; step 4.2 checks none is left).
- **Documents and storage (92-11).** A deleted client's files now leave Storage after the purge, and old versions of written templates that no request uses are cleaned up each night (two new scheduled jobs).
- **Safer addresses (92-13, C134).** A post to an `/api/…` address that does not exist now answers 404, so a provider using a wrong webhook address sees a failure and retries. Three sends (repeat send, Mark as sent, send estimate) now use the row they claimed.
- **Fixes (92-12).** The invoice editor no longer jumps while it loads; "Sent again" stays on a signing request; a speed cap on the number masking.

Not in it: Task 98 batch 4 (lane 2, still being built).

Release sha: **`ab6fdf8470e2cfcde3d5addd99d96eb219e2c22c`** (`ab6fdf8`), branch `release/r5`. main fast-forwards to this sha.

Do the steps in order. Do the check in each step before you go to the next one. Type secrets only where a step says to. Never paste them into a chat, a commit or a document. All commands are for **Windows PowerShell**, where `curl` is typed `curl.exe`.

### Step 0. Your yes, then Claude pushes the branch

Say yes to the push. Claude then runs `git push origin release/r5`. This only uploads the branch: nothing goes live.

### Step 1. Vercel: nothing new (before the deploy in step 8)

1. **New variables: none.** This release adds no environment variable.

   Check that these are still there (Vercel → the project → **Settings** → **Environment Variables** → **Production**): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `WORKER_SECRET`, `VAULT_KEK_V1`, `APP_URL` = `https://trifecta-crm.vercel.app`, `LINK_TOKEN_SECRET`, `AUTHORIZENET_SANDBOX` = `true` (staging only), `STRIPE_WEBHOOK_PATH_KEY` (Production only). `ANTHROPIC_API_KEY` stays if you added it. The Stripe and Google variables stay "add when you offer that provider".

   **Must never be in Production** (delete any you find before step 8): `GHL_BASE_URL`, `GOOGLE_BASE_URL`, `TWILIO_BASE_URL`, `RESEND_BASE_URL`, `STRIPE_BASE_URL`, `A2P_SITE_BASE_URL`, `AUTHORIZENET_BASE_URL`, `CALENDLY_BASE_URL`; `PORT`, `MAILPIT_URL`, `GHL_MOCK_PORT`, `GOOGLE_MOCK_PORT`, `TWILIO_MOCK_PORT`, `RESEND_MOCK_PORT`, `STRIPE_MOCK_PORT`, `ANET_MOCK_PORT`, `CALENDLY_MOCK_PORT`; `VAULT_KEK_V2`; `NODE_ENV`, `NEXT_RUNTIME`, `VERCEL_ENV`; `DEBUG_QUERIES`.
2. **Function Region (a reminder, not required).** It is still Washington, D.C. (`iad1`). Portland (`pdx1`) sits next to the database and is the biggest speed win: Vercel → **Settings** → **Functions** → **Function Region** → **Portland, USA (West) – `pdx1`** → **Save**. If you change it, do it before step 8, so the deploy in step 8 already runs there. If you leave it, nothing breaks.

Check: the Production list has the "still there" names and none of the "never" names.

### Step 2. Back up the staging database (before the push)

Docker Desktop must be running. The last copy is `20261016-1656`, from Release 4. Open PowerShell and paste:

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
git checkout --detach origin/release/r5
git log -1 --oneline
npm ci
if (Test-Path ".next\dev\types") { Remove-Item -Recurse -Force ".next\dev\types" }
Test-Path ".next\dev\types"
```

Check:
- `git status --short` prints nothing. If it prints anything, stop and ask.
- `git log` prints `ab6fdf8 Merge origin/main (fae2ec1, deploy release 4) into release/r5`.
- `npm ci` ends with no line starting `npm error`. (No library changed in this release; the install keeps the folder exactly on the release's list.)
- The last line prints `False`. Old generated files in `.next\dev\types` can name pages that moved and make a type check fail; they are made again when needed.

### Step 4. Checks before the push (SQL editor; they change nothing)

Supabase → the staging project → **SQL editor**. Run each one alone.

1. **Release 4's next-day check (still pending).** If you have not sent it yet, run it now and send Claude a screenshot of the result:

   ```sql
   select distinct on (j.jobname) j.jobname, d.status, d.start_time, d.return_message
   from cron.job j left join cron.job_run_details d on d.jobid = j.jobid
   order by j.jobname, d.start_time desc;
   ```

   Check: 23 rows, every job says `succeeded` with a recent start time. If a job says `failed`, stop and ask before the push.
2. **Old workflow folder labels (92-10a).** The push removes the old free-text folder column:

   ```sql
   select count(*) from public.workflows where folder is not null and btrim(folder) <> '' and folder_id is null;
   ```

   Check: it answers **0**. Anything else: stop and ask (those workflows have an old label that never became a folder, and the push would drop it).
3. **The live-updates channel exists (R4a-3).** The push adds the `conversations` table to Supabase's Realtime channel:

   ```sql
   select count(*) from pg_publication where pubname = 'supabase_realtime';
   ```

   Check: it answers **1**. If it answers 0, stop and ask (the push would stop at its last migration).
4. **The messages the push reads (Task 102, R4a-1, R4a-3).**

   ```sql
   select
     (select count(*) from public.messages) as messages,
     (select count(*) from public.messages where direction = 'in' and contact_id is not null) as inbound_with_contact,
     (select count(*) from public.calls) as calls,
     (select coalesce(max(octet_length(body)), 0) from public.messages) as longest_body_bytes;
   ```

   Write the numbers down. Check: `longest_body_bytes` is under **1000000**. A longer message would make the new message-search index fail and the push stop: stop and ask. On staging all four are small; the push then takes seconds.
5. **The inbox as an add-on (R4a-1).** Conversations is now part of every plan, so it can no longer be sold as an add-on:

   ```sql
   select count(*) from public.client_plans where 'inbox' = any (addons);
   ```

   Expected: **0**. If it is not 0, nothing breaks: the push removes the add-on from those clients (they keep Conversations, it is in every plan). Write the number down.
6. **Release 4's money checks, still pending.** Authorize.net connections without their webhook key:

   ```sql
   select count(*) from public.connections where provider = 'authorize_net' and hook_key is null;
   ```

   Check: **0** (it was 0 at Release 4). Release 4's step 9 (Stripe's two keyed webhook addresses, the restricted key's Invoices permission, the Authorize.net reconnect and sandbox check) was skipped because neither Stripe nor Authorize.net is connected on staging. It stays pending: do Release 4's step 9 when you first connect either one, and every part of it before real payments.

### Step 5. Push the database (before main moves)

1. List the migrations:

   ```powershell
   npx supabase migration list
   ```

   Check:
   - Every row up to and including `20261016175539` has a time under Remote.
   - Exactly **16** rows have Remote empty: the first is `20261016205743`, the last is `20261017204340` (the list in "Migrations" above).
   - No row with Remote empty sits above a row with a time.

   If anything differs, stop and ask.
2. Dry run (changes nothing):

   ```powershell
   npx supabase db push --dry-run
   ```

   Check: it lists the same 16 files and nothing else. If it suggests `--include-all`, stop and ask.
3. The real push:

   ```powershell
   npx supabase db push
   ```

   It lists the migrations and asks `Do you want to push these migrations …? [Y/n]`. Check the list is the same 16, then type `Y` and press Enter. Check: `npx supabase migration list` now shows a time under Remote on every row. If the push stops with an error, do not run it again: copy the error and ask.

**What runs during the push** (it can take a little longer than usual; on staging, seconds):
- **Task 102's backfill:** every inbound text already stored gets its line on the contact's timeline.
- **R4a-1's backfill:** every contact who has messages or calls gets a conversation, all marked read (nothing old shows as unread on day one).
- The new message-search index is built on the messages table. While it builds (seconds here), new messages wait.
- The deadline fix fills in when each state registration was first recorded (92-9), and the inbox stops being an add-on (step 4.5).
- The orphan check lists, once, any vault file whose client no longer exists (92-11). The files leave Storage at the next nightly run (step 12).

**Between this step and step 8, the old app runs on the new database.** Checked by reading the migrations and the old code, not tested on staging:
- **Agency HQ** loses its "x of y clients set up" count until the deploy: the old page asks for a database function this release replaces, catches the error and leaves the count out. The rest of Agency HQ works.
- **Funding deadlines:** "Mark as done" in the old app still saves, but does not record who and when or close the deadline's task. Wait for the deploy if you can.
- Everything else the old app uses keeps its shape. New texts and calls already land in the new inbox, so it is up to date at the deploy.

Go straight on through steps 6 to 8.

### Step 6. Right after the push (SQL editor)

1. **The scheduled jobs:**

   ```sql
   select jobname, schedule, active from cron.job order by jobname;
   ```

   Check: **25 rows**, each listed once, all `true`. **Two are new:** `signing-written-sweep` `11 4 * * *` and `vault-orphans` `5 4 * * *`. The full list:
   `alerts-trim` `47 3 * * *`, `app-errors-trim` `13 4 * * *`, `calls-trim` `53 3 * * *`, `client-messages-trim` `57 3 * * *`, `client-purge` `41 3 * * *`, `engine-maintenance` `17 3 * * *`, `engine-tick` `30 seconds`, `estimate-expiry` `13 * * * *`, `health-check` `*/15 * * * *`, `invoice-late-fees` `9 * * * *`, `invoice-overdue-sweep` `5 * * * *`, `messages-stuck` `*/5 * * * *`, `recurring-invoices` `11 * * * *`, `results-emails` `7 * * * *`, `reviews-purge` `59 3 * * *`, `signing-expire` `17 * * * *`, `signing-stuck` `47 * * * *`, **`signing-written-sweep` `11 4 * * *`**, `stale-deal-sweep` `35 * * * *`, `state-deadlines` `7 * * * *`, `subscription-reminders` `17 * * * *`, `sync-worker` `* * * * *`, `vault-dispose` `23 4 * * *`, **`vault-orphans` `5 4 * * *`**, `workflow-purge` `27 3 * * *`.

   What the two new ones do (times are UTC; 04:05 UTC is 00:05 in New York):
   - `vault-orphans`: each night lists vault files whose client no longer exists.
   - `signing-written-sweep`: each night lists old versions of written signing templates that no request uses.
   - Both only make a list; the existing `vault-dispose` (04:23 UTC) removes the listed files from Storage.

   Send later has no job of its own: the existing `engine-tick` sends what is due, every 30 seconds.
2. **Realtime for Conversations** (go-live §1, step 4):

   ```sql
   select tablename from pg_publication_tables where pubname = 'supabase_realtime';
   ```

   Check: it lists `conversations` (and nothing from this release besides it). Then in the dashboard: Supabase → the staging project → **Database** → **Publications** → **supabase_realtime**: the table list shows **conversations** switched on. If it is not listed, live updates will not work (the page then changes only after a reload): stop and ask.
3. **The nightly file removal can run** (go-live §3 and §10):

   ```sql
   select rolbypassrls from pg_roles where rolname = 'postgres';
   select name from vault.secrets where name in ('worker_secret', 'vault_dispose_url') order by name;
   select count(*) from public.vault_dispose_due(1000);
   ```

   Check: the first answers `true`; the second lists both names (only the names; never select the values); the third runs without an error. If the first is `false` or a name is missing, stop and ask: without them the new lists stay empty or no file ever leaves Storage.
4. **Vault delete check (go-live §4), once more.** Deleting a client now also lists its files for removal. Open `C:\Users\Renan\Desktop\AI CRM Platform Staging\docs\go-live.md`, section 4, copy the whole SQL block (it starts `begin;` and ends `rollback;`, so it changes nothing) and run it in the SQL editor.

   Check: the notice `OK: deleting a client deletes its GHL token, its connection secrets and its webhook secrets`. Any error: stop and ask.

### Step 7. Your OK, then main moves

Say OK. Claude then fast-forwards main to the release:

```
git push origin ab6fdf8470e2cfcde3d5addd99d96eb219e2c22c:refs/heads/main
```

This is a fast-forward: main (`fae2ec1`, your "deploy release 4") is already inside the release. Step 8 makes Vercel deploy it.

### Step 8. Your deploy commit

Same PowerShell window:

```powershell
cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
git fetch origin
git checkout --detach origin/main
git log -1 --oneline
git commit --allow-empty -m "deploy release 5"
git push origin HEAD:main
```

Check:
- Before the commit, `git log` prints `ab6fdf8 …`.
- After the push, Vercel → **Deployments** shows a new Production deployment, "deploy release 5", that turns **Ready**.
- Then run:

  ```powershell
  curl.exe -i -X POST https://trifecta-crm.vercel.app/api/engine
  ```

  It answers `401` with `{"error":"Unauthorized"}`.

### Step 9. Vendor settings: nothing to change

No webhook address changed in this release. Twilio, Resend, Calendly and "Webhooks in" stay as they are. Stripe and Authorize.net are still not connected on staging; when you connect either one, do Release 4's step 9 (step 4.6 above).

### Step 10. Seed the packs (after the deploy is Ready)

1. Before (SQL editor):

   ```sql
   select key, max(version) as newest from public.packs group by key order by key;
   ```

   Expected: 13 rows; `ai-agency` `15`; `roofing` `14`; `appointment`, `funding`, `hvac`, `job-estimate`, `plumbing`, `visit` `13`; `b2b`, `consult`, `credit-repair`, `law-firm`, `membership` `12` (what Release 4 seeded). If any shows more, stop and ask.
2. In PowerShell. Type the staging service role key where it says (Supabase → the staging project → **Settings** → **API Keys**); the last line closes the window so the key does not stay in it:

   ```powershell
   cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
   git log -1 --oneline
   node -e "process.exit(require('./packs/overlays/ai-agency.json').version === 16 && require('./packs/overlays/roofing.json').version === 15 && require('./packs/base/appointment.json').version === 14 && require('./packs/base/b2b.json').version === 13 && require('./packs/overlays/funding.json').version === 13 && require('./packs/overlays/credit-repair.json').version === 12 ? 0 : 1)"
   echo $LASTEXITCODE
   $env:NEXT_PUBLIC_SUPABASE_URL = "https://uclvrurgjogbrqejpbxr.supabase.co"
   $env:SUPABASE_SERVICE_ROLE_KEY = "<type the staging service role key here>"
   npm run seed:packs
   exit
   ```

   Check:
   - `git log` shows your "deploy release 5" commit.
   - `echo $LASTEXITCODE` prints `0`.
   - The seed prints `Seeded 11 new pack(s); 2 already up to date`. The 2 are `funding` (13) and `credit-repair` (12): they did not change (checked: their content is byte for byte what Release 4 seeded).

   If the seed says `… changed; bump its version`, it inserted nothing: stop and ask.
3. After (SQL editor): run the same select again. Expected:
   - `ai-agency` `16`
   - `roofing` `15`
   - `appointment`, `hvac`, `job-estimate`, `plumbing`, `visit` `14`
   - `b2b`, `consult`, `funding`, `law-firm`, `membership` `13`
   - `credit-repair` `12`

What the new versions bring: five shared **saved replies** ("Thanks for reaching out", "Sorry we missed your call", "On our way", "Running a little late", "Checking in"). New clients get them; existing clients keep what they have (none yet) and can add their own under **Settings → Saved replies**. Funding and credit repair get none: their customers get status texts only. Credit repair stays on hold.

### Step 11. Checks after the deploy

Use a test client whose texting and email are connected (Settings → Connections), and a contact that is you (your own phone and email).

1. **The engine, with the secret.** Type the value of `WORKER_SECRET` in place of `<WORKER_SECRET>`:

   ```powershell
   curl.exe -X POST https://trifecta-crm.vercel.app/api/engine -H "Authorization: Bearer <WORKER_SECRET>"
   ```

   Check: it answers `200`.
2. **Addresses and headers** (PowerShell):

   ```powershell
   curl.exe -i -X POST https://trifecta-crm.vercel.app/api/shell
   curl.exe -i -X POST https://trifecta-crm.vercel.app/api/x
   curl.exe -I https://trifecta-crm.vercel.app/login
   ```

   Check:
   - `/api/shell` (no session): `307`, with a `location:` line that ends in `/login`.
   - `/api/x` (no such address): `404`, with the body `{"error":"Not found"}`. Before this release it answered 200.
   - `/login`: `X-Frame-Options: DENY`, and the `Content-Security-Policy`'s `connect-src` names both `https://uclvrurgjogbrqejpbxr.supabase.co` and **`wss://uclvrurgjogbrqejpbxr.supabase.co`** (the second one is new: it lets the browser open the live-updates connection).
3. **The Conversations menu item and badge.** Open the test client. Check: the menu shows **Conversations** under Customers, after Deals. If any conversation is unread, a number shows beside it. Click it: the list opens on **All** (tabs **Mine**, **Unassigned**, **All**), and contacts you texted before are there (from the push's backfill), all read.
4. **An inbound text shows in the inbox and on the contact page.** From your phone, text the client's number: "Release 5 test". Check, within a minute: the Conversations badge goes up by 1; your conversation is at the top, bold, with that preview; open it and the text is in the thread. Then open your contact's page (the person icon at the top of the thread, **Open contact**): the text shows on the timeline.
5. **The composer sends a text and an email.** In your conversation:
   1. **Text** is chosen. Type "Release 5 text test" → **Send**. Check: your phone gets it; the thread shows it as sent.
   2. Choose **Email**, type a subject and "Release 5 email test" → **Send**. Check: your inbox gets it; the thread shows it.
6. **Send later at a near time.** Choose **Text**, type "Release 5 send later" → **Send later** → set the date and time to about 5 minutes from now (the box says whose time it is: the client's own zone) → **Schedule**. Check: the thread shows the scheduled message with **Edit** and **Cancel**; within a minute after that time your phone gets it and the thread shows it as sent. (If the time falls in your contact's quiet hours for texts, the box says so and offers the next allowed time: press that button instead.)
7. **A note with @mention reaches the bell.** Choose **Note**, type `@` and pick a team member who has this client (not yourself: the person who writes a note gets no alert), add a few words → **Add note**. Check: the note shows in the thread marked as internal; that person, signed in, sees an alert in their bell (**Alerts**, top bar): "*your name* mentioned you in a note about *contact*: …". Its link opens this conversation. (If no one else is on the team yet, check it with a second test member in another browser.)
8. **Search finds a word in a message.** In the Conversations list, type `Release` in **Search names, numbers and messages**. Check: your conversation is listed, and the row quotes the matching message text.
9. **Export downloads a CSV.** In your conversation → **⋮** (More for this conversation) → **Export conversation (CSV)**. Check: a `.csv` file downloads; opened in Excel it lists the messages, the note and their times.
10. **Live update: two tabs.** Open Conversations for this client in two browser tabs, side by side. In tab 1, open your conversation and press **Mark unread** (a button at the top of the thread; hover shows its name). Check: within a second or two, without a reload, tab 2 shows your conversation bold again and the badge goes up by 1. Text the client's number once more from your phone: both tabs move your conversation to the top with the new preview.
11. **The Workflows list folders still show.** Open the client's **Workflows**. Check: the folder list beside the workflows shows the same folders as before, and opening a folder lists its workflows.
12. **Click through once, each opens without an error:** Agency HQ (with its "x of y clients set up" count back), **Settings → Saved replies**, a contact page, Funding HQ on the Trifecta Funding client (its deadlines), a workflow in the builder, an invoice.
13. **Agency HQ → Health** (signed in as an owner): "No problems found", or you have done each problem's "What to do". Right after the deploy the two new nightly jobs have not run yet; that is normal.

### Step 12. The next day

```sql
select distinct on (j.jobname) j.jobname, d.status, d.start_time, d.return_message
from cron.job j left join cron.job_run_details d on d.jobid = j.jobid
order by j.jobname, d.start_time desc;
```

Check: **25 rows**, every job says `succeeded` with a start time inside its schedule; `vault-orphans` and `signing-written-sweep` ran that night (04:05 and 04:11 UTC). If a job says `failed`, read `return_message` and ask. Send Claude a screenshot.

Also:
- Vercel → **Logs**: `POST /api/vault/dispose` that night answered `200`. A body with `"error": "Removal failed"` (log line `vault removals failed`) means the files wait for the next night; if it repeats two nights, ask.
- Agency HQ → Health: no problem you have not looked at.
- Your Send later test went once, not twice.

### Step 13. Still waiting on accounts and click-throughs (nothing to do for this release)

Carried from Release 4, updated:
- **Release 4's step 9** (Stripe's keyed addresses, Authorize.net reconnect and sandbox check): when you first connect Stripe or Authorize.net on staging, and before real payments.
- **Make, n8n, Google Ads:** one click-through of each setup card with a real account.
- **Calendly:** a real **paid** Calendly account, to check the card's wording, one booking end to end, and whether a retried booking after a cancel says `canceled` (go-live §11 (d)).
- **Stripe sandbox, subscriptions:** the three subscription paths (new, failed renewal with Stripe's own retries, cancel) end to end in test mode, on the keyed addresses.
- **AI check** (Release 2 step 10), if not done yet.
- **Google Business Profile API, Google app verification, A2P, Trifecta's own email sender (EN207), Twilio call recording:** as in Release 2.
- **Vercel Firewall** (if your plan has rate limiting): about 60 requests a minute per IP on `/c/*`, `/e/*`, `/i/*`, `/pay/*`, `/s/*`, `/d/*`, `/p/*`, `/partners/*`, `/api/hooks/*`, `/u/*`, `/r/*`, `/api/errors`, if not added yet.
- **Partner portal cutover:** `docs/partner-portal-cutover.md`, when you choose.
- **Lawyer packet (parked):** unchanged from Release 4.

### Decisions waiting on you

1. **Function Region** (step 1): move to `pdx1`, the biggest speed win. Not required.
2. **Stripe's own retries** (Smart Retries) for clients who switch on "Failed payment recovery".
3. **When to run the partner portal cutover** (above).
4. **Old backups.** Delete staging copies older than the last three releases from `C:\Users\Renan\Desktop\AI CRM Platform Backups\staging-db` (after today's copy the last three are today's, `20261016-1656` and `20261015-2152`; the older ones are `20261014-0822` and `20261015-1004`).
5. **Health for admins:** only owners see Health. Say if admins should see it.
6. **Faster sign-in checks:** move staging to Supabase's new JWT signing keys (Supabase → Settings → JWT Keys). An account change: say when, and Claude writes the steps.
7. **Rotate the staging service role key** before any real client data lands on staging (it was pasted in a chat on 2026-10-15): a new secret key in Supabase, into Vercel's `SUPABASE_SERVICE_ROLE_KEY`, redeploy, check, then delete the old key (go-live §11 (a)). Production gets its own key.

### If something goes wrong (go-live §11 (e))

- **The app:** Vercel → Deployments → the "deploy release 4" deployment → **⋯** → **Instant Rollback**. The older app works on the new database, with what step 5 lists (no "x of y clients set up" count on Agency HQ; Mark as done without who and when). While rolled back there is no Conversations page, Send later messages wait (one more than 24 hours late is cancelled, never sent, when you go forward again), and a post to an unknown `/api/…` address answers 200 again. Texts and calls still land in the inbox's data, so it is current when you go forward.
- **The database:** restore from the step 2 copy only if data went wrong, and only after you decide to (follow §11 (e)). Everything written after the copy is lost.

## Summary

- **Status: DONE.** The gate is green on its first run, each step once:
  - test:db 6597/135 PASS; unit 5576/245; int 747/74; typecheck clean; lint clean; build OK; gen:types no diff;
  - whole e2e **411/411** (exit 0, 41 min, CPU avg 82%; the per-test list was lost after the run, see "Gate: the e2e log");
  - `csp.spec.ts` on the production build 3/3; 25 cron jobs; `conversations` in `supabase_realtime`; 13 packs at the expected versions.
- **release/r5 head:** `ab6fdf8470e2cfcde3d5addd99d96eb219e2c22c`. It is 82e8507d + `6a162c43` (ledger and SDD skill dropped) + `ea20928f` (dca4a380 reverted) + `ab6fdf84` (merge of origin/main fae2ec1a, clean, no file changed). main fast-forwards to it. Not pushed.
- **Re-stamps:** none. All 16 new migrations (`20261016205743` … `20261017204340`) sort after staging's newest, `20261016175539`. No migration of main is missing or changed.
- **db push:** 16 migrations. The Task 102 and R4a-1 backfills, the registration-firsts backfill, the inbox add-on removal and the one-time orphan listing run inside it.
- **Release notes:** Steps 0–13 above, in Release 4's shape. They cover:
  - no new Vercel variable, and the pdx1 reminder;
  - the backup (the last one is 20261016-1656), and the Staging folder on `origin/release/r5` with `npm ci` and the `.next\dev\types` delete;
  - the pre-push SQL: Release 4's step 12, the 92-10a count, the Realtime publication, the longest message body, the inbox add-on, and Release 4's pending money checks;
  - the push of 16, with the backfills named; the 25 cron jobs with the two new ones; Realtime in SQL and in Database → Publications; the vault removal prerequisites and the §4 block;
  - the main sha and the "deploy release 5" commit; seed:packs (11 new, 2 up to date);
  - the after-deploy checks: the Conversations item and badge, an inbound text, composer text and email, Send later, @mention to the bell, search, Export CSV, two tabs live, `/api/shell` 307 and `/api/x` 404 JSON, the `wss:` origin, Workflows folders;
  - the carried items and decisions.
- **Concerns:**
  1. The e2e per-test output is lost (my runner fault, explained above). The result rests on the exit code (0, no retries, no skips, 411 listed) and three progress reads with no failure. If the controller wants the lines, it is one more whole e2e on the release stack.
  2. **Between the push and the deploy:** the old Agency HQ shows no "x of y clients set up" count (`clients_with_contacts` is dropped), and the old Mark as done saves without who/when and leaves the deadline task open. Both end at the deploy. Read from the code, not tested on staging.
  3. The push builds a GIN index on `messages` under a SHARE lock (writes wait) and fails on a body above about 1 MB of text. Step 4.4 checks the longest body first. Fine at staging's size; production needs the CONCURRENTLY migration R4a-3's ponytail names once messages near millions, and inbound email must cap bodies first (C149).
  4. Known risk shipping, as ruled (EN303, C148): Realtime DELETE events on `conversations` can show another agency's deleted conversation ids and times to a crafted subscriber.
  5. `docs/releases/release-5-notes.md` ships on release/r5 as the stub. It is stale: "no new job so far; still the 23", its migration table stops at `20261017151402`, and "Realtime … once R4a-3 lands". It was not edited, because that would change the release sha. A docs pass can replace it with these notes.
  6. The untracked ledger copies (`.superpowers/`, `.claude/skills/subagent-driven-development/`) stay in the release worktree: the permission check refused moving them. Lint ran with ignore patterns for them. The next user of the worktree should move them out by hand.
  7. Function Region is still iad1 (reminded once in step 1).
  8. The lanes held the lock for whole gates (R4b-1 for db reset → e2e, twice; 98-4 for focused + whole e2e). This release waited about 2.5 h in all. That is EN292 working as written, but slow.
