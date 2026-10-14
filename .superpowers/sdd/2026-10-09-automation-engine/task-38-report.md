# Task 38 report: text-to-pay and one-off customer messages (lane 1)

**Status: DONE_WITH_CONCERNS** (all gates green; the concerns are design choices for the reviewer to confirm.)

## Commits (feat/automation-engine, on 0c4dd86)
- 112d73e feat(db): message_begin and message_finish, one-off messages through the send gate
- 2032547 feat(payments): requestPayment and sendContactMessage through message_begin; team.replied joins the goal events
- 485cadc feat(payments): text-to-pay through the send gate; one-off messages share the gate (the brief's subject; the UI and e2e)
- f715435 fix(payments): index messages.sent_by; focus after Send it by email; plain words for a lost send
- 62c6b86 fix(engine): words for the one-off message outcomes

(9348135, ddf3ce5, 169cb68 between them are the controller's Task 89 ledger commits, not mine.)

## What was built, file by file
- `supabase/migrations/20261014050227_one_off_messages.sql`
  - `messages.request_id uuid` (unique per client: the idempotency key) and `messages.sent_by uuid` (FK auth.users, set null).
  - `public.message_begin(p_client_id, p_contact_id, p_send jsonb) returns jsonb` (definer, service role only): validates p_send (sms/email, marketing/transactional only, body, request_id required); refuses a client in Deleted and a contact of another client (23503) and a `user_id` who does not reach the client (EN001); takes the same `send:<contact>` advisory lock as engine_begin; a request already made answers `{existing, message_id}` and writes nothing; locks the contact for share, calls `private.send_gate` **as it is** (workflow null, kind, content_class, send_anyway); NO_EMAIL as engine_begin; inserts one `messages` row ('sending', no run) and returns `{go, message_id, first_sms, to}`.
  - `public.message_finish(p_client_id, p_message_id, p_status, p_provider_ref, p_error_code) returns boolean` (definer, service role only): sent/failed/unknown, `demo` via provider_ref 'demo' as engine_finish; only a one-off message still 'sending'; sent writes the timeline activity `{message_id}` (same row as engine_finish) and, when `sent_by` is set, `team.replied` for the contact via `private.engine_emit` (source db).
- `supabase/migrations/20261014051422_one_off_messages_sent_by.sql`: partial index on `messages.sent_by` (schema test "every foreign key is covered by an index").
- `supabase/tests/one_off_messages.test.sql` (26 tests): the brief's `message_begin runs the gate and refuses a contact who opted out`, NO_EMAIL, nothing written on refusal, the row and its address, double request answers the first message, finish once, timeline line, team.replied once and only for a member's sent message, failed/demo, refusals (status, other client, Deleted client, internal purpose, EN001), grants (service_role only).
- `src/lib/automation/one-off.ts` (new, server-only): `readRecipient`/`recipientOf` (contact, client, location, sending rules through the member's own session), `sendOneOff` (EF7 order: `clientCopyProblem` on authored text for status-only clients, the workflow placeholder renderer, `contentCheck` on rendered text, 1,600-character limit, sender, `message_begin`, first-text name and STOP line, send to the address the gate checked, `message_finish`; never sends from messages.body; optional masked values for the stored copy; status-only texts carry `content_class: "status"`; provider failures classified at-most-once: `unknown` only when it may have gone; auth marks the connection; Twilio 21610 records the carrier opt-out), `oneOffWords` (refusals in words, "Send it by email instead?" when the email may go), `oneOffAction` (ActionResult).
- `src/lib/actions/messages.ts` (new): `sendContactMessage({contact_id, channel, subject, body, request_id})` (carry 1, ghl-gaps #9).
- `src/lib/actions/payments.ts`: `requestPayment({contact_id, amount, description, channel, request_id})`: credit repair refused first (EN7, no provider call); funding needs the money power (EN10, as createInvoice); Manual → "Connect a payment provider to send a payment link." (EF35); not connected → the existing NOT_CONNECTED words; `createLink` with key `pay-request:<client>:<request_id>`; the link kept as the contact's `payment_link` invoice (found again by provider id, upsert ignore duplicates, as the workflow step); then `oneOffAction` with `{{event.amount}}` and `{{invoice.pay_link}}`; for status-only clients the stored copy reads `[amount]` and `[payment link]` (carry 3).
- `src/lib/actions/result.ts`: the failure variant gains optional `emailInstead`.
- `src/lib/automation/definition.ts`: `GOAL_EVENTS` adds `team.replied`; words in `step-card.tsx`, `gallery.ts`, `test-run.ts`; `describe.ts` REASON_TEXT adds SEND_FAILED, SEND_UNKNOWN, ALREADY_FAILED.
- `src/components/request-payment.tsx` (new): `RequestPaymentForm` (Amount, What it is for, Send by Text/Email, Send) and `SendMessageForm` (Send by, Subject for email, Message with a placeholder hint, Send); request id made when the form mounts, kept for "Send it by email" (same link), new after any other outcome; status in a live region, focused after a send; errors as alerts.
- Contact page: "Send a message" in Notes and timeline (above Add note); "Request a payment" in Invoices for members who see the invoices, never for credit repair.
- `tests/unit/admin-client-guard.test.ts`: `src/lib/actions/messages.ts` on the allow-list with its reviewed line. `tests/unit/automation/definition.test.ts`: GOAL_EVENTS list.
- `tests/integration/payments-text-to-pay.test.ts` (8 tests): the brief's five plus Manual (EF35), funding copy refusal, EN10 stored copy.
- `tests/e2e/payments.spec.ts`: `staff request a payment by email from the contact page` (Stripe mock link in the email via the Resend mock, timeline line, axe; then "Send a message" by text with no SMS consent → reason + "Send it by email" in one click, focus on the status, axe). The Task 26 test's "New invoice" selectors are scoped to its own details (same labels now in the region).

## Tests (exact counts, each run once at the end)
- `npm run test:db`: 91 files, 4678 tests, PASS.
- `npm test` (unit): 186 files, 4696 tests, PASS.
- `npm run test:int`: 46 files, 456 tests, PASS.
- `npm run typecheck`: clean. `npm run lint`: clean. `npm run build`: compiled, 30/30 pages.
- `npm run gen:types`: no diff.
- e2e: payments + clients-contacts + workflows + contact-dnd + design: 96 passed; calls + crm-flow + document-link + funding-money (other contact-page specs): 26 passed.
- `npm run demo:reset` run at the end. The database was not reset (migrations applied with `supabase migration up`).

## Seen failing first
- pgTAP one_off_messages: 26/26 failed (function missing) before the migration.
- Integration payments-text-to-pay: failed on import (no `@/lib/actions/messages`) before the code.
- Unit definition.test GOAL_EVENTS: 1 failed before `team.replied` was added.
- Found by the gate and fixed: schema.test #28 (FK index on sent_by); describe.test "every code has words" (3 new codes); the Task 26 e2e selector clash.
- The new e2e test was written after the UI, so it was not seen failing first.

## Not tested
- Real providers (mocks only). A funding client's text through GHL (gate 2a with content_class status) is not exercised end to end; the gate itself is unchanged and covered by send_gate tests.
- Demo agency send, a held text's words (quiet hours, closed day), a provider auth failure or Twilio 21610 on a one-off send.

## Concerns / decisions for the reviewer
1. `team.replied` is emitted only for a message with `sent_by` (a member). Task 72's engine-sent client messages through message_begin will not count as a team reply.
2. A gate hold (quiet hours, closed day, caps) refuses the one-off send with the time it could go; nothing is queued. A text held by quiet hours/caps/zone offers the email.
3. Funding (status-only) payment requests store `[amount]`/`[payment link]` for everyone, not only staff without money; the invoice row holds both for money readers. Unreachable today (funding clients only have Manual until Task 41).
4. A one-off message's placeholders have no run: `{{unsubscribe.link}}`, `{{review.link}}`, `{{appointment.when}}`, `{{opportunity.*}}`, `{{invoice.number}}` are refused as empty values.
5. A payment request's invoice has no deal (contact page), so its payment does not move a deal.
6. A lost send (`unknown`) is not put on the timeline (same as engine_finish); the words say to ask the contact before sending again.
7. If staff change the amount after a refused text and press Send again with the same request id, Stripe refuses the reused key with different values; the form then shows a generic error and starts a new request id (one more click). ponytail-level corner.
8. `private.send_gate` and `call_record` were not touched; `engine_match_events` was not touched (generic matching handles `team.replied`).

## Fix round 1 (review M1, M2, M3, M5, M7)

**Status: DONE.** Commit 8a5b6cb fix(payments): Task 38 review M1, M2, M3, M5, M7 (EN187). No migration; send_gate, call_record and message_begin are untouched.

- **M1:** `one-off.ts` splits the pre-database checks into `prepare` (copy rules, placeholders, content gate, length, connected sender); `oneOffProblem` runs them for an action. `requestPayment` runs them with a stand-in link of 85 characters (longer than Stripe's hosted link) before `createLink`, so a request refused for its words, a bad `{{`, its length or no sender makes no link or invoice. Gate refusals (consent, A2P, DND) still come after the link (carried to Task 34 by EN187).
- **M2:** after a failed send, once the form is enabled again, focus goes to its Send button (next to the alert) when focus was lost (the "Send it by email" button removed).
- **M3:** a repeated request whose message is `unknown` answers SEND_UNKNOWN: "It is not known whether the email was sent. Ask the contact before you send it again." (no empty "(no reason was given)").
- **M5:** both forms show "Texts to this client's contacts are status updates only. Send offers by email." for a funding or credit-repair client's contact.
- **M7:** `sendOneOff` passes `send_anyway: true` in `p_send`; message_begin already passes it to the gate, which skips only the closed-day hold. Quiet hours, consent and caps still apply.

Tests added: integration `a payment request refused for its words makes no payment link (M1)`, `a repeated request whose first send was lost says it is not known, never Sent (M3)`, `a member's message goes on a closed day, and quiet hours still hold a text (M7)`. All three failed on the previous code (checked by putting the HEAD versions of `one-off.ts` and `payments.ts` back: 3 failed, 8 passed), then passed. e2e: the funding-client test now checks the M5 hint. M2 has no automated test (a failing "Send it by email" is not set up in e2e).

Gate (each run once):
- `npm run test:db`: 91 files, 4678 tests, PASS.
- `npm test` (unit): 186 files, 4696 tests, PASS.
- `npm run test:int`: 46 files, 459 tests, PASS.
- typecheck clean; lint clean; build OK (30/30 pages); `gen:types` no diff.
- e2e payments + clients-contacts: 14 passed.
- `npm run demo:reset` run.

Not this round (EN187): M4, M6 and the carries.
