### Finding Verdicts

Both findings are fixed (fix base 6525b42, head 950c47a). I read the whole fix diff (256 lines) and made the focused checks below. I re-ran no tests.

- **Re-review-1 Minor (`key_first_at` survived a person's Retry, and the comment was wrong): ADDRESSED.**
  - **Retry and Skip now drop it.** `supabase/migrations/20261013110850_resend_fixes_2.sql:70` makes the wait for Retry/Skip `e.wait - 'key_first_at'` (Skip already used `'{"skip": true}'`). Both start a new visit, which is a new step key, so the old key's time goes with it.
  - **Nothing else carries it to a new key.** Only two functions bump `visit_no` today (`git grep "visit_no = .*visit_no + 1"`):
    - `private.engine_advance` (20261011050741_engine_steps.sql:161) rebuilds `wait` from `p_next` and copies only `fired`, `event_id` and `stop`;
    - `private.enrollments_act`, which now drops it.
  - **The wrong comment is corrected.** The new migration's header (lines 2–6) corrects the 20261013105546 comment.
  - **Tests.**
    - pgTAP `resend_fixes.test.sql:63–74`: the owner's `enrollment_retry` (as authenticated, aal2) leaves no `key_first_at` on visit 2.
    - The same file checks the promised "the step's end clears it" through `engine_apply` to the next node.
- **Out-of-scope path from re-review 1 (sender switch after a try that may have gone through Resend): ADDRESSED.**
  - `src/lib/automation/step.ts` (fix diff lines 48–53): for any email step whose run carries `key_first_at`, a sender that is not Resend now finishes `unknown` with `SENDER_CHANGED` and moves to the next node, never sending.
  - Resend itself still gets the 23-hour check (`IDEMPOTENCY_KEY_EXPIRED`).
  - The check sits after the gate and before `email.send`, so it covers every try after a release.
  - Unit test `step.test.ts` (fix diff lines 231–245): a Resend 500, then a try with Gmail chosen. Gmail is not called, and the step ends unknown with `SENDER_CHANGED`.

### New Breakage in the Fix Diff

None found.

- **enrollments_act is re-made from its newest body.** The definitions are, in order: 20261011050733, 050734, 050745, 050746, 050747 and 20261011175741; the newest before this one is 20261011175741_workflow_trash.sql. I diffed the two function bodies: the only change is the `- 'key_first_at'` on line 70, plus its comment.
  - Both bodies are `language plpgsql set search_path = ''` and not a definer, as before.
  - The revoke is restated exactly as the original (20261011175741_workflow_trash.sql:195): from public, anon, authenticated and service_role.
  - `create or replace` keeps the owner and the signature, so `gen:types` shows no change.
- **`SENDER_CHANGED` has run-log words.** `describe.ts` (fix diff line 17): "the email may already have gone out through the earlier sender, so it is not sent again through the new one".
- **`SENDER_CHANGED` cannot block a step that never reached Resend.**
  - `key_first_at` is written only by the TRANSIENT hold when the try may have reached Resend under `idempotent_key`, and that applies only to email with `provider === "resend"` (re-review 1, C1).
  - It is kept only while the step's key lives: `engine_advance` drops it at the step's end, and `enrollments_act` now drops it on Retry and Skip.
  - Members cannot write it; they have `select` only on `enrollments`.
  - So `keyAt !== null` together with a non-Resend sender means a Resend try on this same visit may have gone out. A step that only met refusals (429, 401/403, 409 in-flight), or a step on another visit, has no time and sends as before.
  - The check is limited to `channel === "email"`, so texts are unaffected. An SMS step's email fallback carries a time only if its own Resend try reached Resend.

### Out-of-Scope Observations

- None new. The deviations and [A] readings already noted stand: the 64 KB body cap, the 5-minute signature window, the 1-hour key margin, reading `partially_verified` as sendable only when `capabilities.sending` is verified, the monthly quota reset on the 1st at 00:00 UTC, the first-page domain list, and a DMARC check that cannot warn today.

### Verdict

**Task quality:** Approved

**Reasoning:** A person's Retry or Skip now drops the old key's time, and a sender switch after a try that may have gone through Resend ends `unknown` instead of sending again. `enrollments_act` was re-made from its newest body with only that line added and its revoke restated, and I found no new breakage.
