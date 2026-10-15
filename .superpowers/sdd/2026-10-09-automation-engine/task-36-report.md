# Task 36 report: Estimates with accept and decline (lane 2)

**Status: DONE_WITH_CONCERNS.** Every gate step ran and is green (counts below). The concerns are design calls for the reviewer.

Checkout: `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\lane2`, branch feat/lane2e, started on 1e349a35. Files were staged by path only.
Nothing was staged from `.superpowers/`, `.claude/`, `supabase/config.toml`, `tests/unit/scripts/demo-safety.test.ts`,
`docs/design/slogan-options.png`, `docs/screenshots/`, `scripts/walkthrough/` or `design/built/` (the untracked `design/built/33/` folder in
the checkout is left as it was). Nothing was pushed; no subagents; no message to another session (dispatch-common.md).

Not touched: send_gate, call_record, health_check, payment_effects, payment_record, any committed migration. Scoring
(estimate.accepted) is not added, as the brief says (carry to the merge).

## Commits
- 7c0471f7 feat(db): estimates answered once by their link: own number and expiry, accept makes one invoice and wins the deal, decline notes the reason (Task 36, part 1)
- 1a3e075a feat(payments): estimates customers accept by link, estimate follow-up template (Task 36, part 2)
- a7e80de5 feat(payments): Send as estimate in the invoice editor, estimates in the contact's and deal's list (Task 36, part 3)
- 5e8f9036 fix(payments): a draft saved without a valid-until day is still saved; the installed templates include the estimate follow-up (Task 36)
- 787ad97d test(payments): the pack version and the template gallery count after Task 36's pack bump

Cherry-pick the five together (1a3e075a alone is fine; 5e8f9036 fixes a regression 1a3e075a brings to callers that omit `expires_on`).

## Built

### Database: `supabase/migrations/20261015113101_estimates.sql` (made with `npx supabase migration new`)
- **An estimate is an `invoices` row, kind `estimate`** (the column and its statuses existed since Task 24). New columns `expires_on`,
  `decided_at`, `decline_reason` (≤ 500), `estimate_id` (the invoice made from an accepted estimate; composite FK, unique per estimate).
  Check `invoices_estimate_shape`: an estimate is draft/open/accepted/declined/expired/void, takes no payment, is never repeated, never
  bills a funding fee (brief: fees come from the funding flow), is never an installment or late fee; an invoice is never
  accepted/declined/expired and has no expiry.
- **Number and expiry settings** (ghl-gaps #6, #18): `payment_settings.estimate_prefix` ('EST-', never equal to the invoice prefix) and
  `estimate_expiry_days` (30 [A], 1–365), column grants as the other invoice defaults; own per-client counter `private.estimate_counters`.
  `private.invoice_number` re-created from its newest body (20261014070602) with the estimate branch.
- **The link (EN153/EN154):** `public.estimate_issue_token` (service role only) sets the SHA-256 of a token only the server saw, through the
  existing `invoices_guard_token` marker, kind estimate, not void. An estimate token never opens `/i/` (invoice_view reads kind invoice) —
  pgTAP.
- **`public.estimate_view(token)`** (service role, `stable`, writes nothing): null for a malformed/unknown token, a draft, or a client in
  Deleted; a void one says only the business name; an open one past its date shows `expired` without writing (GET never decides); lines,
  money parts, the split it names, terms, business and customer (the invoice_view shape), and for an accepted one its invoice
  (id, number, open).
- **`public.estimate_decide(token, choice, reason)`** (service role): the estimate locked `for update`, answered once (`already` for any
  later answer, also under a race — integration test with two parallel accepts). Past its date (client's local day): marked expired,
  `estimate.expired` once, no invoice. **Accept:** accepted + `decided_at`; one draft invoice copying lines, money parts, coupon and terms on
  the estimate's provider, due after the client's default days — or split from the day it is accepted when the estimate names a deposit
  and payments (first_due replaced by the local today, then `private.installments_make`); `estimate.accepted`; its open deal moved to its
  pipeline's won stage at the estimate's total (never a funding pipeline; a status-only client's value stays, EN159; CR024 quiet, as
  payment_effects); a timeline line; owners and admins told ("Estimate EST-0003 was accepted", no amount, EN10); audited
  `estimate.accepted`. **Decline:** declined, the reason trimmed, masked (`redact_text`: SSNs/cards/links) and cut to 500; `estimate.declined`;
  a note on the contact and deal ("Estimate EST-0005 declined. Their reason: …"); owners and admins told; audited `estimate.declined`.
- **`private.estimate_expiry_sweep`**, cron `estimate-expiry` at `13 * * * *`: EN190 CTE claim (`limit`, `for update skip locked`), the
  client's local date, clients not in Deleted; `estimate.expired` once each.
- **`private.installments_make(invoice, actor)`**: the body of `invoice_installments_make` (newest 20261015085339) after its money check;
  `public.invoice_installments_make` re-created to do the 42501 "client not found" money check and call it (grants restated), so an
  acceptance with no member can split.
- **`private.invoices_plan_guard`** re-created from 20261015103454: an estimate may carry `split_plan` (a repeat stays refused by the check).
- **`private.engine_invoice_sent`** re-created from 20261013222233: an estimate's first send emits `estimate.sent`, never `invoice.sent`
  (so no invoice reminder or chaser starts for it).
- **`private.redact_text` / `private.redact_json`** re-created from 20261014070602: `/e/<43>` → `[estimate link]` in stored copies (EN14).
- pgTAP `supabase/tests/estimates.test.sql` (55 tests).

### TypeScript
- `src/lib/payments/estimates.ts` (server-only): `estimateToken` (HMAC of `e.<client>.<id>`), `issueEstimateLink`, `estimateMessage` /
  `estimateValues`, `openAcceptedInvoice` (the accepted estimate's invoice made at the default provider — each installment its own provider
  invoice — its /i/ link issued, opened as sent, so its reminders start), `answerLimited` (10 posts a minute per link, keyed by the token's
  hash; in memory per instance — ponytail note names the go-live guard).
- `src/app/(public)/e/[token]/page.tsx` (+ `not-found.tsx`): the customer's page, 375 px first: business, status, the outcome box
  (accepted with "View and pay invoice …", declined, expired), For, Issued / Valid until, lines (quantity and price fold under the line on a
  phone), totals, "If you accept, you pay in N payments" (deposit due when you accept, then N days later), terms, "Your answer": **Accept the
  estimate** (one button, 48 px) and "Decline it" (details) with an optional reason (500 characters) and "Decline the estimate". Both are
  plain `method="post"` forms (no JS needed).
- `src/app/(public)/e/[token]/answer/route.ts`: POST only; token shape, body ≤ 4096 bytes, choice, reason (≤ 500, no control characters)
  checked; rate limit (429 + Retry-After); `estimate_decide`; on `accepted` the invoice is finished (`openAcceptedInvoice`), a failure
  leaves the draft and tells owners/admins to send it; 303 back to `/e/<token>` (the address holds only the token). Short escaped pages
  (endPage) with 400/404/429/500 for refusals; logs carry codes only.
- `src/proxy.ts` matcher skips `e/`; `next.config.ts` sends the private-link headers on `/e/:path*`; admin-client guard allows
  `src/app/(public)/e/**`.
- `src/lib/actions/payments.ts`: `saveInvoiceDraft` takes `kind` (invoice | estimate) and `expires_on` (blank: today + the client's days;
  refused before today); an estimate has no due date, may be split (counted from acceptance), never repeated, and keeps its kind once saved.
  `sendEstimate` (money rule, email or text through the one-off gate path, the message checked before the link is made, opened and
  `sent_at` once it went; a funding client's estimate by email only — "An estimate of this client is sent by email."; one past its date is
  not sent; stored copy masks the link and, for status-only clients, the amount). `estimateLink` for Copy link. `recordPayment` refuses an
  estimate. `invoiceEditorOptions` returns `estimateDays`.
- Engine: action **`estimate.send` "Send an estimate"** (params `{ channel }`, fixed words with `{{estimate.number}}` and
  `{{estimate.link}}`, no amount; declared `sends: "sms"` so PURPOSE_MISSING and CALL_TRIGGER_SMS apply — progress.md carry l.67; needs the
  sender of its channel, needs.ts). It sends the run's estimate (the run's own, else the newest draft/open estimate of its deal, else of its
  contact); a status-only client's by text fails `ESTIMATE_BY_EMAIL`; `NO_ESTIMATE`, `ESTIMATE_PAST_DATE` in words. A draft is opened as
  sent once the gate lets the message go, just before the provider call (`sendMessage`'s new `beforeSend`). Triggers `estimate.sent`,
  `estimate.accepted`, `estimate.declined`, `estimate.expired`; GOAL_EVENTS add accepted/declined/expired; placeholders
  `{{estimate.number}}`, `{{estimate.link}}`; trigger-picker, step-picker, test-run words, goals.ts words, describe codes.
- `loadInvoice`'s contact fallback now reads invoices and payment links only (an open estimate is never "the contact's open invoice").
- `createLink` (deposit_on_won): no deposit link when the deal has an invoice made from an accepted estimate (that invoice bills the deposit
  the estimate named) — the double-charge path of Task 35 I-1 again, now from acceptance; integration test.
- Audit labels for `estimate.accepted` / `estimate.declined`.

### Packs (seed:packs needed: every pack bumped)
- shared `estimate_follow_up` "Estimate follow-up": trigger `estimate.sent`, subject invoice, reentry never; goals `estimate.accepted`,
  `estimate.declined`, `estimate.expired`, `message.replied`, `invoice.voided` → exit; marketing emails (the lawyer packet's default for
  follow-ups) at 1, 3, 7, 30, 60, 90 days with `{{estimate.link}}`, a call task at 7 days. Roofing overrides the cadence: 2, 5, 14, 30, 60,
  90 days. Email only, so the funding offer policy holds in every pack (status-only copy rules pass: no claims, no amounts).
- Versions: appointment, b2b, consult, credit-repair, law-firm, membership, visit 6 → 7; job-estimate, hvac, plumbing, roofing, funding
  7 → 8; ai-agency 9 → 10. Templates install switched off.

### UI (impeccable, Operate; mocks first)
- Mocks first (LEDGER `design\mock-src\estimate-36.mjs` + `estimate-36-render.mjs`; HTML `design\mock-estimate-*.html`; PNGs in
  `design\mocks\36\`, 1440/390, and 375 for the page).
- Invoice editor: **Invoice | Estimate** segmented choice on a new draft ("New estimate" opens it as an estimate); an estimate's plan is
  "If it is accepted, it is paid in" One payment / Split into payments (no first due date to choose; the table says "When accepted",
  "30 days after"; the summary "If accepted, in 3 payments: $900.00 due that day, then 2 of $1,050.00, 30 days apart."); "Valid until
  (optional)" with its default in words; Title "Estimate"; primary button **Send as estimate**; a funding client's estimate says it goes by
  email.
- Contact/deal list: estimates marked "Estimate" with Open/Expired/Accepted/Declined/Withdrawn, valid-until, the plan, "became invoice
  INV-…", the customer's reason; actions Send / Send again, Change (draft), Copy link, **Withdraw** (void, worded for an estimate), Remove
  (draft); no Record a payment, no copy. An open estimate past its date (client's today) shows Expired before the sweep runs. "New
  estimate" beside "New invoice".
- One review round on the built shots fixed: the split preview flashed "Enter the first due date" for an estimate before the options
  loaded (the hidden field); an open estimate past its date listed as "Open". The impeccable detector reports `[]` on the changed UI files.

## Gate (lane-2 stack; unit and e2e never together)
- `npx supabase db reset` + `npm run seed:packs` (13 new packs) + `npm run demo:seed`: done.
- `npm run test:db`: **117 files, 5749 tests, PASS.**
- Integration (`npm run test:int`, NODE_OPTIONS 4096): **66 files, 599 tests, PASS** (after 5e8f9036; the run before it had 12 failures,
  see below).
- Unit (`npx vitest run`): **219 files, 5169 tests, PASS** (final run). One earlier full run had 1 timeout in
  `tests/unit/proposals/what-if.test.ts` (30 s under load; 3.7 s alone, 19/19; unchanged by this task).
- `npm run typecheck`: clean. `npm run lint`: 0 errors (1 warning in the untracked `.superpowers/…/partners.mjs`, not this task).
- `npm run build`: compiled, 33/33 pages.
- `npm run gen:types`: no diff (types committed in 7c0471f7).
- e2e (one run each; never alongside unit): estimates 2 + payments + invoices + funding-money + funding-hq = **31 passed**; workflows +
  design: first run **2 failed** (stale expectations from the pack bump: design.spec:502 "HVAC pack v7", workflows.spec:2098 gallery count
  16) and 11 did not run; after 787ad97d: **89/89 passed**.
- `npm run demo:reset`: done, after the last e2e run.

## Tests seen failing first
- pgTAP `estimates.test.sql`: before the migration it stopped at the first fixture (`expires_on` missing), 0 of 55 run; after it, one
  expectation of mine was wrong (`t` for a boolean in `format`).
- Unit: `proxy-matcher` (`/e/tok` gated), `redact` (`/e/` not masked), `next-config` (no `/e/` headers) failed, then passed.
- Integration `payments-estimates.test.ts`: failed on the missing route/action; then 4 of 7 passed and 3 failed — the two template tests
  (no template yet) and **"a job won by its accepted estimate gets no deposit link on top" (a real bug: deposit_on_won sent $900 on top of
  the accepted estimate's invoice)**, fixed in `createLink`. The reply test then failed because a `now` override does not make the
  database's claim pick a waiting run; the test makes the run due instead (the client-trash pattern).
- The full integration run found a regression of mine: `saveInvoiceDraft` refused every caller that left out `expires_on`
  (invoice-money, payments-schedules: 11 tests); fixed in 5e8f9036 (`optionalDay.optional()`), plus the pack-templates list.
- Written with the code (not seen red): the unit expectation updates (registry, definition, placeholders, gallery, content, build,
  labels, needs), the content test for the cadence, and the e2e spec (passed on its first run).

## Usability acceptance
`estimates.spec.ts` "a customer accepts an estimate from its link; the URL holds only the token; axe passes at 375 px": a 375 px phone
context with no session opens the emailed link, sees the business, lines, total and the 3-payment plan, no sideways scroll, axe clean,
accepts with **one button**, lands back on `/e/<token>` exactly (`customer.url() === link`), sees "You accepted this estimate on …",
follows "View and pay invoice …" to the invoice page listing its 3 payments. The owner's list then says "Accepted … · became invoice".

## Screenshots: `LEDGER\design\built\36\`
`editor-estimate-{1440,390}`, `editor-estimate-split-{1440,390}`, `editor-estimate-send-{1440,390}`, `estimate-list-{1440,390}`,
`estimate-open-{375,390,1440}`, `estimate-decline-form-{375,390,1440}`, `estimate-accepted-{375,390,1440}`,
`estimate-declined-{375,390,1440}`, `estimate-expired-{375,390,1440}`. The temporary spec is kept as `design\mock-src\shots-36.spec.ts.txt`
(not committed). The round "N" bubble in some shots is Next's dev indicator (dev only).

## Deviations (with reasons)
1. **Page and route split:** the plan names `src/app/(public)/e/[token]/route.ts` for GET and POST. Next does not allow a page and a route at
   one segment, so the GET is `page.tsx` (React, as `/i/`) and the POST is `/e/[token]/answer/route.ts` (as `/s/[token]/decline`).
2. **Token pattern:** the plan's `linkToken("e", { c, k, m })` (signed ids in the link) is replaced by the brief's EN153/154 pattern — the
   `/i/` one: server-issued HMAC, only its hash stored, issued by a service-role function. `links.ts` loses its unused `"e"` kind.
3. **The template is shared** (every base pack), not only job-estimate, consult and b2b: one copy instead of three, installed off; an
   appointment, membership or visit business that never sends an estimate never starts it. Say so if it must be three copies.
4. **Follow-ups are email only** (marketing purpose), with a call task at day 7: a text-first cadence would need content classes and would
   break the funding offer policy for funding clients (b2b base). Expiry (30 days by default) ends the run, so the 60/90-day emails go only
   when the owner sets a longer validity.
5. **Goals:** the plan's three plus `estimate.expired` and `invoice.voided` (Withdraw) — five, the limit.
6. **Engine action words are fixed** (`ESTIMATE_TEXTS`), no amount: nothing staff type reaches the customer, so the status-only copy
   rules have nothing to check, and EN10 holds in stored copies.
7. **Team alert on accept/decline (ghl-gaps #8)** is a direct in-app notification from `estimate_decide`, not a template node (the
   follow-up ends on the answer, so a node there could not run).
8. **Acceptance opens the invoice with no message** (sent_at = the acceptance): the customer sees its link at once on the page they are on;
   `invoice.sent` then starts the reminders. A provider failure leaves the invoice a draft and tells the owners.
9. **The deal is won at the estimate's total** on acceptance (as a paid invoice wins it), which may surprise an owner whose pipeline has a
   later "Scheduled" step; `deposit_on_won` now skips such a deal.

## Concerns for the reviewer
- **Shared functions re-created in lane 2:** `invoice_number`, `invoices_plan_guard`, `invoice_installments_make` (now calling
  `private.installments_make`), `engine_invoice_sent`, `redact_text`, `redact_json`. feat/automation-engine has not re-created any of them
  since the bodies used (checked in the main checkout, read-only). Re-check at the cherry-pick; re-stamp 20261015113101 after feat's newest
  with the other lane-2 money migrations, keeping the order.
- **seed:packs** needed at the merge and on staging (all 13 packs bumped).
- **The engine's "Send an estimate" step has no integration test** (its words, channel rule and the open-before-send hook are covered by
  unit/registry tests and the shared send path only). The follow-up's `{{estimate.link}}` is integration-tested.
- **Rate limit is in memory per instance** (10/min per link); go-live firewall rules should cover `/e/*`.
- **One link per estimate, never rotated** (as `/i/`): Withdraw kills it (the page says "withdrawn").
- The deposit plan's first due day is the acceptance day; an owner who wants the deposit later must change the invoice after acceptance.
- Carry → Merge (34b+35+36): add `estimate.accepted` to scoring kinds (Task 71), as progress.md says.

## Release notes
- Apply migration 20261015113101 (estimate columns and checks, settings, counter, link/view/decide functions, the `estimate-expiry` cron
  job at :13 each hour, and the re-created functions above).
- Run `npm run seed:packs` (all 13 packs new versions; the estimate follow-up installs switched off).
- No new environment value (LINK_TOKEN_SECRET and APP_URL as for `/i/`).

## Final message
DONE_WITH_CONCERNS.

Commits: 7c0471f7, 1a3e075a, a7e80de5, 5e8f9036, 787ad97d (cherry-pick together; re-stamp 20261015113101 with the lane-2 money
migrations after feat's newest).

Tests (after db reset + seed:packs + demo:seed): pgTAP 5749/117 PASS; unit 5169/219 PASS (one earlier run had a load timeout in
what-if.test.ts, unchanged); integration 599/66 PASS; typecheck and lint clean (1 warning in untracked .superpowers mock), build OK,
gen:types no diff; e2e estimates+payments+invoices+funding-money+funding-hq 31/31, workflows+design 89/89 (2 stale pack expectations
fixed first); demo:reset done.

Concerns: page.tsx + answer/route.ts instead of one route.ts; /i/-style server-issued token instead of linkToken("e"); the follow-up is
shared (all packs, off) and email only; accept opens the invoice with no message and wins the deal at the estimate's total; six shared
functions re-created in lane 2 (unchanged on feat since); the engine "Send an estimate" step has no integration test; in-memory rate
limit; seed:packs needed.
