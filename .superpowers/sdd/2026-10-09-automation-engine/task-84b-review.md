1. **Spec Compliance:** ✅ The task meets its spec. The deviations are justified:
   - **A migration although the brief says none.** Carries item 2 requires it: N2, N3 and N5 are SQL changes.
   - **ai-agency pack v6.** EN64 and seed:packs refuse an edit to v5.
   - **An extra file, `signing-buttons.tsx`.**
   - **Reminders also run in the kick**, with whatever budget is left.

   ⚠️ What I could not verify:
   - I did not re-run any suite, so all test counts are as the report states. My only run was `tests/unit/signing/copy.test.ts`: 2/2 pass, and the `(app)` glob does pick up the staff screens.
   - The whole e2e suite was not re-run after 9ba64be. **Named risk (could the fix affect other specs?): no.** 9ba64be changes two things:
     - `ROUTE_WORDS`, a constant local to `design.spec.ts`.
     - Two pack-version literals in `settings.spec.ts`.

     No other spec imports either file. Every other spec had already passed in the full run, and the 16 tests that did not run were the rest of those two serial files. The implementer re-ran both files after the fix: design.spec 40/40 and settings.spec 11/11.
   - Staging still needs `seed:packs` for ai-agency v6.

   I read the diff in one pass over each area (migration; engine and signing lib; route; pages and components; tests). I made one focused check outside the diff for each named risk:
   - **Re-created functions.** Each was compared with its newest body. `signing_message_finish`, `signing_due_reminders` and `signing_complete` came from `20261013154314_signing_fixes.sql`. `signing_emit` and `signing_document_key` came from their only body, `20261013144804_signing.sql`. Grants are restated.
   - **`vault_open`.** I read its newest body (`20261009164124_vault_dispose.sql`): vault power through `vault_client_ids`, `mfa_fresh`, a reason, and the access logged before anything is returned.
   - **`signing_event_note`.** It handles `tamper_detected` on a signed signer, adds an audit row, and has no hourly throttle for that kind.
   - **`signing_message_begin`.** I read it to see what a held or blocked retry writes.
   - **Supporting pieces:** `automation_events` has `unique (client_id, source, external_id)`; PostgREST `max_rows = 1000`; legal holds stop a client purge (55000).

2. **Strengths.**
   - **Staff download (EN149).** The route reads the request through RLS, so a client the member does not reach, or a request not yet signed, returns 404. `vault_open` runs with the member's own session (vault power, fresh MFA, reason 'review', logged) before anything is read with the service role.
   - **Signed-copy re-hash.** The copy is hashed again on every download. A mismatch, or a file that no longer unseals, returns 409 "This file has changed since it was signed." and is recorded through `signing_event_note`, which writes the event and audits `signing.tamper_detected`. The response headers are `no-store`, `attachment` and `nosniff`. The integration test proves 200, 403 for staff without the grant, 409 plus the audit row on a changed file, and 404 for a missing or unsigned request.
   - **Reminders at most once.** `signing_due_reminders` claims a slot (sets its time) before anything is sent. In `mail.ts`, `send()` issues the fresh link (EN152, `signing_issue_token` through `scopedDb`) only after the gate lets the email go:
     - A held reminder leaves the link already sent working.
     - A failed issue becomes `LINK_FAILED` and nothing is sent.
     - An unknown outcome is never sent again. Only a manual Send again, whose `sent` event is newer than the lost message, lets reminders resume.
   - **N2 crash path.** `signing_stuck` takes at most `p_limit` rows per run, skips rows another run has locked (`skip locked`), and leaves Deleted clients alone. It is closed to every API role.
   - **N3.** The vault power is evaluated for `p_actor` (owner or admin of the agency, or a `vault` grant, client not Deleted), not `auth.uid()`. pgTAP covers owner yes, granted staff yes, other staff SG002.
   - **N5.** `signing_complete` requires `s.status = 'consented'`, and pgTAP proves that a consent given before Send again does not let the signer sign.
   - **Document events.** They are deduplicated by `signing:<signer>:<event>` with `on conflict do nothing`, and they keep `engine.bulk` and `caused_by_enrollment_id`.
   - **Logs.** They hold codes and ids only. The copy grep covers the staff screens. Delete client is respected throughout.

3. **Issues**

   **Critical:** none.

   **Important**

   - **I1. The request page says reminders were sent when none went.** `src/app/(app)/clients/[clientId]/documents/[requestId]/page.tsx:73`
     - What: the page shows "`${reminders_sent} of 3 sent`". But `signing_due_reminders` (`20261013162311_signing_staff.sql:153`) adds one to `reminders_sent` when it claims the slot. That happens even when the reminder is then held or blocked by the gate, refused because no email sender is connected, skipped for a demo client, fails as `LINK_FAILED`, or ends with an unknown outcome.
     - Why: a client with no email sender connected can show "3 of 3 sent" while nothing went and no more reminders will be tried. This is a false fact on the record page staff rely on. The event history is right, because `reminded` is written only on a confirmed send, so the page contradicts itself.
     - Fix: count the `reminded` events the page already loads (`events.filter(e => e.kind === "reminded").length`), or word it as "N of 3 tried". Add one assertion to the integration test with no sender connected.

   - **I2. Document statuses can be wrong once their email events pass PostgREST's 1,000-row cap, and blocked emails are retried hourly without limit.** `src/lib/data/load.ts:155-166` and `signing_staff.sql:145`
     - What:
       - `signingRows` loads every `sent` and `email_*` event of up to 200 requests (`documents/page.tsx` LIMIT 200), ordered by id ascending, with no limit, so `max_rows = 1000` silently cuts the newest events.
       - Every hourly retry of a held or blocked request email writes another `email_blocked` event (`signing_message_begin`). It continues for the link's whole life, up to 60 days, with no cap. Quiet hours, closed days and DND all lead to it.
       - A few blocked signers over a few days push the tab past 1,000 rows.
     - Why: when the latest `email_sent` is cut, `signingState` shows "Not sent yet: …" with a Send again button for a request that was emailed. Clicking it kills the working link (EN152).
       - The request page's history query (`page.tsx:40`) has no limit either. After about 42 days of hourly blocks on one signer, it would drop the newest events, `signed` included.
     - Fix:
       - Compute each signer's latest email outcome in SQL: `distinct on (signer_id)` over the events after its latest `sent`, or a small definer or view. Only `sent` and `viewed` requests need it.
       - Bound the retry of the not-yet-emailed branch, for example by stopping on a `block` decision (only `hold` retries), capping the tries, or backing off.
       - Page or limit the history explicitly, with a "showing the latest N" note.

   **Minor**

   - **M1. The All-clients signed count undercounts past 1,000 signed documents** (`src/app/(app)/clients/page.tsx:27`, the implementer's own concern).
     - The order is unspecified, so the cut can drop a client's rows entirely and hide the "N signed documents will be deleted…" warning. That line is the data-loss warning before a purge.
     - Fix: a grouped count in SQL, or a `count: 'exact', head: true` count per deletable client.
   - **M2. Reminders near the end of a link stretch it past what the sender chose** (`src/lib/signing/mail.ts:124`). `signing_issue_token`'s one-day floor extends a link that was about to expire.
     - Fix: skip reminders when `expires_at < now() + 1 day` in `signing_due_reminders`, or say it in the form hint.
   - **M3. The reminder loop does not check the deadline per row** (`src/lib/automation/run.ts:198`). In the kick (8 s budget), 20 claimed sends can overrun the budget. A process killed mid-loop leaves claimed slots unsent, which is safe (the sweep makes stuck messages unknown and alerts), but noisy.
     - Fix: claim `min(REMINDER_BATCH, budget-based n)`.
   - **M4. Alerts link to the contact page, not the request page** (84a's `signing_alert`, the implementer's own concern).
     - Fix: when `signing_alert` is next re-created, link to `/clients/<id>/documents/<request>`.
   - **M5. The tamper audit has no actor.** `signing.tamper_detected`, written from the staff route through `signing_event_note`, has a null actor. `vault_access_log` does record who opened the file, so the audit row alone does not name the member who found it.
     - Fix: pass the actor through if the function is re-created.
   - **M6. `signing_emit` copies `engine_emit`'s insert instead of calling it** (`signing_staff.sql:24-38`). A later change to `engine_emit` (for example `not_before`) will not reach document events.
     - Fix: add a note in `engine_emit`'s next re-creation, or add an external-id parameter to `engine_emit`.
   - **M7. The send form offers already-sent recent uploads to staff without the vault power** (the implementer's own concern). The database refuses them with SG002, which is safe, but the dead choice is confusing.

4. **Assessment**

**Task quality:** Needs fixes

**Reasoning:** Access control, the staff download, at-most-once reminders and N2/N3/N5 are correct and tested. Two accuracy defects remain on the staff record screens: "N of 3 sent" counts claimed slots rather than sent emails (I1), and an uncapped event read combined with unbounded hourly retries can show an emailed request as "Not sent yet" and invite a Send again that kills the working link (I2).
