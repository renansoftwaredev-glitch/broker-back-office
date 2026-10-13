### Finding Verdicts

All six findings are fixed (fix base f51fa03, head 6525b42). I read the fix diff in one pass and made focused checks outside it, listed under New Breakage. I re-ran no tests.

- **C1 (sends past the 24-hour key life): ADDRESSED.**
  - **Recorded only on a reached try.** `step.ts` (diff lines 275–281): `unclear` is true only under `idempotent_key` when the try may have reached Resend (a non-ProviderError, or `reached`). Only then does the TRANSIENT hold pass `keyFirstAt = now`.
    - 429s, 401/403 and 409 in-flight (`reached=false`) send nothing; the unit test checks that a 429 passes `p_key_first_at: null`.
    - A 408 or 425 (`reached=true`) also records a time. That is cautious, and harmless.
  - **Kept across every hold and release.** `engine_hold` (migration 20261013105546, diff lines 517–519) adds `key_first_at` only when it is absent, so the earliest time stays.
    - I checked every SQL statement that rewrites `enrollments.wait`.
    - `engine_hold`, `engine_claim` (`wait - 'late'`) and every `engine_match_events` version (`wait || patch`, fixed keys only) keep it.
    - A release deletes only the step_run; `wait` is untouched.
  - **Cleared when the step ends.** `private.engine_advance` (20261011050741_engine_steps.sql:139, 163) rebuilds `wait` from `p_next`, so `key_first_at` is dropped. The one exception is `enrollments_act`; see the Minor below.
  - **Members cannot forge it.**
    - Members have `select` only on `public.enrollments`, granted to authenticated in 20261011050731_engine_tables.sql:278; writes are service_role only.
    - `engine_hold` keeps execute for service_role only (diff lines 527–529).
  - **The 23-hour check runs before every Resend send.** `step.ts` (diff lines 305–310) checks the age after the gate and before `email.send`, so it also covers the first try after a release, a SEND_WINDOW hold, a CLOSED_DAY hold, a reconnect or a quota hold.
    - Past `IDEMPOTENCY_SAFE_MS` (24 h minus 1 h) the step finishes `unknown` with `IDEMPOTENCY_KEY_EXPIRED`, goes to the next node, and sends nothing.
    - The transient branch now counts from `key_first_at` (diff line 276), not `first_failed_at`.
    - A unit test covers a gap over 25 hours (not sent, unknown), one of 22 hours (sent once under the same key) and the edge case.
- **I1 (missing connect audit): ADDRESSED.** `connections.ts` (diff lines 90–93) writes `connected_by` only when the domain can send and the stored status was not `connected`, so the trigger audits once. The integration test asserts exactly one `connection.connected` row (provider only, owner as actor) after the pending-to-verified path, and none from a second check.
- **M1 (reused key marked failed): ADDRESSED.** `errors.ts` (diff lines 149, 157): `LOST_CODES` is checked before `PERMANENT_CODES`, so `RESEND_KEY_REUSED` reads `unknown` and the run goes on. A unit test asserts there is no `engine_apply` (no on_fail).
- **M2 (wrong words for a 403 key): ADDRESSED.** `spec.ts` (diff line 422): any 403 except `RESEND_DOMAIN_NOT_VERIFIED` reads "This key is turned off in Resend." Covered by unit tests for `invalid_api_key` and a 403 with no body.
- **M3 (unmatched complaints dropped): ADDRESSED.** `resend_event` (diff lines 557–572), re-made from its newest body (20261013100629). I compared the bodies by eye: only the unmatched branch is new, and the grants are restated.
  - **Inside the client.** The address match uses `k.client_id = p_client_id`; the pgTAP test shows another client's contact with the same address is untouched.
  - **Once per event.** `engine_event_add` runs before the insert, so the same event again is a duplicate with nothing written twice.
  - **Other unmatched events.** They stay `unknown` and write nothing.
- **M4 (enabled flag ignored): ADDRESSED.** `route.ts` (diff lines 33, 38) reads `enabled`; a switched-off endpoint answers 200 and writes nothing. Covered by an integration test.

### New Breakage in the Fix Diff

- **The engine_hold re-make is clean.**
  - The body is the newest one (20261011050743_engine_steps_lease.sql; no later migration defines `engine_hold`), with only the `|| key_first_at` merge added.
  - The new `p_key_first_at` argument defaults to null, so every existing caller behaves as before: Gmail, Twilio, GHL, gate holds, SEND_WINDOW and GHL_DND.
    - The TS `hold` sends `null` unless a time is given.
    - No SQL function calls `engine_hold` (only the pgTAP files do, with positional arguments that still resolve).
  - The old 9-argument version is dropped, so PostgREST has no overload clash.
  - The grants match the original (20261011050742_engine_steps_fixes.sql:706–708): revoked from public, anon and authenticated, granted to service_role. The owner is postgres, from the migration.
- **Minor: `key_first_at` outlives the key it times in one case.** The migration comment says `key_first_at` "lasts exactly as long as the step's key". That is not true for a person's Retry.
  - `private.enrollments_act` (newest: 20261011175741_workflow_trash.sql:166–176) bumps `visit_no`, which makes a new step key, but keeps `e.wait` unless the step finished done or unknown.
  - So after a run fails while `key_first_at` is set (for example a reached 5xx, then a 401 and a 72-hour CONNECTION_INVALID wait that runs out), an owner's Retry acts differently by age:
    - within 23 hours it sends under a new key, so nothing protects against the earlier try that may have gone;
    - after 23 hours it is refused as `IDEMPOTENCY_KEY_EXPIRED`, a key it never used.
  - Neither path sends twice by itself, but the behaviour is inconsistent and the comment is wrong.
  - **Fix (pick one):**
    - strip `key_first_at` in `enrollments_act` when it bumps the visit, and treat the Retry as the person's choice, as Gmail's INTERRUPTED does; or
    - keep it deliberately, and in `sendMessage` treat any `key_first_at` from an earlier visit (store `key_visit` beside it) as `unknown`.
  - Either way, add the "the step's end clears it" assertion that the header of `resend_fixes.test.sql` promises but never checks; today it has only the "earliest kept" test.

### Out-of-Scope Observations

- **A sender switch can still send twice.** This comes from round 0's release design, not from this fix. The step's sender is chosen per try: `delivery` and `keyAt` are read only when `provider === "resend"` (step.ts, diff line 305).
  - If a Resend try reached Resend with an unclear outcome, the step is released and `key_first_at` is set.
  - If the owner then switches "Send email through" to Gmail before the next try, that try sends through Gmail with no check. The contact can get the email twice.
  - One-line fix: in `sendMessage`, when `keyFirstAt(ctx) !== null` and the current sender is not the one that took the key (not `resend`), finish `unknown` (`IDEMPOTENCY_KEY_EXPIRED` or a new code) instead of sending.
  - This happens only when an owner acts in the middle of a retry, so it is rare, but it is a path to a duplicate send. I recommend it as a carry.

### Verdict

**Task quality:** Approved

**Reasoning:** C1, I1 and M1–M4 are all fixed, with tests, and the `engine_hold` and `resend_event` re-makes keep every existing caller and grant as before. One Minor is open (`key_first_at` survives a person's Retry, and the comment overstates its scope), plus the out-of-scope sender-switch path; both are small follow-ups and need not block.
