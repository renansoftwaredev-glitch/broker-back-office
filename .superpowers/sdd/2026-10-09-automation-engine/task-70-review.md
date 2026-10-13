1. **Spec Compliance:** ✅ The brief as amended by EN131–EN135 and carries 1–14 is met. There is no inbound route and no `ghl_sms` preset; a guard test pins both. Inbound texts come from the `ghl_sms_inbound` export poll, which pages within a bound and a time budget and dedupes by GHL message id. The send body follows the v3 required set, is tried once, and a lost outcome is `GHL_TIMEOUT`, recorded as unknown and never re-sent. A GHL DND (true, active or permanent) sets a `contact_dnd` 'ghl' row plus `GHL_DND` and never calls `sms_opt_out`. A2P is confirmed by hand through `ghl_a2p_confirm`, and 30034 maps to `GHL_A2P_UNREGISTERED`. Our own opt-out line is kept, and nothing calls `sms_opt_in`. Carry 28b M4 is met because the import turns a switch on only when it records a new revoked consent. Gate 2a and gate 5 are unchanged: I checked the newest `send_gate` in `20261013045153_contact_dnd.sql`. It still allows only `sms_provider = 'ghl'` for status-only clients, only for transactional status, document, stip and appointment texts, and gate 5 counts an approval only when `a2p_provider = sms_provider`. Deleted clients are skipped: I checked `engine_claim_polls` in `20261012170749_client_trash.sql`, which filters `cl.deleted_at is null`. No function was re-created.
   ⚠️ Could not verify (each needs GHL's own answer, and none is documented):
   - whether a real send accepts `status: "pending"`;
   - whether the export takes an ISO 8601 `startDate`, and whether that bound is inclusive;
   - whether `dateAdded` is an ISO string;
   - whether 30034 ever shows up in a send's error answer;
   - how GHL handles a `toNumber` that differs from the contact's own phone;
   - whether private-integration calls count against the 100-per-10-seconds limit.

   The mock accepts both ISO 8601 and millisecond dates, so the tests do not settle the date format.

2. **Strengths.**
   - **The line between the reads and the send is exact.** In `ghlSmsSender` the reads are in their own `try`: the `sync_map` read, the contact read, the upsert, `getContact`, the DND check and `contact_dnd_auto`. Any failure there is re-thrown with `reached=false`. `sendSms` sits alone in a second `try` and keeps `toProviderError`'s classes.
   - **No retry can repeat a send.** `request()` marks a POST that was sent and then lost as `repeatable=false`, which maps to `GHL_TIMEOUT` (reached, so unknown). Only a call that never left, because the deadline had passed, is `GHL_UNREACHABLE`. `classify()` keeps a 4xx before a pre-send error as permanent or auth. A retry after cc3a076 can only follow a failed read or upsert. The upsert matches on phone, so repeating it creates no duplicate contact. The integration test shows a pre-send 503 sends nothing and frees the step.
   - **The GHL_DND path cannot loop.** It frees the step with `engine_hold` and its release option, so the gate blocks the text as DND and the email fallback applies. A second GHL_DND fails the step for good. This is the right reading of "fallback/on_fail apply" (Deviation 2), and the test covers the email fallback with no suppression and no revoked consent.
   - **`toNumber` is the number the gate checked**, so a GHL contact with a different phone is never texted at that other number.
   - **Secrets and personal data stay out.**
     - The token is read for each call and is never copied.
     - The upsert sends only phone and first name, never a DND field (verify row 16).
     - Every log line carries a code and ids only, and the integration test checks that no log line holds the token, the phone or the text.
   - **The cursor holds through failures.** `engine_poll_done` keeps the old cursor when a poll fails, so a failure part-way re-reads its pages and the duplicates are dropped. The "more" cursor fix stops a burst of more than 1,000 texts from being re-read forever.
   - **`ghl_a2p_confirm` is built correctly.** It is a definer with `search_path=''`, runs `require_client_admin` then the aal2 check, and restates its grants. It refuses a client that does not text through GHL, so a Twilio approval is never overwritten. The pgTAP file has the guard block and 13 assertions.
   - **The UI meets the rules:** two clicks to turn on, focus is managed, every form uses `method="post"`, and status and errors are announced. Funding and credit clients can never pick Twilio, and both the UI and `saveSendingRules` enforce this.

3. **Issues.**

   **Critical:** none.

   **Important**
   - **An opt-out read late by the poll can still trigger a confirmation text.**
     - **Where:** `src/lib/connectors/ghl-sms/inbound.ts:64`.
     - **What:** the poll calls `handleInboundSms` with no received time and no `optOutType`. For an opt-out phrase (not a keyword), `confirm()` in `sms-inbound.ts:137-141` always sends a confirmation text. For a keyword it sends one when `stop_confirmation` is on. With GHL that text goes through `ghlSmsSender`. GHL sets DND only for keywords (verify row 17), so a phrase opt-out is not blocked by the pre-send DND read.
     - **Why it matters:** the poll normally reads a text 0–6 minutes after it arrives (every 5 minutes plus up to 1 minute of jitter). After a stretch of poll failures, an invalid connection followed by "Turn on again", or a Restore from Deleted, the cursor is kept and the poll catches up on texts that are hours or days old. Each of those opt-outs then gets a text sent to someone who asked to stop, long after they asked. The FCC's 2024 consent-revocation rule allows one confirmation text only within 5 minutes. That is a compliance exposure for funding and credit clients, and it is the one path in this task that texts a person who opted out.
     - **Fix:** pass GHL's `dateAdded` into `handleInboundSms`, or a flag, and skip `confirm()` when the text is older than about 4 minutes. A simpler fix is to pass an `optOutType` for poll-sourced texts so the poll never sends a confirmation, since GHL handles its own STOP. Add an integration test: a "please stop texting me" read more than 5 minutes after it arrived records the suppression and sends nothing.

   **Minor**
   - **30034 is matched before the status is checked.**
     - **Where:** `src/lib/connectors/ghl-sms/sms.ts:31`.
     - **What:** the 30034 check runs before the status checks, so a 5xx or a 2xx-invalid answer whose text contains 30034 becomes status 401.
     - **Why it matters:** status 401 means auth, so the step is held as `CONNECTION_INVALID`, and `engine_hold` always frees a `CONNECTION_INVALID` step. A send whose outcome is unknown would then be sent again after "Turn on again". It is unlikely, but it breaks at-most-once.
     - **Fix:** apply the 30034 mapping only when `400 <= status < 500`, and add a unit test row for a 502 carrying 30034 that stays `GHL_HTTP_502` and unknown.
   - **The throttle does not limit anything (carry 6 is met in name only).**
     - **Where:** `src/lib/connectors/ghl-sms/sms.ts:61`.
     - **What:** each send and each poll builds its own `createThrottle()`, so its window only ever holds that one call's 2–4 requests.
     - **Why it matters:** a tick full of sends, plus the poll, plus the sync worker's own 80-per-10-seconds limit, can go past GHL's 100 per 10 seconds. A 429 is safe (`rate_limit`, nothing sent, and the wait counts against the client's budget), so this costs throughput and can pause the sync job.
     - **Fix:** keep one throttle per location for the whole process, or add a `ponytail:` comment naming the limit and the upgrade path.
   - **A poll can get stuck without making progress.**
     - **Where:** `src/lib/connectors/ghl-sms/inbound.ts:55-69`.
     - **What:** if `dateAdded` is not something `Date.parse` can read (its format is undocumented), or a page that stops at the bound is all one timestamp, `latest` never moves. A "more" cursor then re-reads the same first 1,000 texts forever, and later STOPs are never read. Separately, if the deadline stop happens before page 0, the poll writes a "more" cursor at `since.at`, which drops the 2-minute overlap for that read.
     - **Fix:** throw `GHL_ANSWER_INVALID` when a page that is not empty yields no readable time, or when a "more" read ends at the same `at` it started from. When nothing was read, return the incoming cursor unchanged.
   - **A poll that keeps failing is never shown to the owner.**
     - **Where:** `src/lib/connectors/ghl-sms/spec.ts:49-55` and `connections-panel.tsx`.
     - **What:** a poll failure that is not an auth error (for example, GHL rejecting the ISO `startDate` with a 4xx) leaves the connection `connected` with `last_error_code` set. `ghlTextingMissing` reads only the status, so the card says nothing.
     - **Why it matters:** sends keep going while replies and STOP texts stop being recorded, and the DND read is the only backstop.
     - **Fix:** when the status is `connected` and `last_error_code` is set, show one sentence such as "GoHighLevel did not return this client's replies; texts still go out".
   - **`confirmGhlA2p` does not check the member first.**
     - **Where:** `src/lib/actions/connections.ts:1044`.
     - **What:** unlike the brief's "requireClientAdmin first", it goes straight to the RPC. The definer does refuse staff (CR007), so this is not a hole.
     - **Fix:** call `requireClientAdmin(supabase, userId, client)` before the RPC, so the action works like the others and gives the same refusal words.

4. **Assessment**
   **Task quality:** Needs fixes
   **Reasoning:** The send path keeps at-most-once delivery and the rulings are applied faithfully. However, the poll can send a confirmation text to someone who opted out minutes, hours or days after they asked to stop. That compliance gap must close before GHL texting is trusted for funding and credit clients. The 30034 mapping that comes before the status check is a small one-line at-most-once fix that belongs in the same change.
