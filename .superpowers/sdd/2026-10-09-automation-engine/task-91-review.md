# Task 91 review: monthly results, the page and the email (EN224)

Reviewer, 2026-10-15. Commits 3ef2440a … 2010b21b on feat/automation-engine (base 17ee4471). Read-only review: no edits, no test runs.
Read: brief, EN224, report, package diff, EN10 / EN159 / EN190 / EN207, the mocks in design/mocks/91 and the built shots in design/built/91. I also read the newest bodies of payment_summary, funding_money_stats, payment_effects (recovered rule), search_contacts (20261014001528) and money_client_ids, the late-fee and installment columns, and the alert-client UI (google-connect.tsx, connections page). Skills loaded: security-review, product-lens, impeccable (critique only).

## Verdict: Changes needed

There are no Critical findings. The security, RLS, EN10 and EN190 work is sound. Four Important findings remain, and all of them are about the page and the email claiming more than the records show. Under the facts-only rule, and for a page whose whole job is proving value to an owner, that matters. Every fix is small. Only I-3 needs a migration.

## What checks out

- **EN10, page and email.** `results_month` sets `v_money` from `money_client_ids()` for members. The money lines (revenue, recovered, a funding client's fees) are null without the money power. The page hides those cells and panels and says why. The email reads as the service role, but it goes to owners only, and the gate re-checks `NOT_OWNER` at send time. A status-only client gets no revenue or recovery lines even for owners (EN159). Funding fees appear only with money.
- **Funding by email.** The email carries counts only: no source names, contacts, lenders or AI wording, and the integration test asserts this. `personal_funding` deals appear only as a count.
- **Month boundaries.** All of these use the client's local calendar month:
  - `results_month` uses `p_month::timestamp at time zone c.timezone`, so DST is handled.
  - `payment_summary` uses the same local-day window.
  - `funding_money_stats` and `funded_on` are local dates.
  - The sweep's due test and `monthPeriod` (contacts filter) work on the client's local time.
  - `clients.timezone` is not null.
- **Revenue, no double counting.**
  - Estimates are excluded by `kind`.
  - A split parent is excluded, and its installments count as each is paid.
  - A late fee is its own invoice and carries the parent's `contact_id` and `opportunity_id` (invoice_money.sql:366), so it counts once and is attributed correctly.
  - A refund moves the invoice out of `paid` (payment_effects), so a refunded invoice is not counted. A partly refunded one drops out entirely, which is conservative.
- **Money recovered reuses Task 24.** It uses `payment_summary.recovered_cents` over the same window. The total counts a payment that is both kinds once. The definition is reused, not reinvented. Whether that definition earns the label "after a reminder" is I-1.
- **Sweep (EN190).** It is a materialized CTE with `limit` and `for no key update of c skip locked`, then the month marker with `on conflict do nothing returning`, then one row per owner. The claim uses the same pattern with a lease. The batch cap holds.
- **Grants and DEFINER hygiene.**
  - Every new function has `set search_path = ''`.
  - `claim`, `gate` and `done` are granted to service_role only. `results_month`, `status` and `set` go through `require_client_access`.
  - The sweep is revoked from every role.
  - The private tables are revoked from every API role.
  - There are no overloads: search_contacts drops its 6-argument signature, and its grants are restated.
  - search_contacts is rebuilt from the newest body (20261014001528) and is still `security invoker`, so contacts RLS applies.
  - The migrations do not touch send_gate, call_record or health_check, and both are the newest in the folder.
- **Leads filter by hash.**
  - The key is the first 16 hex characters of the SHA-256 of the btrimmed source. Zod checks it (`SOURCE_KEY`), and a pgTAP and a unit test pin the same value (`746b549f50629a50`), so the TS and SQL keys agree.
  - It is not a security boundary. The function is invoker plus RLS, so a guessed key only filters contacts the member can already see.
  - An unsalted 64-bit prefix of a name-like source could be matched by someone who already has a list of candidate names. That is acceptable: it keeps words out of logs and history, which was the point.
- **Unsubscribe.** It is per user and per client, rechecked at send time (`UNSUBSCRIBED`), and audited `results.email_on` / `results.email_off` only on a real change. The action uses zod and the member's session. The live region announces the change.
- **WCAG and 390 px.** Tables have `th scope` and captions, and the bars are aria-hidden. Each band link's aria-label carries the value, its context and the estimate. The GET month picker has a Show button. The 390 shots do not scroll sideways. The "N" bubble over the estimate chip in the 390 shot is the Next dev indicator, not the product.

## Findings

### Critical

None.

### Important

**I-1. "Money recovered" claims reminders that may never have gone, and adds on-time payments to the headline.**
- **Where:**
  - `src/components/results-panels.tsx:54` (band), `:163–188` (panel and note)
  - `src/lib/results/month.ts:155–157` (email)
  - Task 24's rule at `supabase/migrations/20261014070602_invoices_run.sql:394`
- **The rule behind the number:** `recovered_by_enrollment_id` is set when any non-test enrollment ever existed on the invoice. It does not check that a reminder was sent, or that the run was still active.
- **What the page and email say:**
  - The page says "Paid after a reminder or follow-up". The email says the same.
  - The note says the workflow "was running". That is also not the rule.
  - The headline then adds deposits and installments paid on schedule.
- **Failure scenario:**
  - The business has the usual "Invoice created → send it, remind at 3 and 7 days" workflow.
  - Every invoice paid on day 1, before any reminder, counts as "recovered".
  - Each scheduled installment is added on top.
  - The seed shows the result: Revenue $1,650 and Money recovered $1,650 (results-owner-1440.png). An owner reads either that every dollar was rescued (false) or that the page is padded (lost trust).
- **Fix (TS words only, Task 24 logic kept):**
  - Call the reused part what it is, for example "Paid while a payment workflow was on the invoice", with a note that matches the rule.
  - Make the band's "Money recovered" cell that part only.
  - Show "Deposits and installments collected" as its own line in the panel, not summed into "recovered". The brief's "plus deposits and installments" stays visible, but not under a word that means rescued money.
- **Decisions:**
  - **Controller to rule:** the brief bundles installments into "recovered".
  - **Carry to Renan (separate, optional):** tighten Task 24's rule to "a message from that run went before the payment". That changes Task 24's existing number, so it is not this task's change.

**I-2. "What Trifecta did" and "Done for you" credit work that people and the business did.**
- **Where:**
  - `src/app/(app)/clients/[clientId]/results/page.tsx:41` and `src/lib/results/month.ts:137` (the intro)
  - `supabase/migrations/20261015125258_monthly_results.sql:120` (`review_replies` counts every reply, by a person or a workflow)
  - `month.ts:103` (the "Done for you" line), email `month.ts:208`
- **What is wrong:**
  - The intro says "What Trifecta did for X" above leads and paid invoices, which the business brought in.
  - "Done for you: Review replies posted 2" includes replies the owner typed. The seed shows 2 on the page against 1 in the time table.
  - The migration's own comment says Done for you is "without a person doing it". The email has no "by you or a workflow" hint, so it plainly overclaims.
- **Failure scenario:** an owner who replied to ten reviews by hand gets "Here is what Trifecta did … Review replies posted: 10".
- **Fix:**
  - Intro on the page and in the email: "Your September in numbers, from your own records."
  - "Done for you" uses `review_replies_auto`, labelled "Review replies posted by a workflow".
  - Optionally keep all replies elsewhere, labelled "by you or a workflow".

**I-3. Time given back counts mass marketing sends at 2 minutes each.**
- **Where:**
  - `supabase/migrations/20261015125258_monthly_results.sql:104`: `messages` counts `purpose in ('marketing','transactional')`.
  - `src/lib/results/minutes.ts:11`: 2 minutes each, "writing one short text or email … by hand".
- **Failure scenario:**
  - A bulk enrolment puts 3,000 contacts into a newsletter workflow.
  - That is 6,000 minutes, so "Time given back: 100 h".
  - Nobody hand-writes a newsletter 3,000 times, so the stated assumption is false for those sends.
  - Inflated hours are the first number a sceptical owner checks, and the facts-only rule needs the shown assumption to fit what is counted.
- **Fix:**
  - Add a `messages_one_to_one` count (transactional purpose) to `results_month`. That needs a new migration re-creating it from this body, with grants restated.
  - Count minutes on that count only.
  - Keep all sends in "Done for you".
  - "How we count" says marketing sends are not timed.
  - Alternative: a separate, much smaller [A] minutes per marketing send, shown in the table. Controller's choice; the first is simpler.

**I-4. "Connect email" does not lead to a working sender, and the sender's mailbox was never told it carries monthly results.**
- **Where:**
  - `page.tsx:71`: `connectHref` is this client's Connections page.
  - `results-panels.tsx:286–296`
  - `src/components/google-connect.tsx:45–63`: "Use this client's email for agency alerts", for the daily "Workflow failing" emails.
  - `src/lib/automation/run.ts:397–398`
- **How the sender works:** the sender is the agency's alert client (`alert_client_id`), not this client.
- **Failure scenario:**
  - The owner of a funding client with no sender clicks "Connect email" and connects Gmail on this client.
  - They come back to the same "Connect an email account" card, because the agency still has no alert client. They would also have to press a button whose words promise only failure alerts.
  - Staff see the same call to action but cannot choose a sender.
  - Once a sender is chosen, every client's monthly email goes out of that one mailbox. That includes revenue of other clients in its Sent folder, readable by whoever uses that mailbox, and nothing told the owner this when they chose it.
- **Fix:**
  - The card says what is missing, by case:
    - no alert client (owner): "Agency mail goes out from one client's email. Open that client's Connections and choose it." Non-owners see "Ask an owner to …".
    - alert client without a provider: link to the alert client's Connections.
  - The button and its status line say "agency alerts and the monthly results emails".
  - The engine skips with `NO_SENDER` when the alert client is in Deleted, matching `results_email_status`. Today run.ts sends from it anyway.

### Minor

- **M-1. A deferred row burns its tries.** `results_email_claim` adds `tries + 1` on every claim, but a row left behind at the deadline (`run.ts`, the `break`) records no outcome. After three deferrals, one transient failure marks it `failed` with no retry. Fix: give back the try on a deferral, or let `done` count failures rather than claims.
- **M-2. Failed or skipped emails are invisible.** `results_email_status` returns only the last `sent_at`, so a broken Gmail shows nothing anywhere (report concern). Fix: return the caller's last row status and code, and have the card say "September's email could not be sent: <REASON_TEXT>".
- **M-3. No `fromName`.** The email arrives under the alert client's address and name. Fix: pass `fromName: agencyName` (EmailSender already takes it).
- **M-4. "[A] estimate" is ledger notation shown to owners** (`results-panels.tsx:24`, email). The brief asked for that exact label, but under the plain-words rule owners should see "Estimate", with "How we count" right beside it. Controller to rule; it is a one-word change.
- **M-5. Contacts empty state words.** The empty state under the leads filter says "Change the tag, owner or segment", which does not fit a leads list. Fix: under the leads filter say "No leads came in that month from this source."

## Rulings on the deviations and concerns

| Item | Ruling |
|---|---|
| Dev 1, plain text | Accepted. The senders are text-only, and HTML would touch Gmail and Resend for no proof value. |
| Dev 2, sender = alert client | Accepted until EN207's platform sender exists, subject to I-4. **Carry → the EN207 platform-sender task:** the monthly results emails move to the platform sender. |
| Dev 3, owners only | Accepted. Roles are agency-level only (owner, admin, staff), and owners always hold money. **Product note for Renan:** admins, and any business-side person who is staff, never get the email. Revisit if agencies serve businesses whose owners log in as staff. |
| Dev 4, gate as rules, not send_gate | Accepted. send_gate needs a contact and consent. The member-email rules applied (counsel hold and bounce of the sender client, owner, unsubscribe, client closed) are the right subset. send_gate is untouched. |
| Dev 5, "Done for you" | Accepted, subject to I-2. |
| Dev 6, links | Accepted. The Payments month link is close, not exact, and says so. Funding HQ cells are unfiltered: **carry → Task 98 batch 3** (a Funding HQ month filter). |
| Dev 7, "this month so far" | Accepted. It is labelled "(so far)" and is not the default. |
| Concern: crash after send | Accepted. Resend dedupes by the idempotency key. Gmail can send one duplicate per crash inside a 5-minute lease, the same window Task 21 accepted. A missed proof email would be worse than a rare duplicate. |
| Concern: queue tables never trimmed | Accepted. About 24k rows a year per 1,000 clients × 2 owners. Both tables cascade on client and user delete, and the ponytail note names the upgrade. No trim now. |
| Concern: one email per client per owner | Accepted for now. **Carry → Renan decision:** a cross-client digest, and a "stop all" switch, for owners with many clients. |
| Concern: coarse sender check | Covered by I-4 (Deleted alert client) and M-2 (failed rows shown). |
| Concern: e2e flakes | Noted. No action in this task. |
| Concern: skills not loaded | The reviewer loaded security-review and product-lens. No new security finding. |

## Product lens: does the page prove value to an owner?

It mostly does.
- Leads by first-touch source with the revenue each brought, linked to the actual contacts, is the strongest proof on the page and is real.
- The month comparison and the plain list behind each number build trust.

It does not yet, for three reasons, and fixing them is what makes it believable:
- "Money recovered" equals revenue in the seed (I-1).
- "Done for you" counts the owner's own work (I-2).
- The hours can balloon on a newsletter (I-3).

Fix those and the page shows only what the CRM can prove, which is what keeps clients.

## Fix round 1 list

1. **I-1:** honest name and note for the reused recovered part; the band shows that part only; installments shown as their own line. Controller rules on the brief's bundling.
2. **I-2:** the intro becomes "Your <month> in numbers, from your own records" on the page and in the email. "Done for you" uses `review_replies_auto`, with the label to match.
3. **I-3:** a new migration re-creates `results_month` from this body with a one-to-one (transactional) message count, grants restated, plus a pgTAP case. Minutes use it, and "How we count" says marketing sends are not timed.
4. **I-4:** the email card says what is missing by case (no alert client, owner or not; alert client without a provider → its Connections). The alert button and status words name the monthly results. The engine skips `NO_SENDER` for an alert client in Deleted, with an integration test.
5. **M-1 to M-5**, as written above. M-4 depends on the controller's ruling.
6. Tests: update the unit and integration email-text assertions, the e2e results spec's words, and the pgTAP count. Run test:db, unit, int, the results, navigation and funding-hq e2e specs, typecheck and lint. Retake the results-owner and email shots.
