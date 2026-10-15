# Task 48 review: Calendly bookings

Commits 05b08015, 1fff167b, 94373734, 638cc6d5 (base 01ecaec1), branch feat/automation-engine. Read-only review: no tests were run.
Skills: security-review, impeccable (critique only).

## Verdict: Changes needed

No Critical findings. Three Important findings:
- Anyone can push a client's Calendly address to 503, because its address is a guessable number.
- A webhook that Calendly disables goes unnoticed.
- A booking can land on the wrong person's contact through a phone match.

The core is sound:
- the signature check
- the Vault-only token
- the SSRF pin
- per-invitee idempotency under concurrency
- the reschedule rule in either order

## What was checked, and how

| Area | Result | Evidence |
|---|---|---|
| Token storage | OK | Vault only (`conn_calendly_<client>`, JSON with token, key and webhook URI). Never returned: `connectCalendly` answers a fixed message. Failures log `ProviderError.code` only. Zod messages are fixed strings. The field is cleared before submit and never filled back (connection-controls.tsx). Disconnect deletes the Calendly subscription with the saved token (connections.ts `removeCalendly`), then `connection_disconnect` deletes the row and the secret in one transaction. Calendly has no API to revoke a personal token, so `afterDisconnect` tells the owner to delete it there. |
| Signature | OK | webhook.ts:118-125. The raw body is read with a 256 KB cap: content-length first, then streamed (resend/webhook.ts:14-30). The HMAC covers the bytes as received, before `JSON.parse`. The check is HMAC-SHA256 of `t.body`, with `timingSafeEqual` on two 32-byte buffers that always have the same length (the regex pins 64 hex), and `abs(now - t) <= 180`. The header shape is checked before Vault is read (route.ts:212). Checked against the live docs on 2026-10-15. |
| Forging events for another client | OK | The route reads the signing key of the client that owns the connection id in the URL, and only that one. A delivery signed for client A and posted to B's id gets 401 (tested). |
| Idempotency under concurrency | OK | The unique index `(client_id, source, external_id)` (appointments.sql:29) with `ignoreDuplicates`. `import_contacts` holds a per-client advisory lock (merge_main_3_bodies.sql:45), so two identical deliveries at once make one contact, one `contact.created` and one appointment. A repeated move: Postgres re-checks the second UPDATE's `external_id = previousId` after the first commits, finds no row, and the upsert is ignored. |
| Reschedule, either order | OK | The cancel with `rescheduled: true` is ignored (webhook.ts:158). The create with `old_invitee` moves the row (booking.ts:50-55). A real cancel (`rescheduled` false or absent) of the new invitee cancels the moved row, because the row now holds the new id. Both orders are tested. |
| Reminders start and stop | OK | Insert emits `appointment.booked`. A move changes `starts_at`, which emits `appointment.changed`. A cancel emits `appointment.cancelled` (the goal). Tests cover the confirmation, the wait landing on the new time, and GOAL exit. |
| No texts without consent | OK | No consent row is written; the test asserts `consents = []`. Calendly's `text_reminder_number` is consent to Calendly's reminders, not to the client's texts. The send gate blocks texts with NO_CONSENT. |
| SSRF | OK | `base()` is api.calendly.com, or the test override, which production refuses unless it is the vendor origin (test-override.ts:53-60). URIs from Calendly are never fetched as given: only a `[A-Za-z0-9-]{1,64}` uuid under a pinned `^https://api.calendly.com/<kind>/` is used (client.ts:14-20). |
| send_gate / call_record / health_check | Untouched | No migration in the diff. |
| WCAG / 390 px / plain words | OK, two copy nits (M6) | Labelled password field. Its hint is linked by aria-describedby (text-field.tsx:15). `role=status` with focus. The error is linked to the button. axe ran in e2e. At 390 px the built screenshots match the mock and there is no sideways scroll. |

Could not verify:
- the suites' counts (not re-run)
- whether Calendly signs each retry with a new `t` (M5)
- the card's menu path on a real paid account

## Important

**I1. A guessable address plus the refusal counter lets anyone cut off a client's bookings.**
`src/app/api/hooks/calendly/[connectionId]/route.ts:195-196, 199-212`.
- The address is the numeric `connections.id`, which is sequential.
- 404 means "not Calendly" and 401 means "Calendly, wrong signature", so an attacker can find every Calendly connection.
- Then 120 junk posts a minute with a well-shaped header (`t=1,v1=<64 hex>`) push the address to 503. While that lasts, Calendly's real signed deliveries get 503 too.
- Task 45/47 accepted this same lockout only because its address is a secret 144-bit id (re-review-1 lines 41-48). That reason does not hold here. Authorize.net's route also uses the id, but it has no blocking counter.
- *Scenario:* a competitor or an ex-employee runs a small script (2 requests a second) against `/api/hooks/calendly/57`. The client's bookings stop arriving. Calendly retries with back-off, and per its docs disables the webhook after 24 hours with no successful delivery. Nothing is shown on the card (see I2).
- **Fix:**
  - Give the address a random part. Add `connections.hook_key text unique` (24 random bytes, base64url), made by a migration through `npx supabase migration new`. Set it on the first connect and keep it on reconnect. The URL becomes `/api/hooks/calendly/<hook_key>`, and the route looks the connection up by `hook_key` and provider.
  - Keep the counter keyed on that address.
  - Tests:
    - a post to a numeric id is 404 and is not counted;
    - 121 wrong-signature posts to the real address, then a good one, answer 503 with Retry-After;
    - a reconnect keeps the address.

**I2. Concern 1, ruled: a disabled or deleted webhook must show on the card. Use a daily check in the poll seam, not a check on page load.**
`src/lib/automation/polls.ts:56`, `src/lib/connectors/calendly/*`, `src/lib/actions/connections.ts` (connectCalendly).
- Calendly disables a webhook after 24 hours of failed deliveries, sends no alert, and needs a new webhook made.
- Until then the card says "Connected" with an old "Last booking received", so the owner sees nothing wrong.
- *Scenario:* a 24-hour outage, I1, or a revoked token. Bookings stop for weeks while the card stays green.
- **Ruling:** do not check on page load. That puts a Calendly call in every Connections render, and it only catches the problem when someone happens to look.
- **Fix:** follow the Twilio daily account check (twilio/account.ts:65-80).
  - Add a `calendlyWebhookPoll: PollSpec` with `everyMs: 24 h` and `jitterMs: 1 h`. It does `GET /webhook_subscriptions/<uuid>` with the saved token.
  - If `state` is not `active`, or the answer is 404, throw `ProviderError("CALENDLY_WEBHOOK_DISABLED", 401, false, null)`.
  - If the token answers 401, throw `CALENDLY_TOKEN_REVOKED` the same way.
  - `run.ts:157-160` then marks the connection invalid through `connectionFailed`, and the card shows the words.
  - Register it in `POLLS`. Set `next_poll_at` on a successful connect (as connections.ts:552 does).
  - Add both codes to `CALENDLY_INVALID_WORDS`. Suggested words:
    - "Calendly stopped sending bookings to us. Connect again to turn it back on."
    - "Calendly no longer accepts the saved token. Make a new one and connect again."
  - This touches neither `health_check` nor `webhook_health`, so it stays within the brief.
  - Tests: the mock answers `state: disabled`, then 404, then 401. Each time the connection becomes invalid with the right code and the card's words.

**I3. A booking can be attached to another person through a phone match.**
`src/lib/connectors/booking.ts:78-80`, with `import_contacts` (merge_main_3_bodies.sql:77-90).
- `import_contacts` matches by email, and when no email matches, by phone.
- Calendly always gives an email. The phone is an optional field that anyone typing on a public booking page fills in.
- *Scenario:*
  - Contact Alice (alice@x, +1 312 555 0142) exists.
  - Bob books with bob@y and types the same number: a shared office line, a typo, or on purpose.
  - Bob's appointment lands on Alice's contact, and the reminder emails go to alice@x about Bob's booking. Bob gets none.
  - If Alice has no email, fill-only also writes bob@y onto her.
- Google Calendar's path already matches by email only (`engine_calendar_contacts`, appointments.sql:102-112).
- **Fix (booking.ts only):** when the invitee has an email, match by email only.
  - Look up the contact by `email_key = lower(email)` through `db.select`.
  - If none is found, send the `import_contacts` row without `phone`, so it cannot phone-match. The number has no consent and is not needed for anything.
  - Keep the phone only when there is no email.
  - Test: an existing contact with another email and the same phone. The booking makes a new contact, and the existing contact is unchanged.

## Minor

- **M1. A failed reconnect deletes the working webhook first.**
  - connections.ts, `connectCalendly`: `before.webhook` is removed before the new one is made.
  - *Scenario:* an owner pastes a token from a Free-plan account by mistake. The live webhook is gone, and the card says invalid.
  - **Fix:** move the old-webhook removal to after `connection_secret_store`. For the same user and the same address, the 409 path already replaces it, and removing it again gets 404, which is ignored.
- **M2. Two Connect presses at once can leave Vault holding a key that no live subscription uses.**
  - The second press's 409 path deletes the first press's subscription, and whichever Vault write lands last wins. If the first press's write lands last, Vault holds a key for a deleted subscription, so every delivery gets 401.
  - The button is disabled while busy, so this needs two tabs or two admins.
  - I2's daily check does not catch it, because the live subscription is active.
  - **Fix:** carry it. A per-client advisory lock around connect is enough if this ever happens.
- **M3. A create that arrives after its cancel leaves a booked appointment for a cancelled booking.**
  - booking.ts:42-47: a cancel of an unknown id is dropped.
  - *Scenario:* the create gets a 500 and Calendly retries it after the invitee has already cancelled; or the two arrive together.
  - **Carry:** check on a real account whether a retried `invitee.created` carries `payload.status: "canceled"`. If it does, skip the create when that is the status. The mock already sends `status`.
- **M4. A deterministic failure answers 500 forever.** route.ts:229-231.
  - A check violation or a sensitive-number reject that `stripSensitive` misses fails every retry. Per Calendly, the webhook is disabled after 24 hours if nothing else is delivered in that time.
  - I2 now surfaces that within a day.
  - **Carry for all hook routes:** answer 200 with a logged code for SQLSTATE classes 22 and 23.
- **M5. It is unverified that Calendly signs each retry with a new `t`.** If retries reuse the first `t`, any retry more than 3 minutes later is refused as stale, and that booking is lost.
  - The docs show only one `t` and say nothing about retries.
  - **Carry:** check it in the real-account click-through (together with report concern 5's wording check).
- **M6. Copy.**
  - (a) With scope `user`, only the token owner's own Calendly pages come in. "Your Calendly pages" suggests the whole team. Add to the First line: "Only bookings on the pages of the person who makes the token come in."
  - (b) `afterDisconnect` says "We removed our webhook" even when that removal failed and was only logged. Harmless: the orphan webhook gets 404s and Calendly disables it. Accept, or say "We asked Calendly to remove our webhook".
- **M7. Reuse:** `bookingTitle` (booking.ts:34) is the same expression as google/calendar.ts:88. Have calendar.ts import `bookingTitle`.
- **M8. Mock drift, accepted:** the mock's calendar icon on "Last booking received" was not built, and "Today at 2:14 PM" is shown as an absolute date. The line reads the same without them, and it is placed as in the mock (94373734).
- **M9. Process:** the unit tests and the new e2e test were not watched red. Note it; no change needed.

## Rulings on the report

| Item | Ruling |
|---|---|
| Deviation 1: `previousId`, and `applyBooking(db, source, event)` | Accepted. The plan's type had no way to name the moved row. |
| Deviation 2: last booking from `appointments.created_at`, no column | Accepted. I2 covers the "is it still working" part. |
| Deviation 3: scope `user` | Accepted. Card copy per M6a. Organization scope is a later option. |
| Deviation 4: allow-list | Accepted. |
| Deviation 5: no Task 89 health wiring | Accepted. Superseded by I2's poll, which needs no health_check change. |
| Deviation 6: `contact.created`, not `lead.received` | Accepted. Someone who has booked should not start speed-to-lead. |
| Deviation 7: demo agency refused | Accepted. Same as Authorize.net. |
| Concern 1: disabled webhook unnoticed | **Changes needed: I2** (daily poll in the poll seam, not on page load). |
| Concern 2: `invitee_no_show.created` | Outside the plan. Carry to the appointments or no-show work. |
| Concern 3 (brief's concern 5): mock port clash | Real, and not in this repo. Lane 2's `.env.local` has GHL 4799, Google 4798, Twilio 4797, Resend 4796 and Stripe 4795, but no `ANET_MOCK_PORT` or `CALENDLY_MOCK_PORT`. Both lanes therefore default to 4694 and 4693. **Fix:** add `ANET_MOCK_PORT=4794` and `CALENDLY_MOCK_PORT=4793` to `Worktrees\lane2\.env.local` (the coordinator, not a commit). |
| Concern 4: guessable URL | **Changes needed: I1.** |
| Concern 5: card wording on a real account | Carry for Renan's click-through (with M5). |
| Concern 6: funding clients get no texts | Accepted. Correct by the gate. |
| Concern 7: agency discovery calls | Accepted. No special code needed. |

## Fix round 1

1. **I1:** random `hook_key` address (migration through `npx supabase migration new`, then `gen:types`). The route looks connections up by it. Tests: numeric id → 404, not counted; lockout only on the real address; a reconnect keeps it.
2. **I2:** `calendlyWebhookPoll` (24 h + jitter). Disabled or 404 → `CALENDLY_WEBHOOK_DISABLED`; token 401 → `CALENDLY_TOKEN_REVOKED`; the words go in `CALENDLY_INVALID_WORDS`. `next_poll_at` set on connect. Integration tests for all three answers.
3. **I3:** email-only match when the invitee has an email; the phone is dropped from the row when there is no email match. Test the shared-phone case.
4. **M1:** remove the old webhook after the new secret is stored. Test: a reconnect with a Free-plan token leaves the old webhook in place.
5. **M6a:** the scope line on the card. Optionally M6b.
6. **M7:** calendar.ts uses `bookingTitle`.
7. **Coordinator:** add `ANET_MOCK_PORT=4794` and `CALENDLY_MOCK_PORT=4793` to lane 2's `.env.local`.

Carries: M2 (connect lock), M3 (create after cancel), M4 (200 for deterministic failures, all hook routes), M5 plus concern 5 (real-account check of retry signing and the menu path), concern 2 (no-show events).
