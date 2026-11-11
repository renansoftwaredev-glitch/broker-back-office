# QA-1 phase A: the capture

Brief: `LEDGER\qa-1-brief.md`. What was captured: **release/r8 at a5d1de2f** (the code live on staging) in
`C:\Users\Renan\Desktop\AI CRM Platform Worktrees\release-1`, a production build (`next start`) on **http://localhost:3300**, on the release
stack (`AI_CRM_Platform_Release`: API 57321, database 57322, Studio 57323, mail 57324) with the demo data. Every page a user can reach was
opened at **1440 and 390 px** by `release-1\tests\e2e\qa-capture.spec.ts` (untracked, never committed; config `tests\e2e\qa-1.config.ts`).
This file is written by `make-index.mjs` from `results.json` (every capture's raw data, for scripts).

## How the stack and the app were brought up (2026-11-11)

In `release-1`, in this order, each once: `npx supabase start`; `npx supabase db reset` (443 migrations); `npm run seed:packs`
(`Seeded 14 new pack(s)`); `npm run demo:seed` (exit 0; "Workflow failing" on Clearflow Plumbing (Demo)); `.next` removed, then
`npm run build` (Next.js 16.4.2, 38/38 static pages). The e2e lock was not needed and not touched.

**The app is still running for phase B**, started by `start-app.ps1` (this folder): `node node_modules/next/dist/bin/next start -p 3300`,
detached (it outlives the session that started it), its process id in `app.pid`, its output in `app-logs\out.log` and `app-logs\err.log`.
It runs with `.env.local` (never read) plus overrides that keep everything local: every vendor address (`GHL_BASE_URL`, `GOOGLE_BASE_URL`,
`TWILIO_BASE_URL`, `RESEND_BASE_URL`, `STRIPE_BASE_URL`, `AUTHORIZENET_BASE_URL`, `CALENDLY_BASE_URL`, `A2P_SITE_BASE_URL`,
`AUDIT_SITE_BASE_URL`, `PLACES_BASE_URL`, `ANTHROPIC_BASE_URL`, `OVERTURE_BASE_URL`, `LICENCE_BASE_URL`, `DNS_BASE_URL`) is
`http://127.0.0.1:9`, so in this production build each connector refuses to start (`TEST_OVERRIDE_IN_PRODUCTION`,
`src/lib/connectors/test-override.ts`) and nothing can reach a vendor, the model or a real person; the model key is a dummy. A flow that
needs a vendor (sending, a payment, a model call, a Google sync) fails by design here: that is not a finding. The demo agency sends nothing
anyway. `APP_URL` is `http://localhost:3300`.

- **Stop the app** (PowerShell): `Stop-Process -Id (Get-Content "C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine\design\qa-1\app.pid")`,
  then `netstat -ano | findstr ":3300 "` shows nothing listening.
- **Start it again**: `& "C:\Users\Renan\Desktop\AI CRM Platform Automations\.superpowers\sdd\2026-10-09-automation-engine\design\qa-1\start-app.ps1"` (the build in `release-1\.next` stays).
- **Stop the stack** (only when phase B is done): `npx supabase stop` in `release-1`.

## How to sign in (phase B)

As the e2e specs do, never with `.demo/login.md`: in a Playwright script run from `release-1` with a config like `tests\e2e\qa-1.config.ts`
(baseURL `http://localhost:3300`, no web server, no global setup, one worker), make your own member of the demo agency and sign in:

```ts
import { localQuery, loginWithMfa } from "./helpers";
import { addMemberToAgency, deleteUserByEmail, enrollTotp } from "./users";
const agencyId = localQuery<{ id: number }>("select id from public.agencies where is_demo")[0]!.id; // 1 today
const made = await addMemberToAgency("e2e-qa1-<area>@example.com", agencyId, "admin"); // or "staff", [clientIds]
const me = { email: made.email, password: made.password, totpSecret: await enrollTotp(made.email, made.password) };
await loginWithMfa(page, me); // ends on /hq; save context.storageState() and reuse it (the refresh token rotates: save it again after each context)
// at the end: await deleteUserByEmail(made.email);
```

`addMemberToAgency(..., "owner" as "admin")` gives an owner (the incident register is owners only). Phase A's own members
(`e2e-qa1-admin`, `-owner`, `-staff`, `-enroll@example.com`) were **deleted at the end** (the owner by hand after the run, a cleanup
slip since fixed in the spec; `auth.users` holds no `e2e-qa1-%` user now): phase B makes its own the same way.
Demo ids today: agency 1; clients 1 Northside Heating & Air (hvac), 2 Clearflow Plumbing, 3 Summit Roofing, 4 Hartley & Cole Law,
5 Trifecta (Demo) (the agency's own, ai-agency pack: audits, prospecting, the proposal), 6 Trifecta Funding (Demo). Booking slugs are
`<client name>-demo` (for example `/b/northside-heating-air-demo/diagnostic-visit`); the funding application is `/apply/trifecta-funding-demo`.
A funding portal page needs a token of your own on a demo link: `link_token_add(<client>, <link id>, '\x<sha256 hex of a 43-letter token>'::bytea, 'staff')`
as `qa-capture.spec.ts` and `demo-funding.spec.ts` do; remove it after from `private.document_link_tokens` by its hash.

## How each page was measured

At each width: the page opened (`goto`, until `load`), then the app's loading state (`[aria-busy="true"] > p[role="status"]`) gone:
**load ms** is that time, on this PC, production build, warm. Then: the status of the answer, the address it ended on, console errors
(`console.error` and uncaught script errors), same-origin requests that answered 400 or more, axe with the e2e suite's tags (`wcag2a`,
`wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`) after finite animations end, sideways scroll (`scrollWidth > innerWidth`, with the first
elements past the right edge that are not inside a scroller), the visible text (`text\`), and a full-page screenshot (`shots\`,
`<area>-<page>-<width>.png`, viewport height 900). **Plainly broken** = an answer of 400 or more where a page was expected, an error page
("Something went wrong", "could not be loaded", "This page could not be found"), a script error, a signed-in member sent to sign-in, or a
loading state still up after 30 s. Pages opened on a dead token on purpose (no demo record of that kind) are notes, not faults.

Reading the screenshots: they are full-page images, so anything fixed or sticky (the phone's "+ New client" button, sticky headers and bars)
is drawn once where it sits in the first 900 px of the window, and can look as if it covers the middle of the page. Check such a spot in a
real window before calling it a fault.

The demo data has no invoices, estimates, paid bookings, document templates, bulk sends or partners, and only the HVAC client has
appointments and conversations: those pages show their empty states, and the public pages of those kinds were opened on a dead link
(listed under "Not reached").

## What phase A saw beyond the numbers (for phase B to judge)

1. **The expired-link card overflows at 390.** `/b/t/<token>` on a switched-off calendar (the demo's Northside "Book a visit") shows
   "This link has expired" with a "Call Northside Heating & Air (Demo), (312) 555-0196" button that runs past the card and the screen:
   **36 px sideways scroll at 390** (`shots/public-booking-once-link-switched-off-calendar-390.png`, extra capture by
   `release-1\tests\e2e\qa-extra.ts`). The same card (`LinkExpired` with the business and phone) is what `/b/cancel`, `/b/confirm` and
   `/b/reschedule` show once their link is spent, so any long business name will do it. Not in the totals below (that run used an open
   calendar).
2. **The app's 404 is the framework's bare page.** Inside the app shell it is only "404 | This page could not be found." with no words of
   the app and no way back but the menu (`/agency/incidents` as an admin, every staff 404 below); on `/partners/<unknown code>` it is that
   bare page with no shell at all. The public token pages (`/i/`, `/e/`, `/p/`, `/s/`, `/c/`, `/d/`, `/b/`) have their own branded dead-link pages.
3. **A staff member on a client they are not assigned to** (`/clients/3`, typed or an old link) gets that 404, but the sidebar draws the
   client's whole menu (Home, Results, Contacts, Deals, Calendar, Conversations, Reviews, Workflows, Approvals, Payments, Documents,
   Settings), and every one of those links is another 404: these are the **12 failing menu links** in the list below
   (`shots/staff-roofing-not-assigned-1440.png`). Every menu link the admin and staff saw on their own pages answered 200.
4. **Role and pack 404s are by design** and are counted as notes, not faults: the incident register is owners only (the owner capture
   shows it); Team, Plans and prices and a client's Plan are owners and admins only (the staff menu hides them); Settings → Sending and
   Data sources exist only on the agency's own account (Trifecta (Demo)); light audits have no page (Ruling EN414); a switched-off or
   service-menu calendar has no booking page; a demo agency's connect invite never resolves.
5. **The funding client has no public booking page:** its only calendar, "Book a visit", is a service menu, which `booking_page_open`
   never opens (personal and round robin only). Nothing in the app links to it, so nothing a user clicks is broken; whether a funding
   broker should have a booking page is phase B's call (areas 1 and 2).
6. `/clients/<id>/workflows/templates` sends to `/clients/<id>/workflows/new` (a redirect, noted on its row).
7. **The server logged one error across both runs:** `could not count the ready-made workflows { code: 'Error' }`
   (`app-logs\err.log`; `src/lib/automation/load.ts` 268–286, `countNotAdded`). The workflows list was opened 24 times (6 clients, 2 widths,
   2 runs) and this was logged once, so which client's list met it is not known; that list then shows its "more ready-made workflows"
   sentence without a number. Everything else in `err.log` is the expected "test-only setting" line for each overridden vendor address.
   During the capture nothing was written to `messages`, `scheduled_messages`, `activities` or `app_errors` (checked by SQL after the run).
8. Every console error (28) is the browser's "Failed to load resource: 404" line on a page that answers 404 on purpose; no page that
   answered 200 logged a console error or a script error, and no same-origin request failed on a 200 page.

## Totals

- Pages captured: **223** (448 captures, each at 1440 and 390 px): 174 as admin, 4 as owner, 13 as staff, 32 as guest.
- Plainly broken: **0** (list below). Console errors: **28** lines on 28 captures. axe (WCAG 2.2 AA tags): **3** violations, **7** elements, on 3 captures.
- Sideways scroll at 390: **0** pages in this run (and the expired-link card of observation 1, from the extra capture). Slowest load: /clients/5/business-audits @1440, 754 ms.
- Menu links checked (every link in a nav, aside or header the admin or the staff member saw, asked for once as them): **413**, failing: **12**.

## Plainly broken

None.

## Sideways scroll at 390

None.

## Slowest pages (time from the request to the page shown, loading state gone; production build on this PC)

- 754 ms: `/clients/5/business-audits` @1440 (admin)
- 461 ms: `/clients/6/settings/registrations` @1440 (admin)
- 460 ms: `/clients/6/settings/vault-log` @1440 (admin)
- 449 ms: `/clients/1/contacts/9` @1440 (admin)
- 446 ms: `/clients/3` @1440 (admin)
- 436 ms: `/clients/2/conversations` @1440 (admin)
- 436 ms: `/clients/3/conversations` @390 (admin)
- 435 ms: `/clients/3/calendar` @1440 (admin)
- 434 ms: `/clients/2` @1440 (admin)
- 428 ms: `/clients/4/contacts` @1440 (admin)
- 428 ms: `/clients/6/funding/lenders/1` @1440 (admin)
- 426 ms: `/` @1440 (staff)
- 419 ms: `/clients/1/settings/connections` @1440 (admin)
- 417 ms: `/clients/3/contacts` @1440 (admin)
- 417 ms: `/clients/6/opportunities/171` @1440 (admin)

## Console errors, by message

- Failed to load resource: the server responded with a status of 404 (Not Found): 28 capture(s), e.g. `/agency/incidents @1440`, `/agency/incidents @390`, `/b/trifecta-funding-demo/book-a-visit @1440`, `/b/trifecta-funding-demo/book-a-visit @390`

## axe violations, by rule

- **target-size** (serious): 6 elements on 2 capture(s), e.g. `/clients/1/settings/calendars @1440`, `/clients/1/settings/calendars @390`
- **scrollable-region-focusable** (serious): 1 elements on 1 capture(s), e.g. `/clients/6/settings/vault-log @390`

## Not reached with the demo data

- /clients/6/funding/partners/[partnerId]: the demo has no partner
- /clients/[id]/documents/bulk/[bulkId]: the demo has no bulk send
- /clients/[id]/documents/templates/[templateId]: the demo has no document template
- light audits (the lead engine's, business_audits.mode = 'light'): no page by design (Ruling EN414; load.ts 87, 179)
- /clients/5/prospecting/replies/answer/[checkId]: the demo has no reply to answer
- /b/northside-heating-air-demo/book-a-visit: that calendar is switched off in the demo (calendars.active false), so it answers the "not available" 404 by design
- /b/pay/[token] with a real booking: the demo has no paid booking (captured the dead-link page instead)
- /c/[token] with a live invite: connect_invite_resolve refuses every demo agency's invite, so only the dead-link page can be shown
- /i/[token] with a real record: the demo has no invoice (captured the dead-link page instead)
- /e/[token] with a real record: the demo has no estimate (captured the dead-link page instead)
- /p/[token] with a real record: the demo proposal's link token is not known (only its hash is kept) (captured the dead-link page instead)
- /s/[token] with a real record: the demo's one signing request is signed and its signer token is not known (captured the dead-link page instead)
- /partners/qa-none with a real record: the demo has no partner program (captured the dead-link page instead)
- /partners/[code]/* (confirm, documents, earnings, r, refer, referrals, sign-in): the demo has no partner program
- /b/trifecta-funding-demo/<calendar>: the funding client has only a service menu calendar (Book a visit), which has no booking page by design

## This run's own records

- private.booking_changes row for appointment 5
- private.booking_confirms row for appointment 6
- private.booking_once row (calendar 2)
- a portal token on document link 1 (Expansion term loan: Tran)
- a portal token on document link 2 (Seasonal inventory: Ulrich)
- a portal token on document link 3 (Raman Floral Studio LLC (Demo))
- a portal token on document link 4 (Bell & Daughters Bakery LLC (Demo))

At the end: removed: private.booking_changes row for appointment 5; removed: private.booking_confirms row for appointment 6; removed: private.booking_once row (calendar 2); removed: a portal token on document link 1 (Expansion term loan: Tran); removed: a portal token on document link 2 (Seasonal inventory: Ulrich); removed: a portal token on document link 3 (Raman Floral Studio LLC (Demo)); removed: a portal token on document link 4 (Bell & Daughters Bakery LLC (Demo)).

## Menu links that failed

- `/clients/3` answered 404 (ended on /clients/3)
- `/clients/3/approvals` answered 404 (ended on /clients/3/approvals)
- `/clients/3/calendar` answered 404 (ended on /clients/3/calendar)
- `/clients/3/contacts` answered 404 (ended on /clients/3/contacts)
- `/clients/3/conversations` answered 404 (ended on /clients/3/conversations)
- `/clients/3/documents` answered 404 (ended on /clients/3/documents)
- `/clients/3/invoices` answered 404 (ended on /clients/3/invoices)
- `/clients/3/pipelines` answered 404 (ended on /clients/3/pipelines)
- `/clients/3/results` answered 404 (ended on /clients/3/results)
- `/clients/3/reviews` answered 404 (ended on /clients/3/reviews)
- `/clients/3/settings` answered 404 (ended on /clients/3/settings)
- `/clients/3/workflows` answered 404 (ended on /clients/3/workflows)

## Every page

Columns: the route as asked for (`<token>` hides a token), the screenshots, the HTTP status, console errors, axe violations (elements), the load time and notes, each as 1440 / 390. Text: `text/<area>-<page>-<width>.txt` (the page's visible text).

### auth

| Route | Shots | Status | Console | axe | Load ms | Notes |
|---|---|---|---|---|---|---|
| `/login` | [1440](shots/auth-login-1440.png) [390](shots/auth-login-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 87 / 32 | h1: "Sign in". as guest |
| `/` | [1440](shots/auth-root-signed-out-1440.png) [390](shots/auth-root-signed-out-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 31 / 26 | 1440: redirected to /login. 390: redirected to /login. h1: "Sign in". as guest |
| `/set-password` | [1440](shots/auth-set-password-signed-out-1440.png) [390](shots/auth-set-password-signed-out-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 29 / 25 | 1440: redirected to /login. 390: redirected to /login. h1: "Sign in". as guest |
| `/hq` | [1440](shots/auth-hq-signed-out-1440.png) [390](shots/auth-hq-signed-out-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 26 / 25 | 1440: redirected to /login. 390: redirected to /login. h1: "Sign in". as guest |
| `/mfa (after the password)` | [1440](shots/auth-mfa-code-1440.png) [390](shots/auth-mfa-code-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 28 / 37 | h1: "Enter your code". as guest |
| `/mfa/enroll (a member with no authenticator)` | [1440](shots/auth-mfa-enroll-1440.png) [390](shots/auth-mfa-enroll-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 43 / 26 | h1: "Set up your authenticator". as guest |
| `/set-password` | [1440](shots/auth-set-password-signed-in-1440.png) [390](shots/auth-set-password-signed-in-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 88 / 35 | h1: "Choose a password" |

### agency

| Route | Shots | Status | Console | axe | Load ms | Notes |
|---|---|---|---|---|---|---|
| `/` | [1440](shots/agency-root-1440.png) [390](shots/agency-root-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 179 / 371 | 1440: redirected to /hq. 390: redirected to /hq. h1: "Agency HQ" |
| `/hq` | [1440](shots/agency-hq-1440.png) [390](shots/agency-hq-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 361 / 75 | h1: "Agency HQ" |
| `/alerts` | [1440](shots/agency-alerts-1440.png) [390](shots/agency-alerts-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 66 / 56 | h1: "Alerts" |
| `/tasks` | [1440](shots/agency-tasks-1440.png) [390](shots/agency-tasks-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 67 / 61 | h1: "My tasks" |
| `/clients` | [1440](shots/agency-clients-1440.png) [390](shots/agency-clients-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 64 / 59 | h1: "Clients" |
| `/clients/new` | [1440](shots/agency-clients-new-1440.png) [390](shots/agency-clients-new-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 68 / 66 | h1: "New client" |
| `/packs` | [1440](shots/agency-packs-1440.png) [390](shots/agency-packs-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 86 / 75 | h1: "Industry packs" |
| `/packs/funding/18` | [1440](shots/agency-pack-funding-18-1440.png) [390](shots/agency-pack-funding-18-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 113 / 85 | h1: "Funding brokerage" |
| `/packs/hvac/20` | [1440](shots/agency-pack-hvac-20-1440.png) [390](shots/agency-pack-hvac-20-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 91 / 79 | h1: "HVAC" |
| `/agency/audit` | [1440](shots/agency-audit-1440.png) [390](shots/agency-audit-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 133 / 106 | h1: "Audit log" |
| `/agency/offer` | [1440](shots/agency-offer-1440.png) [390](shots/agency-offer-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 92 / 69 | h1: "Plans and prices" |
| `/agency/site-optouts` | [1440](shots/agency-site-optouts-1440.png) [390](shots/agency-site-optouts-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 64 / 59 | h1: "Site opt-outs" |
| `/agency/state-rules` | [1440](shots/agency-state-rules-1440.png) [390](shots/agency-state-rules-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 62 / 53 | h1: "State rules" |
| `/agency/team` | [1440](shots/agency-team-1440.png) [390](shots/agency-team-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 117 / 128 | h1: "Team" |
| `/agency/incidents` | [1440](shots/agency-incidents-as-admin-1440.png) [390](shots/agency-incidents-as-admin-390.png) | 404 / 404 | 1 / 1 | 0 (0) / 0 (0) | 98 / 62 | 1440: 404 expected: the incident register is for owners only (its menu link is hidden from admins). failed requests 1440: 404 GET /agency/incidents. 390: 404 expected: the incident register is for owners only (its menu link is hidden from admins). failed requests 390: 404 GET /agency/incidents. h1: "404" |

### owner

| Route | Shots | Status | Console | axe | Load ms | Notes |
|---|---|---|---|---|---|---|
| `/hq` | [1440](shots/owner-hq-1440.png) [390](shots/owner-hq-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 373 / 367 | h1: "Agency HQ". as owner |
| `/agency/incidents` | [1440](shots/owner-incidents-1440.png) [390](shots/owner-incidents-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 121 / 60 | h1: "Incidents". as owner |
| `/agency/team` | [1440](shots/owner-team-1440.png) [390](shots/owner-team-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 158 / 112 | h1: "Team". as owner |
| `/agency/offer` | [1440](shots/owner-offer-1440.png) [390](shots/owner-offer-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 97 / 75 | h1: "Plans and prices". as owner |

### hvac

| Route | Shots | Status | Console | axe | Load ms | Notes |
|---|---|---|---|---|---|---|
| `/clients/1` | [1440](shots/hvac-home-1440.png) [390](shots/hvac-home-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 170 / 368 | h1: "Good evening" |
| `/clients/1/contacts` | [1440](shots/hvac-contacts-1440.png) [390](shots/hvac-contacts-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 407 / 351 | h1: "Contacts" |
| `/clients/1/conversations` | [1440](shots/hvac-conversations-1440.png) [390](shots/hvac-conversations-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 374 / 382 | h1: "Conversations" |
| `/clients/1/calendar` | [1440](shots/hvac-calendar-1440.png) [390](shots/hvac-calendar-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 383 / 409 | h1: "Calendar" |
| `/clients/1/pipelines` | [1440](shots/hvac-pipelines-1440.png) [390](shots/hvac-pipelines-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 397 / 362 | h1: "Deals" |
| `/clients/1/workflows` | [1440](shots/hvac-workflows-1440.png) [390](shots/hvac-workflows-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 368 / 109 | h1: "Workflows" |
| `/clients/1/invoices` | [1440](shots/hvac-invoices-1440.png) [390](shots/hvac-invoices-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 368 / 79 | h1: "Payments" |
| `/clients/1/documents` | [1440](shots/hvac-documents-1440.png) [390](shots/hvac-documents-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 74 / 72 | h1: "Documents" |
| `/clients/1/results` | [1440](shots/hvac-results-1440.png) [390](shots/hvac-results-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 371 / 77 | h1: "Results" |
| `/clients/1/reviews` | [1440](shots/hvac-reviews-1440.png) [390](shots/hvac-reviews-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 76 / 63 | h1: "Reviews" |
| `/clients/1/win-back` | [1440](shots/hvac-win-back-1440.png) [390](shots/hvac-win-back-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 80 / 71 | h1: "Win-back" |
| `/clients/1/approvals` | [1440](shots/hvac-approvals-1440.png) [390](shots/hvac-approvals-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 77 / 71 | h1: "Approvals" |
| `/clients/1/settings` | [1440](shots/hvac-settings-1440.png) [390](shots/hvac-settings-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 78 / 94 | h1: "Settings" |
| `/clients/1/contacts/9` | [1440](shots/hvac-contact-1440.png) [390](shots/hvac-contact-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 449 / 380 | h1: "Jerome Dunleavy" |
| `/clients/1/contacts/new` | [1440](shots/hvac-contacts-new-1440.png) [390](shots/hvac-contacts-new-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 81 / 87 | h1: "Add contact" |
| `/clients/1/contacts/import` | [1440](shots/hvac-contacts-import-1440.png) [390](shots/hvac-contacts-import-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 103 / 77 | h1: "Import contacts from CSV" |
| `/clients/1/opportunities/14` | [1440](shots/hvac-deal-1440.png) [390](shots/hvac-deal-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 388 / 367 | h1: "Furnace replacement: Sutherland" |
| `/clients/1/workflows/new` | [1440](shots/hvac-workflows-new-1440.png) [390](shots/hvac-workflows-new-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 129 / 109 | h1: "What should happen on its own?" |
| `/clients/1/workflows/templates` | [1440](shots/hvac-workflows-templates-1440.png) [390](shots/hvac-workflows-templates-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 148 / 136 | 1440: redirected to /clients/1/workflows/new. 390: redirected to /clients/1/workflows/new. h1: "What should happen on its own?" |
| `/clients/1/workflows/23` | [1440](shots/hvac-workflow-builder-1440.png) [390](shots/hvac-workflow-builder-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 380 / 385 | h1: "Speed to lead" |
| `/clients/1/workflows/23/runs` | [1440](shots/hvac-workflow-runs-1440.png) [390](shots/hvac-workflow-runs-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 154 / 193 | h1: "Speed to lead" |
| `/clients/1/settings/access` | [1440](shots/hvac-settings-access-1440.png) [390](shots/hvac-settings-access-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 385 / 360 | h1: "Settings" |
| `/clients/1/settings/ai-replies` | [1440](shots/hvac-settings-ai-replies-1440.png) [390](shots/hvac-settings-ai-replies-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 105 / 86 | h1: "Settings" |
| `/clients/1/settings/authorizations` | [1440](shots/hvac-settings-authorizations-1440.png) [390](shots/hvac-settings-authorizations-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 78 / 69 | h1: "Settings" |
| `/clients/1/settings/billing` | [1440](shots/hvac-settings-billing-1440.png) [390](shots/hvac-settings-billing-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 91 / 74 | h1: "Settings" |
| `/clients/1/settings/business-hours` | [1440](shots/hvac-settings-business-hours-1440.png) [390](shots/hvac-settings-business-hours-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 89 / 78 | h1: "Settings" |
| `/clients/1/settings/calendars` | [1440](shots/hvac-settings-calendars-1440.png) [390](shots/hvac-settings-calendars-390.png) | 200 / 200 | 0 / 0 | 1 (3) / 1 (3) | 383 / 370 | axe 1440: target-size (3). axe 390: target-size (3). h1: "Settings" |
| `/clients/1/settings/closed-days` | [1440](shots/hvac-settings-closed-days-1440.png) [390](shots/hvac-settings-closed-days-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 72 / 70 | h1: "Settings" |
| `/clients/1/settings/connections` | [1440](shots/hvac-settings-connections-1440.png) [390](shots/hvac-settings-connections-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 419 / 355 | h1: "Settings" |
| `/clients/1/settings/fields` | [1440](shots/hvac-settings-fields-1440.png) [390](shots/hvac-settings-fields-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 92 / 75 | h1: "Settings" |
| `/clients/1/settings/ghl` | [1440](shots/hvac-settings-ghl-1440.png) [390](shots/hvac-settings-ghl-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 78 / 69 | h1: "Settings" |
| `/clients/1/settings/locations` | [1440](shots/hvac-settings-locations-1440.png) [390](shots/hvac-settings-locations-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 70 / 81 | h1: "Settings" |
| `/clients/1/settings/my-alerts` | [1440](shots/hvac-settings-my-alerts-1440.png) [390](shots/hvac-settings-my-alerts-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 87 / 70 | h1: "Settings" |
| `/clients/1/settings/my-availability` | [1440](shots/hvac-settings-my-availability-1440.png) [390](shots/hvac-settings-my-availability-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 364 / 376 | h1: "Settings" |
| `/clients/1/settings/my-calendar` | [1440](shots/hvac-settings-my-calendar-1440.png) [390](shots/hvac-settings-my-calendar-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 88 / 81 | h1: "Settings" |
| `/clients/1/settings/my-calls` | [1440](shots/hvac-settings-my-calls-1440.png) [390](shots/hvac-settings-my-calls-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 76 / 73 | h1: "Settings" |
| `/clients/1/settings/payments` | [1440](shots/hvac-settings-payments-1440.png) [390](shots/hvac-settings-payments-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 399 / 364 | h1: "Settings" |
| `/clients/1/settings/phone-numbers` | [1440](shots/hvac-settings-phone-numbers-1440.png) [390](shots/hvac-settings-phone-numbers-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 374 / 359 | h1: "Settings" |
| `/clients/1/settings/pipelines` | [1440](shots/hvac-settings-pipelines-1440.png) [390](shots/hvac-settings-pipelines-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 129 / 86 | h1: "Settings" |
| `/clients/1/settings/plan` | [1440](shots/hvac-settings-plan-1440.png) [390](shots/hvac-settings-plan-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 92 / 96 | h1: "Settings" |
| `/clients/1/settings/receptionist-knowledge` | [1440](shots/hvac-settings-receptionist-knowledge-1440.png) [390](shots/hvac-settings-receptionist-knowledge-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 114 / 82 | h1: "Settings" |
| `/clients/1/settings/registrations` | [1440](shots/hvac-settings-registrations-1440.png) [390](shots/hvac-settings-registrations-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 80 / 72 | h1: "Settings" |
| `/clients/1/settings/saved-replies` | [1440](shots/hvac-settings-saved-replies-1440.png) [390](shots/hvac-settings-saved-replies-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 389 / 71 | h1: "Settings" |
| `/clients/1/settings/scoring` | [1440](shots/hvac-settings-scoring-1440.png) [390](shots/hvac-settings-scoring-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 89 / 72 | h1: "Settings" |
| `/clients/1/settings/sync` | [1440](shots/hvac-settings-sync-1440.png) [390](shots/hvac-settings-sync-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 90 / 76 | h1: "Settings" |
| `/clients/1/settings/tags` | [1440](shots/hvac-settings-tags-1440.png) [390](shots/hvac-settings-tags-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 104 / 65 | h1: "Settings" |
| `/clients/1/settings/vault-log` | [1440](shots/hvac-settings-vault-log-1440.png) [390](shots/hvac-settings-vault-log-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 72 / 74 | h1: "Settings" |

### plumbing

| Route | Shots | Status | Console | axe | Load ms | Notes |
|---|---|---|---|---|---|---|
| `/clients/2` | [1440](shots/plumbing-home-1440.png) [390](shots/plumbing-home-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 434 / 404 | h1: "Good evening" |
| `/clients/2/contacts` | [1440](shots/plumbing-contacts-1440.png) [390](shots/plumbing-contacts-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 394 / 376 | h1: "Contacts" |
| `/clients/2/conversations` | [1440](shots/plumbing-conversations-1440.png) [390](shots/plumbing-conversations-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 436 / 373 | h1: "Conversations" |
| `/clients/2/calendar` | [1440](shots/plumbing-calendar-1440.png) [390](shots/plumbing-calendar-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 385 / 377 | h1: "Calendar" |
| `/clients/2/pipelines` | [1440](shots/plumbing-pipelines-1440.png) [390](shots/plumbing-pipelines-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 382 / 363 | h1: "Deals" |
| `/clients/2/workflows` | [1440](shots/plumbing-workflows-1440.png) [390](shots/plumbing-workflows-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 396 / 208 | h1: "Workflows" |
| `/clients/2/invoices` | [1440](shots/plumbing-invoices-1440.png) [390](shots/plumbing-invoices-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 383 / 401 | h1: "Payments" |
| `/clients/2/documents` | [1440](shots/plumbing-documents-1440.png) [390](shots/plumbing-documents-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 103 / 77 | h1: "Documents" |
| `/clients/2/results` | [1440](shots/plumbing-results-1440.png) [390](shots/plumbing-results-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 155 / 355 | h1: "Results" |
| `/clients/2/reviews` | [1440](shots/plumbing-reviews-1440.png) [390](shots/plumbing-reviews-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 113 / 92 | h1: "Reviews" |
| `/clients/2/win-back` | [1440](shots/plumbing-win-back-1440.png) [390](shots/plumbing-win-back-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 153 / 124 | h1: "Win-back" |
| `/clients/2/approvals` | [1440](shots/plumbing-approvals-1440.png) [390](shots/plumbing-approvals-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 129 / 79 | h1: "Approvals" |
| `/clients/2/settings` | [1440](shots/plumbing-settings-1440.png) [390](shots/plumbing-settings-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 118 / 96 | h1: "Settings" |
| `/clients/2/workflows/48` | [1440](shots/plumbing-workflow-failing-builder-1440.png) [390](shots/plumbing-workflow-failing-builder-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 385 / 368 | h1: "Speed to lead" |
| `/clients/2/workflows/48/runs` | [1440](shots/plumbing-workflow-failing-runs-1440.png) [390](shots/plumbing-workflow-failing-runs-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 186 / 119 | h1: "Speed to lead" |

### roofing

| Route | Shots | Status | Console | axe | Load ms | Notes |
|---|---|---|---|---|---|---|
| `/clients/3` | [1440](shots/roofing-home-1440.png) [390](shots/roofing-home-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 446 / 384 | h1: "Good evening" |
| `/clients/3/contacts` | [1440](shots/roofing-contacts-1440.png) [390](shots/roofing-contacts-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 417 / 409 | h1: "Contacts" |
| `/clients/3/conversations` | [1440](shots/roofing-conversations-1440.png) [390](shots/roofing-conversations-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 396 / 436 | h1: "Conversations" |
| `/clients/3/calendar` | [1440](shots/roofing-calendar-1440.png) [390](shots/roofing-calendar-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 435 / 385 | h1: "Calendar" |
| `/clients/3/pipelines` | [1440](shots/roofing-pipelines-1440.png) [390](shots/roofing-pipelines-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 160 / 134 | h1: "Deals" |
| `/clients/3/workflows` | [1440](shots/roofing-workflows-1440.png) [390](shots/roofing-workflows-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 145 / 404 | h1: "Workflows" |
| `/clients/3/invoices` | [1440](shots/roofing-invoices-1440.png) [390](shots/roofing-invoices-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 157 / 78 | h1: "Payments" |
| `/clients/3/documents` | [1440](shots/roofing-documents-1440.png) [390](shots/roofing-documents-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 97 / 69 | h1: "Documents" |
| `/clients/3/results` | [1440](shots/roofing-results-1440.png) [390](shots/roofing-results-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 353 / 88 | h1: "Results" |
| `/clients/3/reviews` | [1440](shots/roofing-reviews-1440.png) [390](shots/roofing-reviews-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 94 / 81 | h1: "Reviews" |
| `/clients/3/win-back` | [1440](shots/roofing-win-back-1440.png) [390](shots/roofing-win-back-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 84 / 81 | h1: "Win-back" |
| `/clients/3/approvals` | [1440](shots/roofing-approvals-1440.png) [390](shots/roofing-approvals-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 99 / 82 | h1: "Approvals" |
| `/clients/3/settings` | [1440](shots/roofing-settings-1440.png) [390](shots/roofing-settings-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 87 / 78 | h1: "Settings" |

### law

| Route | Shots | Status | Console | axe | Load ms | Notes |
|---|---|---|---|---|---|---|
| `/clients/4` | [1440](shots/law-home-1440.png) [390](shots/law-home-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 379 / 91 | h1: "Good evening" |
| `/clients/4/contacts` | [1440](shots/law-contacts-1440.png) [390](shots/law-contacts-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 428 / 356 | h1: "Contacts" |
| `/clients/4/conversations` | [1440](shots/law-conversations-1440.png) [390](shots/law-conversations-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 389 / 353 | h1: "Conversations" |
| `/clients/4/calendar` | [1440](shots/law-calendar-1440.png) [390](shots/law-calendar-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 369 / 348 | h1: "Calendar" |
| `/clients/4/pipelines` | [1440](shots/law-pipelines-1440.png) [390](shots/law-pipelines-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 367 / 373 | h1: "Deals" |
| `/clients/4/workflows` | [1440](shots/law-workflows-1440.png) [390](shots/law-workflows-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 128 / 382 | h1: "Workflows" |
| `/clients/4/invoices` | [1440](shots/law-invoices-1440.png) [390](shots/law-invoices-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 91 / 109 | h1: "Payments" |
| `/clients/4/documents` | [1440](shots/law-documents-1440.png) [390](shots/law-documents-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 94 / 89 | h1: "Documents" |
| `/clients/4/results` | [1440](shots/law-results-1440.png) [390](shots/law-results-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 101 / 81 | h1: "Results" |
| `/clients/4/reviews` | [1440](shots/law-reviews-1440.png) [390](shots/law-reviews-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 82 / 77 | h1: "Reviews" |
| `/clients/4/win-back` | [1440](shots/law-win-back-1440.png) [390](shots/law-win-back-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 93 / 67 | h1: "Win-back" |
| `/clients/4/approvals` | [1440](shots/law-approvals-1440.png) [390](shots/law-approvals-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 77 / 69 | h1: "Approvals" |
| `/clients/4/settings` | [1440](shots/law-settings-1440.png) [390](shots/law-settings-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 79 / 72 | h1: "Settings" |

### trifecta

| Route | Shots | Status | Console | axe | Load ms | Notes |
|---|---|---|---|---|---|---|
| `/clients/5` | [1440](shots/trifecta-home-1440.png) [390](shots/trifecta-home-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 400 / 89 | h1: "Good evening" |
| `/clients/5/contacts` | [1440](shots/trifecta-contacts-1440.png) [390](shots/trifecta-contacts-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 362 / 373 | h1: "Contacts" |
| `/clients/5/conversations` | [1440](shots/trifecta-conversations-1440.png) [390](shots/trifecta-conversations-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 356 / 352 | h1: "Conversations" |
| `/clients/5/calendar` | [1440](shots/trifecta-calendar-1440.png) [390](shots/trifecta-calendar-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 369 / 363 | h1: "Calendar" |
| `/clients/5/pipelines` | [1440](shots/trifecta-pipelines-1440.png) [390](shots/trifecta-pipelines-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 98 / 360 | h1: "Deals" |
| `/clients/5/workflows` | [1440](shots/trifecta-workflows-1440.png) [390](shots/trifecta-workflows-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 126 / 119 | h1: "Workflows" |
| `/clients/5/invoices` | [1440](shots/trifecta-invoices-1440.png) [390](shots/trifecta-invoices-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 80 / 76 | h1: "Payments" |
| `/clients/5/documents` | [1440](shots/trifecta-documents-1440.png) [390](shots/trifecta-documents-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 95 / 70 | h1: "Documents" |
| `/clients/5/results` | [1440](shots/trifecta-results-1440.png) [390](shots/trifecta-results-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 82 / 75 | h1: "Results" |
| `/clients/5/reviews` | [1440](shots/trifecta-reviews-1440.png) [390](shots/trifecta-reviews-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 76 / 76 | h1: "Reviews" |
| `/clients/5/win-back` | [1440](shots/trifecta-win-back-1440.png) [390](shots/trifecta-win-back-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 92 / 75 | h1: "Win-back" |
| `/clients/5/approvals` | [1440](shots/trifecta-approvals-1440.png) [390](shots/trifecta-approvals-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 75 / 75 | h1: "Approvals" |
| `/clients/5/settings` | [1440](shots/trifecta-settings-1440.png) [390](shots/trifecta-settings-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 152 / 83 | h1: "Settings" |
| `/clients/5/settings/sending` | [1440](shots/trifecta-settings-sending-1440.png) [390](shots/trifecta-settings-sending-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 375 / 359 | h1: "Settings" |
| `/clients/5/settings/data-sources` | [1440](shots/trifecta-settings-data-sources-1440.png) [390](shots/trifecta-settings-data-sources-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 88 / 94 | h1: "Settings" |
| `/clients/5/business-audits` | [1440](shots/trifecta-audits-1440.png) [390](shots/trifecta-audits-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 754 / 147 | h1: "Audits" |
| `/clients/5/business-audits/new` | [1440](shots/trifecta-audits-new-1440.png) [390](shots/trifecta-audits-new-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 169 / 151 | h1: "New audit" |
| `/clients/5/business-audits/1` | [1440](shots/trifecta-audit-done-1440.png) [390](shots/trifecta-audit-done-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 334 / 139 | h1: "Lumen Aesthetics (Demo)" |
| `/clients/5/business-audits/1/report` | [1440](shots/trifecta-audit-report-print-1440.png) [390](shots/trifecta-audit-report-print-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 114 / 100 | h1: "Business check: Lumen Aesthetics (Demo)" |
| `/clients/5/business-audits/2` | [1440](shots/trifecta-audit-second-1440.png) [390](shots/trifecta-audit-second-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 127 / 162 | h1: "Quillwhistle Air & Heat (Demo)" |
| `/clients/5/prospecting` | [1440](shots/trifecta-prospecting-1440.png) [390](shots/trifecta-prospecting-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 132 / 93 | h1: "Prospecting" |
| `/clients/5/prospecting/new` | [1440](shots/trifecta-prospecting-new-1440.png) [390](shots/trifecta-prospecting-new-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 125 / 111 | h1: "New run" |
| `/clients/5/prospecting/replies` | [1440](shots/trifecta-prospecting-replies-1440.png) [390](shots/trifecta-prospecting-replies-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 392 / 355 | h1: "Replies" |
| `/clients/5/prospecting/results` | [1440](shots/trifecta-prospecting-results-1440.png) [390](shots/trifecta-prospecting-results-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 111 / 92 | h1: "Results" |
| `/clients/5/prospecting/review` | [1440](shots/trifecta-prospecting-review-1440.png) [390](shots/trifecta-prospecting-review-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 88 / 84 | h1: "To review" |
| `/clients/5/prospecting/sending` | [1440](shots/trifecta-prospecting-sending-1440.png) [390](shots/trifecta-prospecting-sending-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 368 / 351 | h1: "Sending today" |
| `/clients/5/prospecting/runs/1` | [1440](shots/trifecta-prospecting-run-1440.png) [390](shots/trifecta-prospecting-run-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 96 / 82 | h1: "Tampa Bay HVAC and plumbing" |
| `/clients/5/prospecting/runs/1/leads` | [1440](shots/trifecta-prospecting-run-leads-1440.png) [390](shots/trifecta-prospecting-run-leads-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 119 / 88 | h1: "Leads" |
| `/clients/5/prospecting/review/1` | [1440](shots/trifecta-prospecting-review-check-1440.png) [390](shots/trifecta-prospecting-review-check-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 152 / 106 | h1: "First email to Kestrel Air & Heat (Demo)" |
| `/clients/5/prospecting/review/note/1` | [1440](shots/trifecta-prospecting-note-1440.png) [390](shots/trifecta-prospecting-note-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 140 / 104 | h1: "LinkedIn note to Kestrel Air & Heat (Demo)" |
| `/clients/5/opportunities/140` | [1440](shots/trifecta-deal-with-proposal-1440.png) [390](shots/trifecta-deal-with-proposal-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 387 / 380 | h1: "Lumen Aesthetics (Demo): Growth plan" |
| `/clients/5/opportunities/140/proposal` | [1440](shots/trifecta-proposal-editor-1440.png) [390](shots/trifecta-proposal-editor-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 199 / 155 | h1: "Proposal: Lumen Aesthetics (Demo): Growth plan" |

### funding

| Route | Shots | Status | Console | axe | Load ms | Notes |
|---|---|---|---|---|---|---|
| `/clients/6` | [1440](shots/funding-home-1440.png) [390](shots/funding-home-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 116 / 110 | h1: "Good evening" |
| `/clients/6/contacts` | [1440](shots/funding-contacts-1440.png) [390](shots/funding-contacts-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 390 / 354 | h1: "Contacts" |
| `/clients/6/conversations` | [1440](shots/funding-conversations-1440.png) [390](shots/funding-conversations-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 377 / 364 | h1: "Conversations" |
| `/clients/6/calendar` | [1440](shots/funding-calendar-1440.png) [390](shots/funding-calendar-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 370 / 364 | h1: "Calendar" |
| `/clients/6/pipelines` | [1440](shots/funding-pipelines-1440.png) [390](shots/funding-pipelines-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 363 / 353 | h1: "Deals" |
| `/clients/6/workflows` | [1440](shots/funding-workflows-1440.png) [390](shots/funding-workflows-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 148 / 116 | h1: "Workflows" |
| `/clients/6/invoices` | [1440](shots/funding-invoices-1440.png) [390](shots/funding-invoices-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 95 / 76 | h1: "Payments" |
| `/clients/6/documents` | [1440](shots/funding-documents-1440.png) [390](shots/funding-documents-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 93 / 70 | h1: "Documents" |
| `/clients/6/results` | [1440](shots/funding-results-1440.png) [390](shots/funding-results-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 353 / 85 | h1: "Results" |
| `/clients/6/reviews` | [1440](shots/funding-reviews-1440.png) [390](shots/funding-reviews-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 121 / 105 | h1: "Reviews" |
| `/clients/6/win-back` | [1440](shots/funding-win-back-1440.png) [390](shots/funding-win-back-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 95 / 84 | h1: "Win-back" |
| `/clients/6/approvals` | [1440](shots/funding-approvals-1440.png) [390](shots/funding-approvals-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 98 / 128 | h1: "Approvals" |
| `/clients/6/settings` | [1440](shots/funding-settings-1440.png) [390](shots/funding-settings-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 94 / 75 | h1: "Settings" |
| `/clients/6/funding` | [1440](shots/funding-funding-hq-1440.png) [390](shots/funding-funding-hq-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 406 / 378 | h1: "Funding HQ" |
| `/clients/6/funding/apply` | [1440](shots/funding-funding-apply-1440.png) [390](shots/funding-funding-apply-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 172 / 124 | h1: "New application" |
| `/clients/6/funding/lenders` | [1440](shots/funding-lenders-1440.png) [390](shots/funding-lenders-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 111 / 116 | h1: "Lenders" |
| `/clients/6/funding/partners` | [1440](shots/funding-partners-1440.png) [390](shots/funding-partners-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 129 / 84 | h1: "Partners" |
| `/clients/6/funding/partners/commissions` | [1440](shots/funding-partners-commissions-1440.png) [390](shots/funding-partners-commissions-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 82 / 85 | h1: "Commissions" |
| `/clients/6/funding/profile` | [1440](shots/funding-profile-1440.png) [390](shots/funding-profile-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 411 / 352 | h1: "Broker profile" |
| `/clients/6/funding/programs` | [1440](shots/funding-programs-1440.png) [390](shots/funding-programs-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 371 / 84 | h1: "Programs" |
| `/clients/6/documents/bulk/new` | [1440](shots/funding-documents-bulk-new-1440.png) [390](shots/funding-documents-bulk-new-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 94 / 93 | h1: "Send to many" |
| `/clients/6/documents/templates` | [1440](shots/funding-documents-templates-1440.png) [390](shots/funding-documents-templates-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 86 / 72 | h1: "Templates" |
| `/clients/6/funding/lenders/1` | [1440](shots/funding-lender-1440.png) [390](shots/funding-lender-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 428 / 369 | h1: "Kapitus" |
| `/clients/6/documents/1` | [1440](shots/funding-document-request-1440.png) [390](shots/funding-document-request-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 131 / 98 | h1: "Business funding application" |
| `/clients/6/contacts/145` | [1440](shots/funding-contact-1440.png) [390](shots/funding-contact-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 398 / 409 | h1: "Jerome Rinaldi" |
| `/clients/6/opportunities/142` | [1440](shots/funding-deal-open-1440.png) [390](shots/funding-deal-open-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 385 / 371 | h1: "Working capital: Verhoeven" |
| `/clients/6/opportunities/149` | [1440](shots/funding-deal-won-1440.png) [390](shots/funding-deal-won-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 370 / 368 | h1: "Expansion term loan: Tran" |
| `/clients/6/opportunities/160` | [1440](shots/funding-deal-lost-1440.png) [390](shots/funding-deal-lost-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 377 / 381 | h1: "Startup funding: Rinaldi" |
| `/clients/6/opportunities/171` | [1440](shots/funding-deal-online-application-1440.png) [390](shots/funding-deal-online-application-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 417 / 371 | h1: "Raman Floral Studio LLC (Demo)" |
| `/clients/6/opportunities/168` | [1440](shots/funding-deal-credit-1440.png) [390](shots/funding-deal-credit-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 391 / 373 | h1: "Business credit file: Ulrich" |
| `/clients/6/settings/authorizations` | [1440](shots/funding-settings-authorizations-1440.png) [390](shots/funding-settings-authorizations-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 73 / 67 | h1: "Settings" |
| `/clients/6/settings/registrations` | [1440](shots/funding-settings-registrations-1440.png) [390](shots/funding-settings-registrations-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 461 / 359 | h1: "Settings" |
| `/clients/6/settings/vault-log` | [1440](shots/funding-settings-vault-log-1440.png) [390](shots/funding-settings-vault-log-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 1 (1) | 460 / 357 | axe 390: scrollable-region-focusable (1). h1: "Settings" |
| `/clients/6/settings/plan` | [1440](shots/funding-settings-plan-1440.png) [390](shots/funding-settings-plan-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 89 / 101 | h1: "Settings" |
| `/clients/6/settings/fields` | [1440](shots/funding-settings-fields-1440.png) [390](shots/funding-settings-fields-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 213 / 89 | h1: "Settings" |
| `/clients/6/settings/pipelines` | [1440](shots/funding-settings-pipelines-1440.png) [390](shots/funding-settings-pipelines-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 151 / 114 | h1: "Settings" |
| `/clients/6/settings/connections` | [1440](shots/funding-settings-connections-1440.png) [390](shots/funding-settings-connections-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 367 / 389 | h1: "Settings" |
| `/clients/6/settings/billing` | [1440](shots/funding-settings-billing-1440.png) [390](shots/funding-settings-billing-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 90 / 91 | h1: "Settings" |

### public

| Route | Shots | Status | Console | axe | Load ms | Notes |
|---|---|---|---|---|---|---|
| `/apply/trifecta-funding-demo` | [1440](shots/public-apply-1440.png) [390](shots/public-apply-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 118 / 48 | h1: "Apply for business funding". as guest |
| `/b/northside-heating-air-demo/diagnostic-visit` | [1440](shots/public-booking-hvac-diagnostic-visit-1440.png) [390](shots/public-booking-hvac-diagnostic-visit-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 69 / 61 | h1: "Diagnostic visit". as guest |
| `/b/northside-heating-air-demo/install-estimate` | [1440](shots/public-booking-hvac-install-estimate-1440.png) [390](shots/public-booking-hvac-install-estimate-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 49 / 49 | h1: "Install estimate". as guest |
| `/b/northside-heating-air-demo/maintenance` | [1440](shots/public-booking-hvac-maintenance-1440.png) [390](shots/public-booking-hvac-maintenance-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 58 / 47 | h1: "Maintenance". as guest |
| `/b/trifecta-funding-demo/book-a-visit` | [1440](shots/public-booking-funding-book-a-visit-1440.png) [390](shots/public-booking-funding-book-a-visit-390.png) | 404 / 404 | 1 / 1 | 0 (0) / 0 (0) | 48 / 43 | 1440: 404 by design, reclassified after the run: a service menu calendar has no booking page of its own (private.booking_page_open takes personal and round robin calendars only), and no page of the app links to this address; Trifecta Funding (Demo) has no other calendar, so it has no public booking page. failed requests 1440: 404 GET /b/trifecta-funding-demo/book-a-visit. 390: 404 by design, reclassified after the run: a service menu calendar has no booking page of its own (private.booking_page_open takes personal and round robin calendars only), and no page of the app links to this address; Trifecta Funding (Demo) has no other calendar, so it has no public booking page. failed requests 390: 404 GET /b/trifecta-funding-demo/book-a-visit. h1: "This booking page is not available". as guest |
| `/b/northside-heating-air-demo/g/book` | [1440](shots/public-booking-group-1440.png) [390](shots/public-booking-group-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 40 / 33 | h1: "Book with Northside". as guest |
| `/b/northside-heating-air-demo/texts` | [1440](shots/public-booking-texts-1440.png) [390](shots/public-booking-texts-390.png) | 404 / 404 | 1 / 1 | 0 (0) / 0 (0) | 52 / 36 | 1440: 404 expected: no receptionist is set up in the demo. failed requests 1440: 404 GET /b/northside-heating-air-demo/texts. 390: 404 expected: no receptionist is set up in the demo. failed requests 390: 404 GET /b/northside-heating-air-demo/texts. h1: "This page is not available". as guest |
| `/b/cancel/<token>` | [1440](shots/public-booking-cancel-1440.png) [390](shots/public-booking-cancel-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 39 / 33 | h1: "Cancel your booking". as guest |
| `/b/reschedule/<token>` | [1440](shots/public-booking-reschedule-1440.png) [390](shots/public-booking-reschedule-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 53 / 61 | h1: "Install estimate". as guest |
| `/b/confirm/<token>` | [1440](shots/public-booking-confirm-1440.png) [390](shots/public-booking-confirm-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 35 / 37 | h1: "Confirm your booking". as guest |
| `/b/t/<token>` | [1440](shots/public-booking-once-link-1440.png) [390](shots/public-booking-once-link-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 63 / 61 | h1: "Diagnostic visit". as guest |
| `/b/pay/<token>` | [1440](shots/public-booking-pay-dead-link-1440.png) [390](shots/public-booking-pay-dead-link-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 31 / 25 | 1440: dead link on purpose: the demo has no paid booking. 390: dead link on purpose: the demo has no paid booking. h1: "This link has expired". as guest |
| `/c/<token>` | [1440](shots/public-connect-invite-dead-link-1440.png) [390](shots/public-connect-invite-dead-link-390.png) | 404 / 404 | 1 / 1 | 0 (0) / 0 (0) | 55 / 42 | 1440: dead link: a demo client's connect invite never resolves (by design). failed requests 1440: 404 GET /c/<token>. 390: dead link: a demo client's connect invite never resolves (by design). failed requests 390: 404 GET /c/<token>. h1: "This link is no longer active". as guest |
| `/c/done?result=connected&provider=google` | [1440](shots/public-connect-done-connected-1440.png) [390](shots/public-connect-done-connected-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 37 / 25 | h1: "Google is connected". as guest |
| `/c/done?result=failed&provider=google` | [1440](shots/public-connect-done-failed-1440.png) [390](shots/public-connect-done-failed-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 25 / 25 | h1: "Google could not be connected". as guest |
| `/c/done?result=scopes&provider=google` | [1440](shots/public-connect-done-scopes-1440.png) [390](shots/public-connect-done-scopes-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 29 / 26 | h1: "Google was not allowed to do anything". as guest |
| `/c/done` | [1440](shots/public-connect-done-bare-1440.png) [390](shots/public-connect-done-bare-390.png) | 404 / 404 | 1 / 1 | 0 (0) / 0 (0) | 37 / 42 | 1440: the dead link's page by design (invites.ts 40-42). failed requests 1440: 404 GET /c/done. 390: the dead link's page by design (invites.ts 40-42). failed requests 390: 404 GET /c/done. h1: "This link is no longer active". as guest |
| `/d/<token> (link 1: Expansion term loan: Tran, staff)` | [1440](shots/public-portal-link-1-staff-1440.png) [390](shots/public-portal-link-1-staff-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 77 / 76 | h1: "Your funding file". as guest |
| `/d/<token> (link 2: Seasonal inventory: Ulrich, staff)` | [1440](shots/public-portal-link-2-staff-1440.png) [390](shots/public-portal-link-2-staff-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 68 / 66 | h1: "Your funding file". as guest |
| `/d/<token> (link 3: Raman Floral Studio LLC (Demo), online_application)` | [1440](shots/public-portal-link-3-online_application-1440.png) [390](shots/public-portal-link-3-online_application-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 80 / 68 | h1: "Apply for business funding". as guest |
| `/d/<token> (link 4: Bell & Daughters Bakery LLC (Demo), online_application)` | [1440](shots/public-portal-link-4-online_application-1440.png) [390](shots/public-portal-link-4-online_application-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 70 / 59 | h1: "Bell & Daughters Bakery LLC (Demo) · your funding file". as guest |
| `/i/<token>` | [1440](shots/public-invoice-dead-link-1440.png) [390](shots/public-invoice-dead-link-390.png) | 404 / 404 | 1 / 1 | 0 (0) / 0 (0) | 46 / 44 | 1440: dead link on purpose: the demo has no invoice. failed requests 1440: 404 GET /i/<token>. 390: dead link on purpose: the demo has no invoice. failed requests 390: 404 GET /i/<token>. h1: "Link not active". as guest |
| `/e/<token>` | [1440](shots/public-estimate-dead-link-1440.png) [390](shots/public-estimate-dead-link-390.png) | 404 / 404 | 1 / 1 | 0 (0) / 0 (0) | 45 / 45 | 1440: dead link on purpose: the demo has no estimate. failed requests 1440: 404 GET /e/<token>. 390: dead link on purpose: the demo has no estimate. failed requests 390: 404 GET /e/<token>. h1: "Link not active". as guest |
| `/p/<token>` | [1440](shots/public-proposal-dead-link-1440.png) [390](shots/public-proposal-dead-link-390.png) | 404 / 404 | 1 / 1 | 0 (0) / 0 (0) | 40 / 47 | 1440: dead link on purpose: the demo proposal's link token is not known (only its hash is kept). failed requests 1440: 404 GET /p/<token>. 390: dead link on purpose: the demo proposal's link token is not known (only its hash is kept). failed requests 390: 404 GET /p/<token>. h1: "Link not active". as guest |
| `/s/<token>` | [1440](shots/public-signing-dead-link-1440.png) [390](shots/public-signing-dead-link-390.png) | 404 / 404 | 1 / 1 | 0 (0) / 0 (0) | 86 / 44 | 1440: dead link on purpose: the demo's one signing request is signed and its signer token is not known. failed requests 1440: 404 GET /s/<token>. 390: dead link on purpose: the demo's one signing request is signed and its signer token is not known. failed requests 390: 404 GET /s/<token>. h1: "This link is no longer active". as guest |
| `/partners/qa-none` | [1440](shots/public-partners-dead-code-1440.png) [390](shots/public-partners-dead-code-390.png) | 404 / 404 | 1 / 1 | 0 (0) / 0 (0) | 43 / 37 | 1440: dead link on purpose: the demo has no partner program; almost no text on the page. failed requests 1440: 404 GET /partners/qa-none. 390: dead link on purpose: the demo has no partner program; almost no text on the page. failed requests 390: 404 GET /partners/qa-none. h1: "404". as guest |

### staff

| Route | Shots | Status | Console | axe | Load ms | Notes |
|---|---|---|---|---|---|---|
| `/` | [1440](shots/staff-landing-1440.png) [390](shots/staff-landing-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 426 / 363 | 1440: redirected to /hq. 390: redirected to /hq. h1: "Agency HQ". as staff |
| `/hq` | [1440](shots/staff-hq-1440.png) [390](shots/staff-hq-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 363 / 335 | h1: "Agency HQ". as staff |
| `/clients` | [1440](shots/staff-clients-1440.png) [390](shots/staff-clients-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 59 / 60 | h1: "Clients". as staff |
| `/tasks` | [1440](shots/staff-tasks-1440.png) [390](shots/staff-tasks-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 62 / 50 | h1: "My tasks". as staff |
| `/alerts` | [1440](shots/staff-alerts-1440.png) [390](shots/staff-alerts-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 52 / 68 | h1: "Alerts". as staff |
| `/clients/1` | [1440](shots/staff-hvac-home-1440.png) [390](shots/staff-hvac-home-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 372 / 95 | h1: "Good evening". as staff |
| `/clients/1/settings` | [1440](shots/staff-hvac-settings-1440.png) [390](shots/staff-hvac-settings-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 90 / 67 | h1: "Settings". as staff |
| `/clients/1/contacts` | [1440](shots/staff-hvac-contacts-1440.png) [390](shots/staff-hvac-contacts-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 373 / 378 | h1: "Contacts". as staff |
| `/clients/6/funding` | [1440](shots/staff-funding-hq-1440.png) [390](shots/staff-funding-hq-390.png) | 200 / 200 | 0 / 0 | 0 (0) / 0 (0) | 375 / 373 | h1: "Funding HQ". as staff |
| `/agency/team` | [1440](shots/staff-team-1440.png) [390](shots/staff-team-390.png) | 404 / 404 | 1 / 1 | 0 (0) / 0 (0) | 94 / 78 | 1440: 404 expected: owners and admins only; the staff menu has no Team link. failed requests 1440: 404 GET /agency/team. 390: 404 expected: owners and admins only; the staff menu has no Team link. failed requests 390: 404 GET /agency/team. h1: "404". as staff |
| `/agency/offer` | [1440](shots/staff-offer-1440.png) [390](shots/staff-offer-390.png) | 404 / 404 | 1 / 1 | 0 (0) / 0 (0) | 85 / 69 | 1440: 404 expected: owners and admins only; the staff menu has no Plans and prices link. failed requests 1440: 404 GET /agency/offer. 390: 404 expected: owners and admins only; the staff menu has no Plans and prices link. failed requests 390: 404 GET /agency/offer. h1: "404". as staff |
| `/clients/6/settings/plan` | [1440](shots/staff-funding-settings-plan-1440.png) [390](shots/staff-funding-settings-plan-390.png) | 404 / 404 | 1 / 1 | 0 (0) / 0 (0) | 79 / 77 | 1440: 404 expected: owners and admins only (canManageBilling). failed requests 1440: 404 GET /clients/6/settings/plan. 390: 404 expected: owners and admins only (canManageBilling). failed requests 390: 404 GET /clients/6/settings/plan. h1: "404". as staff |
| `/clients/3` | [1440](shots/staff-roofing-not-assigned-1440.png) [390](shots/staff-roofing-not-assigned-390.png) | 404 / 404 | 1 / 1 | 0 (0) / 0 (0) | 99 / 72 | 1440: 404 expected: a client the staff member is not assigned to. failed requests 1440: 404 GET /clients/3. 390: 404 expected: a client the staff member is not assigned to. failed requests 390: 404 GET /clients/3. h1: "404". as staff |
