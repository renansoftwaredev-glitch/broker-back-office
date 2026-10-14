# Release 1 report (2026-10-14, Ruling EN195)

Status: DONE_WITH_CONCERNS. The gate is green: integration failed once on a proven test-only flake (below) and passed 498/498 when run again. Nothing is pushed. Renan approves before any push.

## Branch

- Worktree: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\release-1`, branch `release/r1` (not pushed).
- Cut from `feat/automation-engine` at **83587df** (284b3ed plus one ledger-only commit, the Task 90 brief).
- `git fetch origin` first: origin/main = **f292978** (the delete-client merge, with Renan's `5f84bd8 deploy delete client`). origin/main is an ancestor of release/r1, so main can fast-forward.
- Release commits on top of 83587df:
  - `46427e6` chore(release): drop the build ledger and the SDD skill from the release (`git rm -r --cached .superpowers .claude/skills/subagent-driven-development`; 451 files; no other `.claude` file was tracked)
  - `9133870` Revert "chore(local): engine worktree ports" (reverts dca4a38)
- **release/r1 head: `9133870`** (full: `9133870c0e043c4bcc48c3caeed36efd35400283`). This is the sha main fast-forwards to.
- Checks: `git diff origin/main release/r1 -- supabase/config.toml tests/unit/scripts/demo-safety.test.ts` is empty; no `.superpowers/` or `.claude/` path differs from main; 434 commits ahead of origin/main; Task 93 is not on the branch (only ledger commits mention it).
- Local-only, never committed: `supabase/config.toml` and `tests/unit/scripts/demo-safety.test.ts` carry the release stack's ports (project `AI_CRM_Platform_Release`, 573xx, edge inspector 8383, app 3300), marked `git update-index --skip-worktree`. `.env.local` (git-ignored) was written from `npx supabase status -o json` with fresh random WORKER_SECRET, VAULT_KEK_V1 and LINK_TOKEN_SECRET; mocks GHL 4899, Google 4898, Twilio 4897, Resend 4896, Stripe 4895, **Authorize.net 4894** (the brief named 4895–4899; there are six mocks since Task 41, so the sixth took 4894, free and clear of every other lane).

## Migrations (EN13)

- origin/main's newest migration: `20261012194253_client_trash_grants.sql` (staging applied it with the delete-client push, ledger line 578).
- No migration of main is missing from the branch. No migration that main has was changed on the branch (the branch only adds files).
- 60 migrations are new to staging. Every one sorts after `20261012194253`, so **no re-stamp was needed**. Apply order:

1. `20261012201958_email_and_alerts.sql`
2. `20261012214944_email_alerts_fixes.sql`
3. `20261012220525_merge_main_4_bodies.sql`
4. `20261012224119_appointments.sql`
5. `20261013000439_send_window.sql`
6. `20261013004845_digest_and_replied.sql`
7. `20261013022932_twilio_own_account.sql`
8. `20261013035149_sms_opt_out.sql`
9. `20261013042540_sms_opt_in_fix.sql`
10. `20261013045153_contact_dnd.sql`
11. `20261013050848_contact_dnd_step.sql`
12. `20261013053455_contact_dnd_fixes.sql`
13. `20261013060609_a2p.sql`
14. `20261013061945_a2p_account.sql`
15. `20261013071004_a2p_fixes.sql`
16. `20261013073914_ghl_sms.sql`
17. `20261013085325_team_alerts.sql`
18. `20261013094433_team_alerts_fixes.sql`
19. `20261013100629_resend.sql`
20. `20261013105546_resend_fixes.sql`
21. `20261013110850_resend_fixes_2.sql`
22. `20261013131014_calls.sql`
23. `20261013144804_signing.sql`
24. `20261013154314_signing_fixes.sql`
25. `20261013162311_signing_staff.sql`
26. `20261013172607_signing_staff_fixes.sql`
27. `20261013175307_link_tokens.sql`
28. `20261013182135_link_tokens_2.sql`
29. `20261013190247_signing_multi.sql`
30. `20261013200806_signing_multi_fixes.sql`
31. `20261013203551_signing_fields.sql`
32. `20261013214752_signing_fields_fixes.sql`
33. `20261013222233_payments.sql`
34. `20261013233401_payments_fixes.sql`
35. `20261013235800_signing_repeat_code.sql`
36. `20261014000707_stripe_billing.sql`
37. `20261014001528_owners_and_task_edit.sql`
38. `20261014005835_task_timeline_direct_edits.sql`
39. `20261014013557_stripe_customer_relink.sql`
40. `20261014020653_connection_disconnect.sql`
41. `20261014020655_invoice_sweep.sql`
42. `20261014031600_reviews.sql`
43. `20261014031601_reviews_fixes.sql`
44. `20261014034156_stripe_connection_stop.sql`
45. `20261014041844_review_subject.sql`
46. `20261014050227_one_off_messages.sql`
47. `20261014051422_one_off_messages_sent_by.sql`
48. `20261014055449_client_messages.sql`
49. `20261014063632_client_messages_one_status_update.sql`
50. `20261014065218_signing_expire_batch.sql`
51. `20261014070316_claim_polls_batch.sql`
52. `20261014070602_invoices_run.sql`
53. `20261014082621_invoices_run_fixes.sql`
54. `20261014090131_authorize_net.sql`
55. `20261014090200_release_safety.sql`
56. `20261014090201_release_safety_fixes.sql`
57. `20261014090202_release_safety_stripe_refusal.sql`
58. `20261014090203_release_safety_review_fixes.sql`
59. `20261014090204_release_safety_review_fixes_2.sql`
60. `20261014095729_authorize_net_webhook_health.sql`

## Gate (release stack, after `npx supabase db reset`)

| Step | Result |
| --- | --- |
| `npx supabase db reset` | OK, all migrations applied from scratch |
| `npm run seed:packs` | `Seeded 13 new pack(s); 0 already up to date` |
| `npm run demo:seed` | exit 0 |
| `npm run test:db` | PASS, 98 files, 4880 tests |
| `npm test` (unit) | 193 files, 4779 passed |
| `npm run test:int` | run 1: 497 passed, **1 failed** (50 files); run 2: **498/498 passed** (50 files). See "Gate finding" |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm run build` | OK |
| `npm run gen:types` | no diff (line endings only; file restored) |
| whole e2e (`npx playwright test`, NODE_OPTIONS 4 GB) | **318/318 passed** (17.8 min), first run |
| `npm run demo:reset` | exit 0 (after the e2e) |
| `select jobname … from cron.job` (local) | the 17 jobs of go-live §11 (b), each once, all active |

### Gate finding: a test-only flake in `payments-authorizenet.test.ts` (line 238)

- Failure: `the pay page makes a fresh hosted token at click time and contains no card input`: `expected 200 to be 404` at line 238.
- Cause (read from the code, not changed): the test makes a "changed" token with `` `${link.token.slice(0, -1)}A` ``. When the random token already ends in `A`, the "changed" token is the same token, and the page rightly answers 200. The other tests that flip a token's last character guard this (`token.endsWith("A") ? "B" : "A"`, in tests/e2e/public-links.spec.ts:55, tests/unit/automation/links.test.ts:29, tests/unit/payments/authorizenet.test.ts:53); this one does not. A 32-byte base64url token's last character takes one of 16 values, so this test fails about 1 run in 16. It is the same flake merge-89-report.md concern 2 saw without a cause.
- Not product code: the pay page did the right thing. Nothing was fixed here (brief: fix nothing). The second whole integration run passed 498/498.
- Suggested carry (controller's call): use the same `endsWith("A") ? "B" : "A"` guard at payments-authorizenet.test.ts:238.

The release stack (`AI_CRM_Platform_Release`, 573xx) stays running for any re-check. The other stacks (553xx, 563xx, 543xx) were not touched. `.demo/login.md` in the release worktree was written by `demo:seed`. It was not read.

## Release notes for Renan

What this release brings to staging: Gmail sending, unsubscribe and review links, daily alerts (21); Google Calendar bookings (22); new workflow templates and the daily summary (23); payments and invoices, Stripe billing and Stripe Connect (24–26, 34a); texting with each client's own Twilio, opt-outs, DND, A2P help, GoHighLevel texting, text-first templates (27–30, 28b, 58, 70); calls and voicemail (83); team alerts (82); Resend email (58); e-signature (84a–85b); Google reviews (31, 31b); owners on contacts (86); one-off messages (38); client reminder messages (72); Authorize.net (41); health and errors on Agency HQ (89). Not in it: Task 93 (still being built).

Release sha: **`9133870c0e043c4bcc48c3caeed36efd35400283`** (`9133870`), branch `release/r1`. main fast-forwards to this sha.

Do the steps in order. Do the check in each step before you go to the next one. Type secrets only where a step says to. Never paste them into a chat, a commit or a document. All commands are for **Windows PowerShell**, where `curl` is typed `curl.exe`.

### Step 0. Your yes, then Claude pushes the branch

Say yes to the push. Claude then runs `git push origin release/r1`. This only uploads the branch: nothing goes live, and Vercel does not deploy it as production.

### Step 1. Vercel variables (do this before anything else)

Go to Vercel → the project → **Settings** → **Environment Variables** → **Production**. A variable only reaches deployments made after you save it. The deploy happens in step 7, so saving now is enough.

**Add these now:**

| Variable | Value | Why |
| --- | --- | --- |
| `LINK_TOKEN_SECRET` | A new random value (use the PowerShell block below) | New in this release. It signs the unsubscribe (`/u/`), review (`/r/`), invoice (`/i/`) and pay (`/pay/`) links. Without it, none of these links is made, and an invoice **Send** says "The invoice link could not be made." Do not change it later: changing it breaks every link already sent. |
| `AUTHORIZENET_SANDBOX` | `true` | **Staging only.** It sends every Authorize.net call and payment form to Authorize.net's sandbox, so clients connect sandbox accounts. **Never set it in production.** |

Make the random value. This prints a value: copy it into Vercel, then close the window.

```powershell
$b = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
[Convert]::ToBase64String($b)
```

**Check that these are already there** (they were set for earlier releases): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `WORKER_SECRET`, `VAULT_KEK_V1`, and `APP_URL` = `https://trifecta-crm.vercel.app` (https, no `/` at the end).

**Add later, only when you start offering that provider.** Nothing breaks without them. The card just says "not set up yet".

| Variable | When | Where to get it |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | When Google (Gmail, Calendar, reviews) is offered. Skip this if they are already there from E1 | Google Cloud console → APIs & Services → Credentials (step 11) |
| `STRIPE_SECRET_KEY` | When Stripe is offered | Stripe → Developers → API keys → **Create restricted key** (step 11) |
| `STRIPE_WEBHOOK_SECRET` | Together with the Stripe key | Stripe → Developers → Webhooks → the `/api/hooks/stripe/platform` destination |
| `STRIPE_CONNECT_CLIENT_ID` | When clients connect their own Stripe | Stripe → Connect → Settings → OAuth (`ca_…`) |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | Together with the Connect client id | Stripe → Webhooks → the `/api/hooks/stripe/connect` destination |

Twilio, Resend and Authorize.net need **no** Vercel variable. Each client enters its own keys on its card in the app.

**Must never be in Production.** If any of these is there, delete it before step 7:
- `GHL_BASE_URL`, `GOOGLE_BASE_URL`, `TWILIO_BASE_URL`, `RESEND_BASE_URL`, `STRIPE_BASE_URL`, `A2P_SITE_BASE_URL`, `AUTHORIZENET_BASE_URL`. In production the app refuses to use a connector while one of these is set.
- `PORT`, `MAILPIT_URL`, `GHL_MOCK_PORT`, `GOOGLE_MOCK_PORT`, `TWILIO_MOCK_PORT`, `RESEND_MOCK_PORT`, `STRIPE_MOCK_PORT`, `ANET_MOCK_PORT`.
- `VAULT_KEK_V2`: the app does not read it yet.
- `NODE_ENV`, `NEXT_RUNTIME`, `VERCEL_ENV`: Next and Vercel set these themselves.

Check: the Production list has `LINK_TOKEN_SECRET`, `AUTHORIZENET_SANDBOX`, and the six "already there" names. It has none of the "never" names.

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
git checkout --detach origin/release/r1
git log -1 --oneline
```

Check: `git status --short` prints nothing. If it prints anything, stop and ask. `git log` prints `9133870 Revert "chore(local): engine worktree ports"`.

### Step 4. Push the database (before main moves)

1. List the migrations:

   ```powershell
   npx supabase migration list
   ```

   Check:
   - Every row up to and including `20261012194253` has a time under Remote.
   - Exactly **60** rows have Remote empty: the first is `20261012201958`, the last is `20261014095729` (the list in "Migrations" above).
   - No row with Remote empty sits above a row with a time.

   If anything differs, stop and ask.
2. Dry run (changes nothing):

   ```powershell
   npx supabase db push --dry-run
   ```

   Check: it lists the same 60 files and nothing else. If it suggests `--include-all`, stop and ask.
3. The real push:

   ```powershell
   npx supabase db push
   ```

   It lists the migrations and asks `Do you want to push these migrations …? [Y/n]`. Check the list is the same 60, then type `Y` and press Enter. Check: `npx supabase migration list` now shows a time under Remote on every row.

**Between this step and step 7, the old app runs on the new database.** Most pages keep working. Four actions of the old app will fail until the new deploy is Ready:
- sending a proposal;
- making a funding document link;
- publishing a funding offer;
- asking a client for a stip.

Their database functions changed shape in this release. Go straight on through steps 5–7, and do not use those four actions in between.

### Step 5. The scheduled jobs (SQL editor, right after the push)

In Supabase → the staging project → **SQL editor**, run:

```sql
select jobname, schedule, active from cron.job order by jobname;
```

Check: **17 rows**, each listed once, all `true`.
- **New in this release:** `alerts-trim` `47 3 * * *`, `app-errors-trim` `13 4 * * *`, `calls-trim` `53 3 * * *`, `client-messages-trim` `57 3 * * *`, `health-check` `*/15 * * * *`, `invoice-overdue-sweep` `5 * * * *`, `messages-stuck` `*/5 * * * *`, `reviews-purge` `59 3 * * *`, `signing-expire` `17 * * * *`, `signing-stuck` `47 * * * *`.
- **Already there:** `client-purge` `41 3 * * *`, `engine-maintenance` `17 3 * * *`, `engine-tick` `30 seconds`, `stale-deal-sweep` `35 * * * *`, `sync-worker` `* * * * *`, `vault-dispose` `23 4 * * *`, `workflow-purge` `27 3 * * *`.

None of the new jobs needs a new Vault secret.

### Step 6. Your OK, then main moves

Say OK. Claude then fast-forwards main to the release:

```
git push origin 9133870c0e043c4bcc48c3caeed36efd35400283:refs/heads/main
```

This is a fast-forward: main (`f292978`) is already inside the release. Vercel (Hobby) may not deploy it by itself. Step 7 makes sure it deploys.

### Step 7. Your deploy commit

Same PowerShell window:

```powershell
cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
git fetch origin
git checkout --detach origin/main
git log -1 --oneline
git commit --allow-empty -m "deploy release 1"
git push origin HEAD:main
```

Check:
- Before the commit, `git log` prints `9133870 …`.
- After the push, Vercel → **Deployments** shows a new Production deployment, "deploy release 1", that turns **Ready**.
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

   Expected: 13 rows, each `newest` = `2`. If any shows 3 or more, stop and ask.
2. In PowerShell. Type the staging service role key where it says; the last line closes the window so the key does not stay in it:

   ```powershell
   cd "C:\Users\Renan\Desktop\AI CRM Platform Staging"
   git log -1 --oneline
   npm ci
   node -e "process.exit(require('./packs/overlays/ai-agency.json').version === 7 && require('./packs/base/b2b.json').version === 4 ? 0 : 1)"
   echo $LASTEXITCODE
   $env:NEXT_PUBLIC_SUPABASE_URL = "https://uclvrurgjogbrqejpbxr.supabase.co"
   $env:SUPABASE_SERVICE_ROLE_KEY = "<type the staging service role key here>"
   npm run seed:packs
   exit
   ```

   Check:
   - `git log` shows your "deploy release 1" commit.
   - `echo $LASTEXITCODE` prints `0`.
   - The seed prints `Seeded 13 new pack(s); 0 already up to date`.

   If the seed says `… changed; bump its version`, it inserted nothing: stop and ask.
3. After (SQL editor): run the same select again. `ai-agency` shows `7`; the other 12 show `4`.

Existing clients keep their workflows. Their Workflow templates page now offers the new templates. A new client is made on the new versions.

### Step 9. Checks after the deploy (go-live §9 step 10 and §11)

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
3. The new public pages refuse a made-up link:

   ```powershell
   curl.exe -I https://trifecta-crm.vercel.app/i/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
   ```

   Check: it answers `404` and shows `X-Robots-Tag: noindex, nofollow`.
4. Agency HQ (signed in as an owner) → **Health**: it says "No problems found", or you have done each problem's "What to do".
   - To also get these as alerts: open the agency's own client → **Settings** → **Connections** → **Use this client's email for agency alerts**.
5. Vercel → Settings → Environment Variables → Production. Look at the list once more against step 1.
6. Optional, if your Vercel plan has Firewall rate limiting: add a rule of about 60 requests a minute per IP on each of `/api/hooks/*`, `/u/*`, `/r/*`, `/i/*`, `/pay/*`, `/s/*` and `/api/errors`.
7. Not needed this time: the vault-delete block of go-live §4. This release adds no trigger that deletes from Vault.

### Step 10. The next day

Run this in the SQL editor:

```sql
select distinct on (j.jobname) j.jobname, d.status, d.start_time, d.return_message
from cron.job j left join cron.job_run_details d on d.jobid = j.jobid
order by j.jobname, d.start_time desc;
```

Check: every job says `succeeded`, with a start time inside its schedule. If a job says `failed`, read `return_message` and ask.

Also check Vercel → Usage: function calls and duration are still inside the plan.

### Step 11. Vendor dashboards (only when you start offering that provider)

- **Stripe** (Trifecta's own account; sandbox first, then live; go-live §11 (d)):
  1. **Restricted key.** Write access: Customers, Prices, Products, Payment Links, Invoices, Invoice items, Subscriptions, Refunds. Read access: Checkout Sessions, Charges, Disputes. Put it in `STRIPE_SECRET_KEY`.
  2. **Webhook for "Your account".**
     - Address: `https://trifecta-crm.vercel.app/api/hooks/stripe/platform`
     - Payload: Snapshot. API version: `2026-09-30.endive`.
     - Events: `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`, `checkout.session.completed`, `checkout.session.async_payment_succeeded`.
     - Put its `whsec_…` in `STRIPE_WEBHOOK_SECRET`.
  3. **Connect.**
     - Enable Connect and fill in the platform profile.
     - Turn OAuth on, with the redirect `https://trifecta-crm.vercel.app/api/oauth/stripe/callback`.
     - Put the `ca_…` in `STRIPE_CONNECT_CLIENT_ID`.
  4. **Webhook for "Connected accounts".**
     - Address: `https://trifecta-crm.vercel.app/api/hooks/stripe/connect`
     - Payload: Snapshot, the same API version.
     - Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `payment_intent.succeeded`, `payment_intent.payment_failed`, `invoice.paid`, `invoice.payment_failed`, `invoice.voided`, `invoice.marked_uncollectible`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`, `account.application.deauthorized`.
     - Put its `whsec_…` in `STRIPE_CONNECT_WEBHOOK_SECRET`.
  5. **Two settings.**
     - Billing → Revenue recovery → customer emails: turn **failed-payment emails off**. The app sends its own.
     - Set no application fee anywhere.
  6. **Add-on prices.** Make two flat monthly AI add-on prices with metadata `trifecta_addon = ai_growth` and `trifecta_addon = ai_unlimited`.
  7. **Test and redeploy.** Test the key in the sandbox, and add any permission that shows `403` in Stripe's request log. A new variable needs a redeploy: make another empty "deploy" commit as in step 7.
- **Twilio:** nothing to set in a Trifecta dashboard. The app sets each client's addresses when the client connects.
- **Resend:** nothing to set in a Trifecta dashboard. Each client makes its own Resend account and a Full access key; the app adds the domain and the webhook.
- **Google** (one Cloud project):
  1. APIs & Services: enable the Gmail API and the Google Calendar API.
  2. OAuth consent screen: the live domain, the privacy policy and the terms. Scopes: `gmail.send`, `calendar.events`, `openid`, `email`.
  3. Credentials: an OAuth client (Web) with the redirect `https://trifecta-crm.vercel.app/api/oauth/google/callback`.

  While the app is in Testing, at most 100 test users can connect, and their sign-ins expire after 7 days.
- **Authorize.net** (each client's own account; staging uses sandbox accounts because of `AUTHORIZENET_SANDBOX=true`):
  1. **The keys.** The client opens Account → Settings → Security Settings → API Credentials and Keys. They copy the API Login ID and make a Transaction Key and a **Signature Key**. Webhooks do not work without the Signature Key.
  2. **Watch GoHighLevel.** A new Transaction Key ends the old one after 24 hours. A client still taking payments through GoHighLevel must give GoHighLevel the new key the same day, or wait until the cutover.
  3. **Account settings.**
     - Keep "Authorized API IP Addresses" off.
     - If connecting says "Transaction Details API" (E00011), turn that on.
     - Keep the required fields under Account → Payment Form off.
  4. **Disputes.** The app does not track them: watch for them in Authorize.net.

### Step 12. Still waiting on approvals and checks (nothing to do for this release)

- **Google Business Profile API.** Apply with Google's GBP API contact form ("Application for Basic API Access").
  - It needs a profile verified and active for 60+ days, with a website, and an owner or manager email on that profile. Google answers within about 14 days.
  - Until then, every location says "Waiting for Google's API approval".
  - After approval: enable the Business Profile APIs, and add `business.manage` to the consent screen.
- **Google app verification:** needed before real clients connect Gmail and Calendar outside the 100 test users.
- **Meta (Facebook, Instagram):** nothing in Release 1 uses Meta. Its app review comes with the Meta task.
- **A2P (texting):**
  - Trifecta's own number needs Trifecta's own A2P registration (your Twilio account).
  - Each client files its own in Twilio's Console, with the app's guided steps. Until it is approved, the text-first templates send email instead.
- **Sandbox checks before live money:**
  - **Authorize.net:** one sandbox payment end to end, and check that the webhook is accepted. This confirms the signature format, the void id and the refund amount; it also tests the duplicate window and gives the E00040 decision (review carries C1, C4, C7).
  - **Stripe:** test the restricted key in the sandbox (step 11).

### Decisions waiting on you

1. **Module statuses for proposals (go-live §11 (f)).** `src/lib/proposals/modules.ts` still marks only CRM and lender matching as `live`. A proposal can price a module only once it is `live`. This prep changed no code. If you want this release's modules priced (automations, email, texting, calls, payments and invoices, e-signature, reviews), it needs a small change on feat and a new release cut. Say which ones.
2. **Old backups.** Delete staging copies older than the last three releases from `C:\Users\Renan\Desktop\AI CRM Platform Backups\staging-db`.

### If something goes wrong (go-live §11 (e))

- **The app:** Vercel → Deployments → the deployment before this one → **⋯** → **Instant Rollback**. The older app works on the new database, apart from the four actions named in step 4.
- **The database:** restore from the step 2 copy only if data went wrong, and only after you decide to (follow §11 (e)). Everything written after the copy is lost.
