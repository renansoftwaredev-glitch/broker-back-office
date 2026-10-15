# Task 48 re-review 1: fix round 1 (b8be57aa)

This is a scoped, read-only re-review. No tests were run; the gate counts are the implementer's.

## Verdict: Approved

Every fix from round 1 is in place and correct. Nothing new is broken. The two new Minor findings below can be carried or fixed in a few lines; neither blocks the merge.

## The fixes

| Item | Status | Evidence |
|---|---|---|
| I1: random address | Fixed | See below. |
| I2: daily webhook check | Fixed | See below. |
| I3: email-only contact match | Fixed | booking.ts:82: when the invitee has an email, the phone is removed from the row before `import_contacts`, so the phone fallback in merge_main_3_bodies.sql:84-90 is never reached. Only an invitee with no email is matched by number. The test covers Alice and Bob (another person's contact by phone) and Carol and Dave (another person's contact with no email); both stay unchanged. |
| M1: old webhook removed last | Fixed | connections.ts: the removal now runs after the secret is stored and the row is marked connected, and only when the old URI differs from the new one. For the same user and address, the 409 path already replaced the old webhook, so this removal gets 404, which is ignored. |
| M6a, M6b: card copy | Fixed | spec.ts:33 adds the scope sentence; spec.ts:35 now says "We asked Calendly to remove our webhook". The e2e test checks both. |
| M7: shared title code | Fixed | google/calendar.ts:87 now calls `bookingTitle`, which does exactly what the old line did. The import is server-only to server-only, with no cycle. |
| Lane-2 mock ports | Done by the controller | Not re-checked. |

### I1: the random address

- **The key:**
  - It is 24 random bytes (`randomBytes(24).toString("base64url")`, 32 characters).
  - It is made only when the row has no key yet (`was?.hook_key ?? …`).
  - The upsert writes the same value back, so the address survives every reconnect (tested).
- **The column:** migration `20261015070723_calendly_hook_key.sql`.
  - `text unique`, with a check of `^[A-Za-z0-9_-]{32}$`.
  - The column can be empty, so other providers' rows (which have no key) are fine.
  - No backfill is needed: no Calendly row exists in staging or production.
  - The types were regenerated, and the migration was made with `npx supabase migration new`.
- **Who can write it:** members cannot. Connections has no insert or update grant for `authenticated` (send_gate.sql:569-576); only the service role writes.
- **Who can read it:** every member who can reach the client, through the table-wide select and the `connections_select` policy (send_gate.sql:570, 580). This includes staff.
  - **Ruling: accepted.** It is the same exposure as `webhook_endpoints.public_id`, which members read through a column grant (connections_fixes.sql:16), and which Task 45/47 accepted.
  - Knowing the key cannot forge an event, because the signing key stays in Vault.
  - It can only trigger the 503 lockout. The recovery is Disconnect, then Connect: the row is deleted, so the next connect makes a new key.
- **The route** (`[hookKey]/route.ts:28-41`):
  - A numeric id, or any key of the wrong shape, gets 404 before any lookup, and is not counted.
  - A key of the right shape that is unknown gets 404 after one lookup on the unique index, and is not counted.
  - `hookRefused` is reached only after a Calendly connection is found, so the counter's map holds only real addresses.
  - Tested: 130 numeric posts all get 404, then a good post gets 200. 120 bad-signature posts to the real address get 401, then the next one gets 503 with Retry-After 60.
- **Nothing stale:** no `[connectionId]` path remains in src, tests or go-live. The plan text still names the old folder; that is history, not a fix.

### I2: the daily webhook check

- `calendlyWebhookPoll` is in client.ts:115-133 and registered in polls.ts:57.
- **What it marks:**
  - No saved webhook, a 404, or `state` other than `active`: `CALENDLY_WEBHOOK_DISABLED`, with status 401.
  - A token Calendly answers 401 to: `CALENDLY_TOKEN_REVOKED`, with status 401.
- **The path:** `classify` returns "auth" for any 401 (errors.ts:89), so the poll in run.ts:157-160 marks the connection through `connectionFailed`. That is `status invalid` plus the code, guarded by the poll's lease (step.ts:121-123).
- **Other failures** leave the connection as it is: a 429 is rate_limit, and a 5xx is transient.
- **Scheduling:** `engine_claim_polls` claims only connected rows (claim_polls_batch.sql:20), and connect sets `next_poll_at` to now + 24 h.
- **Card words:** both codes have words in `CALENDLY_INVALID_WORDS`.
- **health_check and webhook_health:** untouched. The round adds one migration, and it only adds the column.
- **Server-only import:** the type import from polls.ts and the `import "server-only"` in client.ts follow the existing pattern (google/calendar.ts is also server-only and imported by polls.ts).

## The implementer's extra: a refused new webhook leaves a working connection connected

**Ruling: right in the normal case, with one narrow gap (N1).**

When the row was connected and the create fails, nothing has been changed before the throw:
- the upsert writes back the same name and the same key;
- Vault still has the old token, key and webhook;
- the old webhook is no longer removed first (M1).

So "nothing changed: bookings keep coming in as before" is true, and marking the row invalid would be false. It would also stop the daily check, which polls only connected rows.

## New findings

### Minor

**N1. A 409 replacement that fails halfway leaves "connected" with no webhook, and the message says nothing changed.**
`client.ts:48-61` with `connections.ts` (the `was?.status === "connected"` branch).
- *Scenario:*
  - The owner pastes a new token for the same Calendly user.
  - The create gets 409 (our address is already there), so the 409 path deletes the live webhook.
  - The re-create then fails: Calendly 5xx, a timeout, or a plan downgraded since.
  - The connection stays "connected", and the owner reads "Calendly did not answer" or "nothing changed: bookings keep coming in".
  - Vault still names the deleted webhook, so bookings stop until the daily check finds the 404, up to about 25 h later.
- **Fix (one line):** in that branch, set `next_poll_at: now` before returning, so the daily check runs at the next tick (within a minute) and marks the connection if its webhook is gone.
  - Optionally, use CALENDLY_NO_ANSWER rather than the "nothing changed" words when the failure came after a 409.
  - Fix now or carry; it is narrow either way.

**N2. A 403 from the daily check marks the connection with a code the card has no words for.**
`client.ts:126-129`.
- A 403 on `GET /webhook_subscriptions/<uuid>` is classed "auth", so the connection becomes invalid with code `CALENDLY_HTTP_403`, and that code is not in `CALENDLY_INVALID_WORDS`.
- **Fix:** map 403 to `CALENDLY_TOKEN_REVOKED` next to the 401 (the same instruction applies: make a new token and connect again). Fix now or carry.

## Carries (unchanged)

- M2: a lock around connect for two Connect presses at once.
- M3: a create that arrives after its own cancel.
- M4: answer 200 for failures that will repeat, in all hook routes.
- M5 with report concern 5: on a real account, check whether retries get a new `t`, and the menu path.
- Report concern 2: no-show events.
- New: N1 and N2, if not fixed now.
