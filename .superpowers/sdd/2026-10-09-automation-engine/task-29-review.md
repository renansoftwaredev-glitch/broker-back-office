1. **Spec Compliance:** ✅ The brief as amended by Rulings EN123 to EN126 and carries 1 to 13 is met. Every step is guided, and only GET status reads exist. `a2pStatus` follows EN124: VERIFIED campaign, sole-proprietor identity, DELETION_* note. `A2P_FEES` matches EN125 and verify rows 42 to 46 (1950/200, 1950/150, 6100/1000), with "checked 2026-10-12" and the notes on rejection still costing and on resubmissions. reviewA2p has the EN126 adjustments, and the content-class gate is in place. `A2P_CODES` follows rule 11: 30942 to 30962 cannot be resubmitted, plus 30915, 30914 and 30918. The status set (`a2p_status_set`) is service-role only, writes `a2p_provider 'twilio'`, emits once per change to the client and to the alert client's deal, and nothing for a Deleted client. The `agency_a2p_status` template, the onboarding deal, staff isolation and the guards are all present. One spec point is only partly enforced: "Fix and resubmit reopens only the fields those codes name" (Important 1).
   ⚠️ Could not verify:
   - The `lenders.spec.ts:74` failure being unrelated. I did not re-run the suites, by instruction.
   - The `CONSOLE_PAGES` addresses ([A], not on the verify list).
   - Whether Twilio's GET returns records made in the Console (verify row 11 is NOT FOUND; the by-hand fallback covers it).
   - Live fee figures after 2026-10-12.
   - The content-class keyword list ([A], lawyer packet).

2. **Strengths.**
   - **`safeGet`.** It really is Task 12's guard. I checked `net.ts:63-160`: one shared request path; https on 443 only; literal IPs checked; every DNS answer checked by the `lookup` guard, with the socket pinned to that answer (safe against DNS rebinding); `agent: false`; GET with no body; at most 64 KB kept (`subarray(0, maxBytes - read)`, then the stream is destroyed); a 3xx comes back with its Location and is never followed; failures come back as codes only. Fetched page text is used only for regex checks and never sent back to the browser, so the request is blind.
   - **Staff isolation and the form.**
     - SELECT, INSERT and UPDATE policies on `admin_client_ids()`. Members get column grants on `form` and `brand_type` only.
     - pgTAP proves:
       - staff, other agencies and admins without MFA read nothing;
       - staff cannot write the form;
       - members cannot write `brand_status` or `fees_accepted_at`.
     - `a2p_registrations` is added to `pg_temp.admin_only()` and to the rls/schema matrices.
     - The connections panel shows staff only `messaging_settings.a2p_status` in words.
   - **EIN and representative never in logs, errors or audit rows.** Every `console.error` in the new code carries a code, a step or a client id. Errors go through `dbFailure`/`fail`. `a2p_registrations` has no audit trigger. The emitted payload holds only `status_label`. The integration `afterEach` asserts that no log line holds the Auth Token or the EIN.
   - **SQL.** The new definer has `search_path=''`, is owned by postgres, and has execute revoked from public, anon and authenticated and granted to service_role only. Labels are bounded and statuses checked (22023). The alert-client join checks the deal belongs to the alert client and that the alert client is not Deleted. No existing function is re-created; `send_gate` is untouched. The second migration adds a column instead of editing the committed one.
   - **Billing.** `saveClientBilling` checks the onboarding deal belongs to the agency's alert client through the member's own session, so another agency's deal cannot be linked.
   - **Connect.** Reconnecting the same account reads the registration back at once. Connecting another account resets the account-bound fields and keeps the form. This is a sensible fix for the Task 27 concern.
   - **Tests.** The brief's tests are present by name, plus integration tests for the reconnect and the by-hand path. The mock refuses and records POSTs, so "nothing filed by API" is really asserted.

3. **Issues**

   **Critical:** none.

   **Important**

   1. **A Fix and resubmit can reopen the brand type and the EIN path with no new fee tick.** Where:
      - `src/lib/actions/connections.ts:653` (`reopenOf`), `:749-760` (`saveA2pForm`) and `:796-800` (`submitA2p` on a resubmit);
      - `src/lib/connectors/twilio/a2p-checks.ts:515` (an unknown code reopens `A2P_FIELD_KEYS`);
      - `src/components/a2p-form.tsx:326,338` (the fee box is hidden while `reopen` is set, and "Resubmit" needs no tick).

      **What:** A rejection with no code (set by hand) or with an unknown code reopens every field, including `has_ein`, `brand_type`, `legal_name` and `ein`. The integration test at line 440 asserts this: `reopen.length > 30` after a campaign-only rejection on an APPROVED brand. The owner can then change, say, Low Volume Standard to Standard. The fee line is not shown again and not re-ticked. The brand step's guide then says "register the brand as Standard (…)", where Twilio charges $46 + $15 and $10 a month against a tick for $19.50 and $1.50.

      Also, once Fix and resubmit has cleared `rejection_codes`, the status is still `rejected` (brand or campaign still FAILED until the Console resubmission). From then on `reopenOf` returns every field, so the server's "only the reopened fields change" check lets every field through until the step is marked again.

      **Why:**
      - Money accuracy: the figures the owner accepted (`fees_accepted_at`/`_by`) no longer match what will be filed.
      - A brand's type cannot be changed by a resubmission at all. 30915 is ruled "new brand type, not an edit".
      - It defeats the brief's "reopens only the fields those codes name".

      **Fix:**
      - Never reopen `has_ein` or `brand_type` on a resubmit. Changing either is a new registration that needs a new fee tick; reset `fees_accepted_at`, as `a2pAfterConnect` does.
      - When there is no code or an unknown code, reopen only the rejected step's own fields: the brand fields for a FAILED brand, `TEXT_FIELDS` plus the URLs and boxes for a FAILED campaign.
      - Compute the server's allowed set from the rejected step, not from the (cleared) code list. Or keep the reopened set in the row.
      - Optionally store the accepted `brand_type` (or the cents) with the tick, so a later mismatch can be refused.
      - Add one integration test: a by-hand rejection cannot change `brand_type`.

   **Minor**

   1. **`src/lib/connectors/twilio/a2p.ts:43-49` (`A2P_SITE_BASE_URL`), the named risk.**
      - **Who can set it:** only the deployment's environment can. No user input reaches it.
      - **What it exposes:** every site read goes to that one fixed host, and the client's website and privacy URLs travel as `?url=` to it. Whoever controls that host decides what the review sees, so it could pass or fail every privacy check. It is not an SSRF primitive, because the destination is fixed and user URLs never pick the host. This is the same trust level as `TWILIO_BASE_URL` (`client.ts:14-16`), which would carry Auth Tokens.
      - **Fix:** refuse the override when the deployment is production (for example `VERCEL_ENV === "production"`), or `console.warn` once when it is set. Do the same for `TWILIO_BASE_URL` at that time.
   2. **`supabase/migrations/20261013060609_a2p.sql:81-84`.** `a2p_status_set` always writes `a2p_provider = 'twilio'`. The Twilio server actions have no pack guard: `twilioClient` checks only `client_id`, and hiding the card is UI only. So an owner of a funding or credit client (sms_provider `ghl`) who calls the actions directly could flip gate 5's provider and block their own GHL texts.
      - **Fix:** refuse the A2P actions (and Connect, a Task 27 gap) for packs in the Twilio card's `hiddenForPacks`.
      - **Or:** leave `a2p_provider` alone in SQL when `sms_provider` is not `'twilio'`.
   3. **`src/lib/actions/connections.ts:898+` (`setA2pStatusByHand`).** Ruling EN123 allows the owner's "Approved" to open gate 5. The change goes through the service role, though, so `audit_settings` on `messaging_settings` records no actor, and nothing stores who declared it.
      - **Fix:** keep `status_set_by` and `status_set_at` on the row, or add an audit row naming the member, so a self-declared approval can be traced.
   4. **Disconnect and another-account Connect do not tell the agency's deal.** Both reset gate 5 directly, without `a2p_status_set`: `connections.ts:415` and Task 27's Disconnect. The agency's deal keeps "Approved" while texts are blocked. This is reported as a concern.
      - **Fix (later task):** route both resets through `a2p_status_set(…, 'not_started', 'Not started')`.
   5. **`a2p-checks.ts:561` (prefill opt-in).** The prefilled opt-in states a fact the platform does not hold: "tick an unticked box on [name]'s website form". The owner can edit it, but the review cannot catch an untrue claim, and carriers check it (30909/30924).
      - **Fix:** word it as a placeholder to confirm, for example "[Describe where customers give their number …]". Or flag it in the problem list until the owner edits it.
   6. **`a2p-checks.ts:109,115` (content-gate false positives).** These hits are blocking, with no override:
      - A direct lender (the 30895 path) whose samples say "loan offer" hits `loan_marketing`.
      - A restaurant whose samples mention "wine" or "beer" hits `alcohol`.

      The words tell the owner to reword. That is acceptable under the brief, and already in the lawyer packet [A], but worth one test each so the behaviour is deliberate.
   7. **No resubmission counter.** `feeNotes` says up to three brand resubmissions are free (verify row 49: the fourth returns 21724 and "may incur a fee"), but nothing counts them. Add a count to `steps.brand` and a line once it reaches 3.

4. **Assessment**

   **Task quality:** Needs fixes

   **Reasoning:** Security is sound: `safeGet` applies Task 12's guard, the form is admin-only, and the EIN never reaches logs or audit rows. But a no-code or unknown-code Fix and resubmit can change the registration type, and so the fees, without showing or ticking the fee line again, and the server's "reopened fields only" rule stops holding once the codes are cleared. On a money path, that must be fixed before this task can be trusted.
