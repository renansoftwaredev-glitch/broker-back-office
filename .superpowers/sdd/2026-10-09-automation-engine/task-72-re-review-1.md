### Finding Verdicts
Base 267e537, head e886425: 5bcde4a (round 1, EN189) and e886425 (round 2, EN190).

- **m1 (a give-up code the check refuses): ADDRESSED.** `src/lib/automation/run.ts:215` passes the code only when it matches `/^[A-Z0-9_]{1,64}$/`, else `UNEXPECTED`. The new `tests/unit/automation/client-messages-run.test.ts` runs a `DbError` with no code twice: on attempt 4 it is left to its lease, and on attempt 5 it becomes `client_message_done(task, UNEXPECTED)`.
- **m2 (stuck text shown as sent; `message_id` on unknown): ADDRESSED.**
  - `src/lib/connectors/client-messages.ts` `outcome()`: a result that is `ok` with status `sending` is recorded as `sent` with reason `SEND_UNKNOWN` and its `messageId`. A `SEND_UNKNOWN` refusal passes `result.messageId`.
  - `src/lib/automation/one-off.ts`: `refused()` carries `messageId`, both for `existing: "unknown"` (`begun.message_id`) and for a new unknown outcome in `finish`.
  - `oneOffAction` builds its result from `code`/`until` only, so the id never reaches a member's action result.
  - Tests: unit `tests/unit/connectors/client-messages.test.ts` (sending → SEND_UNKNOWN with id 23; unknown → id 24, and no email after it). The integration test "a lost send is never re-sent" now checks `message_id: lost.id`.
- **m3 (only `{link}` keeps `offer_ready` out of texts): ADDRESSED.** `src/lib/funding/templates.ts` (queue branch) adds `&& input.template !== "offer_ready"`. The unit test strips `{link}` from `offer_ready`'s body, still sees only `tasks.insert`, and restores the body in `finally`.
- **m4 (values typed through the RPC; class from the row): ADDRESSED.**
  - `client-messages.ts` runs `claimProblems` on every row value except `RECORD_FILLED = {business, first_name}`, together with `messageProblems`.
  - `contentClass` now comes from `CLIENT_TEMPLATES[template].content_class`.
  - Record-filled names cannot block a send: the two record-filled keys are skipped, and `renderTemplate` overwrites them from the records. The unit test sends a row with `business: "Claude Capital"` and `first_name: "Claude"`. The rendered text is still never claims-checked (EF7 holds).
  - `{when}` is also filled from the records (formatDateTime), but a formatted date cannot trip the claims list, so checking it is harmless.
- **m5 (repeated status updates): ADDRESSED.**
  - Migration `20261014063632_client_messages_one_status_update.sql` adds a partial unique index on `(client_id, opportunity_id) where status = 'queued' and template = 'status_update'`.
  - Once the first update is `sent` or `task`, it leaves the predicate, so a later legitimate update is never blocked. A held update is still `queued`, so a second one is refused, which is intended. Rows with no deal (`opportunity_id` null, including after a deal is deleted with `set null`) never collide, because NULLs are distinct.
  - The seam maps 23505 to "A status update is already waiting to go." No other unique key on the table can raise 23505 (identity PK, and `(client_id, id)`).
  - Tests: pgTAP 23505; unit (the words); integration (a held first update, then a second refused, one row).
- **m7 (hint not tied to the button): ADDRESSED.** `status-update-button.tsx`: the hint has `id={hint}`, and the button has `aria-describedby={hint}`. The id is unique per deal.

### New Breakage in the Fix Diff
None found.

- **`private.signing_expire`**
  - The newest body is `20261013154314_signing_fixes.sql:313` (the only other definition is the original, which that file drops).
  - The new body (`20261014065218_signing_expire_batch.sql:7`) is identical except that the claim moves into the CTE `claimed` and the update uses `where x.id in (select claimed.id from claimed)`. The loop, event, timeline and return value are unchanged.
  - Same signature with `create or replace`, so there is no overload. The revoke is restated; it never had a grant, since cron runs it as the owner. The cron `signing-expire` is untouched.
  - The CTE is materialized. One read-only check: `EXPLAIN` of the same statement on 55322 shows `CTE Scan on claimed` under the semi-join (not inlined), so a rescan reads the stored ids and cannot lock new rows.
- **`private.messages_stuck_sweep`**: same pattern (`limit 500 for update skip locked` in a CTE). Same signature, revoke restated, cron `messages-stuck` unchanged. pgTAP covers 501 stuck messages → 500 changed and 1 left.
- **Round 1:** no function was re-created; `send_gate`, `call_record`, `message_begin` and `engine_match_events` are untouched.
- **Index migration:** the index would fail to build if duplicate queued status updates already existed. That is fine locally and on a fresh staging push, since nothing has been pushed with Task 72 yet.

### Out-of-Scope Observations
- **The controller's grep is refuted in part.**
  - `enrollment_jobs` cancel (`20261011162312_enrollment_jobs.sql:209`) and the `workflow_trash` purge (`20261011175741_workflow_trash.sql:209`) are confirmed: they have no limit, so the batch problem cannot occur there.
  - Two more `in (select … skip locked)` sites exist:
    - `public.engine_connection_restored` (`20261011050741_engine_steps.sql:628`): no limit, so it is unaffected.
    - **`public.engine_claim_polls`** (newest body `20261012170749_client_trash.sql:513–535`) uses `where c.id in (select … limit least(p_limit, 50) for update of x skip locked)`. That is the same shape that broke `signing_expire`, so a tick can lease and poll more than its batch. Every returned row gets its own lease, so no poll runs twice; the cost is budget overrun only.
  - **Carry → Task 92 (or the lane that next touches polls):** re-create `engine_claim_polls` from that newest body with the CTE claim, restate the grants (revoke from public, anon, authenticated; grant to service_role), and add a pgTAP batch-cap test.
- **Still open from the first review:** the first-text count in `send_gate` (carry → Task 93) and m6 (claim only what the tick's time allows; carry). Neither was in scope for these rounds.

### Verdict
**Approved.** m1, m2, m3, m4, m5 and m7 are all ADDRESSED, with tests, and the EN190 batch fix is correct: newest body, only the claim changed, no overload, grants restated, crons unchanged, and the CTE is materialized as shown by the plan. One carry is added for `engine_claim_polls`, which has the same claim shape.
