# Release 3 report (2026-10-15, Ruling EN232)

Status: DONE (see "Gate addendum": the two signing spec files passed 6/6 when the machine was quieter). Original status of the first gate, kept for the record: BLOCKED (gate not fully green). The merge with origin/main is clean, and no re-stamp was needed. test:db, unit, int, typecheck, lint, build and gen:types are green. The whole e2e had 3 failures under heavy load (four Supabase stacks and lane 2's app on 3200 were running; the run took 49.3 min against 29.1 for Release 2). The one allowed re-run of the three files passed `invoices.spec.ts` whole (8/8), but two signing tests failed again (named below). By the brief, a failure stops: the release notes are written, but **do not ask Renan for the push until the two signing spec files pass** (controller's call: re-run them on a quiet machine). Nothing is pushed. Renan approves before any push.

## Branch

- Worktree: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\release-1` (stack `AI_CRM_Platform_Release`, 573xx, app 3300), new branch `release/r3` (not pushed). `.design-scratch/` kept.
- Cut from `feat/automation-engine` at **f5c25c44** (its head when the prep started; the newest commit is the ledger-only Task 98 batch 2 brief, so the code is the same as at 48fddfcf, the Release 3 brief).
- `git fetch origin` first: origin/main = **94db6b2e** ("deploy release 2", Renan's empty commit on release/r2 2dad609c).
- Release commits on top of f5c25c44:
  - `6dc7f240` chore(release): drop the build ledger and the SDD skill from the release (`git rm -r --cached .superpowers .claude/skills/subagent-driven-development`, 940 files; no other `.claude` file is tracked)
  - `bd9e3047` Revert "chore(local): engine worktree ports" (reverts dca4a38)
  - `dfb95281` Merge origin/main (94db6b2, deploy release 2) into release/r3 — **clean, no conflicts** (ort). Main's commits on top of feat's ancestry were the same release changes, so the merge changed no file (`git diff bd9e3047 dfb95281` is empty).
- **release/r3 head: `dfb95281`** (full: `dfb952817875a7999c119c2c57f9f3b9e6cef04c`). This is the sha main fast-forwards to.
- Checks:
  - `git diff origin/main release/r3 -- supabase/config.toml tests/unit/scripts/demo-safety.test.ts` is empty.
  - No `.superpowers/` or `.claude/` path differs from main (0 paths).
  - origin/main is an ancestor of release/r3 (`merge-base --is-ancestor`): main can fast-forward. 200 commits ahead.
  - `git diff f5c25c44 release/r3`, ledger and SDD skill excluded, is only `supabase/config.toml` and `demo-safety.test.ts` (the dca4a38 revert): the release carries exactly feat's code.
  - Not on the branch: Task 92-2/92-3 (lane 2, feat/lane2f after 0c58b71a's 92-7 work) and Task 98 batch 2 (lane 1, brief only).
- Local-only, never committed: `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` carry the release stack's ports again (the Release 2 copies, saved before the branch switch and re-applied after the merge; they differ from the branch only in ports, project_id and the 3300 URLs), marked `git update-index --skip-worktree`. `.env.local` is the existing one (its publishable key matched `supabase start`; not regenerated); one line was appended: `CALENDLY_MOCK_PORT=4893` (the Task 48 Calendly mock, beside this file's other 489x mock ports, so it never meets lane 1's default 4693 or lane 2's 4793).
- The untracked Task 33 screenshots (9 files under `.superpowers/`) left from Release 2, and the untracked copies of `.superpowers/` and the SDD skill that `git rm --cached` left behind, were moved out to the session scratchpad (they make lint read ledger mock files). Nothing else was moved or deleted.
- `npm ci` was not needed locally: `package.json` and `package-lock.json` are the same as on origin/main (release 3 adds **no** library; Task 88 reuses `@pdfme/pdf-lib` and `pdfjs-dist`).

## Migrations (EN13)

- origin/main's newest migration: `20261015010912_partner_payout_void_fee.sql` (staging's newest).
- No migration of main is missing from the branch, and none was changed: `git diff --name-status origin/main release/r3 -- supabase/migrations` lists only `A` rows (31).
- 31 migrations are new to staging. Every one sorts after `20261015010912`, so **no re-stamp was needed** (the merges of 87+88, 34b+35, 36 and 37 had already re-stamped the lane-2 ones after feat's newest). Apply order:

1. `20261015033708_lead_source_presets.sql` (45/47)
2. `20261015033710_signing_handoff.sql` (87)
3. `20261015033711_signing_bulk.sql` (87)
4. `20261015033712_signing_handoff_fixes.sql` (87)
5. `20261015034558_signing_written.sql` (88)
6. `20261015042924_signing_written_fixes.sql` (88)
7. `20261015044041_signing_written_files_shape.sql` (88)
8. `20261015070723_calendly_hook_key.sql` (48)
9. `20261015075808_lead_scoring.sql` (71)
10. `20261015084337_lead_scoring_rule_lock.sql` (71)
11. `20261015091446_connect_invites.sql` (69)
12. `20261015095943_connect_invites_fixes.sql` (69)
13. `20261015112606_connect_invite_revoke_in_flight.sql` (69)
14. `20261015112610_invoice_money.sql` (34b; adds cron `invoice-late-fees`)
15. `20261015112611_invoice_money_fixes.sql` (34b)
16. `20261015112612_payment_schedules.sql` (35; adds cron `recurring-invoices`)
17. `20261015112613_invoice_view_plan_late_fee.sql` (35)
18. `20261015112614_payment_schedules_fixes.sql` (35)
19. `20261015112615_invoice_void_after_installments.sql` (35)
20. `20261015125258_monthly_results.sql` (91; adds cron `results-emails`)
21. `20261015130447_contacts_leads_filter.sql` (91)
22. `20261015152741_monthly_results_fixes.sql` (91)
23. `20261015160231_results_recovered_hour.sql` (91)
24. `20261015160232_estimates.sql` (36; adds cron `estimate-expiry`; adds the check `estimate_prefix <> invoice_prefix`, default `'EST-'`)
25. `20261015160233_estimates_fixes.sql` (36)
26. `20261015162206_scoring_estimate_accepted.sql` (Merge 36)
27. `20261015162210_subscriptions.sql` (37; adds cron `subscription-reminders`)
28. `20261015162211_subscriptions_fixes.sql` (37)
29. `20261015180740_partner_carries.sql` (92-6)
30. `20261015185740_partner_carries_fixes.sql` (92-6)
31. `20261015192707_partner_staff_words.sql` (92-7)

(The task reports of 34b, 35, 36, 37 and 87 name older lane-2 stamps; these are the re-stamped names from the merges.)

## Gate (release stack, after `npx supabase db reset`)

| Step | Result |
| --- | --- |
| `npx supabase start` / `npx supabase db reset` | OK, all migrations applied from scratch |
| `npm run seed:packs` | `Seeded 13 new pack(s); 0 already up to date` |
| `npm run demo:seed` | exit 0 |
| `npm run test:db` | PASS, 123 files, 6052 tests |
| `npm test` (unit) | 227 files, 5268 passed |
| `npm run test:int` | 71 files, 652 passed, first run |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm run build` | OK |
| `npm run gen:types` | no diff (line endings only; file restored) |
| whole e2e (`npx playwright test`, NODE_OPTIONS 4 GB) | run 1: **371 passed, 3 failed, 7 did not run** of 381 (49.3 min). Re-run once of the three files concerned (`invoices.spec.ts`, `signing-fields.spec.ts`, `signing-handoff.spec.ts`; 14 tests): **8 passed (invoices 8/8), 2 failed, 4 did not run**. See "Gate finding" |
| `npm run demo:reset` | exit 0 (after the e2e) |
| `select … from cron.job` (local) | 23 jobs, each once, all active (Release 2's 18 + the 5 new ones in step 5) |
| packs (local, after seed) | ai-agency 11; funding, job-estimate, hvac, plumbing, roofing 9; appointment, b2b, consult, membership, visit, credit-repair, law-firm 8 |
| curl on the built app (`next start -p 3300`) | `/c/<43 letters>` and `/e/<43 letters>`: 404, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, `Cache-Control: private, no-store`; `POST /c/<43 letters>/start`: 303 to `/c/done`; `/partners/zzzzzzzz/sign-in`: 404 noindex; `POST /api/engine`: 401 `{"error":"Unauthorized"}` |

### Gate finding: 5-second UI waits under load (gate not green)

Every failure is a 5-second `expect` right after a click or an upload, with the page not yet changed:

| Test | Run 1 (whole) | Re-run (3 files) |
| --- | --- | --- |
| `invoices.spec.ts:154` "the Invoices page shows the totals…" | failed: after clicking Payments in the menu, the h1 was still the contact's "Ivy Invoice" (line 164) | **passed** (file 8/8) |
| `signing-fields.spec.ts:58` "an owner places fields with the keyboard only and saves a template" | failed: after the click, the h1 was still "Templates", not "New template" (line 64) | **failed again**, at a later step: "Page 2 of 2" not shown 5 s after the PDF upload (line 71; the browser renders the PDF) |
| `signing-handoff.spec.ts:70` "on a phone, the signer hands it to someone else…" | passed | **failed**: after clicking the document link on the deal, the History region found was still the deal's own timeline (it holds "Document sent…/Signing page opened/Document signed", no hand-off line), so the click had not navigated yet (line 108) |
| `signing-handoff.spec.ts:148` "the owner sends a template to several contacts…" | failed: after the click, the h1 was still "Documents", not "Send to many" (line 165) | did not run (serial, after :70 failed) |

- The 7 "did not run" in run 1 and the 4 in the re-run are the serial tests after these failures in the same files.
- Cause, as far as the evidence goes: load, not product code. During both runs the main checkout's stack (`AI_CRM_Platform`), the engine stack, the lane-2 stack and lane 2's app on 3200 were all running beside the release stack. Every failure is a navigation or render wait, the same kind Release 2 named (`loginWithMfa`) and Tasks 91, 95-2 and 96 saw ("first-load 5 s timeouts"). The same tests passed in feat's whole-e2e gates at Merge 37 (381/381) and Task 98 batch 1 (380/380); the code since then (92-6, 92-7 cherry-picks) touches only partner files.
- Not proven: `signing-fields.spec.ts:58` failed in both runs, and `signing-handoff.spec.ts:70` and `:148` have no green run of their own here. The brief allows one re-run, so no more were made. **Needed before the push:** `npx playwright test tests/e2e/signing-fields.spec.ts tests/e2e/signing-handoff.spec.ts` on the release stack with the other lanes idle (start the stack, `npm run demo:reset` first). Nothing was changed.
- Possible carry → Task 92: a longer wait after navigation clicks in these specs (with Release 2's `loginWithMfa` carry).

### Gate addendum: signing specs re-run on a quieter machine — 6/6 passed

At the coordinator's request (lane 2 idle; lane 1 building Task 98 batch 2 with its app on 3100), on release/r3 `dfb95281`: `npx supabase start`, `npx supabase db reset`, `npm run seed:packs` (13 seeded), `npm run demo:seed` (exit 0), then `npx playwright test tests/e2e/signing-fields.spec.ts tests/e2e/signing-handoff.spec.ts` (Playwright starts the app on 3300 itself; `reuseExistingServer: false`): **6 passed, 0 failed (1.4 min)**. This covers `signing-fields.spec.ts:58`, `:122` and `:177`, and `signing-handoff.spec.ts:70`, `:112` and `:148`. The earlier failures were load, not a regression. Afterwards the app was down, `npm run demo:reset` (exit 0) and `npx supabase stop` were run. The other three Supabase stacks (main, engine, lane 2) were still up during this re-run, but lane 2's app on 3200 was not.

Other notes:
- Old app on the new database (between Renan's push and the deploy): the e-sign functions were re-created with a new first argument and no default (Task 87, `20261015033712_signing_handoff_fixes.sql`: `signing_issue_token`, `signing_viewed`, `signing_consent`, `signing_field_fill`, `signing_document_begin`, `signing_complete`, `signing_paper_requested`, `signing_decline`, `signing_event_note`). The release 2 app calls the old ones, so sending a document for signature and signing through a `/s/` link fail in that window. The other dropped-and-re-created functions the old app calls (`webhook_endpoint_create`, `webhook_delivery`, `search_contacts`, `signing_template_save`, `vault_access_page`) keep every old argument (new ones have defaults), so they keep working. No grant is taken away from an existing table.
- e2e wrote the 9 Task 33 screenshots into an untracked `.superpowers/…/design/built/33/` in the release worktree again. They are untracked, not on the branch, and left in place.
- Doc gap (carry → Task 92 or the next docs pass): `docs/go-live.md` §11 (b) still lists 17 jobs; it lacks `state-deadlines` (Release 2) and the five jobs of this release.

The release stack (`AI_CRM_Platform_Release`, 573xx) was stopped at the end (`npx supabase stop`); the app on 3300 was stopped. The lane-2 stack (563xx/3200) and the main checkout's 553xx/3100 were not touched. `.demo/login.md` in the release worktree was written by `demo:seed` and was not read.

## Release notes for Renan

What this release brings to staging:
- **Signing:** a signer can hand the document to the right person, and one document can go to many people at once (bulk send) (Task 87). You can write a contract in the app instead of uploading a PDF, and turn phone photos or scans into a PDF (88).
- **Leads in:** ready-made setups for Zapier, Make and n8n, and Google Ads lead forms straight into the CRM (45, 47). Calendly bookings become appointments (48). Lead scoring: points per action and a "Score changes" trigger (71).
- **Connect links:** send a client a link so they connect their own Google or Stripe without logging in (69).
- **Get paid:** invoice lines, tax rates, coupons, saved items and late fees (34b); deposits, installments, repeating invoices and "due soon" reminders (35); estimates the customer accepts on a link, which become the invoice (36); subscriptions with failed-payment recovery (37).
- **Monthly results:** a Results page per client (leads and revenue by source, money recovered, what Trifecta did, time given back), and a monthly email to owners on the 2nd (91).
- **Look:** new Industry packs page, pack setup and Agency HQ (98 batch 1). Partner screens and words (92-6, 92-7), the old partner portal import and "Send a sign-in link to all active partners" (94e).

Not in it: Task 92-2/92-3 and Task 98 batch 2 (still being built).

Release sha: **`dfb952817875a7999c119c2c57f9f3b9e6cef04c`** (`dfb9528`), branch `release/r3`. main fast-forwards to this sha.

Do the steps in order. Do the check in each step before you go to the next one. Type secrets only where a step says to. Never paste them into a chat, a commit or a document. All commands are for **Windows PowerShell**, where `curl` is typed `curl.exe`.

### Step 0. Your yes, then Claude pushes the branch

Say yes to the push. Claude then runs `git push origin release/r3`. This only uploads the branch: nothing goes live, and Vercel does not deploy it as production.

### Step 1. Vercel variables (before the deploy in step 7)

Vercel → the project → **Settings** → **Environment Variables** → **Production**.

**No new variable in this release.** Calendly needs none from Trifecta: each client pastes its own Calendly token on its Calendly card. Monthly results emails go out through the email of the client you chose for agency alerts; nothing to set.

**Check that these are still there:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `WORKER_SECRET`, `VAULT_KEK_V1`, `APP_URL` = `https://trifecta-crm.vercel.app` (https, no `/` at the end), `LINK_TOKEN_SECRET` (never change it; the new `/e/` estimate links use it too), `AUTHORIZENET_SANDBOX` = `true` (staging only).

`ANTHROPIC_API_KEY`: if you added it in Release 2, it stays. If not, it is still optional (add it when you sell AI; Release 2's step 1 and step 10 say how).

The Stripe and Google variables stay "add when you offer that provider".

**Must never be in Production.** One name is new on this list: **`CALENDLY_BASE_URL`** (test only; it points Calendly at a mock). If any of these is there, delete it before step 7:
- `GHL_BASE_URL`, `GOOGLE_BASE_URL`, `TWILIO_BASE_URL`, `RESEND_BASE_URL`, `STRIPE_BASE_URL`, `A2P_SITE_BASE_URL`, `AUTHORIZENET_BASE_URL`, `CALENDLY_BASE_URL`.
- `PORT`, `MAILPIT_URL`, `GHL_MOCK_PORT`, `GOOGLE_MOCK_PORT`, `TWILIO_MOCK_PORT`, `RESEND_MOCK_PORT`, `STRIPE_MOCK_PORT`, `ANET_MOCK_PORT`, `CALENDLY_MOCK_PORT`.
- `VAULT_KEK_V2`: the app does not read it yet.
- `NODE_ENV`, `NEXT_RUNTIME`, `VERCEL_ENV`: Next and Vercel set these themselves.

Check: the Production list has the eight "still there" names (plus `ANTHROPIC_API_KEY` if you added it) and none of the "never" names.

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
git checkout --detach origin/release/r3
git log -1 --oneline
```

Check: `git status --short` prints nothing. If it prints anything, stop and ask. `git log` prints `dfb9528 Merge origin/main (94db6b2, deploy release 2) into release/r3`.

### Step 4. Push the database (before main moves)

1. **The estimate prefix check first.** In Supabase → the staging project → **SQL editor**, run:

   ```sql
   select count(*) from payment_settings where invoice_prefix = 'EST-';
   ```

   Check: it answers **0**. If it answers anything else, **stop and ask**: migration 24 adds the rule "the estimate prefix (`EST-` by default) is never the invoice prefix" and would stop the push half way.
2. List the migrations:

   ```powershell
   npx supabase migration list
   ```

   Check:
   - Every row up to and including `20261015010912` has a time under Remote.
   - Exactly **31** rows have Remote empty: the first is `20261015033708`, the last is `20261015192707` (the list in "Migrations" above).
   - No row with Remote empty sits above a row with a time.

   If anything differs, stop and ask.
3. Dry run (changes nothing):

   ```powershell
   npx supabase db push --dry-run
   ```

   Check: it lists the same 31 files and nothing else. If it suggests `--include-all`, stop and ask.
4. The real push:

   ```powershell
   npx supabase db push
   ```

   It lists the migrations and asks `Do you want to push these migrations …? [Y/n]`. Check the list is the same 31, then type `Y` and press Enter. Check: `npx supabase migration list` now shows a time under Remote on every row.

**Between this step and step 7, the old app runs on the new database.** Most pages keep working. One thing fails until the new deploy is Ready: **e-signing** (sending a document for signature, and a signer opening or signing a `/s/` link), because its database functions changed. Go straight on through steps 5–7, and do not send documents for signature in between.

### Step 5. The scheduled jobs (SQL editor, right after the push)

```sql
select jobname, schedule, active from cron.job order by jobname;
```

Check: **23 rows**, each listed once, all `true`.
- **New in this release (5):**
  - `invoice-late-fees` `9 * * * *` (hourly at :09: adds late fees to overdue invoices, only for clients who switched late fees on)
  - `recurring-invoices` `11 * * * *` (hourly at :11: makes the next repeating invoice)
  - `results-emails` `7 * * * *` (hourly at :07: queues the monthly results emails, sent on the 2nd at 9:00 client time)
  - `estimate-expiry` `13 * * * *` (hourly at :13: estimates past their valid-until date expire)
  - `subscription-reminders` `17 * * * *` (hourly at :17: starts the "renews soon" workflows, once per renewal, up to 3 days before the charge)
- **Already there (18):** `alerts-trim` `47 3 * * *`, `app-errors-trim` `13 4 * * *`, `calls-trim` `53 3 * * *`, `client-messages-trim` `57 3 * * *`, `client-purge` `41 3 * * *`, `engine-maintenance` `17 3 * * *`, `engine-tick` `30 seconds`, `health-check` `*/15 * * * *`, `invoice-overdue-sweep` `5 * * * *`, `messages-stuck` `*/5 * * * *`, `reviews-purge` `59 3 * * *`, `signing-expire` `17 * * * *`, `signing-stuck` `47 * * * *`, `stale-deal-sweep` `35 * * * *`, `state-deadlines` `7 * * * *`, `sync-worker` `* * * * *`, `vault-dispose` `23 4 * * *`, `workflow-purge` `27 3 * * *`.

The new jobs need no Vault secret. (The release stack showed exactly these 23 after `db reset`.)

### Step 6. Your OK, then main moves

Say OK. Claude then fast-forwards main to the release:

```
git push origin dfb952817875a7999c119c2c57f9f3b9e6cef04c:refs/heads/main
```

This is a fast-forward: main (`94db6b2`, your "deploy release 2") is already inside the release. Step 7 makes Vercel deploy it.

### Step 7. Your deploy commit

Same PowerShell window:

```powershell
cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
git fetch origin
git checkout --detach origin/main
git log -1 --oneline
git commit --allow-empty -m "deploy release 3"
git push origin HEAD:main
```

Check:
- Before the commit, `git log` prints `dfb9528 …`.
- After the push, Vercel → **Deployments** shows a new Production deployment, "deploy release 3", that turns **Ready**.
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

   Expected: 13 rows; `ai-agency` = `8`, `funding` = `6`, every other row = `5` (what Release 2 seeded). If any shows more, stop and ask.
2. In PowerShell. Run `npm ci` first, as always (this release adds no library, so it only makes sure the folder matches the release). Type the staging service role key where it says; the last line closes the window so the key does not stay in it:

   ```powershell
   cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
   git log -1 --oneline
   npm ci
   node -e "process.exit(require('./packs/overlays/ai-agency.json').version === 11 && require('./packs/overlays/funding.json').version === 9 && require('./packs/base/job-estimate.json').version === 9 && require('./packs/base/b2b.json').version === 8 ? 0 : 1)"
   echo $LASTEXITCODE
   $env:NEXT_PUBLIC_SUPABASE_URL = "https://uclvrurgjogbrqejpbxr.supabase.co"
   $env:SUPABASE_SERVICE_ROLE_KEY = "<type the staging service role key here>"
   npm run seed:packs
   exit
   ```

   Check:
   - `git log` shows your "deploy release 3" commit.
   - `echo $LASTEXITCODE` prints `0`.
   - The seed prints `Seeded 13 new pack(s); 0 already up to date` (the same line the release stack printed).

   If the seed says `… changed; bump its version`, it inserted nothing: stop and ask.
3. After (SQL editor): run the same select again. Expected: `ai-agency` `11`; `funding`, `job-estimate`, `hvac`, `plumbing`, `roofing` `9`; `appointment`, `b2b`, `consult`, `credit-repair`, `law-firm`, `membership`, `visit` `8`.

What the new versions bring (new templates install **switched off**; existing clients keep their own workflows, new clients get the new versions):
- Every pack: "Invoice due soon" reminders; the invoice chaser now links the invoice's own page (it works under Manual payments too); "Estimate follow-up" (emails at 1, 3, 7, 30, 60, 90 days and a call task; roofing 2, 5, 14, 30, 60, 90); subscriptions: "Renews soon" reminder, "Failed payment recovery", "Payment recovered", "Plan change ends the old plan".
- Job-estimate, HVAC, plumbing, roofing: "Deposit when won" (30% deposit link when a deal is won, then the job on the Delivery board once paid); roofing gets a Delivery pipeline.
- Credit repair (v8) is seeded too and stays on hold: do not use it.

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
3. The new link pages refuse a made-up address:

   ```powershell
   curl.exe -I https://trifecta-crm.vercel.app/c/abcdefghijklmnopqrstuvwxyzabcdefghijklmnopq
   curl.exe -I https://trifecta-crm.vercel.app/e/abcdefghijklmnopqrstuvwxyzabcdefghijklmnopq
   curl.exe -i -X POST https://trifecta-crm.vercel.app/c/abcdefghijklmnopqrstuvwxyzabcdefghijklmnopq/start
   curl.exe -I https://trifecta-crm.vercel.app/partners/zzzzzzzz/sign-in
   ```

   Check: the first two answer `404` with `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer` and `Cache-Control: private, no-store`; the third answers `303` with `location: …/c/done`; the fourth answers `404` with `X-Robots-Tag: noindex, nofollow` (the release stack answered exactly that).
4. Agency HQ (signed in as an owner) → **Health**: "No problems found", or you have done each problem's "What to do". In the first hour after the push, Health may call one of the five new jobs late until its first run (minutes 7, 9, 11, 13 and 17 of the hour). That clears by itself. Anything else: ask.
5. Click through once, each opens without an error: **Industry packs**; **Agency HQ**; a client's **Get paid** (Invoices: lines, tax, coupons; Estimates; Subscriptions); its **Results** page; a contact (its lead score); **Settings → Connections** (the "Bring in leads from other tools" card and the Calendly card); a new signing template (its "The document" choice offers "Write it here"); the Trifecta Funding client's **Funding → Partners**.
6. Vercel → Settings → Environment Variables → Production. Look at the list once more against step 1.
7. Not needed this time: the vault-delete block of go-live §4. This release adds no trigger that deletes from Vault.

### Step 10. Vendor settings (when that provider is set up; do it in test mode first, then live)

- **Stripe Connect webhook** (the "Connected accounts" destination, `https://trifecta-crm.vercel.app/api/hooks/stripe/connect`): add the five events `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed` (`invoice.paid` and `invoice.payment_failed` are already on it). Without them, subscriptions made in Stripe never show in the CRM.
- **Stripe restricted key:** it needs Subscriptions write, Customers read and Invoices write (already in go-live §11 (d) step 1).
- **Stripe Connect → Settings → OAuth → Redirects:** add `https://trifecta-crm.vercel.app/c/callback/stripe` (test mode and live mode; keep `/api/oauth/stripe/callback`).
- **Google Cloud → APIs & Services → Credentials → the OAuth client (Web) → Authorized redirect URIs:** add `https://trifecta-crm.vercel.app/c/callback/google` (keep `/api/oauth/google/callback`).

Without the two redirects, a client who opens a connect link (Task 69) gets refused by Google or Stripe. If Stripe or Google is not set up on staging yet, add these when you set it up.

### Step 11. Vercel Firewall (if your plan has rate limiting)

A rule of about 60 requests a minute per IP on each public link path: **new this release** `/c/*` (connect links) and `/e/*` (estimate links); and, if not added yet, `/i/*`, `/pay/*`, `/s/*`, `/partners/*` (next to Release 1's `/api/hooks/*`, `/u/*`, `/r/*`, `/api/errors`). The app has its own per-server limits; the Firewall rule is the shared guard.

### Step 12. The next day

```sql
select distinct on (j.jobname) j.jobname, d.status, d.start_time, d.return_message
from cron.job j left join cron.job_run_details d on d.jobid = j.jobid
order by j.jobname, d.start_time desc;
```

Check: 23 rows, every job says `succeeded` with a start time inside its schedule, the five new ones included. If a job says `failed`, read `return_message` and ask. Also check Vercel → Usage: function calls and duration are still inside the plan.

### Step 13. Still waiting on accounts and click-throughs (nothing to do for this release)

- **Make, n8n, Google Ads:** one click-through of each setup card with a real account (the menu paths came from their docs; Google Ads' key field takes 50 characters).
- **Calendly:** a real **paid** Calendly account (webhooks need Standard or higher) to check the card's wording and one booking end to end.
- **Stripe sandbox, subscriptions:** the three subscription paths (new, failed renewal with Stripe's own retries, cancel) end to end in test mode, after step 10.
- **AI check** (Release 2 step 10), if not done yet.
- **Google Business Profile API, Google app verification, A2P, Trifecta's own email sender (EN207), Twilio call recording, the Authorize.net sandbox payment:** as in Release 2.
- **Partner portal cutover:** `docs/partner-portal-cutover.md` (on main after this release) is your checklist for moving partners from the old portal into the CRM. Run it when you choose, at a quiet time (about an hour; partners cannot send referrals during it). The Trifecta Funding client needs its email connected first.
- **Lawyer packet (parked):** add to Release 2's list: the W-9 certification wording when the number on file is used (92-6), a misleading business name on a connect-link page (69).

### Decisions waiting on you

1. **Stripe's own retries** for clients who switch on "Failed payment recovery" (Task 37): the app never charges a card while Stripe will still retry it itself (it sends the pay link instead); choose whether clients keep Stripe's Smart Retries on.
2. **When to run the partner portal cutover** (above).
3. **Old backups.** Delete staging copies older than the last three releases from `C:\Users\Renan\Desktop\AI CRM Platform Backups\staging-db`.

### If something goes wrong (go-live §11 (e))

- **The app:** Vercel → Deployments → the "deploy release 2" deployment → **⋯** → **Instant Rollback**. The older app works on the new database, apart from e-signing (step 4).
- **The database:** restore from the step 2 copy only if data went wrong, and only after you decide to (follow §11 (e)). Everything written after the copy is lost.
