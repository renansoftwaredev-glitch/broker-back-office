# Release 6 report (2026-10-18, Ruling EN338)

Status: **DONE.** The gate is green on its first run, each step once. The merge with origin/main is clean and no re-stamp was needed. db reset, seed:packs, demo:seed, typecheck, lint, gen:types, test:db, unit, int, build and the whole e2e (420 of 420) passed, and `csp.spec.ts` passed against the production build (the policy changed again: the browser dialer's Twilio hosts, `media-src`, and a `Permissions-Policy` for the microphone).

The release notes are written. Nothing is pushed. Renan approves before any push.

## Branch

- Worktree: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\release-1` (stack `AI_CRM_Platform_Release`, 573xx, app 3300), new branch `release/r6` (not pushed). `.design-scratch/` kept. The worktree was on `release/r5` (`ab6fdf84`), with the release ports in its two skip-worktree files.
- `git fetch origin` first: origin/feat/automation-engine = **66330ff5d16332541070f841d022d2ef9afa023f** (Task 101 re-review O-1, as EN338 names), origin/main = **8936e227dbe2bb24007827018109672cacf0d4f8** ("deploy release 5", Renan's empty commit on `ab6fdf84`). The branch was cut from that exact sha (`git switch -c release/r6 66330ff5…`).
- **The untracked ledger copies are out of the worktree.** The R5 prep left `.superpowers/` (1184 files) and `.claude/skills/subagent-driven-development/` (7 files) untracked in the worktree; they blocked the switch ("untracked working tree files would be overwritten"). I moved them (not deleted) to the session scratchpad `…\scratchpad\r6-untracked-r5-ledger\`. After the `git rm --cached` below, the newer untracked copies (1241 + 7 files) were moved the same way to `…\scratchpad\r6-untracked-r6-ledger\`. So lint ran as plain `npm run lint` this time, and the next release prep can switch branches without the step.
- Release commits on top of 66330ff5:
  - `746fd048` chore(release): drop the build ledger and the SDD skill from the release (`git rm -r --cached .superpowers .claude/skills/subagent-driven-development`, 1248 files; no other path)
  - `0f17daa0` Revert "chore(local): engine worktree ports" (reverts dca4a380, which is in feat's history)
  - `f257f3e9` Merge origin/main (8936e22, deploy release 5) into release/r6 — **clean, no conflicts** (ort). The merge changed no file (`git diff 0f17daa0 f257f3e9` is empty): main's commits on top of feat's ancestry are Release 5's own release commits and the empty deploy commit.
- **release/r6 head: `f257f3e9`** (full: `f257f3e960e31e1d82b5e021e2ca1ae99ccda9f1`). This is the sha main fast-forwards to.
- Checks:
  - origin/main is an ancestor of release/r6 (`merge-base --is-ancestor`): main can fast-forward. 73 commits ahead (70 from feat since Release 5, plus the 3 above).
  - `git diff origin/main release/r6 -- supabase/config.toml tests/unit/scripts/demo-safety.test.ts` is empty; no `.superpowers/` or `.claude/` path is on the branch (0 paths).
  - `git diff 66330ff5 release/r6`, ledger and SDD skill excluded, is only `supabase/config.toml` and `demo-safety.test.ts` (the dca4a380 revert): the release carries exactly feat 66330ff5's code.
  - No R4c-1 code is in the range: `f840c5ae`, `eaf87aa9` and `9ef12fc0` (lane 1's local R4c-1 commits) are not ancestors of release/r6.
  - `origin/main..release/r6`: 229 files, +11665 −878.
  - **`package.json` and `package-lock.json` changed**: one new library, `@twilio/voice-sdk` `2.18.5` (R4b-2, the browser dialer). `npm ci` was run in the release worktree before the gate (exit 0); the Staging folder runs it in step 3.
- Local-only, never committed: `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` carry the release stack's ports again (saved to the scratchpad before the switch, put back after the merge; compared with the branch's versions: they differ only in ports, project_id and the 3300 URLs), marked `git update-index --skip-worktree`. `.env.local` is the existing one and was not read.

## Migrations (EN13)

- Staging's newest migration is the last one Release 5 applied: `20261017204340_conversation_search_fixes.sql` (release-5-report.md). origin/main's newest is the same file.
- No migration of main is missing from the branch, and none was changed: `git diff --name-status origin/main release/r6 -- supabase/migrations` lists only `A` rows (12).
- 12 migrations are new to staging, as the brief expects. Every one sorts after `20261017204340`, so **no re-stamp was needed**. Apply order:

1. `20261017212339_calls_outbound.sql` (R4b-1; `user_call_settings` with RLS; `calls.placed_by`, `status`, `out_key_sha256`, `outcome_by`, `outcome_at`; **check `calls_outcome_choice` added validated** on the existing `calls.outcome` column (the five outcomes); index `calls_out_live_idx`; `call_start`, `call_connect`, `call_outcome_set`; `call_record`, `call_preview`, `send_gate`, `enrollment_from_call`, `calls_trim` re-created, same signatures)
2. `20261018012623_calls_browser.sql` (R4b-2; `calls.way`, `calls.answered_by`; **backfill `update calls set way = 'phone' where direction = 'out'`**; `call_start` dropped (5 args) and re-created with `p_way`; `call_browser_members`; `private.voice_leases`; `call_voice_claim`, `call_voice_store`; `twilio_disconnected` re-created)
3. `20261018172436_call_transcripts.sql` (R4b-3; table `call_transcripts`, RLS; no function)
4. `20261018184723_call_transcripts_switch.sql` (R4b-3 fix round 1, EN325/EN326; `phone_numbers.transcribe_calls` default true; **hipaa backfill `update phone_numbers set transcribe_calls = false where private.pack_hipaa(client_id)`**; trigger `phone_numbers_transcribe_default`; **`number_calls_set` dropped (10 args) and re-created with a trailing `p_transcribe_calls default null`**)
5. `20261018184724_invoice_reminder_catch_up.sql` (Task 101 item 1; `engine_match_events` re-created; `private.invoice_catch_up_sweep()`; **cron `invoice-catch-up` `23 * * * *`**)
6. `20261018184725_invoice_deposit.sql` (item 2; `invoices.deposit boolean not null default false` (a default, no update); `payment_effects` re-created)
7. `20261018184726_estimate_viewed.sql` (item 3; `estimate_viewed(text)`)
8. `20261018184727_appointment_cancelled_late.sql` (item 4; `engine_appointment_events` re-created: a cancellation's event carries `match.late`)
9. `20261018184728_digest_content.sql` (item 6; **`client_daily_digest(bigint, date)` dropped** and re-created with two more columns, `collected_cents` and `replies_waiting`)
10. `20261018184729_card_unusable.sql` (item 7; `invoices.card_unusable_at`; trigger `payment_card_unusable` on payments)
11. `20261018184730_agency_payment_received.sql` (item 9; `billing_payment_received(text, text)`)
12. `20261018184731_subscription_plan_ref.sql` (item 10; `subscriptions.plan_ref`; **`subscription_from_provider` dropped (17 args)** and re-created with a trailing `p_plan_ref default null`)

- **No NOT VALID check** in the 12 (grep: none). The one check added to an existing column with rows is `calls_outcome_choice` (1), validated at once: a stored `calls.outcome` outside the five would stop the push at migration 1. origin/main's code never writes `calls.outcome` (its voice route sends `call_record` no `outcome`), so it should be empty everywhere; step 4.2 checks it.
- **Dropped functions** and what the drops need: `call_start` (created in 1, dropped in 2: new to staging), `number_calls_set` (4), `client_daily_digest` (9), `subscription_from_provider` (12). Each `drop function` names exact argument types, so it fails if staging's function differs. `db reset` applied main's 303 migrations and then these drops without an error, which proves main's migrations produce exactly these signatures; step 4.3 checks staging has them.
- **Cron:** one new `cron.schedule` (5) and no unschedule or alter: **26 jobs**. After `db reset` the release stack lists exactly the 26 of go-live §11 (b), each once, all active (`tests/unit/docs/go-live-lists.test.ts`, the drift test, runs in unit).
- **Realtime:** unchanged; after `db reset`, `supabase_realtime` lists `public.conversations` only.
- **What runs inside the push:** the two backfills: `calls.way` = 'phone' on every call out already stored (R4b-2; step 4.4 counts them), and the hipaa switch (R4b-3; numbers of a client on a hipaa pack start with "Write out recorded calls and voicemails" off). **Task 101 has no backfill**: its new columns take a default (`deposit` false) or stay empty (`card_unusable_at`, `plan_ref`); the catch-up job only acts on a workflow whose "Invoice sent" trigger asks for open invoices, which only the new app can set. The `calls_outcome_choice` validation scans `calls` (seconds at staging's size).
- **Old app on the new database** (between Renan's push and the deploy), from reading the 12 migrations and origin/main's code:
  - `number_calls_set` and `subscription_from_provider` gain one trailing argument with a default: origin/main's named-argument calls (`src/lib/actions/connections.ts` 1211, `src/lib/payments/subscriptions.ts` 11) resolve to the new functions and leave the new value unchanged. Saving a number's call settings and the Stripe subscription mirror keep working.
  - `client_daily_digest` returns two more columns after the same five: origin/main's digest (`src/lib/automation/executors.ts` 193) reads its five by name.
  - `call_start`, `call_connect`, `call_outcome_set`, `call_voice_*`, `estimate_viewed`, `billing_payment_received` are new; origin/main calls none of them.
  - Every re-created function keeps its signature (`create or replace`). The new triggers (`payment_card_unusable`, `phone_numbers_transcribe_default`) run on the old app's writes harmlessly: old failure codes never end in `CARD_UNUSABLE`.
  - Not tested on staging.
- **Packs:** Task 101 bumped all 13, one past Release 5's (checked against origin/main's `packs/` files): appointment 15, b2b 14, consult 14, job-estimate 15, membership 14, visit 15, ai-agency 17, credit-repair 13, funding 14, hvac 15, law-firm 14, plumbing 15, roofing 16. Staging's seed should print `Seeded 13 new pack(s); 0 already up to date`.

## Gate

Release stack, after `npx supabase db reset`; each step once. typecheck, lint and gen:types (not full suites) ran at 20:20–20:27 while lane 1 held the lock. The locked suites ran from one background script that took `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\e2e.lock` with an **exclusive create** (`[IO.File]::Open(…, CreateNew)`, retried every 15 s while it existed; never overwritten), wrote "holder: Release 6 (release/r6, release-1 worktree, 573xx/3300)", checked before each suite that the lock still named it, and removed it only at the end when every step had passed and it still named Release 6. The lock was held by lane 1 (R4c-1, from 20:15) and then lane 2 (C142, from 21:40); Release 6 took it at **22:58:27**, about 2.5 h after it started waiting, and removed it at **00:04:50**. Lane 1 took it next (R4c-1 rebase gate). CPU is Win32_Processor LoadPercentage, one sample every 30 s during each locked suite.

| Step | Result |
| --- | --- |
| `npm ci` (release worktree; `@twilio/voice-sdk` is new) | exit 0 |
| `npx supabase start` / `npx supabase db reset` | OK, **315 migrations** applied from scratch (Release 5's 303 + 12), newest `20261018184731` |
| `npm run seed:packs` | `Seeded 13 new pack(s); 0 already up to date` |
| `npm run demo:seed` | exit 0 |
| `npm run typecheck` | clean (`next typegen && tsc --noEmit`) |
| `npm run lint` | clean, exit 0 (plain `eslint`: the ledger copies were moved out, see "Branch") |
| `npm run gen:types` | no diff (`git diff --quiet` with autocrlf; line endings only; file restored with `git checkout`) |
| `npm run test:db` | PASS, **140 files, 6841 tests** (3.4 min, CPU avg 62%) |
| unit (`npx vitest run`) | **253 files, 5713 passed** (0.5 min); includes `go-live-lists.test.ts` (the cron drift test) |
| `npm run test:int -- --reporter=verbose` (NODE_OPTIONS 4 GB) | **78 files, 788 passed** (18.0 min, CPU avg 65%). Verbose log copied to `LEDGER\release-6-int.log` |
| `npm run build` | OK, compiled, 34/34 static pages (1.1 min, CPU avg 84%) |
| `npm run demo:reset` | exit 0, before and after the e2e and after the CSP run |
| whole e2e (`npx playwright test --reporter=list`, NODE_OPTIONS 4 GB) | **420 passed (41.7 min), exit 0**, first run, no failure (CPU avg 79%, 81 samples, min 31, 10 at 99–100%). `npx playwright test --list`: "Total: 420 tests in 61 files"; no `test.skip`/`test.fixme` in `tests/e2e`; the config has no retries. The full list output is kept this time (scratchpad `r6-logs\e2e.log`, 420 `ok` lines) |
| `tests/e2e/csp.spec.ts` against the production build (go-live §6: the policy changed; a temporary `.next/r6-csp.config.mts` with `next start -p 3300`, deleted afterwards, never committed) | **3 passed** (46 s), including the link walk over every owner page; the server printed the **9** expected test-only-setting warnings (Release 5's 8 plus `ANTHROPIC_BASE_URL`), proving it ran as production |
| `select … from cron.job` (local, after reset) | **26 jobs**, each once, all active: Release 5's 25 plus `invoice-catch-up` `23 * * * *` |
| `pg_publication_tables` (local) | `supabase_realtime`: `public.conversations` (unchanged) |
| packs (local, after seed) | ai-agency 17; roofing 16; appointment, hvac, job-estimate, plumbing, visit 15; b2b, consult, funding, law-firm, membership 14; credit-repair 13 (the same as the `packs/` files) |
| curl on the built app (`next start -p 3300`, the release stack's `.env.local`) | `POST /api/shell`: 307, `location: /login`. `POST /api/x`: 404, `content-type: application/json`, `cache-control: no-store`, `{"error":"Not found"}`. `POST /api/engine`: 401 `{"error":"Unauthorized"}`. `/login`: 200, `X-Frame-Options: DENY`, **`Permissions-Policy: microphone=(self)`**, CSP with `media-src 'self' https://sdk.twilio.com` and `connect-src` naming the Supabase origin (http and ws), `wss://voice-js.{roaming, ashburn, umatilla, sao-paulo, frankfurt, dublin, sydney, singapore, tokyo}.twilio.com`, `https://eventgw.twilio.com`, `https://eventgw.{au1,ie1,us1}.twilio.com`, `https://sdk.twilio.com`. New routes unsigned: `POST /api/hooks/twilio/transcript` 403; `POST /api/hooks/twilio/voice/out` (no call key) 404 |

Other notes:
- **A logging fault of mine, no effect on the result.** A `tail -F` I had left on the gate script's own log held the file without write sharing, so the script's first two log lines ("lock taken", "start testdb") failed to write. The times above come from the lock file's start line (22:58:27) and the test:db log's creation (22:58:28). I stopped that `tail`; every later line was written.
- e2e wrote 9 of Task 33's screenshots into an untracked `.superpowers/…/design/built/` in the release worktree again; untracked, not on the branch.
- The release stack was stopped at the end (`npx supabase stop`); nothing listens on 3300. The lane-1 and lane-2 stacks, apps and worktrees were not touched. `.env.local` and `.demo/login.md` were not read.

## Release notes for Renan

What this release brings to staging:
- **Calls (R4b-1, R4b-2, R4b-3).**
  - **Settings → My calls** (each person's own, on every client): how you take calls (**My phone**, **Browser** or **Both**) and your cell.
  - **Call** on a contact and in a conversation: with **My phone**, the app rings your cell first; you answer and press 1, and it connects you to the contact from the business number. With **Browser**, you talk through the computer's microphone, and calls to the business ring in the app while that business is open.
  - Calls show in the conversation thread. After a call you pick its outcome (Connected, Left voicemail, No answer, Wrong number, Booked), and a new workflow trigger, **After a call**, starts on it.
  - A recorded call or a voicemail is written out by the client's own Twilio account, with a three-line AI summary (Wanted, Agreed, Next step). Each number has a switch, **Write out recorded calls and voicemails** (on by default; off for healthcare clients). Twilio bills it to the client's own account, about $0.024 a minute [A].
- **Settings and agency pages (Task 98-4).** Clients list with a row menu, the **Audit log by day** in sentences, State rules as a table, Pipelines stages with a handle and a menu, one row per connection, **Plans and prices** as plan summaries with a save bar.
- **Workflow templates (Task 101).** Reminders for invoices already open when the reminders are switched on (a new hourly job), deposit invoices that never ask for a review, **Call when an estimate is opened**, **Fill a late cancellation**, **Tell the team about a low-star review**, a daily summary with money in and replies waiting, a hard card decline that stops the retries and asks for another card, a client's payment to the agency ending the dunning, and a plan change that ends only the plan it replaces.
- **Fixes (C152, C154, C158).** The composer's cursor, typing in other alphabets (IME), clearer browser error messages.

Not in it: R4c-1, Suggest reply (lane 1, still being built).

Release sha: **`f257f3e960e31e1d82b5e021e2ca1ae99ccda9f1`** (`f257f3e`), branch `release/r6`. main fast-forwards to this sha.

Do the steps in order. Do the check in each step before you go to the next one. Type secrets only where a step says to. Never paste them into a chat, a commit or a document. All commands are for **Windows PowerShell**, where `curl` is typed `curl.exe`.

### Step 0. Your yes, then Claude pushes the branch

Say yes to the push. Claude then runs `git push origin release/r6`. This only uploads the branch: nothing goes live.

### Step 1. Vercel: nothing new (before the deploy in step 8)

1. **New variables: none.** This release adds no environment variable.

   Check that these are still there (Vercel → the project → **Settings** → **Environment Variables** → **Production**): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `WORKER_SECRET`, `VAULT_KEK_V1`, `APP_URL` = `https://trifecta-crm.vercel.app`, `LINK_TOKEN_SECRET`, `AUTHORIZENET_SANDBOX` = `true` (staging only), `STRIPE_WEBHOOK_PATH_KEY` (Production only). The Stripe and Google variables stay "add when you offer that provider".

   `ANTHROPIC_API_KEY`: the call summaries use it. If it is not there, transcripts still work and each one says "No AI summary: AI is not set up yet." Add it only if you want summaries on staging.

   **Must never be in Production** (delete any you find before step 8): `GHL_BASE_URL`, `GOOGLE_BASE_URL`, `TWILIO_BASE_URL`, `RESEND_BASE_URL`, `STRIPE_BASE_URL`, `A2P_SITE_BASE_URL`, `AUTHORIZENET_BASE_URL`, `CALENDLY_BASE_URL`, **`ANTHROPIC_BASE_URL`** (new on this list); `PORT`, `MAILPIT_URL`, `GHL_MOCK_PORT`, `GOOGLE_MOCK_PORT`, `TWILIO_MOCK_PORT`, `RESEND_MOCK_PORT`, `STRIPE_MOCK_PORT`, `ANET_MOCK_PORT`, `CALENDLY_MOCK_PORT`; `VAULT_KEK_V2`; `NODE_ENV`, `NEXT_RUNTIME`, `VERCEL_ENV`; `DEBUG_QUERIES`.
2. **Function Region (a reminder, not required).** It is still Washington, D.C. (`iad1`). Portland (`pdx1`) sits next to the database and is the biggest speed win: Vercel → **Settings** → **Functions** → **Function Region** → **Portland, USA (West) – `pdx1`** → **Save**. If you change it, do it before step 8. If you leave it, nothing breaks.

Check: the Production list has the "still there" names and none of the "never" names.

### Step 2. Back up the staging database (before the push)

Docker Desktop must be running. The last copy is `20261017-2110`, from Release 5. Open PowerShell and paste:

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
git checkout --detach origin/release/r6
git log -1 --oneline
npm ci
if (Test-Path ".next\dev\types") { Remove-Item -Recurse -Force ".next\dev\types" }
Test-Path ".next\dev\types"
```

Check:
- `git status --short` prints nothing. If it prints anything, stop and ask.
- `git log` prints `f257f3e Merge origin/main (8936e22, deploy release 5) into release/r6`.
- `npm ci` ends with no line starting `npm error`. **One library is new this time** (Twilio's calling library for the browser), so the install takes a little longer. Lines starting `npm warn` are fine.
- The last line prints `False`.

### Step 4. Checks before the push (SQL editor; they change nothing)

Supabase → the staging project → **SQL editor**. Run each one alone.

1. **Release 5's next-day check (still pending).** If you have not sent it yet, run it now and send Claude a screenshot:

   ```sql
   select distinct on (j.jobname) j.jobname, d.status, d.start_time, d.return_message
   from cron.job j left join cron.job_run_details d on d.jobid = j.jobid
   order by j.jobname, d.start_time desc;
   ```

   Check: **25 rows**, every job says `succeeded` with a recent start time, including `vault-orphans` and `signing-written-sweep`. If a job says `failed`, stop and ask before the push.
2. **Call outcomes (R4b-1).** The push adds a rule that a call's outcome is one of five words:

   ```sql
   select count(*) from public.calls
   where outcome is not null and outcome not in ('connected', 'left_voicemail', 'no_answer', 'wrong_number', 'booked');
   ```

   Check: it answers **0**. Anything else: stop and ask (the push would stop at its first migration).
3. **The four database functions the push replaces (Task 101, R4b-3).** The push removes these and makes them again with one more piece:

   ```sql
   select p.oid::regprocedure::text as fn
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('client_daily_digest', 'subscription_from_provider', 'number_calls_set', 'call_start')
   order by 1;
   ```

   Check: exactly **3 rows**, and no `call_start`:
   - `client_daily_digest(bigint,date)`
   - `number_calls_set(bigint,bigint,boolean,text[],integer,text,jsonb,uuid,boolean,text)`
   - `subscription_from_provider(bigint,text,text,text,text,text,text,bigint,text,integer,timestamp with time zone,timestamp with time zone,boolean,timestamp with time zone,timestamp with time zone,timestamp with time zone,boolean)`

   If a row differs or is missing, stop and ask.
4. **What the push fills in (R4b-2, R4b-3).** Write the numbers down:

   ```sql
   select
     (select count(*) from public.calls where direction = 'out') as calls_out,
     (select count(*) from public.phone_numbers) as numbers,
     (select count(*) from public.phone_numbers n
        join public.clients c on c.id = n.client_id
        join public.packs p on p.key = c.pack_key and p.version = c.pack_version
      where p.definition -> 'compliance_flags' ? 'hipaa') as healthcare_numbers;
   ```

   `calls_out` calls get marked "made by phone". The `healthcare_numbers` start with the transcript switch off; every other number starts with it on.
5. **Release 4's money check, still pending.**

   ```sql
   select count(*) from public.connections where provider = 'authorize_net' and hook_key is null;
   ```

   Check: **0**. Release 4's step 9 (Stripe's keyed webhook addresses, the restricted key's Invoices permission, the Authorize.net reconnect and sandbox check) stays pending until you first connect Stripe or Authorize.net on staging.

### Step 5. Push the database (before main moves)

1. List the migrations:

   ```powershell
   npx supabase migration list
   ```

   Check:
   - Every row up to and including `20261017204340` has a time under Remote.
   - Exactly **12** rows have Remote empty: the first is `20261017212339`, the last is `20261018184731`:
     `20261017212339`, `20261018012623`, `20261018172436`, `20261018184723`, `20261018184724`, `20261018184725`, `20261018184726`, `20261018184727`, `20261018184728`, `20261018184729`, `20261018184730`, `20261018184731`.
   - No row with Remote empty sits above a row with a time.

   If anything differs, stop and ask.
2. Dry run (changes nothing):

   ```powershell
   npx supabase db push --dry-run
   ```

   Check: it lists the same 12 files and nothing else. If it suggests `--include-all`, stop and ask.
3. The real push:

   ```powershell
   npx supabase db push
   ```

   It asks `Do you want to push these migrations …? [Y/n]`. Check the list is the same 12, then type `Y` and press Enter. Check: `npx supabase migration list` now shows a time under Remote on every row. If the push stops with an error, do not run it again: copy the error and ask.

**What runs during the push** (seconds on staging):
- **Two fill-ins (backfills):** every call out already stored is marked "made by phone" (R4b-2), and the numbers of healthcare clients get "Write out recorded calls and voicemails" switched off (R4b-3). Every other number gets it on.
- **Task 101 has no fill-in.** Its new fields start empty or "no".
- The call-outcome rule is checked on every stored call (step 4.2).
- The new hourly job `invoice-catch-up` is added. It does nothing until someone switches on an invoice workflow that asks for it.

**Between this step and step 8, the old app runs on the new database.** Checked by reading the migrations and the old code, not tested on staging: nothing you use changes. The replaced functions keep everything the old app sends and reads; the new ones are not called by it.

Go straight on through steps 6 to 8.

### Step 6. Right after the push (SQL editor)

```sql
select jobname, schedule, active from cron.job order by jobname;
```

Check: **26 rows**, each listed once, all `true`. **One is new:** `invoice-catch-up` `23 * * * *` (each hour at :23 UTC: starts the invoice reminders for invoices already open, in the 2 days after a reminder workflow that asks for it is switched on). The full list:
`alerts-trim` `47 3 * * *`, `app-errors-trim` `13 4 * * *`, `calls-trim` `53 3 * * *`, `client-messages-trim` `57 3 * * *`, `client-purge` `41 3 * * *`, `engine-maintenance` `17 3 * * *`, `engine-tick` `30 seconds`, `estimate-expiry` `13 * * * *`, `health-check` `*/15 * * * *`, **`invoice-catch-up` `23 * * * *`**, `invoice-late-fees` `9 * * * *`, `invoice-overdue-sweep` `5 * * * *`, `messages-stuck` `*/5 * * * *`, `recurring-invoices` `11 * * * *`, `results-emails` `7 * * * *`, `reviews-purge` `59 3 * * *`, `signing-expire` `17 * * * *`, `signing-stuck` `47 * * * *`, `signing-written-sweep` `11 4 * * *`, `stale-deal-sweep` `35 * * * *`, `state-deadlines` `7 * * * *`, `subscription-reminders` `17 * * * *`, `sync-worker` `* * * * *`, `vault-dispose` `23 4 * * *`, `vault-orphans` `5 4 * * *`, `workflow-purge` `27 3 * * *`.

(`calls-trim` keeps its time; it now also closes a call out that never got its end.) If a row is missing or `false`, stop and ask.

### Step 7. Your OK, then main moves

Say OK. Claude then fast-forwards main to the release:

```
git push origin f257f3e960e31e1d82b5e021e2ca1ae99ccda9f1:refs/heads/main
```

This is a fast-forward: main (`8936e22`, your "deploy release 5") is already inside the release. Step 8 makes Vercel deploy it.

### Step 8. Your deploy commit

Same PowerShell window:

```powershell
cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
git fetch origin
git checkout --detach origin/main
git log -1 --oneline
git commit --allow-empty -m "deploy release 6"
git push origin HEAD:main
```

Check:
- Before the commit, `git log` prints `f257f3e …`.
- After the push, Vercel → **Deployments** shows a new Production deployment, "deploy release 6", that turns **Ready**.
- Then run:

  ```powershell
  curl.exe -i -X POST https://trifecta-crm.vercel.app/api/engine
  ```

  It answers `401` with `{"error":"Unauthorized"}`.

### Step 9. Vendor settings: nothing to change

- **Twilio: nothing to set in the Console.** The three new Twilio addresses (`/api/hooks/twilio/voice/out` for calls out, `/api/hooks/twilio/voice/status` with a key for their ends, `/api/hooks/twilio/transcript` for transcripts) are given to Twilio by the app itself, call by call or in the pieces it makes. The numbers' own voice address does not change.
- **A client already connected to Twilio needs no reconnect and no button.** The app makes each client's pieces in the client's own Twilio account the first time they are needed:
  - the calling key and the **"Trifecta calls in the browser"** TwiML App: when a person who takes calls in the **Browser** (or **Both**) first opens that client;
  - the **"Trifecta call transcripts"** Conversation Intelligence service: when the first recorded call or voicemail ends on a number with **Write out recorded calls and voicemails** on.
- **Stripe, Authorize.net, Resend, Calendly, "Webhooks in":** no change. Task 101 uses webhook events you already send (the platform's `invoice.paid`, the connected accounts' `invoice.payment_failed`). Stripe and Authorize.net are still not connected on staging; Release 4's step 9 stays pending (step 4.5).

### Step 10. Seed the packs (after the deploy is Ready)

1. Before (SQL editor):

   ```sql
   select key, max(version) as newest from public.packs group by key order by key;
   ```

   Expected: 13 rows; `ai-agency` `16`; `roofing` `15`; `appointment`, `hvac`, `job-estimate`, `plumbing`, `visit` `14`; `b2b`, `consult`, `funding`, `law-firm`, `membership` `13`; `credit-repair` `12` (what Release 5 seeded). If any shows more, stop and ask.
2. In PowerShell. Type the staging service role key where it says (Supabase → the staging project → **Settings** → **API Keys**); the last line closes the window so the key does not stay in it:

   ```powershell
   cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
   git log -1 --oneline
   node -e "process.exit(require('./packs/overlays/ai-agency.json').version === 17 && require('./packs/overlays/roofing.json').version === 16 && require('./packs/base/appointment.json').version === 15 && require('./packs/base/b2b.json').version === 14 && require('./packs/overlays/funding.json').version === 14 && require('./packs/overlays/credit-repair.json').version === 13 ? 0 : 1)"
   echo $LASTEXITCODE
   $env:NEXT_PUBLIC_SUPABASE_URL = "https://uclvrurgjogbrqejpbxr.supabase.co"
   $env:SUPABASE_SERVICE_ROLE_KEY = "<type the staging service role key here>"
   npm run seed:packs
   exit
   ```

   Check:
   - `git log` shows your "deploy release 6" commit.
   - `echo $LASTEXITCODE` prints `0`.
   - The seed prints `Seeded 13 new pack(s); 0 already up to date`.

   If the seed says `… changed; bump its version`, it inserted nothing: stop and ask.
3. After (SQL editor): run the same select again. Expected, every pack one up:
   - `ai-agency` `17`
   - `roofing` `16`
   - `appointment`, `hvac`, `job-estimate`, `plumbing`, `visit` `15`
   - `b2b`, `consult`, `funding`, `law-firm`, `membership` `14`
   - `credit-repair` `13`

What the new versions bring: the Task 101 templates and template changes. New clients get them; existing clients keep their workflows and can add the new templates from the gallery (step 11.9). Credit repair stays on hold (its version moved only because shared templates changed).

### Step 11. Checks after the deploy

Use a test client and a contact that is you (your own phone).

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
   - `/api/x` (no such address): `404`, with the body `{"error":"Not found"}`.
   - `/login`: `X-Frame-Options: DENY`; **`Permissions-Policy: microphone=(self)`** (new: the microphone for browser calls); the `Content-Security-Policy`'s `connect-src` names `https://uclvrurgjogbrqejpbxr.supabase.co`, `wss://uclvrurgjogbrqejpbxr.supabase.co` and, new, **`wss://voice-js.roaming.twilio.com`**.
3. **My calls saves a cell.** Open the test client → **Settings** → **My calls**. Choose **My phone**, type your cell → **Save**. Check: "Saved. Call buttons ring this cell first." Reload: your cell is still there.
4. **Call on a contact rings your phone from the business number.** This needs the test client to have a Twilio number (Settings → **Connections**: Twilio connected, a number listed). If it has none, skip 4 to 7 and say so: they carry to go-live with Release 5's texting checks.
   1. Open a contact that is a second phone you can answer (a family member's, or your second line). Press **Call**.
   2. Check: your cell rings. Answer and press **1**. The contact's phone rings and shows **the business number**. Talk a few seconds, hang up.
   3. Check: the contact's conversation shows the call; under it, the outcome buttons (**Connected**, **Left voicemail**, **No answer**, **Wrong number**, **Booked**). Press **Connected**: it stays chosen.
5. **Calls in the browser** (needs the same Twilio number, and a microphone). **Settings** → **My calls** → **Both** → **Save**. Open the contact, press **Call**, choose **This browser**, allow the microphone when the browser asks. Check: the contact's phone rings and shows the business number, and you hear each other. Then call the business number from your cell while the client is open in the app: the page rings; answer it there. If it fails, copy what the page says and ask; it stays a go-live check either way.
6. **A transcript and its summary.** In **Settings** → **Connections** → the Twilio row (open it) → your number's call settings, with **Record calls** as you have it, check **Write out recorded calls and voicemails** shows (step 11.7) and is on. Call the business number from your cell, do not answer, and leave a 15-second voicemail.
   - Check, right after: under the voicemail in the thread, "Writing out the voicemail. This takes a minute or two." (after 30 minutes it would say "The transcript is still being written.").
   - Check, within a few minutes (the page looks again by itself): the words of your voicemail, and three lines **Wanted**, **Agreed**, **Next step**. If `ANTHROPIC_API_KEY` is not in Vercel, the summary line says "No AI summary: AI is not set up yet."; if the client's plan has no AI, "No AI summary: this client's plan has no AI."; on a funding client, "No AI summary: AI is off for funding and credit clients.". Each of those is expected.
   - If neither shows within 15 minutes, take a screenshot and ask (the engine's check reads the transcript again within 15 minutes even if Twilio's message is refused).
7. **The per-number switch shows.** Same number settings: the box **Write out recorded calls and voicemails** is there, with its cost line. Leave it on.
8. **Settings links.** Open **Settings** on a client that is not funding (signed in as the owner). Check: **15** links in 7 groups, with **My calls** new under "Messages and connections" (after Connections and Saved replies). On the Trifecta Funding client: **19**. A funding-only page opened on another client (for example `…/settings/fees`) says "Only for funding clients" instead of a "not found" page.
9. **The Workflows gallery.** The test client → **Workflows** → **New workflow**. Check: the template list includes **Call when an estimate is opened**, **Fill a late cancellation** and **Tell the team about a low-star review**.
10. **The audit log reads by day.** **Agency** → **Audit log**. Check: rows sit under day headings ("Today, Oct …", "Yesterday, …"), each a plain sentence (your My calls save is there), with Time, Who, Client and About.
11. **Click through once, each opens without an error:** Agency HQ, **Clients** (the row ⋮ menu), **Plans and prices**, **State rules** (a row opens), a client's **Pipelines**, **Connections**, Conversations, a contact page, an invoice, an estimate's public link.
12. **Agency HQ → Health** (owner): "No problems found", or you have done each problem's "What to do". The new hourly job (`invoice-catch-up`) may not have run yet; that is normal.

### Step 12. The next day

```sql
select distinct on (j.jobname) j.jobname, d.status, d.start_time, d.return_message
from cron.job j left join cron.job_run_details d on d.jobid = j.jobid
order by j.jobname, d.start_time desc;
```

Check: **26 rows**, every job says `succeeded` with a start time inside its schedule; `invoice-catch-up` ran within the last hour at :23. If a job says `failed`, read `return_message` and ask. Send Claude a screenshot.

### Step 13. Still waiting on accounts and click-throughs (nothing to do for this release)

Carried, updated:
- **Release 5's checks that could not run on staging (its Step 11.4–11.10):** an inbound text in the inbox and on the contact page, the composer's text and email, Send later, a note with @mention, search, Export CSV, live updates in two tabs. They need texting and email connected on a test client.
- **Calls, if steps 11.4 to 11.7 were skipped:** ring-my-phone, browser calls, a transcript and summary, on the first client with a real Twilio number.
- **R4b-3 go-live checks (go-live §12 (c), Twilio call transcripts (a)–(e)):** (a) Twilio's "transcript available" request passes the signature check (no 403 in Vercel's log for `/api/hooks/twilio/transcript`), and whether it came as a form or JSON; (b) the "Trifecta call transcripts" service in the client's Twilio Console, Auto Transcribe off, PII redaction on; (c) "Contact" and "Team" on a call in, a ring-my-phone call and a browser call; (d) one real redacted transcript, and your choice on unredacted text for clients that are not funding, credit or healthcare; (e) time from hang-up to the summary.
- **Calls in the browser (go-live §12 (c), Twilio):** two people ringing plus a forward number, one presses Decline, the others keep ringing.
- **Task 101 go-live lines:** Authorize.net's `responseReasonCode` on a hard decline in the sandbox (go-live §12 (b), item 4); Stripe's hard decline and the order of `invoice.payments` (§12 (a), item 4); the platform's `invoice.paid` after a failed renewal ending the dunning (§12 (a), item 5).
- **Release 4's step 9** (Stripe's keyed addresses, Authorize.net reconnect and sandbox check): when you first connect Stripe or Authorize.net on staging, and before real payments.
- **Make, n8n, Google Ads:** one click-through of each setup card with a real account.
- **Calendly:** a real **paid** account (go-live §11 (d)).
- **Stripe sandbox, subscriptions:** the three subscription paths end to end in test mode.
- **AI check** (Release 2 step 10), if not done yet.
- **Google Business Profile API, Google app verification, A2P, Trifecta's own email sender (EN207), Twilio call recording:** as in Release 2.
- **Vercel Firewall** (if your plan has rate limiting): about 60 requests a minute per IP on `/c/*`, `/e/*`, `/i/*`, `/pay/*`, `/s/*`, `/d/*`, `/p/*`, `/partners/*`, `/api/hooks/*`, `/u/*`, `/r/*`, `/api/errors`, if not added yet.
- **Partner portal cutover:** `docs/partner-portal-cutover.md`, when you choose.
- **Lawyer packet (parked):** unchanged.

### Decisions waiting on you

1. **Function Region** (step 1): move to `pdx1`, the biggest speed win. Not required.
2. **Stripe's own retries** (Smart Retries) for clients who switch on "Failed payment recovery".
3. **When to run the partner portal cutover.**
4. **Old backups.** Delete staging copies older than the last three releases from `C:\Users\Renan\Desktop\AI CRM Platform Backups\staging-db` (after today's copy the last three are today's, `20261017-2110` and `20261016-1656`; the older ones are `20261014-0822`, `20261015-1004` and `20261015-2152`).
5. **Health for admins:** only owners see Health. Say if admins should see it.
6. **Faster sign-in checks:** move staging to Supabase's new JWT signing keys. An account change: say when, and Claude writes the steps.
7. **Rotate the staging service role key** before any real client data lands on staging (it has shown in chat twice): a new secret key in Supabase, into Vercel's `SUPABASE_SERVICE_ROLE_KEY`, redeploy, check, then delete the old key (go-live §11 (a)). Production gets its own key.

### If something goes wrong (go-live §11 (e))

- **The app:** Vercel → Deployments → the "deploy release 5" deployment → **⋯** → **Instant Rollback**. The Release 5 app works on the new database (step 5). While rolled back there is no Call button, My calls, transcripts or the new templates; calls in still land in the inbox.
- **The database:** restore from the step 2 copy only if data went wrong, and only after you decide to (follow §11 (e)). Everything written after the copy is lost.

## Summary

- **Status: DONE.** The gate is green on its first run, each step once:
  - test:db 6841/140 PASS; unit 5713/253; int 788/78; typecheck clean; lint clean; build OK; gen:types no diff;
  - whole e2e **420/420** (exit 0, 41.7 min, CPU avg 79%), per-test list kept;
  - `csp.spec.ts` on the production build 3/3; 26 cron jobs; `conversations` still the only table in `supabase_realtime`; 13 packs at the expected versions.
- **release/r6 head:** `f257f3e960e31e1d82b5e021e2ca1ae99ccda9f1`. It is 66330ff5 + `746fd048` (ledger and SDD skill dropped) + `0f17daa0` (dca4a380 reverted) + `f257f3e9` (merge of origin/main 8936e227, clean, no file changed). main fast-forwards to it. Not pushed.
- **Re-stamps:** none. All 12 new migrations (`20261017212339` … `20261018184731`) sort after staging's newest, `20261017204340`. No migration of main is missing or changed.
- **db push:** 12 migrations. Backfills inside it: `calls.way` on calls out (R4b-2) and the hipaa transcript switch (R4b-3). Task 101 has none. One new cron job, `invoice-catch-up` (`23 * * * *`): 26 in all.
- **Release notes:** Steps 0–13 above, in Release 5's shape: no new Vercel variable (`ANTHROPIC_BASE_URL` joins the "never in production" list; `ANTHROPIC_API_KEY` only for summaries) and the pdx1 reminder; the backup (last `20261017-2110`); the Staging folder on `origin/release/r6` with `npm ci` (one new library) and the `.next\dev\types` delete; pre-push SQL (Release 5's Step 12 cron check, the call-outcome count, the three functions the push drops, the backfill counts, Release 4's money check); the push of 12; the 26 cron jobs; the main sha and "deploy release 6"; Twilio: nothing to set, no reconnect and no button for a connected client; seed:packs 13 new; the after-deploy checks; the carried items and decisions.
- **Concerns:**
  1. **Calls on staging may not be testable.** Release 5's texting checks (its 11.4–11.10) could not run on staging, which suggests no Twilio number there. Steps 11.4–11.7 say to skip and carry them to go-live if the test client has no Twilio number; then ring-my-phone, browser calls and transcripts are proven only against the mocks (e2e) until a real number.
  2. **Summaries need `ANTHROPIC_API_KEY` and a plan with AI.** Without them a transcript shows with a "No AI summary: …" line; the notes say so.
  3. `docs/releases/release-5-notes.md` is still the stale stub on the branch, and there is no release-6 notes file in `docs/` (HANDOFF's queue asks for one). Not edited: it would change the release sha. A docs pass can replace it with these notes.
  4. The release worktree's untracked ledger copies are now in the session scratchpad (`r6-untracked-r5-ledger`, `r6-untracked-r6-ledger`), not deleted; 9 e2e screenshots sit untracked under `.superpowers/` in the worktree.
  5. The wait for the lock was about 2.5 h (lanes 1 and 2 held it for whole gates), as in Release 5.
  6. Function Region is still iad1 (reminded once in step 1).
