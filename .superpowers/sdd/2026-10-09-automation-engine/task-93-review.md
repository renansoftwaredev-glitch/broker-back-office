# Task 93 review (lane 2, base 5272b54, head f7f1515)

1. **Spec Compliance:** ✅ Every brief item is built: gate 1, call_record consent, CALL_TRIGGER_SMS, template text step, packs v5/ai-agency v8, recording, R2-1, R2-2, EN189, the COUNSEL_HOLD wording, modules.ts and the lawyer-packet carry (progress.md line 204).
   ⚠️ Not verified:
   - Test counts (test:db 4775, unit 4735, int 472, e2e): not re-run, per the rules.
   - Real Twilio behaviour, verify rows 7 and 11: recording with several `<Number>`s ringing at once, playing dual-channel media with the Auth Token, and the RecordingSource value in a live callback.
   - The missed-call reply's email fallback has no test.

2. **Strengths.**
   - **send_gate** was diffed against its newest body (20261013131014_calls.sql). It differs in exactly two places:
     - Gate 1 now lets through a transactional text whose workflow has `trigger_kinds` that are not empty and only `call.missed`.
     - `v_first` now counts only `sent`, `delivered` and `demo`.
     Unchanged: `c_counted`, the caps, every other gate, `p_send_anyway` (it still skips only CLOSED_DAY), `search_path`, and the revoke.
   - **call_record** (055344 and 055346) is the calls.sql body plus the consent insert and the two recording fields, nothing else. The insert sits inside the "first time unanswered" branch, so it runs once per call. It writes `sms / transactional / granted / missed_call / "call <id>"`. It is skipped when the caller's latest SMS consent of any purpose is revoked or the number has an unlifted suppression.
   - **The publish check** uses the same rule as gate 1, on both sides (`missedCallOnly`, publish-check.ts:82, 149). There are unit tests for the allowed case, marketing, and mixed triggers.
   - **number_calls_set** is dropped and re-created with two trailing defaults (null keeps the stored value). Grants are restated, and pgTAP pins the new regprocedure, so no overload is left. `record_notice` is checked as 1–200 characters after btrim in the database and in zod, and the `.refine` refuses "recording on with a blank notice" in plain words.
   - **Recording follows the verify file.**
     - `<Say>` with the notice comes before `<Dial record="record-from-answer-dual" recordingStatusCallback… Method="POST" Event="completed">`, rows 1–4 and 10.
     - The text is escaped.
     - DialVerb goes to `recording_ref` and anything else to the voicemail.
     - Playback uses only the member-checked RLS route (`?part=recording`; 404 before Twilio is asked).
     - Retention matches voicemails: `calls_trim` deletes the row, and nothing else holds `voicemail_ref`.
   - **R2-1:** `watched(..., false)` on the three Twilio routes.
     - The streak is cleared only after a signed request has been handled: inbound after `receiveTwilioText` gets past the signature check, status in `handled()` after the signature, voice when the inner step answers 200.
     - Junk 200s (no Messaging Service, a bad `m`, a Deleted client, a signed post with no CallSid, fallback) leave the streak alone.
   - **R2-2:** a two-line change on the 054604 body (identical to feat 090204). `continue when v_alerted is not null` alerts a held-back problem once, after its cooldown. pgTAP covers held, alerted and only-once.
   - **The pgTAP file text_back.test.sql** checks:
     - gate 1, both directions
     - quiet hours, including with send_anyway
     - DND, the owner's pause and A2P
     - STOP and revoked consent: no consent row
     - the funding client's gate 2a: SMS_CONTENT_CLASS and SMS_PROVIDER_NOT_ALLOWED
     - EN189, both ways
   - The UI words are plain ("We text callers you miss: …", "Callers hear '…' first"). The checkbox has an `aria-describedby` hint.

3. **Issues.**

   **Critical:** none.

   **Important**
   - **I1. The text step is first, so it delays the alert and the call-back task.**
     - Where: packs/shared/workflows.json:281–294 (`n_sorry001` before `n_alert001` and `n_callbk01`).
     - What happens: a gate *hold* parks the run on the send step (step.ts `gateDecision` → `hold`). Holds include QUIET_HOURS, CLOSED_DAY (the gate applies it even with `pause_on_closed_days: false`), ZONE_NEEDED (24 h for a caller whose zone cannot be inferred) and the caps. During a hold the in-app alert and "Call back …" task do not exist until the hold ends.
     - Example: a call missed at 21:30, or one that falls outside the NY∩LA window for a contact made from a call with no zone, alerts staff only the next morning. Under `reentry: after_end`, every further missed call from that caller overnight starts nothing.
     - Why it matters: this is a regression of Task 83's immediate alert and task.
     - Fix: move `n_sorry001` after `n_callbk01`, before the 20-minute wait. Update the content test shape to `["0:internal_notice", "0:create_task", "0:send_sms", "0:wait"]`. Add one integration case: a missed call during quiet hours gives the alert and task now, and the text is held.
   - **I2. The missed-call reply should be text-only.**
     - Where: packs/shared/workflows.json:288–291 (`email_fallback`).
     - What happens: the gate gives `fallback: 'email'` for OPTED_OUT (STOP or revoked), DND on SMS, NO_CONSENT, A2P_NOT_APPROVED and the funding gate-2a codes. So a caller who texted STOP, or whose SMS DND is on, and who has an email on file, is emailed "Sorry we missed your call" instead. The same happens for every caller with an email while A2P is pending, and for funding clients' callers.
     - Why it matters: this reply rests on the call as consent for a text. EN179 says opt-outs and DND are respected, and an email substitute after STOP goes against that, and against the caller's expectation.
     - Recommendation: drop `email_fallback` from this step. Exempt `missed_call_text_back` by name in content.test.ts:1047 ("every text … has an email fallback"; the count becomes `packs.length * 10` texts with a fallback). A block then goes on, because `on_fail: continue` and OPTED_OUT/DND already "go on". The alert and task still happen.
     - If Renan wants an email while A2P is pending, that is a separate, explicit choice, not the default.

   **Minor**
   - **M1. A later grant of another purpose can override a transactional revocation.**
     - Where: 20261014055346_call_recording.sql:79–86 (and 055344:211–218).
     - What happens: the skip test reads the latest SMS consent of *any* purpose. Take a contact whose transactional SMS consent was revoked and who later granted marketing SMS. They get a new transactional `granted` row, which gate 3 (latest *transactional*) then honours.
     - Fix: also skip when the latest `sms/transactional` consent is `revoked`.
   - **M2. The STOP line is added only to a contact's first text that went (`v_first`).**
     - What happens: a returning caller's reply carries no STOP line, yet the card says "(with how to stop texts)" (spec.ts:52).
     - Fix: put "Reply STOP to opt out." in the template body. `contentCheck` never doubles it. A text sent on call consent alone then always carries the way out.
   - **M3. The publish check lets a Missed-call-only workflow hold any number of transactional texts, after any waits** (report concern 4).
     - Suggestion: allow one `send_sms` in such a workflow, before any wait (publish-check.ts:149). Otherwise carry it.
   - **M4. The `missed_call` consent is a general transactional SMS consent.**
     - What happens: it also lets other transactional workflows and a member's one-off texts reach the caller, and it is written even when the "Answer a missed call" workflow is off. This matches the brief.
     - Action: add the scope question to the lawyer-packet line ("call consent used for other transactional texts").

   **Merge (for the controller, not against the implementer).** Lane 2 sits on feat bce3356. Feat is now at the newest migration 20261014121639_approvals.sql and already has Task 89 as 090200–090204.

   | Function Task 93 re-creates | Lane 2 body built from | Newest body on feat/automation-engine | What the merge must do |
   |---|---|---|---|
   | `private.health_check()` (055341) | 054604 (= feat 090204, identical) | **20261014095729_authorize_net_webhook_health.sql** (adds `authorize_net` to the N3 delete, "Authorize.net" naming, its "what to do") | **Re-create from 095729** with only R2-2's two lines (`v_alerted timestamptz` instead of `v_new`; `returning h.id, h.alerted_at …; continue when v_alerted is not null`). Lane 2's body would silently drop Authorize.net's health lines. |
   | `private.send_gate(...)` (055344) | 20261013131014_calls.sql | 20261013131014_calls.sql (no newer; 055449 and 121639 say "not touched") | Lane 2's body is right. Re-stamp only. |
   | `public.call_record(bigint, jsonb)` (055344, 055346) | calls.sql | calls.sql (no newer) | Lane 2's body is right. Re-stamp only. |
   | `public.number_calls_set(...)` (055346, signature change) | calls.sql | calls.sql (no newer) | Lane 2's body is right. Re-stamp only. No other caller on feat. |

   - Re-stamp 055341, 055344 and 055346 after feat's newest (now 121639). Left as they are, they sort before 055449–121639. On a fresh database, 055341's `create or replace private.health_check` would then come before feat's `create function private.health_check()` in 090200, which fails, and staging would need an out-of-order push.
   - Bring only b64af57, 7857f00, 606691f and f7f1515. Lane 2's Task 89 commits and 054600–054604 are already on feat as 090200–090204.
   - Expected text conflicts (small, both sides kept):
     - describe.ts: the CALL_TRIGGER_SMS line next to APPROVAL_TIMEOUT_JOINS
     - publish-check.ts: Task 32's `inApprovalTimeout` import
     - webhooks.ts: header comment
     - connections-panel.tsx: Authorize.net imports
     - connections.ts and publish-check.test.ts
     - database.types.ts: regenerate with gen:types
   - Packs on feat are still v4/v7, so the v5/v8 bump applies cleanly.
   - Pending carry → Task 92: R2-1 for Authorize.net, so its anonymous 200s do not clear the streak.

4. **Assessment**
   **Task quality:** Needs fixes
   **Reasoning:** The gates, consent, recording and R2 work are correct and every function body traces exactly to its newest source. But the text step placed first delays the existing missed-call alert and call-back task whenever the gate holds (I1). The reply's email fallback also reaches callers who stopped texts (I2). Both are small template and test changes. At the merge, health_check must be rebuilt from feat's 095729.
