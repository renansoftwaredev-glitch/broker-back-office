### Finding Verdicts
- **M1 (silent default switch): ADDRESSED.**
  - `src/lib/actions/connections.ts`: `made` and `chosen` now `.select("client_id")`. `madeDefault` is true when the insert happened or Manual was switched, and is returned.
  - `connection-controls.tsx:131` adds "It is now the default payment provider." when it is true.
  - The integration test covers true on first connect, true after a reset to Manual, and false when Authorize.net was already the default; e2e asserts the sentence.
  - `ignoreDuplicates` returns no row on a conflict, so false is reported correctly.
- **M2 (T-reference on the receipt): ADDRESSED.**
  - `pay/[token]/route.ts`: `lookup` now selects `number`, and the hosted request sends `description` = `[number, what].filter(Boolean).join(" · ").slice(0,255)`.
  - `invoiceNumber` stays the T-ref, so mapping is unchanged. The test asserts `${link.number} · Furnace repair`.
- **M3 (`?done` thanks on a void invoice): ADDRESSED.**
  - `pay/[token]/route.ts`: the order is now paid, then `!payable` → 404, then `done`.
  - The test checks that a void invoice's return URL is 404 with the "no longer active" words.
- **M4 (deal won and timeline line): ADDRESSED.**
  - The integration test adds a `plainDeal` on a non-funding pipeline. It asserts `status: "won"`, `value_cents: 40000`, a won stage, and the activities `["stage_change","system"]` with "Payment received: $400.00 (Authorize.net)".
- **M5 (Vault read before the signature): ADDRESSED.**
  - The webhook route checks `SIGNATURE = /^sha512=[0-9a-f]{128}$/i` on the trimmed header before `anetCredentials`.
  - This is the same pattern, the same `/i` and the same trim as `anetSignatureOk` (`providers/authorizenet.ts`), so any header the full check could accept passes the shape check. A valid signature is never hidden.
  - The test uses a pending connection whose key read would fail (500): a missing or misshapen header answers 401, and the right shape answers 500, which proves the order.
- **M6 (400 for unreadable signed bodies): ADDRESSED.**
  - The route answers 200 and logs `ANET_EVENT_UNREADABLE` (code and clientId only), after the signature check.
  - A readable event still goes through `provider_event_seen` / `provider_event_done` unchanged, so dedupe stands. An unreadable body writes nothing, so it needs no dedupe.
  - Both cases are tested.
- **C1-part (overpaid alert/task): ADDRESSED.**
  - `flagOddPayment` (route, after a `succeeded` `payment_record`) re-reads the invoice. When `amount_paid_cents > total_cents` (and the total is above 0) it makes:
    - one task, `engine_key payment-over:<invoice>`, under the unique `tasks_client_id_engine_key_key` (`20261011050731_engine_tables.sql:247`), upserted with `ignoreDuplicates`;
    - one alert per owner and admin from `engine_owners_and_admins`, through `notification_add` with key `payment-over:<invoice>:<user>`. `private.notification_keys` makes this once per client and key, so once per invoice per user.
  - The words carry the invoice number only; the test asserts no `$` in any alert (EN10).
  - The test: an exact payment gives nothing; a second and a third payment give one task and one owner alert.
- **C2 (payment on a void invoice): ADDRESSED.** The same path with `payment-void:<invoice>`. The payment is recorded, the invoice stays void, and one task and alert follow (tested).
- **C6 (old webhook left on reconnect to another account): ADDRESSED.**
  - `connections.ts`: when `before.account_ref` differs from the new Login ID, the action calls `removeAnetWebhook(old keys of this client's own connection, anetHookUrl(before.id))` before the new keys are stored. It runs after `checkKeys` passed for the new keys, and a failure is best effort with a code logged.
  - It cannot remove another client's webhook. The keys come from this client's scopedDb connection, and only webhooks whose URL equals this connection's own `/api/hooks/authorizenet/<id>` are deleted. Another client on the same merchant account has a different connection id in its URL.
  - Tested: the old account has none left, the new one has ours, and `account_ref` is updated.

### New Breakage in the Fix Diff
None found that blocks.

The concrete risks I checked:
- **Dedupe keys.**
  - The task key is per invoice and kind. The alert key is per invoice, kind and user.
  - A retry after a failure (`flagOddPayment` throwing gives 500 after `payment_record` committed) re-applies `payment_record` idempotently, and the keys stop a second task or alert.
- **No deterministic 500 loop.**
  - `notification_add` raises 22023 only for an empty text, a missing user or key, or a link outside `/clients/<id>/`. None can happen here: the text is never empty, and the link is `/clients/${clientId}/contacts/…` or `/clients/${clientId}/invoices`, a route that exists.
  - `tasks.contact_id` is nullable (`20261007210134_core_schema.sql`, tasks).
- **M5 parity:** checked above.
- **M6 keeps dedupe:** checked above.
- **C6 can only touch this connection's URL in the old account:** checked above.

### Out-of-Scope Observations
- **Minor, C6 ordering.** The old webhook is removed before `connection_secret_store`. If the store, or the later update, then fails, the row keeps the old `account_ref` and keys with no webhook in the old account until the owner retries Connect (they see the error). Acceptable; it could move after the update if it ever matters.
- **Minor.** A task for an invoice with no contact has neither `contact_id` nor `opportunity_id`. It could carry the invoice's `opportunity_id`, so it shows on the deal. Untested path (the tests always pass a contact).
- **As the controller already ruled:** C1 and C2 run only in the Authorize.net webhook (carried to Task 34b). C3 and C5 go to Task 92; C4, C7 and C1's `duplicateWindow` go to the release sandbox check; C8 goes to the cherry-pick.

### Verdict
**Approved.** M1–M6, C1-part, C2 and C6 are all ADDRESSED with tests. There is no new breakage; the two Minors above are optional.
