1. **Spec Compliance:** ✅ Ruling EN192 1–6, carries 7–12 and the Task 39 common test list are met, apart from one assertion the list asks for (M4). Release notes are in the report.
   ⚠️ Could not verify (mocks only; never called real Authorize.net):
   - the `X-ANET-Signature` format (`sha512=`, hex case, the key used as a plain string; verify row 30 is NOT FOUND);
   - the byte-order mark on answers;
   - that `void.created`'s `payload.id` is the voided transaction;
   - that `getTransactionDetails.authAmount` on a refund transaction is the refund's own amount;
   - what responseCode and status look like after `fraud.approved`;
   - the real E00011 wording and Accept Hosted's own page;
   - suite counts: taken from the report, not re-run (no doubt needed a focused run).

2. **Strengths.**
   - **/pay/ token.** Made by the server only (EN153: no caller-chosen value). It is base64url of `<client>.<T-ref>` with an HMAC-SHA256 tag under LINK_TOKEN_SECRET, separated from the other link types by the `pay.` prefix, and compared with `timingSafeEqual` after a length check. A token that does not read gives the same 404 words.
     - Nothing is stored, so a hash table was not needed. Revocation comes from the invoice's status, read on every GET and POST: a draft, a void or a client in Deleted gets 404. The amount is always the invoice's due amount, never the address's.
     - It cannot be enumerated: without the secret, a tag cannot be made.
   - **Pay page.**
     - GET asks Authorize.net for nothing. POST asks for a fresh `getHostedPaymentPageRequest` token at click time and auto-posts only a hidden `token` input to `/payment/payment`.
     - The request is in the reference's element order, with `showBankAccount:false`, `invoiceNumber` = our 20-character T-ref, and `merchantName` = the business only.
     - Every answer has no-store, noindex, no-referrer, `frame-ancestors 'none'` and DENY, and every value is escaped. Both the integration and e2e tests prove there are no inputs besides the hidden token, and axe passes.
   - **Webhook.**
     - The body is read as a stream with a 1 MB cap. The connection is found by the id in its path (pinned in admin-client-guard), and the signature is checked with that connection's own Signature Key in constant time.
     - Delivery is deduped on `notificationId` (seen before, done after, so an event that fails half way is applied again on the retry).
     - Every payment event is re-fetched with `getTransactionDetails`. A payment is recorded only when it is captured and has responseCode 1 (or `fraud.approved`); a held payment waits; a decline or `fraud.declined` is a failed payment.
     - The payment is recorded only when `order.invoiceNumber` names an invoice of ours, looked up before the write (EN160a). Refunds are matched through `refTransId` and counted once (`payment_refund_once` keeps a `refund:<id>` key, capped at the amount). A void is an absolute full refund. A failure answers 500 so Authorize.net retries.
   - **Refunds and voids.**
     - The choice comes from the live `transactionStatus`: a whole-amount void before settlement (a partial amount is refused before anything is sent), and after settlement a refund with the masked last four digits and `XXXX`.
     - `provider_request_begin/finish` sends each at most once. A lost answer is `ANET_OUTCOME_UNKNOWN` in LOST_CODES and is never retried. A read failure before the send is `reached:false`.
     - I checked the refund executor (executors.ts:425–442): it does not record refunds itself, so the webhook's additive count cannot double one.
   - **Connect.**
     - Owner or admin only, with a demo refusal. `authenticateTestRequest` and `getUnsettledTransactionListRequest` run first (E00011 gets its own words); a refusal stores nothing.
     - The keys go to Vault only, the Login ID is `account_ref`, and no key reaches a log: the integration `afterEach` scans every log for keys, form tokens, `/pay/` and card digits.
     - The webhook is made, or an existing one is switched back on; when Authorize.net refuses, the address to add by hand is shown.
   - **Database.** One new migration. It re-creates no function (send_gate and call_record are untouched). The five new functions are service-role only with `search_path=''` and explicit grants, there are no overloads, and the private tables are closed to every API role. pgTAP has 24 tests.
   - **EN10.** The existing stored-copy redaction is provider-agnostic: step.ts:951 replaces `rendered.payLink`, which comes from `{{invoice.pay_link}}`, so `/pay/` links are masked for status-only clients. I verified this.
   - **Plain words.** The card states that disputes are not tracked and gives the IP filter, Transaction Details and 24-hour key notes. The customer-facing copy never names a tool.

3. **Issues.**

   **Critical:** none.

   **Important:** none.

   **Minor** (fix now: M1–M6, all small):
   - **M1 — connect switches the default from Manual without telling the owner** (concern 8). `src/lib/actions/connections.ts:1808-1809`, `src/components/connection-controls.tsx:131`.
     - Switching is right for funding and credit-repair clients: it is their only card route (EN178), and the brief makes it Trifecta's default.
     - For other packs it differs from Stripe's connect, which never switches. The owner is not told, and live payment steps start making real links.
     - Fix: return `madeDefault` from the action (`chosen` touched a row, or the insert happened) and add "It is now the default payment provider." to the status line. Assert this in the existing integration test.
   - **M2 — Authorize.net's page and receipt show our `T…` reference, not the invoice number** (concern 4). `src/app/(public)/pay/[token]/route.ts:138`, `providers/authorizenet.ts:208`.
     - The reference must stay in `invoiceNumber` for mapping (EF/EN160a). But at click time the invoice row and its `number` are known.
     - Fix: select `number` in `lookup`, and send `description: number ? \`${number} · ${what}\` : what` (still ≤255).
   - **M3 — `?done` thanks the customer and says the payment "is being confirmed" for a void or draft invoice.** `src/app/(public)/pay/[token]/route.ts:96-99`.
     - Fix: check `payable` (or paid) before the `done` branch, so a non-open invoice gets the 404 words.
   - **M4 — the common test "a signed payment webhook marks the invoice paid and the deal won, with a timeline line" is not asserted for Authorize.net.**
     - `tests/integration/payments-authorizenet.test.ts:216` checks paid and the events only. The funding fee test has a deal, but on a funding pipeline, which payment_effects never moves.
     - Fix: give one `payable` invoice an opportunity on a plain pipeline, and assert `status: "won"` plus the stage_change activity.
   - **M5 — an unsigned request makes a Vault read before the signature is looked at.** `src/app/api/hooks/authorizenet/[connectionId]/route.ts:45`.
     - Anyone who knows or guesses a connection id can make the app read a client's Vault secret per request. Nothing leaks, but it is a needless secret read and an amplifier.
     - Fix: return 401 when `x-anet-signature` is missing or does not match `/^sha512=[0-9a-f]{128}$/i`, before `anetCredentials`.
   - **M6 — a correctly signed body that is not JSON, or has an odd `notificationId`, answers 400.** `route.ts:52,54`.
     - EN192 2 says 200 for every correctly signed event; a non-200 burns retries and finally switches the webhook off (verify row 36).
     - Fix: log the code and answer 200.

   **Carried** (concerns judged; for the controller to log):
   - **C1 — paying twice** (concern 2): two tabs or two clicks after Authorize.net's 120-second duplicate window, or a second payment while one is held for review.
     - Both are recorded truthfully and the invoice shows overpaid. Authorize.net has no way to cancel a hosted token.
     - Carry: in the sandbox, check whether `transactionSettings.duplicateWindow` (max 28800) in the hosted request blocks a same-card second payment without blocking a retry after a decline. Also an owner alert or task when an invoice becomes overpaid.
   - **C2 — paying a voided invoice inside the token's 15 minutes** (concern 3).
     - payment_effects records the money and leaves the invoice void (checked: the status branch skips `void`). The record is true, but nobody is told.
     - Carry: an owner task or alert when a payment lands on a void invoice. Nothing at Authorize.net can stop the token.
   - **C3 — no reconciliation.** Events sent while the keys are refused (E00007/E00011 answer 500), or after Authorize.net switches the webhook off, are lost after its ~4 days of retries.
     - Reconnect re-activates the webhook but does not replay missed events. No card shows "webhook inactive".
     - Carry: on reconnect, and in Task 89 health, list recent transactions (`getUnsettledTransactionList` / settled batch) and apply any with our T-ref.
   - **C4 — E00040 on a payment event is marked done.** `providers/authorizenet.ts:257`. If a transaction is briefly not visible to the details API, its payment is lost.
     - Answering 500 instead risks switching the webhook off for a truly unknown id.
     - Carry: decide after the release-note sandbox delivery.
   - **C5 — /pay/ POST has no throttle.** Each click calls Authorize.net with the client's keys. The token is required, so the abuse is bounded to link holders.
     - No shared limiter exists in the app. Carry with the first public-route limiter.
   - **C6 — reconnecting with a different account leaves the old account's webhook** (concern 9). It fails our signature (401) and Authorize.net switches it off.
     - Carry: on reconnect, remove our webhook with the old keys before storing the new ones.
   - **C7 — release-note sandbox checks:** the signature format, the BOM, the void payload id, and the refund transaction's `authAmount` (EN192 3).
   - **C8 — cherry-pick items:** the Task 89 `watched()` TODO (carry 10; `watched(` is not on this branch, checked), and migration 20261014090131 ordered after lane 2's.
   - Accepted as is:
     - `/pay/` links readable in stored copies for non-status-only clients (concern 5): the same as Stripe's links, and EN10 covers status-only clients only.
     - https APP_URL required to make links (concern 6).
     - Sandbox or live set per deployment (concern 7).
     - No dispute tracking (concern 10; the card says so).

4. **Assessment.**
   **Task quality:** Approved
   **Reasoning:** The money paths are sound: paid only from a signed, deduped, re-fetched responseCode-1 event on our own reference; refunds counted once; voids and refunds sent at most once; no card field; keys only in Vault. What remains is six small Minors (fix now) and carries that need a real sandbox or a later task.
