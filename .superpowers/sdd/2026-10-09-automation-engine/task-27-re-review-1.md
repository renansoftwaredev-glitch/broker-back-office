### Finding Verdicts

Scope: the fix diff 7533f59..9ba7f86 (9 files, read in full) and "## Fix round 1" in task-27-report.md. No suites were re-run. The reported RED/GREEN is consistent with the tests:
- Integration: RED was 4 failed / 25 passed (the four new tests), GREEN 29/29, and the total of 262 equals 258 + 4.
- e2e: twilio + connections 13 passed, which is 3 + 10.

Each new test would fail on the old code:
- **I1:** a second service is created.
- **M1:** the old code writes the Vault token before the service create fails, so `vaultOf` would be the other account's token.
- **M2:** the 404 for the text with the lower id aborts the poll.
- **M3:** the message would move to failed before the refused consent insert.

**I1: ADDRESSED.**
- `src/lib/connectors/twilio/numbers.ts:21-46` (`ensureService`): reuses the stored SID if Twilio still has it. Otherwise it reads `/v1/Services` and reuses the one whose name is exactly `` `Trifecta ${clientId}` `` (strict `===`, with the SID shape checked), POSTing the same settings to it. Only when neither exists does it create one.
- `serviceNumbers` (numbers.ts:~48-53) returns PN/E.164-checked senders of that one service.
- `src/lib/actions/connections.ts:~404-411` re-adopts them: it inserts `phone_numbers` rows for that service's numbers that this client does not already hold, and skips a 23505.
- Integration test "connecting again after a Disconnect finds the client's own Messaging Service…": one service, the number is "ours" in the database and on the list, and a text goes through that service.

**M1: ADDRESSED.**
- `connections.ts:~375-393`: the account read, the settings read, `ensureService` and `serviceNumbers` (every Twilio call) now run before the upsert of the connection row, `connection_secret_store`, the clearing for a different account, the settings save, the number rows and the status update.
- Integration test "a Connect to another account that fails at Twilio leaves the previous connection as it was": the connection, settings, numbers and Vault token are all unchanged.

**M2: ADDRESSED.**
- `src/lib/connectors/twilio/account.ts:~38-53`: each text is fetched in its own try/catch.
  - A 404 is skipped silently.
  - The error goes through `asHold`, and only TWILIO_ACCOUNT_INACTIVE is re-thrown, so the poll still marks the connection.
  - Anything else is logged as `{ code, messageId }` and the loop goes on.
- The 50-text batch and the deadline check still bound the loop.
- Integration test "one text Twilio no longer knows does not stop the daily re-check…": a 404 for the text with the lower id; the next one still moves to delivered; the connection stays connected.

**M3: ADDRESSED.**
- `src/lib/connectors/twilio/sms.ts:~50-55` (`applyTwilioStatus`): for 21610, `revokeTexts` runs before the conditional update. A failed insert throws while the message is still at `sent`, so the route answers 500 and writes nothing else.
- Integration test "a 21610 callback whose opt-out cannot be recorded answers 500…": 500, the message stays `sent`, and the next callback records both.

**M6: ADDRESSED.** `src/components/twilio-card.tsx`:
- **Nothing ticked:** the client side sets "Tick at least one number."; the error shown is that message, else `fieldErrors.provider_refs`, else the submit error (lines ~143-146 and ~168-169). It renders in the `role="alert"` FormError, and the button's `aria-describedby` points at it.
- **Focus during the confirm:** opening it moves focus to "Yes, disconnect Twilio", and Cancel or a failed disconnect moves it back to Disconnect (the `useEffect` on `confirming` with the `asked` guard, ~75-82). After a successful disconnect, `TwilioControls` keeps the sentence in its own `role="status"` and focuses the Account SID field (~34-43).
- **Error links:** Check again, Disconnect and Yes now carry `aria-describedby` for the error (~107-129).
- **Tests:** the e2e covers the alert and the whole focus path (new serial test 3).

**M8: ADDRESSED.**
- account.ts comment above `twilioAccountPoll`: `engine_claim_polls` claims connected rows only, so the poll never restores a connection; only Check again or a new Connect does, and Task 29 must not count on it.

### New Breakage in the Fix Diff

None Critical or Important. These are the dispatch's specific checks:
- **Re-adoption cannot take another client's numbers or numbers on a non-Trifecta service.** It reads only `serviceNumbers(auth, serviceSid)`, the senders of this client's own service in its own account, opened with its own token. The rows are inserted through `scopedDb`, so `client_id` is this client. A number another Trifecta client already holds hits `unique (provider, provider_ref)`, and the 23505 is skipped, so the row stays with that client. Numbers on any other service are never read.
- **Find-by-name cannot pick another client's service in a shared account.** The comparison is exact (`friendly_name === "Trifecta <id>"`) on global client ids, so "Trifecta 1" never matches "Trifecta 12". Only services in the account opened with this client's own credentials are listed.
- **M3 cannot loop.** Twilio does not retry a 500 (verify row 57). The only later attempts are another real callback, or the daily re-check, which reads only texts still at `sent`, is bounded at 50 a day inside 24-72 h, and catches a DbError per text and logs it. It can record twice, which is harmless: if the insert succeeds but the message update then fails, or two 21610 callbacks race, `consents` gets duplicate `revoked`/`carrier_opt_out` rows. `consents` has no unique constraint (core_schema.sql:229-243), the rows are append-only, and repeats mean the same thing. A stale 21610 callback after the message has already failed still returns before the revoke (RANK check), so it does not record again.
- **No token leaks.** The new log line is `{ code, messageId }`. `serviceNumbers` and the find-by-name lookup go through `twilioCall` (Basic auth only; errors carry a code and status). The integration `afterEach` token-in-logs assertion covers the four new tests.
- **The `refuseConsents` test helper** (`tests/integration/db.ts`) builds its SQL only from a client id checked with `Number.isSafeInteger`, and drops the trigger in a `finally`. Same pattern as `refuseConnected`. Fine.

### Out-of-Scope Observations

1. twilio-card.tsx `TwilioControls`: the "Disconnected. …" notice stays in its status region after a later successful Connect in the same page session. Nothing clears it on connect, so the old sentence sits above "Twilio connected." until a reload. Cosmetic; clear the notice in ConnectForm's success path (for example through a callback) when convenient.
2. numbers.ts `ensureService`: the lookup reads one page of 1000 services, as the `ponytail:` comment notes. Also, two deployments of this app sharing one Twilio account (for example staging and production) could share client ids and adopt each other's "Trifecta <id>" service. Not a concern for one production deployment; worth one line in the Task 28/29 notes.
3. connections.ts: a database failure between `connection_secret_store` and the settings save (not a Twilio failure) can still leave the new token beside the old ids. That needs a database outage mid-request and heals on the next Connect. M1's Twilio case is fixed.
4. The deferred items M4 and M7, and the carries M5 and M9, are unchanged, as the controller ruled.

### Verdict

**Fix round:** All findings addressed, no new Critical/Important breakage.
