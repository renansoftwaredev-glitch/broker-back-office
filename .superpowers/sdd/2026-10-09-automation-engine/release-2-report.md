# Release 2 report (2026-10-15, Ruling EN220)

Status: DONE_WITH_CONCERNS. The merge with origin/main is clean, and no re-stamp was needed. The gate is green. The whole e2e had 2 sign-in timeouts under load (named below); the one allowed re-run of both files passed 89/89. Nothing is pushed. Renan approves before any push.

## Branch

- Worktree: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\release-1` (stack `AI_CRM_Platform_Release`, 573xx, app 3300), new branch `release/r2` (not pushed). `.design-scratch/` kept.
- Cut from `feat/automation-engine` at **2e09d258** (as briefed). feat has since moved to b5d6fa74, a ledger-only commit (Tasks 45+47 brief); nothing outside `.superpowers/` differs.
- `git fetch origin` first: origin/main = **017c6a44** ("deploy release 1", Renan's empty commit on release/r1 9133870).
- Release commits on top of 2e09d258:
  - `4d3fae42` chore(release): drop the build ledger and the SDD skill from the release (`git rm -r --cached .superpowers .claude/skills/subagent-driven-development`, 702 files; no other `.claude` file is tracked)
  - `9b3aa01e` Revert "chore(local): engine worktree ports" (reverts dca4a38)
  - `2dad609c` Merge origin/main (017c6a4, deploy release 1) into release/r2 — **clean, no conflicts** (ort). Main's two changes on top of 83587df were the same two as above, so the merge changed no file.
- **release/r2 head: `2dad609c`** (full: `2dad609c5f8a28c3dfe84fca846264ab9b5446ee`). This is the sha main fast-forwards to.
- Checks:
  - `git diff origin/main release/r2 -- supabase/config.toml tests/unit/scripts/demo-safety.test.ts` is empty.
  - No `.superpowers/` or `.claude/` path differs from main (0 paths).
  - origin/main is an ancestor of release/r2 (`merge-base --is-ancestor`): main can fast-forward. 172 commits ahead.
  - `git diff 2e09d258 release/r2`, ledger excluded, is only `supabase/config.toml` and `demo-safety.test.ts` (the dca4a38 revert): the release carries exactly feat's code.
  - Task 87 is not on the branch.
- Local-only, never committed: `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` carry the release stack's ports again (the Release 1 copies, re-applied after the branch switch), marked `git update-index --skip-worktree`. `.env.local` is the existing one (its publishable key matched `supabase status`; not regenerated). The untracked copies of `.superpowers/` and the SDD skill that the branch switch left in the worktree were moved out to the session scratchpad (they made lint read a ledger mock file); nothing else was moved or deleted.
- `npm ci` was run once: release 2 adds `@anthropic-ai/sdk` 0.129.0.

## Migrations (EN13)

- origin/main's newest migration: `20261014095729_authorize_net_webhook_health.sql` (staging's newest).
- No migration of main is missing from the branch, and none was changed: `git diff --name-status origin/main release/r2 -- supabase/migrations` lists only `A` rows.
- 25 migrations are new to staging. Every one sorts after `20261014095729`, so **no re-stamp was needed**. Apply order:

1. `20261014112206_state_deadlines.sql`
2. `20261014113056_state_deadlines_private.sql`
3. `20261014115057_state_deadline_skips.sql`
4. `20261014121639_approvals.sql`
5. `20261014130224_approvals_since.sql`
6. `20261014131503_health_check_held_alerts.sql`
7. `20261014131504_text_back.sql`
8. `20261014131505_call_recording.sql`
9. `20261014131506_missed_call_consent_transactional.sql`
10. `20261014135500_palette_search.sql`
11. `20261014160620_palette_search_best_first.sql`
12. `20261014205808_workflow_folders.sql`
13. `20261014205810_partner_portal.sql`
14. `20261014205811_partner_sign_in_one_session.sql`
15. `20261014205812_partner_referrals.sql`
16. `20261014205813_partner_referrals_review.sql`
17. `20261014210405_partner_documents.sql`
18. `20261014212145_partner_documents_codes.sql`
19. `20261014215625_partner_fix_round.sql`
20. `20261014232947_ai_usage.sql`
21. `20261014234021_ai_status.sql`
22. `20261015010906_ai_plan_tier.sql`
23. `20261015010910_partner_commissions.sql`
24. `20261015010911_partner_commissions_fixes.sql`
25. `20261015010912_partner_payout_void_fee.sql`

(The 94b/94c/94d reports name older stamps; these are the re-stamped names from Merge 94 and Merge 94d.)

## Gate (release stack, after `npx supabase db reset`)

| Step | Result |
| --- | --- |
| `npm ci` | OK (adds `@anthropic-ai/sdk` 0.129.0) |
| `npx supabase start` / `npx supabase db reset` | OK, all migrations applied from scratch |
| `npm run seed:packs` | `Seeded 13 new pack(s); 0 already up to date` |
| `npm run demo:seed` | exit 0 |
| `npm run test:db` | PASS, 108 files, 5420 tests |
| `npm test` (unit) | 212 files, 5075 passed |
| `npm run test:int` | 57 files, 541 passed, first run |
| `npm run typecheck` | clean |
| `npm run lint` | clean (a first run warned on a ledger mock file in the untracked `.superpowers/` left by the branch switch; after moving that copy out, clean) |
| `npm run build` | OK |
| `npm run gen:types` | no diff (line endings only; file restored) |
| whole e2e (`npx playwright test`, NODE_OPTIONS 4 GB) | run 1: **331 passed, 2 failed, 19 did not run** of 352 (29.1 min). Re-run once of the two files concerned (`design.spec.ts` + `workflows.spec.ts`, 89 tests): **89/89 passed**. See "Gate finding" |
| `npm run demo:reset` | exit 0 (after the e2e) |
| `select … from cron.job` (local) | 18 jobs, each once, all active (Release 1's 17 + `state-deadlines` `7 * * * *`) |
| `curl -I http://localhost:3300/partners/zzzzzzzz/sign-in` | `404`, `X-Robots-Tag: noindex, nofollow` |

### Gate finding: sign-in timing under load (named flake)

- Both failures are the same helper, `loginWithMfa` in `tests/e2e/helpers.ts`, timing out on its 5-second URL wait during sign-in:
  - `design.spec.ts:307` "Settings' own menu marks the current page…": still on `/login`, expected `/mfa` (helpers.ts:80).
  - `workflows.spec.ts:2145` "a deal page lists only that deal's appointments": still on `/mfa`, expected `/hq` (helpers.ts:82).
- The 19 "did not run" are the serial tests after those two failures in the same two files.
- Cause: load, not product code. The lane-2 stack was running at the same time and the run took 29.1 min, against 17.8 min for Release 1. The same 5-second sign-in and first-load waits were seen as one-off timeouts in Tasks 95-2 and 96 ("first-load 5 s timeouts").
- The one allowed re-run, of both files whole (89 tests, the 2 failed and the 19 not run included), passed 89/89. Nothing was changed.
- Possible carry (controller's call): a longer `toHaveURL` timeout in `loginWithMfa`.

Other notes:
- `[WebServer] Error: aborted` / ECONNRESET and "destination stream errored" lines in the log are requests the browser cancelled while navigating. They are not failures. The one `client_internal_set failed PL003` line is a refusal a plans test expects.
- e2e wrote 9 Task 33 screenshots into an untracked `.superpowers/…/design/built/33/` in the release worktree. They are untracked, not on the branch, and left in place.

The release stack (`AI_CRM_Platform_Release`, 573xx) stays running for any re-check. The lane-2 stack (563xx/3200) and the main checkout's 553xx/3100 were not touched. `.demo/login.md` in the release worktree was written by `demo:seed` and was not read.

## Release notes for Renan

What this release brings to staging: the workflows redesign (start page by goal, the new builder, value chips, the step picker, "Publish and switch on"; Task 95), workflow folders with subfolders (97), the new navigation, phone top bar and search (96), approvals before a message goes out ("Wait for approval" and the Approvals page; 32), missed-call text-back and call recording per number (93), state filing deadlines for funding clients (90), the partner portal: partners, sign-in links, referrals, documents and W-9, commissions and payouts (94a–94d), and the AI steps "Write a reply with AI", "Sort with AI" and "Summarize with AI" with a monthly AI spending cap (33). Not in it: Task 87 (still being built).

Release sha: **`2dad609c5f8a28c3dfe84fca846264ab9b5446ee`** (`2dad609`), branch `release/r2`. main fast-forwards to this sha.

Do the steps in order. Do the check in each step before you go to the next one. Type secrets only where a step says to. Never paste them into a chat, a commit or a document. All commands are for **Windows PowerShell**, where `curl` is typed `curl.exe`.

### Step 0. Your yes, then Claude pushes the branch

Say yes to the push. Claude then runs `git push origin release/r2`. This only uploads the branch: nothing goes live, and Vercel does not deploy it as production.

### Step 1. Vercel variables (before the deploy in step 7)

Go to Vercel → the project → **Settings** → **Environment Variables** → **Production**. A variable only reaches deployments made after you save it.

**One new variable in this release:**

| Variable | Value | Why |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | Trifecta's own Anthropic API key. **You type it** into Vercel; never paste it into a chat | The AI steps (Write a reply with AI, Sort with AI, Summarize with AI) run on it. Without it nothing breaks: every AI step stops with "AI not configured" and calls nothing. Add it now if you want to run the AI check (step 10) right after this deploy. Otherwise add it when you start selling AI; it then needs one more empty deploy commit, as in step 7. |

Where to get it: Anthropic Console → make a workspace for Trifecta CRM → give that workspace a **monthly spend limit** → **API keys** → **Create key** in that workspace. In Vercel:
- The name is exactly `ANTHROPIC_API_KEY`. **Never** `NEXT_PUBLIC_ANTHROPIC_API_KEY`: a `NEXT_PUBLIC_` name is sent to every browser.
- Mark it **Sensitive** if Vercel offers it. Production only.

**Check that these are still there** (from earlier releases): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `WORKER_SECRET`, `VAULT_KEK_V1`, `APP_URL` = `https://trifecta-crm.vercel.app` (https, no `/` at the end), `LINK_TOKEN_SECRET` (never change it), and `AUTHORIZENET_SANDBOX` = `true` (staging only; asked for in Release 1, add it if it is missing).

**Must never be in Production.** This release adds no test-only variable; the list is Release 1's. If any of these is there, delete it before step 7:
- `GHL_BASE_URL`, `GOOGLE_BASE_URL`, `TWILIO_BASE_URL`, `RESEND_BASE_URL`, `STRIPE_BASE_URL`, `A2P_SITE_BASE_URL`, `AUTHORIZENET_BASE_URL`.
- `PORT`, `MAILPIT_URL`, `GHL_MOCK_PORT`, `GOOGLE_MOCK_PORT`, `TWILIO_MOCK_PORT`, `RESEND_MOCK_PORT`, `STRIPE_MOCK_PORT`, `ANET_MOCK_PORT`.
- `VAULT_KEK_V2`: the app does not read it yet.
- `NODE_ENV`, `NEXT_RUNTIME`, `VERCEL_ENV`: Next and Vercel set these themselves.

The Stripe and Google variables stay "add later, when you offer that provider", as in Release 1.

Check: the Production list has the eight "still there" names, `ANTHROPIC_API_KEY` if you chose to add it now, and none of the "never" names.

### Step 2. Back up the staging database (before the push)

Docker Desktop must be running. Open PowerShell and paste:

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
git checkout --detach origin/release/r2
git log -1 --oneline
```

Check: `git status --short` prints nothing. If it prints anything, stop and ask. `git log` prints `2dad609 Merge origin/main (017c6a4, deploy release 1) into release/r2`.

### Step 4. Push the database (before main moves)

1. List the migrations:

   ```powershell
   npx supabase migration list
   ```

   Check:
   - Every row up to and including `20261014095729` has a time under Remote.
   - Exactly **25** rows have Remote empty: the first is `20261014112206`, the last is `20261015010912` (the list in "Migrations" above).
   - No row with Remote empty sits above a row with a time.

   If anything differs, stop and ask.
2. Dry run (changes nothing):

   ```powershell
   npx supabase db push --dry-run
   ```

   Check: it lists the same 25 files and nothing else. If it suggests `--include-all`, stop and ask.
3. The real push:

   ```powershell
   npx supabase db push
   ```

   It lists the migrations and asks `Do you want to push these migrations …? [Y/n]`. Check the list is the same 25, then type `Y` and press Enter. Check: `npx supabase migration list` now shows a time under Remote on every row.

**Between this step and step 7, the old app runs on the new database.** Most pages keep working. Three actions of the old app will fail until the new deploy is Ready:
- saving a phone number's call settings (Settings → Connections → the Twilio number);
- moving a workflow to a folder;
- duplicating a workflow.

Their database function or column rights changed in this release (`number_calls_set` gained two settings; workflows now write `folder_id`, and the old `folder` label is read only). Go straight on through steps 5–7, and do not use those three actions in between.

### Step 5. The scheduled jobs (SQL editor, right after the push)

In Supabase → the staging project → **SQL editor**, run:

```sql
select jobname, schedule, active from cron.job order by jobname;
```

Check: **18 rows**, each listed once, all `true`.
- **New in this release:** `state-deadlines` `7 * * * *` (every hour at minute 7: the state filing deadline alerts for funding clients).
- **Already there:** `alerts-trim` `47 3 * * *`, `app-errors-trim` `13 4 * * *`, `calls-trim` `53 3 * * *`, `client-messages-trim` `57 3 * * *`, `client-purge` `41 3 * * *`, `engine-maintenance` `17 3 * * *`, `engine-tick` `30 seconds`, `health-check` `*/15 * * * *`, `invoice-overdue-sweep` `5 * * * *`, `messages-stuck` `*/5 * * * *`, `reviews-purge` `59 3 * * *`, `signing-expire` `17 * * * *`, `signing-stuck` `47 * * * *`, `stale-deal-sweep` `35 * * * *`, `sync-worker` `* * * * *`, `vault-dispose` `23 4 * * *`, `workflow-purge` `27 3 * * *`.

The new job needs no Vault secret. (The release stack showed exactly these 18 after `db reset`.)

### Step 6. Your OK, then main moves

Say OK. Claude then fast-forwards main to the release:

```
git push origin 2dad609c5f8a28c3dfe84fca846264ab9b5446ee:refs/heads/main
```

This is a fast-forward: main (`017c6a4`, your "deploy release 1") is already inside the release. Vercel (Hobby) may not deploy it by itself. Step 7 makes sure it deploys.

### Step 7. Your deploy commit

Same PowerShell window:

```powershell
cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
git fetch origin
git checkout --detach origin/main
git log -1 --oneline
git commit --allow-empty -m "deploy release 2"
git push origin HEAD:main
```

Check:
- Before the commit, `git log` prints `2dad609 …`.
- After the push, Vercel → **Deployments** shows a new Production deployment, "deploy release 2", that turns **Ready**.
- Then run:

  ```powershell
  curl.exe -i -X POST https://trifecta-crm.vercel.app/api/engine
  ```

  It answers `401` with `{"error":"Unauthorized"}`.

### Step 8. Seed the packs (after the deploy is Ready)

1. Before (SQL editor):

   ```sql
   select key, max(version) as newest from public.packs group by key order by key;
   ```

   Expected: 13 rows; `ai-agency` = `7`, every other row = `4`. If any shows 5 or more, stop and ask.
2. In PowerShell. `npm ci` matters this time: the release adds the Anthropic library. Type the staging service role key where it says; the last line closes the window so the key does not stay in it:

   ```powershell
   cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
   git log -1 --oneline
   npm ci
   node -e "process.exit(require('./packs/overlays/ai-agency.json').version === 8 && require('./packs/overlays/funding.json').version === 6 && require('./packs/base/b2b.json').version === 5 ? 0 : 1)"
   echo $LASTEXITCODE
   $env:NEXT_PUBLIC_SUPABASE_URL = "https://uclvrurgjogbrqejpbxr.supabase.co"
   $env:SUPABASE_SERVICE_ROLE_KEY = "<type the staging service role key here>"
   npm run seed:packs
   exit
   ```

   Check:
   - `git log` shows your "deploy release 2" commit.
   - `echo $LASTEXITCODE` prints `0`.
   - The seed prints `Seeded 13 new pack(s); 0 already up to date` (the same line the release stack printed).

   If the seed says `… changed; bump its version`, it inserted nothing: stop and ask.
3. After (SQL editor): run the same select again. `ai-agency` shows `8`, `funding` shows `6`, the other 11 show `5`.

What the new versions bring:
- The packs with "Answer a missed call" (appointment, consult, job-estimate, HVAC, law firm, plumbing): it now texts the caller back, after the alert and the call-back task. Clients already installed keep their own "Answer a missed call" (alert + task only) until the new version is applied to them or they add the template again from the gallery. The text goes out only once that client's A2P is approved.
- A new template, "Reply to new reviews" (AI draft → approval → reply on Google), installed off. It needs the Google Business Profile API (step 13).
- Funding v6: the "Partner referral received" template, installed off. Every referral alerts the client's owners and admins in the app anyway; the template is only for extra steps such as a call task.

Existing clients keep their workflows. A new client is made on the new versions. Credit repair (v5) is seeded too and stays on hold: do not use it.

### Step 9. Checks after the deploy

1. The engine, with the secret. Type the value of `WORKER_SECRET` in place of `<WORKER_SECRET>`:

   ```powershell
   curl.exe -X POST https://trifecta-crm.vercel.app/api/engine -H "Authorization: Bearer <WORKER_SECRET>"
   ```

   Check: it answers `200`.
2. The tick (SQL editor):

   ```sql
   select status, start_time from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'engine-tick') order by start_time desc limit 4;
   ```

   Check: the rows say `succeeded`, about 30 seconds apart.
3. The new partner pages refuse a made-up address:

   ```powershell
   curl.exe -I https://trifecta-crm.vercel.app/partners/zzzzzzzz/sign-in
   ```

   Check: it answers `404` and shows `X-Robots-Tag: noindex, nofollow` (the release stack answered exactly that).
4. Agency HQ (signed in as an owner) → **Health**: "No problems found", or you have done each problem's "What to do". In the first hour after the push, Health may call the new `state-deadlines` job late until its first run (minute 7 of the hour). That clears by itself. Anything else: ask.
5. Click through once: the new menu (Home, Funding, Customers, Automate, Get paid, Settings, Agency HQ); a client's **Automate → Workflows** (the start page and the folders); **Automate → Approvals**; and the Trifecta Funding client's **Funding → Partners**. Each opens without an error.
6. Vercel → Settings → Environment Variables → Production. Look at the list once more against step 1.
7. Optional, if your Vercel plan has Firewall rate limiting: add `/partners/*` to the rule of about 60 requests a minute per IP (next to Release 1's `/api/hooks/*`, `/u/*`, `/r/*`, `/i/*`, `/pay/*`, `/s/*` and `/api/errors`).
8. Not needed this time: the vault-delete block of go-live §4. This release adds no trigger that deletes from Vault.

### Step 10. The AI check (once `ANTHROPIC_API_KEY` is set and a deploy was made after it)

This is the go-live check from the Task 33 review (M11). Do it once before you sell AI. It is the first real call to Anthropic: so far the AI steps were tested only against a stand-in. If Anthropic refuses the request's form, every AI step fails, so this check must pass first.

Use the **agency's own client**: the one chosen with **Use this client's email for agency alerts** (Release 1, step 9). That client has AI without a plan tier or add-on. It must not be a funding or credit client: AI steps are off for those. If none is chosen yet, choose one first.

1. In that client: **Automate → Workflows** → **Build your own** → "When…" **Tag added**, with **Only this tag** = `ai-test`.
2. Add two steps, and **no** sending step (nothing must go to anyone):
   - **Summarize with AI**: tick the contact's first name and the business name.
   - **Write a reply with AI**: name `reply`, instructions `Write a two-sentence thank-you note.`, with the contact's first name ticked.
3. **Publish and switch on**.
4. Open a test contact of your own (your own name and email) in that client and add the tag `ai-test`.
5. Wait about a minute (the engine runs every 30 seconds). Open the workflow → **Run log**.

   Check:
   - Both steps are done. The contact has a new note with the summary.
   - No step says "AI not configured", "the AI did not answer", "the AI's answer could not be used" or another error.
6. **Sort with AI** reads the contact's last message in (a text or an email they sent). If your test contact has one, add **Sort with AI** (labels `praise, complaint, question`; What to sort = their last message), publish, remove the tag and add it again, and check the step is done and the contact got an `ai_…` tag. If no contact has a message in, note "Sort not checked yet"; it uses the same kind of call as the draft.
7. Switch the workflow **off**.

If a step fails: do not sell AI yet, and tell Claude the exact words in the run log. "AI not configured" means the key is missing from Production or the deploy came before the key.

The client's AI use this month and its AI spending cap ($20.00 a month by default) are under **Settings → Connections → Sending rules**. The full review path (draft → **Approve and send** → reply on Google) can only be tried once the Google Business Profile API is approved.

### Step 11. The next day

Run this in the SQL editor:

```sql
select distinct on (j.jobname) j.jobname, d.status, d.start_time, d.return_message
from cron.job j left join cron.job_run_details d on d.jobid = j.jobid
order by j.jobname, d.start_time desc;
```

Check: 18 rows, every job says `succeeded` with a start time inside its schedule, `state-deadlines` included. If a job says `failed`, read `return_message` and ask.

Also check Vercel → Usage: function calls and duration are still inside the plan.

### Step 12. Good to know: partner fees (Task 94d, review m5)

When a client's invoice is paid, the partner's fee on it moves from "invoiced" to "paid". If something fails at that moment, the payment itself still stands, but that fee stays "invoiced" and the server log gets a warning. It is unlikely and can be fixed by hand. If you ever see a fee still "invoiced" on the Commissions page after its invoice was paid, tell Claude.

### Step 13. Still waiting on accounts and checks (nothing to do for this release)

- **Anthropic:** the account and a Trifecta workspace with a spend limit (step 1), then the AI check (step 10).
- **Google Business Profile API:** as in Release 1. Until it is approved, "Reply to new reviews" cannot reply on Google.
- **Google app verification:** before real clients connect Gmail and Calendar beyond the 100 test users.
- **A2P (texting):** missed-call text-back texts only once that client's A2P is approved. Until then the alert and the call-back task still happen.
- **Trifecta's own email sender** (Resend on Trifecta's domain, EN207): until it exists, partner sign-in links and invites go out through the funding client's connected email. So the **Trifecta Funding client needs its email connected** before partners can sign in.
- **Twilio call recording:** with the first real client that records a forwarded call, check that the recording plays and the call keeps its recording (Task 93 go-live check).
- **Sandbox checks from Release 1** (an Authorize.net payment end to end, the Stripe restricted key), if not done yet.
- **Meta:** nothing in this release uses Meta.
- **Lawyer packet (parked):** missed-call text-back on the call's consent alone, call recording consent by state, the starter partner agreement and W-9 wording, partner commission tax questions.

### Decisions waiting on you

1. **Old backups.** Delete staging copies older than the last three releases from `C:\Users\Renan\Desktop\AI CRM Platform Backups\staging-db`.

### If something goes wrong (go-live §11 (e))

- **The app:** Vercel → Deployments → the "deploy release 1" deployment → **⋯** → **Instant Rollback**. The older app works on the new database, apart from the three actions named in step 4.
- **The database:** restore from the step 2 copy only if data went wrong, and only after you decide to (follow §11 (e)). Everything written after the copy is lost.
