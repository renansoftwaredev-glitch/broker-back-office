# Release 4 report (2026-10-16, Ruling EN253)

Status: **DONE (gate green after Ruling EN256's re-run; see "Gate re-run (Ruling EN256)").** The merge with origin/main is clean and no re-stamp was needed. db reset, seed:packs, demo:seed, test:db, unit, int, typecheck, lint, build and gen:types were green on the first run, and `csp.spec.ts` passed against the production build.

The whole e2e first had 4 failures (353 passed, 33 did not run, of 390). All 33 not-run tests sat in three of the four failing files. By Ruling EN256 the four files were re-run in full with `--workers=1`: **84/84 passed**, including the 4 failures and the 33. That run was at an average of 100% CPU, so no failure repeated even under heavier load. The first-run failures are load flakes, not regressions.

The release notes are written. Nothing is pushed. Renan approves before any push.

Original status of the first gate, kept for the record: BLOCKED (4 e2e failures not on the known-flake list).

## Branch

- Worktree: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\release-1` (stack `AI_CRM_Platform_Release`, 573xx, app 3300), new branch `release/r4` (not pushed). `.design-scratch/` kept.
- `git fetch origin` first: origin/feat/lane2j = **d077a60533c5582923b2191d0c7421af83ac430a** (the Merge 92-5 head: feat 9e050c01 + Task 92-5), origin/main = **991644fd** ("deploy release 3", Renan's empty commit on release/r3 dfb95281). The branch was cut from that exact sha (`git switch -c release/r4 d077a605…`).
- Release commits on top of d077a605:
  - `b97e81ff` chore(release): drop the build ledger and the SDD skill from the release (`git rm -r --cached .superpowers .claude/skills/subagent-driven-development`, 1040 files; no other `.claude` file is tracked)
  - `c7669832` Revert "chore(local): engine worktree ports" (reverts dca4a380, which is in feat's history)
  - `a6d96c5d` Merge origin/main (991644f, deploy release 3) into release/r4 — **clean, no conflicts** (ort). The merge changed no file (`git diff c7669832 a6d96c5d` is empty): main's commits on top of feat's ancestry were Release 3's own release commits.
- **release/r4 head: `a6d96c5d`** (full: `a6d96c5d254b9c9f1efc1ccf10ce0f73a1ebc2d7`). This is the sha main fast-forwards to.
- Checks:
  - origin/main is an ancestor of release/r4 (`merge-base --is-ancestor`): main can fast-forward. 94 commits ahead (91 from feat since Release 3's cut f5c25c44, plus the 3 above).
  - `git diff origin/main release/r4 -- supabase/config.toml tests/unit/scripts/demo-safety.test.ts` is empty, and no `.superpowers/` or `.claude/` path differs from main (0 paths).
  - `git diff d077a605 release/r4`, ledger and SDD skill excluded, is only `supabase/config.toml` and `demo-safety.test.ts` (the dca4a380 revert): the release carries exactly feat/lane2j's code.
  - No commit in d077a605's history since f5c25c44 names Task 92-9 (lane 1, not in this release).
  - `origin/main..release/r4`: 356 files, +17311 −4047.
- Local-only, never committed: `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` carry the release stack's ports again (the Release 3 copies, saved to the session scratchpad before the branch switch and put back after the merge; they differ from the branch only in ports, project_id and the 3300 URLs), marked `git update-index --skip-worktree`. `.env.local` is the existing one (its publishable key matches `supabase start`; only its key names were read, no values).
- Untracked copies that `git rm --cached` left behind (`.superpowers/`, 1042 files, which includes the 9 Task 33 screenshots from Release 3's e2e, and `.claude/skills/subagent-driven-development/`, 7 files) were moved to the session scratchpad (`…\scratchpad\r4-untracked`), as in Release 3 (they make lint read ledger mock files). Nothing was deleted.
- `npm ci` was not needed locally: `package.json` moves `shadcn` 4.21.4 from dependencies to devDependencies, and the lock's only other change is 308 `"dev": true` flags. The installed packages are the same (`shadcn` 4.21.4 present). The Staging folder still runs `npm ci` (step 3).

## Migrations (EN13)

- Staging's newest migration is the last one Release 3 applied: `20261015192707_partner_staff_words.sql` (release-3-report.md, "Migrations", item 31). origin/main's newest is the same file.
- No migration of main is missing from the branch, and none was changed: `git diff --name-status origin/main release/r4 -- supabase/migrations` lists only `A` rows (19).
- 19 migrations are new to staging. Every one sorts after `20261015192707`, so **no re-stamp was needed** (Merge 99 and Merge 92-5 had already re-stamped the lane-2 ones after feat's newest). Apply order:

1. `20261015204456_sensitive_guards.sql` (92-3)
2. `20261015224907_sensitive_guards_fixes.sql` (92-2/92-3 fix round 1)
3. `20261016015223_connections_hook_key_hidden.sql` (92-1 fix round 1; grants only: members can no longer read `connections.hook_key`)
4. `20261016023446_webhook_failure_alerts.sql` (92-1 fix round 2; `webhook_failure_record`, `health_problem_done`, the keep-manual trigger on `health_problems`)
5. `20261016033709_webhook_alert_kinds.sql` (92-1 fix round 3; `webhook_failure_record` with a kind; new `connection_secret_drop`)
6. `20261016043443_connection_secret_drop_calendly_only.sql` (92-1 fix round 4)
7. `20261016055309_template_quality.sql` (Task 100b; deposit columns on `payment_settings`, `subscription_vars`, `subscription_sweep` with the renewal notice)
8. `20261016082340_template_quality_fixes.sql` (Task 100 fix round 1)
9. `20261016094508_template_quality_amount_words.sql` (Task 100 fix round 2)
10. `20261016111001_partner_payout_void_chain.sql` (92-4, C57; `payout_void`)
11. `20261016111104_stripe_refund_rekey.sql` (92-4, C87; `payment_record`)
12. `20261016121723_authorize_net_daily_check_due.sql` (92-4 fix round 1; data only: connected Authorize.net connections get `next_poll_at = now()`)
13. `20261016131806_engine_run_end_and_rate_limit.sql` (92-8, C20, C114)
14. `20261016132045_signing_held_retry.sql` (92-8, C118; `signing_held_due`)
15. `20261016132753_send_step_tag_when_sent.sql` (92-8, EN245 a; `engine_begin`)
16. `20261016150426_engine_fix_round_1.sql` (92-8 fix round 1; `step_runs.tag_when_sent`, `engine_begin`, `engine_finish`, `signing_held_due`, `signing_due_reminders`, index `signing_requests_ended_idx`)
17. `20261016161204_app_shell.sql` (Task 99; re-stamped at Merge 99)
18. `20261016161240_clients_with_contacts.sql` (Task 99; re-stamped at Merge 99)
19. `20261016175539_invoice_carries.sql` (92-5; re-stamped at Merge 92-5; index `invoices_estimate_open_idx`, `coupon_uses`)

- No new `cron.schedule`, `cron.unschedule` or `cron.alter_job` in any of the 19 (grep), and the release stack shows the same 23 jobs as Release 3 after `db reset`.
- Old app on the new database (between Renan's push and the deploy), from reading the 19 migrations and origin/main's code:
  - Only one function is dropped: `webhook_failure_record`'s 4-argument form, created and replaced inside this release (the old app never calls it). Every other re-created function keeps its signature, grants restated.
  - `connections`: the table-wide `select` for `authenticated` becomes a 14-column grant without `hook_key`. Every member read of `connections` in origin/main's `src` names granted columns (`provider, status, last_error_code, scopes, account_ref`, `client_id`).
  - **One side effect:** migration 12 makes connected Authorize.net connections due for a poll. The old app's engine has no Authorize.net poll, so `run.ts` saves `next_poll_at = null` for them ("a poll that was removed; the connection is not polled again", origin/main `src/lib/automation/run.ts` line 154 and the `engine_poll_done` call). Within a minute of the push, migration 12's effect is undone on staging. The reconnect that Merge 92 already requires (step 9 B) sets `next_poll_at = now` again (92-4's `connectAuthorizeNet`), so the notes check it there instead of right after the push. Not tested on staging; read from the code.
  - `connection_secret_drop` deletes from `vault.secrets` (security definer), so the notes run go-live §4's Vault block once after the push.

## Gate (release stack, after `npx supabase db reset`)

| Step | Result |
| --- | --- |
| `npx supabase start` / `npx supabase db reset` | OK, 287 migrations applied from scratch, newest `20261016175539` |
| `npm run seed:packs` | `Seeded 13 new pack(s); 0 already up to date` |
| `npm run demo:seed` | exit 0 |
| `npm run test:db` | PASS, 130 files, 6200 tests |
| unit (`npx vitest run`) | 234 files, 5385 passed |
| `npm run test:int` (NODE_OPTIONS 4 GB) | 71 files, 722 passed, first run (862 s) |
| `npm run typecheck` | clean, first run. `.next/dev/types` was there (from Release 3's dev server) and was deleted before the run, as the controller said |
| `npm run lint` | clean: 0 errors, 0 warnings (the ledger mocks are no longer in the folder) |
| `npm run build` | OK, compiled, 32/32 static pages |
| `npm run gen:types` | no diff (line endings only; file restored) |
| whole e2e (`npx playwright test`, NODE_OPTIONS 4 GB, after `npm run demo:reset`) | Run 1: **353 passed, 4 failed, 33 did not run** of 390 (42.3 min). Re-run (Ruling EN256) of the four files in full, `--workers=1`: **84 passed, 0 failed** (15.0 min). See "Gate finding" and "Gate re-run" |
| `npm run demo:reset` | exit 0 (before and after the e2e) |
| `select … from cron.job` (local) | 23 jobs, each once, all active: the same 23 as Release 3 |
| packs (local, after seed) | ai-agency 15; roofing 14; appointment, funding, hvac, job-estimate, plumbing, visit 13; b2b, consult, credit-repair, law-firm, membership 12 (the same as the `packs/` files) |
| curl on the built app (`next start -p 3300`, with made-up local Stripe values and a made-up path key) | `/login`: 200, `X-Frame-Options: DENY`, the full policy (`default-src 'self'` … `object-src 'none'` … `frame-ancestors 'none'`, `connect-src 'self' http://127.0.0.1:57321`). `/d/<43 letters>`: 404, the same policy with `object-src 'self' blob:`, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, `Cache-Control: private, no-store`. `/pay/abc.<43 letters>`: 404 noindex. `POST /api/hooks/stripe/platform` and `/connect` (the old addresses): 404. Both with a wrong 64-character key: 404; with the right key and no signature: 400. `POST /api/hooks/authorizenet/<32 letters>` and `/authorizenet/1` (old numbered shape): 200. `POST /api/engine`: 401 `{"error":"Unauthorized"}` |
| `tests/e2e/csp.spec.ts` against the production build (go-live §6: "before the first release with a changed policy"; a temporary config with `next start`, deleted afterwards, never committed) | **3 passed** (49 s); the server printed the expected test-only-setting warnings, proving it ran as production |

### Gate finding: 5-second UI waits under load (run 1; resolved by the re-run below)

Every failure is a 5-second `expect` right after a click, with the click's work still running:

| Test | What the page showed when the 5 s ran out |
| --- | --- |
| `plans.spec.ts:503` "an unknown ?plan= is ignored, Starter stays chosen, and a client made as it stands is on Starter with its fee" | still on `/clients/new?plan=gold`; the page snapshot shows the button **"Creating…" [disabled]**: the create-client action had not answered yet (line 516) |
| `team.spec.ts:69` "admin creates two clients, renames a pipeline of the first and connects it to GoHighLevel" | the same: still on `/clients/new`, button **"Creating…" [disabled]** (helper `createClientInUi`, `tests/e2e/helpers.ts` line 42, called at team.spec.ts:74) |
| `signing-handoff.spec.ts:148` "the owner sends a template to several contacts and watches it go" | the h1 was still "Send to many", not "E2E Bulk agreement to 3 contacts" (line 184), after Send. The same test failed in Release 3's run 1 under load and passed in its quiet re-run |
| `workflows.spec.ts:1124` "at 375 px a text step's sheet puts in a value with Personalize and moves the step with its menu" | after Escape, one dialog was still open (line 1131) |

- The 33 "did not run" are the serial tests after these failures in the same files: plans.spec 8 (`:524` … `:711`), team.spec 4 (`:94` … `:198`), workflows.spec 21 (`:1181` … `:2170`). signing-handoff `:148` is its file's last test.
- No failure shows an error message on the page, and the web server logged only the usual aborted-request lines (`Error: aborted`, ECONNRESET).
- **Load.** CPU (Win32_Processor LoadPercentage, one sample a minute, 42 samples over the run): **average 94%**, 24 samples at 99–100%, and 99–100% without a break from about minute 22 to the end. The four failures are tests 234, 293, 330 and 369 of 390, at about minutes 24, 29, 33 and 39 by the summed test times: all inside that stretch. Lane 2's app on 3200 was running, and the main, engine and lane-2 Supabase stacks were up beside the release stack. (The progress log's Ruling EN254 also has Task 92-12 running in lane 2 and lane 1's 92-9 fix at the same time.)
- **Same code, green before.** Merge 92-5 ran the whole e2e on d077a605, the same code, on the lane-2 stack: 390/390 at an average of 87% CPU. release/r4 adds no code to d077a605 (the release commits only untrack the ledger, revert the local ports and merge a main that changes no file).
- None of the four is on the brief's list of known load flakes (what-if.test, C128, C129, C133, C99), so none was re-run in run 1 itself: the gate stopped there and was reported. The controller then ruled the re-run below (EN256).
- Possible carry → Task 92-12: creating a client (pack install) and the bulk send can take longer than 5 s at 100% CPU; the two create-client waits (`createClientInUi` in `tests/e2e/helpers.ts`, and plans.spec's own wait after `fillNewClient`) and the bulk-send heading wait are the same kind of 5-second navigation wait as Release 3's signing failures.

### Gate re-run (Ruling EN256): the four files in full, workers=1 — 84/84 passed

- **The 33 not-run tests, located first.** In run 1's log, every `-` (did not run) line belongs to one of the four files: plans.spec 8, team.spec 4, workflows.spec 21 (33 in all); signing-handoff 0. They are the serial tests after each file's failure. No other file had a test that did not run, so no other file was added.
- **Setup, on release/r4 `a6d96c5d`:** `npx supabase start`, `npx supabase db reset`, `npm run seed:packs` ("Seeded 13 new pack(s); 0 already up to date"), `npm run demo:seed` (exit 0).
- **Run:** `NODE_OPTIONS=--max-old-space-size=4096 npx playwright test tests/e2e/plans.spec.ts tests/e2e/team.spec.ts tests/e2e/signing-handoff.spec.ts tests/e2e/workflows.spec.ts --workers=1`. Playwright started the app on 3300 itself.
- **Result: 84 tests, 84 passed, 0 failed, 0 flaky, 0 did not run (15.0 min), on the first try.** Run 1's four failures all passed:
  - `plans.spec.ts:503`
  - `team.spec.ts:69`
  - `signing-handoff.spec.ts:148`
  - `workflows.spec.ts:1124`

  The 33 that did not run in run 1 passed too.
- **CPU** (Win32_Processor LoadPercentage, one sample every 30 s, 30 samples over the run): **average 100%** (min 99, max 100). Lane 1 and lane 2 were still busy, and lane 2's app was on 3200. The load was higher than in run 1 (94%), and no failure repeated, so run 1's four were load timing, not a regression.
- **Verdict:** with run 1's 353 passes and this re-run's 84, every one of the 390 e2e tests has a green run on release/r4. **The gate is green.**
- Afterwards: `npm run demo:reset` (exit 0), then `npx supabase stop`. Nothing listens on 3300. The lane-2 stack and its app on 3200, and the main and lane-1 stacks, were not touched.

Other notes:
- e2e wrote the 9 Task 33 screenshots into an untracked `.superpowers/…/design/built/33/` in the release worktree again. They are untracked, not on the branch, and left in place.
- Doc gaps (carry → the next docs pass, not blocking):
  - `docs/go-live.md` §11 (b) still lists 17 jobs; staging has 23 (Release 3's carry, unchanged).
  - `src/lib/connectors/stripe/spec.ts` `CONNECT_EVENTS` (an unused list) lacks Release 3's five `customer.subscription.*` events; the notes below list all 17 for the Connected accounts destination.
- The release stack (`AI_CRM_Platform_Release`, 573xx) was stopped at the end (`npx supabase stop`); nothing listens on 3300. The lane-2 stack and its app on 3200, and the main checkout's and lane 1's stacks, were not touched. `.demo/login.md` in the release worktree was written by `demo:seed` and was not read. The temporary Playwright config for the production CSP run was deleted.

## Release notes for Renan

What this release brings to staging:
- **Safer webhooks (Task 92-1).** Stripe's two webhook addresses now end in a secret key that only you and Stripe know. Each Authorize.net client gets its own random webhook address. When the app cannot save a payment notice, a Health problem opens and stays until you press **Mark done**.
- **Hardening (92-2, 92-3).** Every page sends a strict security policy and cannot be shown inside another site. A pay link (`/pay/`) takes at most 5 Pay clicks a minute, and the app's stored copy of a message shows `[payment link]` instead of the link. Signing uploads with scripts or attached files are refused. The SSN and card guards also read digits written in other scripts.
- **Money matching (92-4).** Authorize.net gets a daily check that records any payment, void or refund the webhook missed (30 days back the first time). A refund made in Stripe now finds its payment. Voiding a chain of partner payouts cancels both lines.
- **Engine (92-8).** Text and email steps can tag the contact when the message goes. A signing email that was held is sent once the hold ends. An approval's task closes when its run ends. A busy minute still sends reminders.
- **Templates (Task 100).** Every pack's templates were rebuilt to a written quality bar (speed to lead, review requests that ask once, estimate follow-up, renewal notices, deposits), plus 12 new templates. New templates install switched off. New **Deposits** settings under Settings → Payments.
- **Speed (Task 99).** Busy pages show their outline and title at once, then fill in. The busiest pages make fewer database calls (a client's Home 33 → 21, Agency HQ 25 → 14).
- **Invoices and estimates (92-5).** Copy any estimate, extend an open one, coupon uses counted right; the invoice editor names the customer and keeps the total in view on a phone.
- **Look (98 batches 2 and 3).** Contacts, the contact page, the deal page and board, Payments, and the funding staff screens (Funding HQ, Lenders, a lender, Programs).

Not in it: Task 92-9 (lane 1, still being built).

Release sha: **`a6d96c5d254b9c9f1efc1ccf10ce0f73a1ebc2d7`** (`a6d96c5`), branch `release/r4`. main fast-forwards to this sha.

Do the steps in order. Do the check in each step before you go to the next one. Type secrets only where a step says to. Never paste them into a chat, a commit or a document. All commands are for **Windows PowerShell**, where `curl` is typed `curl.exe`.

### Step 0. Your yes, then Claude pushes the branch

Say yes to the push. Claude then runs `git push origin release/r4`. This only uploads the branch: nothing goes live.

### Step 1. Vercel: one new variable, and the Function Region (before the deploy in step 8)

1. **Make the Stripe address key.** In PowerShell:

   ```powershell
   $b = New-Object byte[] 32
   [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
   -join ($b | ForEach-Object { $_.ToString("x2") })
   ```

   It prints 64 characters, only `0`–`9` and `a`–`f`. That is the key. Use this hex line, not the base64 one in go-live: base64 has `+`, `/` and `=`, which a web address cannot take here.

   Save the key in your password manager. You type it in two more places: Vercel now, and Stripe's two webhook addresses in step 9. Close the PowerShell window afterwards.
2. **Put it in Vercel.** Vercel → the project → **Settings** → **Environment Variables** → **Add New**:
   - Key: `STRIPE_WEBHOOK_PATH_KEY`
   - Value: paste the key (you type it; nobody else does)
   - Environments: **Production only** (untick Preview and Development)
   - **Save**.

   What it is: the last part of both Stripe webhook addresses (`…/api/hooks/stripe/platform/<key>` and `…/api/hooks/stripe/connect/<key>`). Only you and Stripe know it, so nobody else can post to those addresses. Without it, both answer 503; with any other key, 404. Changing it later means changing both addresses in Stripe too.
3. **No other new variable.** The reports name only this one.

   Check that these are still there: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `WORKER_SECRET`, `VAULT_KEK_V1`, `APP_URL` = `https://trifecta-crm.vercel.app`, `LINK_TOKEN_SECRET`, `AUTHORIZENET_SANDBOX` = `true` (staging only), and now `STRIPE_WEBHOOK_PATH_KEY`. `ANTHROPIC_API_KEY` stays if you added it. The Stripe and Google variables stay "add when you offer that provider".

   **Must never be in Production** (delete any you find before step 8): `GHL_BASE_URL`, `GOOGLE_BASE_URL`, `TWILIO_BASE_URL`, `RESEND_BASE_URL`, `STRIPE_BASE_URL`, `A2P_SITE_BASE_URL`, `AUTHORIZENET_BASE_URL`, `CALENDLY_BASE_URL`; `PORT`, `MAILPIT_URL`, `GHL_MOCK_PORT`, `GOOGLE_MOCK_PORT`, `TWILIO_MOCK_PORT`, `RESEND_MOCK_PORT`, `STRIPE_MOCK_PORT`, `ANET_MOCK_PORT`, `CALENDLY_MOCK_PORT`; `VAULT_KEK_V2`; `NODE_ENV`, `NEXT_RUNTIME`, `VERCEL_ENV`. New on this list: **`DEBUG_QUERIES`** (a developer's call counter; it does nothing in production, so never add it).
4. **Function Region.** Vercel → the project → **Settings** → **Functions** → **Function Region**. Check it says **Portland, USA (West) – `pdx1`**. Task 99's speed gains assume the app runs there, next to the database. If it says anything else, stop and ask.

Check: the Production list has the "still there" names, `STRIPE_WEBHOOK_PATH_KEY` is set for Production only, none of the "never" names is there, and the region is `pdx1`.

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
git checkout --detach origin/release/r4
git log -1 --oneline
npm ci
if (Test-Path ".next\dev\types") { Remove-Item -Recurse -Force ".next\dev\types" }
Test-Path ".next\dev\types"
```

Check:
- `git status --short` prints nothing. If it prints anything, stop and ask.
- `git log` prints `a6d96c5 Merge origin/main (991644f, deploy release 3) into release/r4`.
- `npm ci` ends with no line starting `npm error`. (This release moves one library, `shadcn`, to the build-only list, so the folder must be installed again.)
- The last line prints `False`. Many pages moved into new folders (Task 99); old generated files in `.next\dev\types` still name the old places and make the type check fail. They are made again when needed.

### Step 4. Checks before the push (SQL editor; they change nothing)

Supabase → the staging project → **SQL editor**. Run each one alone.

1. **The estimate prefix check (as in Release 3):**

   ```sql
   select count(*) from payment_settings where invoice_prefix = 'EST-';
   ```

   Check: it answers **0**. Anything else: stop and ask.
2. **Authorize.net connections without their new key:**

   ```sql
   select count(*) from public.connections where provider = 'authorize_net' and hook_key is null;
   ```

   Write the number down. On staging today any number is fine: each one is a client who presses Connect again in step 9. **Before real payments** (production, or staging taking real money) it **must be 0**; if it is not 0 there, do not deploy there.

   Then the list of those clients, for step 9:

   ```sql
   select c.client_id, cl.name, c.status, (c.hook_key is null) as must_connect_again
   from public.connections c join public.clients cl on cl.id = c.client_id
   where c.provider = 'authorize_net'
   order by cl.name;
   ```

   Keep this list open.
3. **The other checks before money flows** (from Merge 92 and Task 92-4). On staging they are done in later steps; before real payments, every one must be done:
   - `STRIPE_WEBHOOK_PATH_KEY` is set in Production (step 1), and both Stripe addresses answer 200 (step 9, part A).
   - Stripe's restricted key has **Invoices** at Write (or at least Read). A refund now reads the invoice payments on the connected account; without it a refund answers 500 and Stripe keeps retrying (step 9, part A).
   - Every Authorize.net client has pressed Connect again and the query in 2 answers 0 (step 9, part B).
   - One Authorize.net sandbox check has passed (step 9, part C). The daily check was built against a stand-in of Authorize.net; the sandbox is its first real test.

### Step 5. Push the database (before main moves)

1. List the migrations:

   ```powershell
   npx supabase migration list
   ```

   Check:
   - Every row up to and including `20261015192707` has a time under Remote.
   - Exactly **19** rows have Remote empty: the first is `20261015204456`, the last is `20261016175539` (the list in "Migrations" above).
   - No row with Remote empty sits above a row with a time.

   If anything differs, stop and ask.
2. Dry run (changes nothing):

   ```powershell
   npx supabase db push --dry-run
   ```

   Check: it lists the same 19 files and nothing else. If it suggests `--include-all`, stop and ask.
3. The real push:

   ```powershell
   npx supabase db push
   ```

   It lists the migrations and asks `Do you want to push these migrations …? [Y/n]`. Check the list is the same 19, then type `Y` and press Enter. Check: `npx supabase migration list` now shows a time under Remote on every row.

**Between this step and step 8, the old app runs on the new database.** Nothing visible is expected to break: no function the old app calls lost or changed an argument, and every column the old app reads is still readable (checked by reading the migrations and the old code, not tested on staging). One known side effect: a migration makes each connected Authorize.net client due for the new daily check, but the old app's engine does not know that check yet, so within a minute it marks each one "never check". Pressing Connect again in step 9 B puts each back on the daily check, and step 9 B checks it. Go straight on through steps 6 to 8.

### Step 6. Right after the push (SQL editor)

1. **The scheduled jobs:**

   ```sql
   select jobname, schedule, active from cron.job order by jobname;
   ```

   Check: **23 rows**, each listed once, all `true`. **No job is new or renamed in this release**: the same 23 as Release 3:
   `alerts-trim` `47 3 * * *`, `app-errors-trim` `13 4 * * *`, `calls-trim` `53 3 * * *`, `client-messages-trim` `57 3 * * *`, `client-purge` `41 3 * * *`, `engine-maintenance` `17 3 * * *`, `engine-tick` `30 seconds`, `estimate-expiry` `13 * * * *`, `health-check` `*/15 * * * *`, `invoice-late-fees` `9 * * * *`, `invoice-overdue-sweep` `5 * * * *`, `messages-stuck` `*/5 * * * *`, `recurring-invoices` `11 * * * *`, `results-emails` `7 * * * *`, `reviews-purge` `59 3 * * *`, `signing-expire` `17 * * * *`, `signing-stuck` `47 * * * *`, `stale-deal-sweep` `35 * * * *`, `state-deadlines` `7 * * * *`, `subscription-reminders` `17 * * * *`, `sync-worker` `* * * * *`, `vault-dispose` `23 4 * * *`, `workflow-purge` `27 3 * * *`.

   The new background work runs inside existing jobs, not as jobs of its own:
   - held signing emails sent again (92-8): inside `engine-tick`;
   - the Authorize.net daily check (92-4): inside `engine-tick`, once a day per connection;
   - the "renewal notice" (7 to 60 days before a renewal, Task 100): inside `subscription-reminders`.
2. **Vault delete check (go-live §4).** This release adds a function that deletes a Calendly token from Vault (`connection_secret_drop`). Open `C:\Users\Renan\Desktop\AI CRM Platform Staging\docs\go-live.md`, section 4, copy the whole SQL block (it starts `begin;` and ends `rollback;`, so it changes nothing) and run it in the SQL editor.

   Check: the notice `OK: deleting a client deletes its GHL token, its connection secrets and its webhook secrets`. A `permission denied for table secrets` error: stop and ask.

### Step 7. Your OK, then main moves

Say OK. Claude then fast-forwards main to the release:

```
git push origin a6d96c5d254b9c9f1efc1ccf10ce0f73a1ebc2d7:refs/heads/main
```

This is a fast-forward: main (`991644f`, your "deploy release 3") is already inside the release. Step 8 makes Vercel deploy it.

### Step 8. Your deploy commit

Same PowerShell window:

```powershell
cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
git fetch origin
git checkout --detach origin/main
git log -1 --oneline
git commit --allow-empty -m "deploy release 4"
git push origin HEAD:main
```

Check:
- Before the commit, `git log` prints `a6d96c5 …`.
- After the push, Vercel → **Deployments** shows a new Production deployment, "deploy release 4", that turns **Ready**.
- Then run:

  ```powershell
  curl.exe -i -X POST https://trifecta-crm.vercel.app/api/engine
  ```

  It answers `401` with `{"error":"Unauthorized"}`.

From the moment it is Ready, Stripe's posts to its old addresses get 404. Go straight on to step 9.

### Step 9. Vendor settings (same sitting as the deploy)

**A. Stripe** (only if Stripe webhooks are set up on staging; test mode now, live mode later with the live key's own destinations).

Stripe → **Developers** → **Webhooks**.
1. The **"Your account"** destination → **Edit destination** → Endpoint URL:
   `https://trifecta-crm.vercel.app/api/hooks/stripe/platform/<your key>` → **Save**.
   Its events stay the same; check these 7 are listed: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`.
2. The **"Connected accounts"** destination → **Edit destination** → Endpoint URL:
   `https://trifecta-crm.vercel.app/api/hooks/stripe/connect/<your key>` → **Save**.
   Its events stay the same; check these 17 are listed: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `invoice.paid`, `invoice.payment_failed`, `invoice.voided`, `invoice.marked_uncollectible`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`, `account.application.deauthorized`, and Release 3's five `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`.
3. The signing secrets stay the same. Do not change `STRIPE_WEBHOOK_SECRET` or `STRIPE_CONNECT_WEBHOOK_SECRET`.
4. **"One delivery shows 200"**, on each of the two destinations: open a recent delivery → **Resend** → it is answered **200** at the new address.
   - 404: the address or the key differs from Vercel's;
   - 503: `STRIPE_WEBHOOK_PATH_KEY` is not set on this deployment (step 1, then redeploy);
   - 400: the signing secret changed.
5. Then **Resend** every delivery that failed since the deploy. On staging this is required: test mode stops retrying within hours.
6. Developers → **API keys** → your restricted key: **Invoices** must be Write (or at least Read). Add it if missing.

**B. Authorize.net: every client presses Connect again** (each one on step 4's list whose card says Connected).
1. Open the client → **Settings** → **Connections** → the Authorize.net card → **Connect**, with its three current sandbox keys.
2. Check, in that client's Authorize.net sandbox account → **Account** → **Webhooks**: one "Trifecta payments" webhook, **Active**, whose address ends in a 32-character key. The card says **Connected** (not "Webhook inactive").
3. Within a minute the daily check reads the last 30 days and records any payment, void or refund the app missed, including any from the deploy until now. Then compare the client's **Payments** with its Authorize.net transactions; record any missing one by hand.
4. When all are done, run these two in the SQL editor:

   ```sql
   select count(*) from public.connections where provider = 'authorize_net' and hook_key is null;
   select count(*) from public.connections where provider = 'authorize_net' and status = 'connected' and next_poll_at is null;
   ```

   Check: both answer **0**. The first means every client has its new address; the second means every one is on the daily check. If the second is not 0, a Connected client was missed: press Connect again on it.

**C. One Authorize.net sandbox check** (one test client whose default payment provider is Authorize.net, its sandbox account connected).
1. Make a $1.00 invoice to yourself (your own email) and send it. Open its Pay link and pay with Authorize.net's sandbox test card `4111 1111 1111 1111`, any future expiry date, any 3-digit code.
2. Check: within a minute the invoice shows **Paid** and the client's **Payments** lists it. That is the Authorize.net webhook's "one delivery shows 200": the webhook reached the new address and was recorded.
3. Check the daily check ran on real Authorize.net answers (SQL editor):

   ```sql
   select cl.name, c.last_error_code, (c.poll_cursor is not null) as checked, c.next_poll_at
   from public.connections c join public.clients cl on cl.id = c.client_id
   where c.provider = 'authorize_net' and c.status = 'connected'
   order by cl.name;
   ```

   Check: for each client, `last_error_code` is empty, `checked` is `true` and `next_poll_at` is about a day ahead. Any code: write it down and ask.
4. Step 12 checks it again the next day: no second payment for that invoice.

**D. Calendly, Twilio, Resend, Webhooks in:** nothing to change. Their addresses did not change.

### Step 10. Seed the packs (after the deploy is Ready)

1. Before (SQL editor):

   ```sql
   select key, max(version) as newest from public.packs group by key order by key;
   ```

   Expected: 13 rows; `ai-agency` `11`; `funding`, `hvac`, `job-estimate`, `plumbing`, `roofing` `9`; `appointment`, `b2b`, `consult`, `credit-repair`, `law-firm`, `membership`, `visit` `8` (what Release 3 seeded). If any shows more, stop and ask.
2. In PowerShell. Type the staging service role key where it says; the last line closes the window so the key does not stay in it:

   ```powershell
   cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
   git log -1 --oneline
   node -e "process.exit(require('./packs/overlays/ai-agency.json').version === 15 && require('./packs/overlays/roofing.json').version === 14 && require('./packs/overlays/funding.json').version === 13 && require('./packs/base/job-estimate.json').version === 13 && require('./packs/base/b2b.json').version === 12 ? 0 : 1)"
   echo $LASTEXITCODE
   $env:NEXT_PUBLIC_SUPABASE_URL = "https://uclvrurgjogbrqejpbxr.supabase.co"
   $env:SUPABASE_SERVICE_ROLE_KEY = "<type the staging service role key here>"
   npm run seed:packs
   exit
   ```

   Check:
   - `git log` shows your "deploy release 4" commit.
   - `echo $LASTEXITCODE` prints `0`.
   - The seed prints `Seeded 13 new pack(s); 0 already up to date` (the same line the release stack printed).

   If the seed says `… changed; bump its version`, it inserted nothing: stop and ask. (`npm ci` was run in step 3; nothing changed in the folder since.)
3. After (SQL editor): run the same select again. Expected:
   - `ai-agency` `15`
   - `roofing` `14`
   - `appointment`, `funding`, `hvac`, `job-estimate`, `plumbing`, `visit` `13`
   - `b2b`, `consult`, `credit-repair`, `law-firm`, `membership` `12`

What the new versions bring (new templates install **switched off**; existing clients keep their own workflows, new clients get the new versions):
- Templates rebuilt to the quality bar (Task 100): speed to lead (alert, email, text, follow-up for 7 days), review requests that ask each customer once and only after the final payment, estimate follow-up, "Renews soon" and a yearly renewal notice, failed payment, "Deposit when won" with state caps.
- 12 new templates: yearly renewal notice, reply alert, seasonal tune-up, storm check-in, law intake and conflict-check notice, second-visit rebook, member welcome, lapsed-member win-back, lead nurture, referral ask, lost-deal win-back.
- The ask templates set their "asked" tag on the message itself, as it goes (92-8).
- Credit repair (v12) is seeded too and stays on hold: do not use it.

### Step 11. Checks after the deploy

1. **The engine, with the secret.** Type the value of `WORKER_SECRET` in place of `<WORKER_SECRET>`:

   ```powershell
   curl.exe -X POST https://trifecta-crm.vercel.app/api/engine -H "Authorization: Bearer <WORKER_SECRET>"
   ```

   Check: it answers `200`.
2. **The tick** (SQL editor):

   ```sql
   select status, start_time from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'engine-tick') order by start_time desc limit 4;
   ```

   Check: the rows say `succeeded`, about 30 seconds apart.
3. **The new security headers** (PowerShell):

   ```powershell
   curl.exe -I https://trifecta-crm.vercel.app/login
   curl.exe -I https://trifecta-crm.vercel.app/d/abcdefghijklmnopqrstuvwxyzabcdefghijklmnopq
   curl.exe -I https://trifecta-crm.vercel.app/pay/abc.abcdefghijklmnopqrstuvwxyzabcdefghijklmnopq
   curl.exe -i -X POST https://trifecta-crm.vercel.app/api/hooks/stripe/platform
   ```

   Check:
   - `/login`: `X-Frame-Options: DENY`, and a `Content-Security-Policy` that starts `default-src 'self'`, has `object-src 'none'`, names `https://uclvrurgjogbrqejpbxr.supabase.co` in `connect-src`, has no `'unsafe-eval'`, and ends `frame-ancestors 'none'`.
   - `/d/…`: `404`, and its policy has **`object-src 'self' blob:`** (so a disclosure PDF can show).
   - `/pay/…`: `404` (a made-up pay link; it is never counted toward the 5-a-minute limit).
   - the old Stripe address: `404`.
4. **Agency HQ → Health** (signed in as an owner): "No problems found", or you have done each problem's "What to do". **New in this release, two kinds that stay until someone presses Mark done:**

   | What it says | What it means | What to do |
   | --- | --- | --- |
   | "A payment notification from Stripe (or Authorize.net) for *client* could not be recorded (code …)". The same words come as "A subscription update…", "A dispute notice…", "A Stripe disconnect notice…" or "A notification from Stripe…", and as "…for Trifecta's own account" for your own Stripe. | The provider sent it and was told it arrived, so it will **never send it again**, but the app could not save it. | Follow its "What to do": open the client → **Payments** and check that payment (or subscription) by hand against Stripe or Authorize.net (it names the notice or transaction); record or change it if it differs. A dispute: answer it in the client's own Stripe before its deadline. A disconnect notice: open the client → Settings → Connections and check the Stripe card. Then press **Mark done**. The code `ANET_REFUND_UNMATCHED` means a refund in Authorize.net of a Trifecta payment never recorded here: check both by hand. |
   | "Incoming (or Twilio, Resend, Calendly) webhooks could not be saved *N* times within an hour, the same way each time (code …)". | The same failure more than 3 times in one clock hour. The sender was told each one arrived, so it will not send them again, and what they carried was not saved. | Send the words and the code to Claude (Errors lists it as `WebhookNotRecorded`). Once it is fixed, press **Mark done**. |

   - Each opens one alert to the owners. The same failure again does not open a second one.
   - Both also count under **Errors** as `WebhookNotRecorded`.
   - Only owners see Health (an admin with MFA could press Mark done but cannot see the page).
   - Not on Health, but new: an Authorize.net card can say **"Webhook inactive"** (the daily check could not switch its webhook back on; its words say what to do), and a contact with 50 tags gets a task "*name* has 50 tags, the most a contact can hold. Remove one so this message can go."
5. **`/pay/` masking.** On the test client of step 9 C: open the contact that is you → **Request a payment** → $1.00, by **email** → Send.
   - Your inbox: the email has a working pay link.
   - In the app, the contact's conversation shows the same email with **`[payment link]`** where the link was.
6. **A signing PDF still shows** (`object-src 'self' blob:` on `/d/`, and the new policy everywhere).
   1. On a test client, send one document for signing to yourself. Open the signing link from the email. Check: the PDF pages show, and you can sign.
   2. Copy the token from that link (the long part after `/s/`) and run, with it in place of `<token>`:

      ```powershell
      curl.exe -I "https://trifecta-crm.vercel.app/s/<token>/document?in=page"
      ```

      Check: exactly `Content-Security-Policy: frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN`.
   3. If a funding client has an offer with a disclosure PDF: open its document link (`/d/…`) and the disclosure. Check: the PDF shows.
7. **Loading states.** In a client, click **Contacts**, then **Workflows**, then **Payments** in the menu. Check: each click shows a grey outline of the page with its title at once, then the page fills in. Then change the number at the end of a contact's address to one that does not exist. Check: "This page could not be found."
8. **Invoices: copy and extend an estimate.** On a test client → **Payments** → an open estimate → **⋮** → **Extend**. Check: the notice says "EST-… is now valid until *date*" (the client's default days later). Then **⋮** → **Make a copy**. Check: a new **Draft** estimate row with its own EST- number. Open **New invoice** on a phone-width window: the heading names the customer and the total stays at the bottom.
9. **Click through once, each opens without an error:** Agency HQ (Health with **Mark done** only on the two new kinds); a client's **Settings → Payments** (the **Deposits** fieldset; each coupon's "Used N"); **Workflows → templates** (the new ones, switched off); a workflow's text or email step ("Tag the contact when it goes (optional)"); the contact page and deal page; **Funding HQ**, **Lenders**, a lender, **Programs** on the Trifecta Funding client.
10. Vercel → Settings → Environment Variables → Production. Look at the list once more against step 1.

### Step 12. The next day

```sql
select distinct on (j.jobname) j.jobname, d.status, d.start_time, d.return_message
from cron.job j left join cron.job_run_details d on d.jobid = j.jobid
order by j.jobname, d.start_time desc;
```

Check: 23 rows, every job says `succeeded` with a start time inside its schedule. If a job says `failed`, read `return_message` and ask.

Also:
- Run step 9 C's connection query again: each Authorize.net connection still has no code and `next_poll_at` a day ahead; the $1.00 invoice has one payment, not two.
- Agency HQ → Health: no `payment_unrecorded` or `webhook_repeat` problem you have not looked at.
- Vercel → **Usage**: function calls and duration are still inside the plan. Vercel → **Logs**: no `ANET_CHECK_TOO_MANY` or `ANET_CHECK_CUT_OFF` line (the daily check stopped before the end). If there is one, ask.

### Step 13. Still waiting on accounts and click-throughs (nothing to do for this release)

Carried from Release 3, updated:
- **Make, n8n, Google Ads:** one click-through of each setup card with a real account.
- **Calendly:** a real **paid** Calendly account, to check the card's wording, one booking end to end, and (new, Task 92) whether a retried booking after a cancel says `canceled` (go-live §11 (d)).
- **Stripe sandbox, subscriptions:** the three subscription paths (new, failed renewal with Stripe's own retries, cancel) end to end in test mode, now on the new addresses (step 9 A).
- **AI check** (Release 2 step 10), if not done yet.
- **Google Business Profile API, Google app verification, A2P, Trifecta's own email sender (EN207), Twilio call recording:** as in Release 2. The Authorize.net sandbox payment is now step 9 C.
- **Vercel Firewall** (if your plan has rate limiting): about 60 requests a minute per IP on `/c/*`, `/e/*`, `/i/*`, `/pay/*`, `/s/*`, `/d/*`, `/p/*`, `/partners/*`, `/api/hooks/*`, `/u/*`, `/r/*`, `/api/errors`, if not added yet. The app's own limits (like 5 Pay clicks a minute) count per server.
- **Partner portal cutover:** `docs/partner-portal-cutover.md`, when you choose (about an hour, at a quiet time; the Trifecta Funding client needs its email connected first).
- **Lawyer packet (parked):** add to the list (Task 100): the deposit cap table (California, Maryland, Pennsylvania); "reply or call to cancel" against California's online-cancel rule; the yearly renewal notice's timing against California, Massachusetts and Utah (the catch-up can send at 28 or 29 days, outside Utah's 30 to 60; 3- and 6-month and "12 months" plans get no long notice); "an amount that varies with your use" for California's notice rule (AB 2863); funding's "Amount: as on your last invoice"; the storm check-in under Florida 489.147; the review request's private "anything not right? reply" line; the law intake and conflict-check notice wording; existing California clients who keep a 30% deposit setting.

### Decisions waiting on you

1. **Stripe's own retries** for clients who switch on "Failed payment recovery" (Release 3, Task 37): whether clients keep Stripe's Smart Retries on.
2. **When to run the partner portal cutover** (above).
3. **Old backups.** Delete staging copies older than the last three releases from `C:\Users\Renan\Desktop\AI CRM Platform Backups\staging-db`.
4. **Health for admins** (new, Task 92-1): only owners can see Health. Admins can press Mark done but cannot see the page. Say if admins should see it.
5. **Faster sign-in checks** (new, Task 99): staging's Supabase project likely still signs sign-ins with the old shared secret, so each page asks Supabase's sign-in server twice. Moving the project to the new signing keys (Supabase → Settings → JWT Keys) makes each page faster. It is an account change: say when, and Claude writes the steps.

### If something goes wrong (go-live §11 (e))

- **The app:** Vercel → Deployments → the "deploy release 3" deployment → **⋯** → **Instant Rollback**. The older app works on the new database. But while rolled back:
  - Stripe's new addresses (with the key) do not exist in the older app: set both Stripe destinations back to `…/api/hooks/stripe/platform` and `…/api/hooks/stripe/connect` until you go forward again, then back to the keyed ones.
  - Authorize.net notices to the new keyed addresses are not recorded, and the older app takes the clients off the daily check. When you go forward again, press Connect again on each Authorize.net client (step 9 B): the daily check then records what was missed, up to 30 days back.
- **The database:** restore from the step 2 copy only if data went wrong, and only after you decide to (follow §11 (e)). Everything written after the copy is lost.

## Summary

- **Status: DONE.** The gate is green.
  - Run 1 of the whole e2e: 353 passed, 4 failed and 33 did not run, of 390, at an average of 94% CPU. The four were `plans.spec.ts:503`, `team.spec.ts:69`, `signing-handoff.spec.ts:148` and `workflows.spec.ts:1124`, each a 5-second wait under load.
  - The 33 not-run tests were all in plans, team and workflows.
  - By Ruling EN256 the four files were re-run in full with `--workers=1`: **84/84 passed** at an average of 100% CPU.
  - Every one of the 390 tests now has a green run on release/r4.
- **release/r4 head:** `a6d96c5d254b9c9f1efc1ccf10ce0f73a1ebc2d7`. It is d077a605 + `b97e81ff` (ledger and SDD skill dropped) + `c7669832` (dca4a380 reverted) + `a6d96c5d` (merge of origin/main 991644fd, clean, no file changed). main fast-forwards to it. Not pushed.
- **Re-stamps:** none. All 19 new migrations (`20261015204456` … `20261016175539`) sort after staging's newest, `20261015192707`. No migration of main is missing or changed.
- **Gate:** test:db 6200/130 PASS; unit 5385/234; int 722/71; typecheck clean (stale `.next/dev/types` deleted first); lint clean; build OK; gen:types no diff; whole e2e 353/390 (4 failed, 33 did not run), then the four files 84/84 with `--workers=1` (EN256); `csp.spec.ts` on the production build 3/3; 23 cron jobs; 13 packs at the expected versions.
- **Release notes:** Steps 0–13 above, in Release 3's shape. They cover `STRIPE_WEBHOOK_PATH_KEY` (Production only, hex), Function Region `pdx1`, the Staging folder with `npm ci` and the `.next\dev\types` delete, the EST- and Authorize.net `hook_key` checks with exact SQL, the db push of 19, the unchanged 23 cron jobs, the §4 Vault check, the main sha and the "deploy release 4" commit, the two Stripe addresses with all 7 + 17 events, the Authorize.net reconnect and sandbox check, seed:packs (ai-agency 15, roofing 14, six at 13, five at 12), the new Health kinds, `/pay/` masking, the `/d/` policy and signing PDF, loading states, the estimate copy and extend, and the carried items and decisions.
- **New concern:** between the push and the deploy, the old app's engine undoes migration 12 (`authorize_net_daily_check_due`). It saves `next_poll_at = null` for each connected Authorize.net connection, because it has no Authorize.net poll. On staging the required reconnect fixes it, and step 9 B checks it. For production's first deploy of 92-4, plan the same reconnect or run the update after the deploy.
