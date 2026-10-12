# Task 20 re-review, fix round 1 (4b5c5e3..435f573)

Scope: the six findings under verification (I1, M1 under the controller's ruling, M2–M5). M6 is carried to Task 22 and M7 is logged; neither was checked here. I read the fix diff once. Outside it I made only the named-risk checks below: read-only SQL selects, greps, and one focused unit file (`npx vitest run tests/unit/automation/polls.test.ts`: 3/3 passed, nothing on stderr).

## Finding Verdicts

| # | Verdict | Where | Evidence |
|---|---|---|---|
| I1 | ADDRESSED | run.ts:141, run.ts:5-7 | `engine_poll_done` now goes through the poll's own `db.rpc`. `scopedDb` adds `p_client_id`. The header now lists the direct service-role calls exactly as the code makes them: the four claims (`engine_match_round`, `engine_fire_schedules`, `engine_claim_polls`, `engine_claim`) and the run's client row. polls.test.ts proves it two ways (named risk 4). |
| M1 | ADDRESSED (per the ruling) | needs.ts:71-83, load.ts:64, step-card.tsx:897, spec.ts:42 | `EMAIL_SENDERS_BUILT` is empty, so `emailReady` is false until Task 21 registers Gmail. The Workflows list and the templates page (both through `workflowNeeds`) say "Sending email through Gmail arrives with a later update" when Gmail is chosen and Google is connected. If Google is not connected they still say "Connect Google to send email" (EN55). The builder menu says the same in brackets. The test run now matches the engine: a non-demo email stops with CONNECTION_MISSING, while a demo client keeps `canSend` (workflows.ts:441). The card reads "Connects the client's own Google account. Sending workflow emails through Gmail and adding appointments to Google Calendar arrive with a later update." It gives no date, makes no promise of results, and no longer says "Sends". The e2e and unit tests assert the new sentence. |
| M2 | ADDRESSED | callback route.ts:78-90 | The order is now: (1) upsert the row with only `provider` and `vault_secret_name` (a new row starts `pending`; an existing row keeps its status); (2) `connection_secret_store`; (3) update the row to connected with `connected_by`. A secret therefore never exists without a row whose delete removes it (named risk 2). The integration test forces step 3 to fail. It then checks the `pending` row with the secret's name and no actor, that deleting the row removes the secret, and that the next connect works. Live check: 0 orphan `conn_*` secrets. |
| M3 | ADDRESSED | oauth.ts:80, oauth.ts:143, describe.ts:113, spec.ts:52, route.ts:66 | `admin_policy_enforced` now becomes `GOOGLE_ADMIN_BLOCKED`. On refresh it is a 403 that was not reached, which classifies as auth: the connection is marked invalid, the step holds for a reconnect, and the card says "The client's Google Workspace admin blocked this app. Ask them to allow it, then connect again." At connect time it returns `?error=admin`, with words that say nothing was saved. The run log has REASON_TEXT for it. Unit tests cover the code, status, class and words for both paths. |
| M4 | ADDRESSED | labels.ts:75, labels.ts:89; labels.test.ts | `connection.connected` now has the label "Connected an outside account", which matches the label pattern. It is in the test's CODES, so the no-leftover check binds it. `SETTINGS_ACTION` now includes `connection`, so the entry shows under the Settings filter. As a Settings action it also gets `auditDiff`, which shows "provider: google", ids and keys only. |
| M5 | ADDRESSED | migrations/20261012061651_engine_poll_done_keeps_invalid.sql:24 | `last_error_code = case when c.status = 'invalid' then c.last_error_code else p_error_code end`. pgTAP (54 → 56) shows that a poll ending after a send marked the connection invalid frees its lease, keeps GOOGLE_AUTH_REVOKED, and saves its cursor. The poll's own auth path is unaffected: it marks the connection invalid with its code first, then `poll_done` keeps that code. |

## Named-risk checks

1. **The migration re-creates `engine_poll_done` from its newest body, with grants restated.**
   - The body is the one from 20261012050308, its only earlier version. Compared line by line, only the `last_error_code` assignment and one comment changed.
   - The signature is unchanged and there is one overload. Execute is revoked from public, anon and authenticated, and granted to service_role.
   - Live check (`pg_proc`): the new body is loaded, the ACL is `{postgres=X, service_role=X}`, and there is 1 overload.
2. **The M2 reorder cannot leave a connected row without a secret.** I traced each case:
   - **New row:** step 1 makes a `pending` row. If step 2 or 3 fails, the row stays `pending`. Nothing reads `pending` as usable: `googleAccessToken` wants `connected`, `engine_claim_polls` wants `connected`, load.ts counts only `connected`, and HQ looks only at `invalid`.
   - **Existing connected row (reconnect):** step 1 leaves the row connected with the same secret name, and the m4 trigger does nothing because the name is unchanged. If step 2 fails, the old secret is untouched. If step 3 fails, the row is still connected with the new token.
   - **Existing invalid row:** it stays invalid until step 3.
   - **Audit:** step 1 writes no `connected_by`. An insert with a null actor writes no audit row, and the update path's SET list leaves out `connected_by`. So exactly one `connection.connected` row is written, at step 3.
   - **What the card shows meanwhile:** a `pending` row reads "Not connected", with the button "Connect Google again" and the alert "Google did not finish connecting, so nothing was saved…".
3. **The test-only trigger stays in the test.**
   - `Fixture.refuseConnected` (tests/integration/db.ts) creates `private.zz_test_refuse_connected_<n>()` and its BEFORE trigger through `runLocal`. The returned function drops it with `drop function … cascade`, and the test calls that in `finally`.
   - grep finds no `zz_test` or `refuse_connected` in `supabase/`, `src/` or `scripts/`.
   - Live: 0 `zz_test%` triggers and 0 such functions left.
   - The trigger refuses only `status = 'connected'` writes for that one client, so step 1's `pending` insert passes and step 3 fails as intended.
4. **polls.test.ts really fails on a raw-client call.** It checks two independent ways:
   - **At runtime:** `scopedDb` is wrapped through `vi.mock("@/lib/sync/scoped-db")`, the module run.ts imports, and the test asserts `scoped.calls` equals `["7:rpc:engine_poll_done"]`. The old `admin.rpc("engine_poll_done", …)` would leave that list empty.
   - **In the source:** the test scans run.ts for `admin.rpc("…")` and `admin.from("…")`. The old line matches the `\badmin\.rpc\(\s*"…"` pattern and would add `engine_poll_done` to the pinned four.
   - The report says all three tests were red before the fix, and I ran the file now: 3/3 passed. An aliased client (`const a = admin`) would get past the source scan but not the runtime check.
5. **The M1 Needs change hides no real email provider.**
   - `liveProviders()` returns `{}` (providers.ts), so no email sender exists in the engine today. Before the fix, every email "Ready" was false, and sends ended in CONNECTION_MISSING.
   - Every other branch is unchanged. Gmail chosen with Google not connected still says "Connect Google". Microsoft or Resend chosen but not connected still says "Connect Microsoft/Resend" (`emailSenderWait` returns null when the connection is not live). No sender chosen still says "Choose an email sender".
   - Once a sender joins `EMAIL_SENDERS_BUILT` (Tasks 21, 53, 58), its client shows Ready again.
   - Nothing in e2e relies on a Google-connected client being Ready. `seedConnection` is used only by hq.spec, for twilio invalid. The workflows.spec "Ready" row has no email step.
   - The demo seed's Needs check builds its own status (seed-demo.ts:1026), so it is unaffected.
   - The test-run fixture now defaults to a demo agency. That changes only `canSend`, and no test-run test has an SMS step. The non-demo email path is now pinned by its own CONNECTION_MISSING test.

## New Breakage in the Fix Diff

None.

## Out-of-Scope Observations

1. **route.ts:83-90 does not check that step 3 updated a row.** It is `.update(...).eq("provider", "google")` with no row count. If the row were deleted between step 1 and step 3, the owner would still be told "Google connected", and a delete between steps 1 and 2 would leave the secret orphaned. Today only a concurrent client delete could do this, which is negligible. Task 26 should keep it in mind once Disconnect exists: add `.select("id")` and treat 0 rows as `?error=google`.
2. **A failed step 3 leaves a `pending` row that still holds the new refresh token,** while the page says "nothing was saved". The owner can reconnect, which overwrites the token, and a client delete removes it. But nothing lets the owner clear it by hand until Task 26. Task 26 should offer Disconnect for a `pending` row too.
3. **The card shows "Allowed: send email from Gmail, add events to Google Calendar." under a sentence saying both arrive with a later update.** The line describes what Google granted, so it is accurate. Tasks 21 and 22 will touch these words anyway (the ruling's two-sentence change).

**All addressed.**
