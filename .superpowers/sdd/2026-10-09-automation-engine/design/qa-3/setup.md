# QA-3 phase B setup (2026-11-12)

## What runs

- **Commit:** `137a094c` (origin/feat/automation-engine: QF-1 to QF-4 merged), checked out **detached** in `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\release-1`. The `release/r8` branch was not moved (still `a5d1de2f`).
- **Stack:** `AI_CRM_Platform_Release`, ports 573xx (API `http://127.0.0.1:57321`, DB 57322, Studio 57323, mail viewer 57324). The two skip-worktree files (`supabase/config.toml`, `tests/unit/scripts/demo-safety.test.ts`) keep their 573xx values and are still marked skip-worktree. Backups: `C:\Users\Renan\AppData\Local\Temp\claude\27cd7bf7944ab9e4\8a1dcd04-7dcc-4b59-8f88-a545e84d58c0\scratchpad\qa3-backup\`.
- **Data:** `npx supabase db reset` (453 migrations, newest `20261112000600_qf3_fix_round_1`), `npm run seed:packs` (`Seeded 14 new pack(s)`), `npm run demo:seed` (exit 0).
- **Build:** `npm run build` with `.next` cleared first: Next.js 16.4.2, compiled, 38/38 static pages. `package.json` and `package-lock.json` are identical to `a5d1de2f`, so no `npm ci` ran. The e2e lock was held during the build by `lane2 QF-5 fix round 1 gate ... 2026-11-12T08:44:48Z`; the build ran anyway, as the brief allows.
- **App:** `next start` on **http://localhost:3300**; `/login` answers 200.

## Start and stop

- Start (PowerShell): `& "C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine\design\qa-3\start-app.ps1"`
  - It writes the pid to `design\qa-3\app.pid` and logs to `design\qa-3\app-logs\out.log` and `err.log`.
- Stop: `Stop-Process -Id (Get-Content "C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine\design\qa-3\app.pid")`
  - Then check `netstat -ano | findstr ":3300 "` prints nothing.
- The stack must be up first. Check with `docker ps` (names end in `_AI_CRM_Platform_Release`). If it is down, run `npx supabase start` in release-1.
- After a code change: stop the app, then `Remove-Item -Recurse -Force .next; npm run build` in release-1, then start it again.
- To get fresh demo data: run `npm run demo:reset` in release-1. The app can stay up.

## Signing in (the template)

- **Template:** `design\qa-3\signin.spec.ts.txt`.
  - It makes a fresh **admin** of the demo agency and a plain **staff** member through the e2e helpers (`addMemberToAgency`, `enrollTotp`, `loginWithMfa`), as `tests/e2e/demo-funding.spec.ts` does.
  - The staff member is assigned to `Trifecta Funding (Demo)` (6) and `Trifecta (Demo)` (5), with no money or vault grant. To add a grant, call `grantAccess(clientId, STAFF_EMAIL, ["money", "vault"])` from `./users`.
  - Emails are `qa3-<AREA>-admin@example.com` and `qa3-<AREA>-staff@example.com`. Set `AREA` per tester, so two testers at once do not clash.
  - The users are deleted in `afterAll`. Never use `.demo/login.md`.
  - It has a `typeInto(page, locator, text)` helper (a click, then `page.keyboard.type`). `loginWithMfa` fills the sign-in form itself. If your area tests the sign-in screen, type it by hand.
- **Scratch config:** `design\qa-3\qa3.config.ts.txt`.
  - It points `baseURL` at http://localhost:3300 and loads `.env.local` through `./app-url`, without printing it.
  - No web server, no global setup and no mocks: it runs against the app already up.
  - It has three projects: `chromium`, `firefox` and `webkit`. The repo's own `playwright.config.ts` has no projects and starts its own dev server, so do not use it here.
  - Output goes to the repo's ignored `/test-results/qa3`.
- **Copy (PowerShell, in release-1):**
  ```
  $L = "C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine\design\qa-3"
  Copy-Item "$L\signin.spec.ts.txt" "tests\e2e\qa3-<area>.spec.ts"
  Copy-Item "$L\qa3.config.ts.txt"  "tests\e2e\qa3.config.ts"    # the same text for every area
  ```
- **Run (from the release-1 root, since `localQuery` runs `node_modules/supabase` from the current folder):**
  - Chromium: `npx playwright test -c tests/e2e/qa3.config.ts qa3-<area> --project=chromium`
  - EDITOR items in Firefox and WebKit: `npx playwright test -c tests/e2e/qa3.config.ts qa3-<area> --project=firefox --project=webkit`
  - Write `--project=<name>` with the `=`. Without it, `--project` swallows the file filter that follows it (`Project(s) "qa3-<area>" not found`).
  - Extras: `--headed` to watch, `-g "<test title>"` for one test.
- **Width:** the template sets 1440 and 390 with `page.setViewportSize`. Do the same in each test (`{ width: 1440, height: 900 }` and `{ width: 390, height: 844 }`).
- **Proof:** I ran the template once, with `AREA = "signin"`. Chromium: 2 passed (6.1 s). Firefox and WebKit: 4 passed (13.9 s). Both members reached `/hq`. The admin opened `/clients/6/funding` and the staff member opened `/clients/6/contacts`. Afterwards `auth.users` held 0 rows `qa3-%`. My copies were deleted from `tests/e2e`.
- **Clean up after your own run:** delete your `tests/e2e/qa3-<area>.spec.ts`. Keep `qa3.config.ts` while another tester still needs it. The old QA-1 untracked files in `tests/e2e` (`qa-1*`, `qa1b-*`) are not matched by this config.

## What refuses (dead ports)

`start-app.ps1` points all 14 test overrides at `http://127.0.0.1:9`. In a production build, each of those connectors then refuses to start: a permanent `TEST_OVERRIDE_IN_PRODUCTION` failure. `err.log` names all 14 at start. The model key is a dummy too. So these actions fail on purpose. Log how clearly the screen says so, but not the refusal itself:

- **GoHighLevel:** connecting a location, sync, GHL texting. The funding client's texts go through GHL; they are recorded and never sent.
- **Google:** the Connect Google, Calendar and Gmail sign-in, Gmail sending, Google reviews, the audit's speed test, and the outreach workspace's Google sign-in.
- **Twilio:** sending texts, calls (browser and ring-my-phone), buying numbers, A2P registration, recordings and transcripts.
- **Resend:** every email the app sends to contacts (reminders, signing and portal emails, receipts, workflow emails) and the sender check.
- **Stripe:** Connect onboarding, checkout and pay links, card payments, subscriptions and refunds.
- **Authorize.net:** its hosted form and payments.
- **Calendly:** connecting an account.
- **A2P website review:** the website check in A2P.
- **Audit site reader and Google Places:** a new or re-run business audit (website read, listing, nearby places).
- **Anthropic (the model):** every AI action: AI replies and suggestions, call summaries, statement reading, audit and owner-interview write-ups, AI workflow steps, and prospecting first emails.
- **Overture, licence files and DNS:** lead-engine imports and the outreach domain check.

What still works: everything that stays in the app and the local database, and Supabase Auth's own emails (staff invites, password reset). Those land in the local mail viewer at http://127.0.0.1:57324 and reach no real person.

## Demo ids (after this `demo:seed`; a `demo:reset` may change them)

- **Agency:** id 1, "Trifecta Demo" (`agencies.is_demo`).
- **Clients (id, name, booking slug = apply slug):**

  | id | client | slug |
  |---|---|---|
  | 1 | Northside Heating & Air (Demo) | `northside-heating-air-demo` |
  | 2 | Clearflow Plumbing (Demo) | `clearflow-plumbing-demo` |
  | 3 | Summit Roofing (Demo) | `summit-roofing-demo` |
  | 4 | Hartley & Cole Law (Demo) | `hartley-cole-law-demo` |
  | 5 | Trifecta (Demo) | `trifecta-demo` |
  | 6 | Trifecta Funding (Demo) | `trifecta-funding-demo` |

- **First contacts per client:**
  - 1: 1 Tasha Pemberton, 2 Wesley Iverson
  - 2: 32 Yuki Larkin
  - 3: 57 Felix Hollander
  - 4: 87 Adaeze Kimura
  - 5: 111 Raul Nakamura
  - 6: 144 Gareth Ostrander
- **Funding (client 6), deals at `/clients/6/opportunities/<id>`:**
  - **149 "Expansion term loan: Tran"**, contact 156 Alicia Tran: **the deal funded today ($50,000)**, with its fee line and commission. It has published offer 1 and portal link 1.
  - 152 "Seasonal inventory: Ulrich", contact 148 Mei Ulrich, stage Decisions In: offers 2 and 3 published, statements read, portal link 2.
  - 148 "Payroll bridge: Halloran", contact 159, stage In Review: statements read.
  - 171 "Raman Floral Studio LLC (Demo)", contact 170 Priya Raman: an online application, portal link 3.
  - 172 "Bell & Daughters Bakery LLC (Demo)", contact 171 Marcus Bell: an online application, **signed** (signing request 1, purpose `funding_application`), portal link 4.
  - Earlier funded files: 155, 156, 157 (Salon chairs: the late commission), 158 and 159. Lost: 160, 161, 162. The credit-building pipeline: 163 to 170.
  - Lenders 1 to 20; 18 to 20 are the demo's own (Example Capital, Sample Funding, Placeholder Bank).
- **Other records:** proposal 1 (client 5, deal 140); business audits 1 to 7 (client 5; 1 and 2 reviewed); prospecting run 1 (client 5). Workflows start at id 1 (Northside). There are no invoices, partners or estimates in the demo.
- **Public pages that answer 200:**
  - `/apply/trifecta-funding-demo`
  - Booking: `/b/northside-heating-air-demo/diagnostic-visit` (round robin), `/b/northside-heating-air-demo/install-estimate`, `/b/northside-heating-air-demo/maintenance`, and the group page `/b/northside-heating-air-demo/g/book`.
  - `/b/<slug>/book-a-visit` answers 404 for every client. That is by design: those are `service_menu` calendars, and `private.booking_page_open` opens only `personal` and `round_robin` ones. Northside's is also inactive.
- **Tokens (portal `/d/`, proposal `/p/`, signing `/s/`, pay `/b/pay/`, invoice `/i/`):** the database keeps only sha256 hashes. The seed's raw tokens are only in `.demo/login.md`, which is off limits. Mint your own:
  - **Portal:** `const { token, hash } = newLinkToken()` (from `../../src/lib/proposals/token`). Then `localQuery(\`select public.link_token_add(6, <linkId>, '${hash}'::bytea, 'staff')\`)` and open `/d/${token}`. This is `portalPath` in `tests/e2e/demo-funding.spec.ts`. The link's other tokens keep working. Link ids are 1 to 4, as above.
  - **Proposal:** `setProposalLink` and the `proposal_issue_token` RPC pattern in `tests/e2e/users.ts` (around line 640) issue a new token for proposal 1. The seeded one may stop working.
  - **Signing, document link, invoice, booking:** `seedSigningRequest`, `seedDocumentLink`, `seedInvoicedDeals` and `seedAppointments` in `tests/e2e/users.ts` make their own records and return a token or ids.
