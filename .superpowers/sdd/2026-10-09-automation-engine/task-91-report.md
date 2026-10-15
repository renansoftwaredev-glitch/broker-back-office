# Task 91 report: monthly results, the page and the email (EN224, lane 1)

**Status: DONE_WITH_CONCERNS**

Branch `feat/automation-engine`, main checkout. Not pushed. Each commit was staged by path. Nothing under `.superpowers/`, `.claude/`, `docs/design/slogan-options.png`, `docs/screenshots/`, `scripts/walkthrough/` or `design/built/` was staged.

## Commits

| Hash | Subject |
|---|---|
| 3ef2440a | feat(db): monthly results numbers, the monthly email queue (sweep, claim, gate, done) and its per-user setting |
| 36ff6c16 | feat(db): search_contacts lists the leads of a period, of one source by its key or with none (Task 91) |
| 80c4dcaf | feat(engine): monthly results page and email: leads and revenue by source, money recovered, done for you, time given back as an [A] estimate, per-user unsubscribe (Task 91) |
| c620a1f4 | fix(results): the numbers band keeps one row for five cells; the estimate chip is in the text face inside a title (Task 91 design pass) |
| b6e9f98d | fix(engine): words for the monthly results email's skip codes (Task 91) |
| 4b60c4ee | test(e2e): the results spec typechecks (Task 91) |
| 04d219d2 | test(e2e): Funding HQ comes right after Home and Results in a funding client's menu (Task 91) |
| 2010b21b | test(e2e): the results spec waits for the page's first build (Task 91) |

The controller's `chore(sdd)` commits sit between these. My two migrations are the newest in the folder.

## What was built, file by file

### Database

**`supabase/migrations/20261015125258_monthly_results.sql`** (made with `npx supabase migration new`). It adds new functions only: no overloads, grants restated. It does not touch `send_gate`, `call_record` or `health_check`.

- **`public.results_month(p_client_id, p_month date)`** returns jsonb. It is a definer.
  - A member goes through `require_client_access`, so another agency, aal1, or a client in Deleted gets 42501.
  - `money` = the client is in `money_client_ids()`: owners, admins, or staff with the money grant.
  - The service role (`auth.role()`) reads every line.
  - `p_month` must be the first day of a month; anything else is 22023.
  - The period is the client's local calendar month, `[p_month 00:00 local, next month 00:00 local)`.
  - The money lines are `revenue`, `recovered` and a funding client's `fees_cents`. They are null for a member without money.
  - `revenue` and `recovered` are also null for funding and credit-repair clients, even for owners (EN159). Funding gets its own block instead.
  - It adds the index `messages_results_idx (client_id, created_at) where enrollment_id is not null and direction = 'out'`.
- **Private tables**, none reachable by any API role:
  - `private.results_email_optouts (client_id, user_id)`: an owner who turned the email off for one client.
  - `private.results_months (client_id, month)`: a client's month already swept.
  - `private.results_emails (client_id, user_id, month)`: the primary key is the dedupe key. It also holds status queued, sent, skipped or failed; code; tries; lease; and sent_at.
- **`private.results_email_sweep(p_limit 50, p_now now())`**, with the cron `results-emails` at `'7 * * * *'`:
  - It uses EN190's CTE claim: `select … order by c.id limit n for no key update of c skip locked`. Then it inserts the month marker (`on conflict do nothing returning`). Then it inserts one queued row per **owner** of the client's agency who has not turned the email off.
  - A client is due from 09:00 on the 2nd **of its own local month** until that month ends, so a missed hour catches up.
  - A client must be active, not in Deleted, not in a demo agency, and made before the start of its current local month.
- **`public.results_email_claim(p_limit)`** (service role). The CTE claim, a 5-minute lease, `tries + 1`.
- **`public.results_email_gate(client, user, sender client, email)`** (service role). It returns null, or the reason the email may not go:
  - `NOT_OWNER`
  - `UNSUBSCRIBED`
  - `CLIENT_CLOSED`
  - `COUNSEL_HOLD`: the sender client's `holds.all`, which is gate 2 of the send gate.
  - `EMAIL_BOUNCED`: `private.email_suppressions` of the sender client for that address, which is gate 4b.
- **`public.results_email_done(client, user, month, outcome, code)`** (service role).
  - The outcome is `sent`, `skipped` or `retry`. A retry waits 15 minutes; on the 3rd try it becomes failed.
  - Only a queued row changes. The code is checked against `^[A-Z][A-Z0-9_]{0,39}$`.
- **`public.results_email_status(client)`** (members, 42501 otherwise). It returns:
  - `sender`: the agency's alert client has an email provider and is not in Deleted;
  - `demo`;
  - `owner`;
  - `emailed`: on for this user and client;
  - `last_sent_at`.
- **`public.results_email_set(client, on)`** (any member, for themselves). It audits `results.email_on` / `results.email_off` only when the setting actually changes.

**`supabase/migrations/20261015130447_contacts_leads_filter.sql`** re-creates `search_contacts` from its newest body (20261014001528).

- New parameters: `p_leads_from`, `p_leads_to`, `p_source_key`, `p_no_source`.
- The leads rule is results_month's own. The source is matched by key: the first 16 hex characters of the SHA-256 of the trimmed source.
- The old 6-argument signature is dropped, so there is no overload. Grants are restated.

**Tests**
- `supabase/tests/monthly_results.test.sql` is new, with 65 checks.
- `supabase/tests/search_contacts.test.sql` gains 3 checks (24 → 27), and its catalog checks now name the new signature.

### App

- **`src/lib/results/minutes.ts`**: the minutes each automated action is counted at, each with its `[A]` reason. All of them are in this one file. It also holds `timeGivenBack` and `timeWords`.
- **`src/lib/results/month.ts`** (pure):
  - month helpers: `defaultMonth` (last full month on the client's calendar), `readMonth` / `shownMonth` (this month and the 24 before), `monthPeriod`, `monthChoices`;
  - `sourceKey`;
  - the zod `parseResults`;
  - `change`, `bySize`, `DONE_LINES`;
  - `resultsEmail`, the plain-text email.
- **`src/lib/results/load.ts`**: the page's three reads, through the member's session.
- **`src/lib/results/email.ts`**: `sendResultsEmail` for one claimed row: the gate, then results_month for both months, then the text, then the send. Its `idempotencyKey` is `results:<client>:<user>:<YYYY-MM>`.
- **`src/lib/automation/run.ts`**:
  - `readClient` also reads the agency's name and `alert_client_id`.
  - A new phase, `resultsEmails`, runs after `alerts` in the cron tick only (when `alertEmails` is set). It claims a batch of 10 (`RESULTS_EMAIL_BATCH`), stops at the tick's deadline, logs codes and ids only, and records each outcome.
- **`src/lib/actions/results.ts`**: `setResultsEmail` (zod, the member's session, `dbFailure`).
- **`src/app/(app)/clients/[clientId]/results/page.tsx`**, the Results page:
  - a header with a GET month picker;
  - a numbers band;
  - Where your leads came from;
  - Money recovered;
  - Done for you;
  - Time given back (with How we count);
  - the Monthly email card.
- **`src/components/results-panels.tsx`** holds those parts. **`src/components/results-email-toggle.tsx`** is the owner's switch: a POST form with a live status line.
- **Navigation:**
  - `src/lib/nav.ts`: "Results" is a menu item right after Home.
  - `src/app/(app)/clients/[clientId]/page.tsx`: Home's header has a "Last month's results" button.
- **Contacts list:**
  - `src/app/(app)/clients/[clientId]/contacts/page.tsx` takes `?leads=YYYY-MM&source=<key>` or `&nosource=1`. It shows a line ("Leads that came in during September 2026 from Google Ads. Show all contacts") and a back link to Results. Paging and the filter form keep the leads filter.
  - `src/lib/contacts/search.ts`, `src/lib/actions/contacts.ts` and `src/components/contact-list.tsx` pass the filter through. Search inside the filter keeps it.
- **`src/lib/automation/describe.ts`**: words for `NOT_OWNER`, `UNSUBSCRIBED` and `CLIENT_CLOSED`.

## Every number: definition and source

All numbers come from `public.results_month`, on the client's local calendar month. "August" means the month before, read by the same function.

| Number | Definition | Source |
|---|---|---|
| **Leads in** | Contacts made in the month that came in as leads: not an import (`imported_at is null`), not tagged `test_lead`. This is the dashboard's new-leads rule. | `contacts` |
| **By source** | `contacts.source`, trimmed; empty or null reads "No source". It is the contact's first touch: Tasks 45/47 fill it from the UTM when no source was sent. | `contacts.source` |
| **Revenue from paid invoices** (money) | The sum of `total_cents` of invoices with status paid, `paid_at` in the month, kind invoice or payment_link. A parent split into installments is left out; its installments count as each is paid. | `invoices` |
| **Revenue by source** | The source of the deal's contact (an installment takes its parent's deal), else the invoice's own contact. A source can earn revenue in a month it brought no lead. | `invoices` → `opportunities` → `contacts` |
| **Money recovered** (money), "paid after a reminder or follow-up" | `payment_summary(...).recovered_cents` for the month. **Reused**: Task 24's rule is a payment whose invoice had a non-test workflow run when it came in (`recovered_by_enrollment_id`). | `payments` via `payment_summary` |
| **Money recovered**, "deposits and installments collected" | The net of payments on installment invoices (`installment_of` not null), status succeeded or refunded in part or whole, `paid_at` in the month. | `payments` + `invoices` |
| **Money recovered**, total | The net of payments that are either. A payment that is both is counted once; the page says so. | same |
| **Missed calls answered by text** | Distinct non-test runs of a workflow whose triggers are only `call.missed` (Task 93's text-back) that sent a text (sent, delivered or demo) in the month. | `messages`, `enrollments`, `workflows` |
| **Review replies posted** | `audit_log` rows `review.replied` in the month: by a person or by a workflow. Task 31 audits each reply. The `reviews` rows are purged after 30 days, so they cannot be used. | `audit_log` |
| **Messages approved and sent** | `enrollment_events` of kind `approved` (Task 32), not test, in the month. | `enrollment_events` |
| **Appointments booked online** | Appointments with source `calendly` or `calcom` (Task 48), made in the month and not cancelled. | `appointments` |
| **Texts and emails sent by workflows** | Outbound customer messages (`purpose` marketing or transactional, with a contact) of non-test runs, with status sent, delivered or demo, in the month. "demo" is a demo client's recorded send. | `messages` + `enrollments` |
| **Applications in** (funding) | Deals made in the month in the `business_funding` or `personal_funding` pipelines. This is Funding HQ's "application". | `opportunities` |
| **Funded deals** (funding) | Won deals in those pipelines whose `custom.funded_on` is in the month. This is Funding HQ's rule. Count only. | `opportunities` |
| **Fees collected** (funding, money) | `funding_money_stats(...).fees_collected_cents`, by each fee's last payment date. **Reused.** | `deal_fees` |
| **Time given back [A]** | See the assumptions below. | `minutes.ts` × the counts above |

## The [A] assumptions

These all live in `src/lib/results/minutes.ts`. They are not measured, and no benchmark is claimed. The page labels the figure "[A] estimate" and shows the table; the email says it is an estimate.

| Action counted | Minutes each | Assumption |
|---|---|---|
| Texts and emails sent by workflows | 2 | Look up the customer, write one short text or email, and send it by hand. |
| Review replies posted by a workflow | 5 | Read a Google review, write a reply, and post it on Google by hand. |
| Appointments booked online | 3 | Agree a time by phone or text, then enter it in the calendar. |

Text-backs and approved messages are already inside the messages, so they are counted once. Replies a person wrote are not counted.

Other [A] values:
- the email at 9:00 local on the 2nd;
- a batch of 10 per tick;
- a 5-minute lease;
- 3 tries, 15 minutes apart;
- the sweep's batch cap of 50.

## Funding clients (status-only)

- **The page:** Leads in, Applications in, Funded deals, Fees collected (money holders only) and Time given back. It has no revenue by source and no money recovered.
- **The email:** the same counts, with no source names (free text from lead tools), no revenue or recovery lines, no lender names, no contact data, and no AI wording. The unit and integration tests assert all of these.

## The email

- **What it is:** plain text, through the existing transactional senders (Gmail or Resend), from the email account of the client the agency chose for its alerts (`agencies.alert_client_id`, Task 21).
- **Who gets it:** the agency's **owners**, one per owner per client per month. Admins and staff are not sent it.
- **When there is no sender:** nothing is sent (the row is skipped with NO_SENDER), and the page says "Connect an email account to get this by email." with a link to Connections.
- **A demo agency:** it is never swept, and its page says so.
- **Turning it off:** each user turns it off per client on the Results page, and the change is audited. The email says how.

## Tests: exact counts (final runs)

| Suite | Result |
|---|---|
| `npx supabase db reset` + `npm run seed:packs` (13 packs) + `npm run demo:seed` | OK |
| `npm run test:db` | **119 files, 5874 tests, PASS** |
| Unit (`npm test`) | **222 files, 5200 tests, all passed** |
| `npm run test:int` | **69 files, 619 tests, all passed** |
| `npm run typecheck` | clean |
| `npm run lint` | 0 errors, 1 warning (already there before: `design/mock-src/partners.mjs`) |
| `npm run build` | compiled; `/clients/[clientId]/results` is listed |
| `npm run gen:types` | no diff, run after the reset; the types were committed in 3ef2440a and 36ff6c16 |
| Gate e2e: results, navigation, design, invoices, funding-hq, funding-money, clients-contacts | **76 passed, 1 failed, 3 did not run** |
| funding-hq.spec rerun after the fix | **4/4 passed** |

About the gate e2e failure: funding-hq.spec:294 expected Funding HQ to be the 2nd menu link, and Results now is. I updated the spec to `nth(2)` in 04d219d2.

**Whole e2e suite.** I ran it because the menu, which every page carries, changed, and `users.ts` gained helpers.
- **Run 1: 331 passed, 17 failed, 28 did not run** (1.0 h).
  - One of the 17 was in my own spec: results.spec's first visit timed out at 5 s while the dev server built the page. It now waits 30 s for that one load (2010b21b).
  - The other 16 were in specs this task does not touch. Their errors were all timing: an MFA redirect, the vault save status, an invoice editor field, the partner portal heading, and an axe `document-title` violation during navigation.
- **Run 2, the same tree plus 2010b21b: 376/376 passed** (33.4 min).
- `npm run demo:reset`: done at the end.

The impeccable detector over `results-panels.tsx`, `results-email-toggle.tsx` and the page returned `[]`.

## Tests seen failing first

- `monthly_results.test.sql` failed before the migration was applied ("function results_month … does not exist", 0 of 65 ran). After the migration, 6 checks still failed on a fixture of my own: payments inserted directly do not run `payment_effects`. The fixture now calls it, as `payment_record` does, and all 65 pass.
- `search_contacts.test.sql` failed before its migration: 21 of 27 ran, then "function search_contacts(… 8 args) does not exist".
- `tests/unit/results/month.test.ts` failed before the modules existed (no module). The later `sourceKey` and `monthPeriod` cases were added with their code.
- `tests/integration/results-email.test.ts` was written after the code. I proved it red by removing the phase call from `run.ts`: 4/4 failed. Then I restored it.
- `describe.test.ts` "every code … has words" failed in the full unit run on the 3 new gate codes. Fixed in b6e9f98d.
- `tests/e2e/results.spec.ts` (5 tests) was written with the page. Its first runs failed on its own locators (`getByLabel("Month")` was not exact; the payments link was not exact), not on the product.

## Screenshots

- **Mockups, made first:** `LEDGER\design\mock-results{,-staff,-funding,-email}.html`, built by `design\mock-src\results-91.mjs` and rendered by `results-91-render.mjs`. The PNGs are in `design\mocks\91\` at 1440 and 390.
- **Built screens:** `LEDGER\design\built\91\`, each at 1440 and 390:
  - `results-owner`
  - `results-staff-no-money`
  - `results-funding-no-sender`
  - `contacts-leads-of-source`
  - `home-results-link`
  - `email` and `email-funding`: the real `resultsEmail` text for the seeded numbers, shown in a mail frame.
- They were taken from a temporary spec, which was deleted and never staged. No screen scrolls sideways at 390.
- One inspection round found two defects, both fixed in c620a1f4:
  - five numbers left an empty grey slot in the band;
  - the "[A] estimate" chip took the title's serif face.

## Deviations, with reasons

1. **The email is plain text.** The transactional senders send `text/plain` only. Adding HTML would touch the Gmail and Resend senders. The email mock shows the plain text.
2. **The sender is the agency's alert client's account** (Task 21's transactional path for the agency's own mail). That is my reading of "the agency's connected email". EN207's platform sender can replace it once it exists.
3. **Recipients are owners only** (the brief says "owners"). Owners always hold the money power, so the email can carry every money line.
4. **The send gate is applied as rules, not called.** `send_gate` is for customers: it needs a contact and checks consent. `results_email_gate` applies the email rules that fit an email to a team member: the counsel hold, a bounced address, still an owner, unsubscribed, client closed.
5. **"Answered for you" is headed "Done for you".** It holds sends and bookings, not only answers. "Appointments booked by the CRM" means Calendly and Cal.com bookings: manual and Google or Microsoft calendar rows were made by a person or another tool.
6. **Links:**
   - Revenue, Money recovered and "See September's payments" open the Payments page filtered to the month. Its transaction list is by payment time; the invoice list there filters by when an invoice was made, so it is close to "paid invoices" but not the same list.
   - These have no list, so they are not links: the Done for you counts (no list of messages, approvals, calls or bookings exists), review replies (the Reviews list keeps 30 days only), and fees collected.
   - The Leads numbers and each source open the contacts behind them. The source travels as a hash key, never as words: a lead tool's source text could hold a name.
7. **The page shows this month so far too**, as the first choice in the picker. The default is the last full month.

## Concerns for later

- **A possible double email.** If the process dies after the provider accepted an email but before `results_email_done`, the lease runs out and the email can go twice. Resend dedupes it by the idempotency key; Gmail cannot. This is the same window Task 21's alerts accepted.
- **`private.results_emails` and `results_months` are never trimmed.** That is one row per owner per client per month, marked with a ponytail note.
- **An agency owner with many clients gets one email per client** on the 2nd. A digest across clients would need a new design.
- **The sender check is coarse.** The card's "sender" means an email provider is chosen, not that its connection works. A broken Gmail connection shows up as `retry`, then `failed` rows, with no alert in the app.
- **Leads on two Funding HQ cells.** Funding clients' "Applications in" and "Funded deals" link to Funding HQ, which is not filtered to the month.
- **Possible e2e flakes.** The first full e2e run had 16 failures outside this task that passed on the second run. Watch for flakiness under machine load.
- **Skills.** `impeccable` was loaded and followed (Operate; mocks first; one inspection round; detector). I did not load `security-review` or `product-lens`; I reviewed the diff against their concerns inline: access checks, service-role-only functions, nothing personal in a URL, codes-only logs, facts-only numbers.

## Final message

DONE_WITH_CONCERNS. Commits 3ef2440a, 36ff6c16, 80c4dcaf, c620a1f4, b6e9f98d, 4b60c4ee, 04d219d2, 2010b21b.

Tests: pgTAP 5874/119 PASS, unit 5200/222, integration 619/69, typecheck clean, lint 0 errors (1 old warning), build OK, gen:types no diff. Whole e2e 376/376 on the second run; the first run had 17 failures: 16 timing failures in specs this task does not touch, and results.spec's cold first load, fixed in 2010b21b. demo:reset done.

Concerns:
- The email is plain text, sent through the agency alert client's sender, to owners only.
- A crash between the send and its record can send it twice with Gmail.
- The queue tables are not trimmed.
- One email per client for an owner with many clients.
- A broken Gmail connection shows only as failed rows.
