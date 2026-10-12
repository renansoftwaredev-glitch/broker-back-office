1. **Spec Compliance:** ❌. One requirement fails: "at most one alert per failing workflow per day [A]" is not enforced when two engine ticks overlap (Important 1). Everything else in the brief, carries 1–20 and EN95–EN97 is built and tested: Gmail `raw` base64url RFC 2822, the From address is the verified account address saved at connect, the one-click pair and footer go on marketing email only, ids-only HMAC tokens are bound to their kind and compared in constant time, APP_URL_MISSING and LINK_SECRET_MISSING fail closed, `/u/` and `/r/` behave as specified, EN95 redaction is in both SQL and TypeScript, the internal notice never meets the gate, executorFailure keeps carry 2, the alert SQL is definer, service-role only and audited, demo sends are blocked, and the Timeline shows message subject and status (EF20).
   ⚠️ What I could not verify from the diff:
   - Suite counts: 3544 pgTAP, 4186 unit, 204 integration, 255 e2e. I re-ran only `links.test.ts` and `gmail.test.ts`: 14/14 pass.
   - Whether Gmail API sends sign `List-Unsubscribe` with DKIM (carry 20, Renan's check on staging).
   - Real Gmail error bodies beyond the mock.
   - How the `/u/` page renders on a real mailbox's one-click POST.

2. **Strengths.**
   - `links.ts` is tight. The tag covers `"<kind>.<payload>"`, so a token of one kind never works as another. The token shape is checked before the HMAC, the ids are re-checked after it, and the secret is read at call time with a 32-byte floor.
   - `buildMime` refuses CR/LF, a second address and any header it writes itself. RFC 2047 words are split on whole characters. The body is base64 with 76-character lines.
   - Gmail errors are mapped by reason, not status: 403 rate reasons and 429 give RATE_LIMIT, and a daily-limit hold waits until the client's next local midnight. No Google text, address or token reaches an error or a log, and the integration `afterEach` checks this on every test.
   - Re-created functions start from the newest body, with grants restated. `hq_engine_problems` matches 20261011204017 and `redact_text` matches 20261011050736.
   - Carry 4 lives in the database: a security-invoker trigger keyed on `current_user = 'authenticated'`, fully pgTAP-tested. Members insert consents directly as `authenticated` (`src/lib/actions/consents.ts`), so the guard covers the member path.
   - Carry 3 is met by the existing `engine_begin` internal branch: members who reach the client only, at the addresses it reads. The executor sends only to `begun.to`.
   - Deviations 1–4 and 7–8 are sound. Deviation 4 fixes PGRST201 everywhere; I grepped `src` and found no unnamed clients↔agencies embed left. Deviation 5 (Gmail 5xx stays `unknown`) is right: the global constraint "messages never re-sent on a lost outcome" outranks carry 17.

3. **Issues**

   **Critical:** none.

   **Important**

   1. **The daily alert can go out twice when ticks overlap, and the alert phase ignores the tick budget.**
      - Where: `src/lib/automation/run.ts:183-213` (204 marks, 209 sends) and `supabase/migrations/20261012201958_email_and_alerts.sql:135-142`.
      - What: `engine_alert_sent` is an unconditional `update ... set alerted_on = today`. `alerts()` sends whatever the update did.
      - Why it matters: pg_cron fires `/api/engine` every 30 s through pg_net (20261011050745_engine_cron.sql:475-483). The tick budget is 35 s, so a busy tick routinely overlaps the next one. Two ticks can read the same `engine_due_alerts()` rows, both "mark" them and both email every owner and admin. That breaks [A] "one alert per failing workflow per day".
      - Second problem: `alerts()` runs after the rounds with no `deadline` check. Up to 100 alerts × (DB reads + one `getUserById` per member + one Gmail send per member) can push the route past `maxDuration = 60`, which widens the overlap.
      - Fix:
        - Make the mark a claim: `engine_alert_sent(...) returns boolean` with `update ... where ... and (w.alerted_on is null or w.alerted_on < (now() at time zone c.timezone)::date) returning true`, and send only when it returns true.
        - Stop starting new alerts once `Date.now() >= deadline`.
        - Add one pgTAP check that a second call the same day returns false.

   2. **Skipped alerts are never marked, so they can permanently fill the 100-row window.**
      - Where: `src/lib/automation/run.ts:196` and `:200`, with `engine_due_alerts ... order by w.client_id, w.id limit 100` (migration :96-131).
      - What: when the alert client has no email sender, or no owner or admin address is readable, the row is skipped without being marked.
      - Why it matters: those rows stay due on every 30 s tick. The UI lets an owner pick an alert client with no email provider. Once one or more agencies hold 100+ such rows with low ids, no other agency's alerts are ever sent: a silent cross-tenant failure. The no-address case also repeats the auth-admin reads every 30 s.
      - Fix: filter at the source. In `engine_due_alerts`, keep only agencies whose alert client has `messaging_settings.email_provider is not null` (join on `a.alert_client_id`). Also mark the row when it is skipped for no addresses (the HQ flag still shows). Add one pgTAP case: an alert client with no provider gives no rows.

   **Minor**

   3. **`/u/` reads an unbounded body when there is no Content-Length.**
      - Where: `src/app/(public)/u/[token]/route.ts:89`.
      - What: a chunked POST has no Content-Length, `Number("0") <= 4096` is true, and `request.text()` reads the whole body on a public, unauthenticated route.
      - Fix: decide the evidence from `content-type` plus a bounded read, or drop the body read entirely (the token alone decides).
   4. **`/r/` keeps the live review token in `automation_events.external_id`.**
      - Where: `src/app/(public)/r/[token]/route.ts:33`, as `<token>:<date>`.
      - What: the brief mandates this, and the token's power is low (a redirect plus a click event). It still keeps a live link token in stored data, against the spirit of EN95, and nothing shows it today.
      - Fix: use `sha256(token)` for the dedupe key. This needs a controller ruling, since the brief names the format.
   5. **A Gmail-only failure invalidates the whole Google connection.**
      - Where: `src/lib/connectors/google/gmail.ts:133-135` (and GMAIL_HTTP_401).
      - What: any of these throws 401 and marks the whole Google connection invalid. If an owner reconnects with only Calendar while `email_provider` is still `gmail`, the first email step will stop Calendar too.
      - Fix: none needed now. Carry it to Task 22, so that scope-level failures do not invalidate the connection.
   6. **Deviation 5 conflicts with carry 17's text.**
      - What: carry 17 says Gmail 5xx is retryable. The implementer's choice (5xx stays `unknown`, never re-sent) is correct.
      - Fix: the controller should record it as a ruling so later senders (Tasks 53 and 58) follow it.
   7. **Members can forge a link unsubscribe.**
      - Where: the guard at migration :191.
      - What: a member can insert `status 'revoked', source 'unsubscribe_link'` themselves, which records the contact's own act falsely and locks re-grants until the contact signs up.
      - Fix: refuse `source = 'unsubscribe_link'` from `authenticated` in the same trigger.
   8. **A "Notify the team" step in a demo agency makes no task.**
      - Where: `src/lib/automation/step.ts:615`.
      - What: the demo short-circuit skips the executor, so a demo client shows nothing for this step, though the task alone is safe.
      - Fix: optional. Let the executor's task part run in demo and skip only the email.
   9. **The alert form's error is not tied to its button, and the form sits in the wrong file.**
      - Where: `src/components/google-connect.tsx:65`.
      - What: `AlertClientForm` has no `aria-describedby` linking the error to the button (GoogleConnect does this). The form is not Google-specific, so `google-connect.tsx` is the wrong home.
      - Fix: link the error with `aria-describedby`, and move the form next to `ConnectionsPanel`.
   10. **Every 30 s tick re-scans every client's problems.**
       - Where: `engine_due_alerts`.
       - What: it runs `private.engine_problems()` (stalled runs plus set-aside events for every client), the failed-runs scan and the schedules scan on every cron tick, though alerts change at most daily.
       - Fix: consider running `alerts()` only every few minutes. This is a known ceiling, not a bug.
   11. **Corrections to the implementer's report.**
       - The concern that "GHL sync can re-grant consent after a link unsubscribe" is unfounded: `src/lib/sync/import-contacts.ts:140` records only `revoked` consents.
       - The concern that "the daily alert repeats every day while any failed run exists" matches `workflow_problems` (failed runs count until someone handles them). This is a product call for Renan, not a defect.
   12. **Merge note for the whole-branch review.** `agencies.alert_client_id` makes every unnamed clients↔agencies PostgREST embed ambiguous (PGRST201). Any such embed added on another branch (funding-credit, delete-client) will break at runtime after merge, so grep for it at merge time.

4. **Assessment**

   **Task quality:** Needs fixes

   **Reasoning:** The email, link, consent and notice work is careful and well tested. But the daily alert's "at most one a day" is not enforced across overlapping ticks, and skipped alerts can permanently block other agencies' alerts. Both are small SQL and `run.ts` fixes, each with one test.
