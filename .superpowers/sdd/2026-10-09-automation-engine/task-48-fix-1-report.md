# Task 48 fix round 1 report (lane 1): Calendly

**Status: DONE**

Branch feat/automation-engine. Not pushed. Staged by path only.

| Hash | Subject |
|---|---|
| b8be57aa | fix(calendly): a random hook key in the address, a daily webhook check, email-only contact match, the old webhook removed last (Task 48 fix round 1: I1, I2, I3, M1, M6, M7) |

## Fixes
- **I1: the address is a random key.**
  - **Migration** `supabase/migrations/20261015070723_calendly_hook_key.sql`, made with `npx supabase migration new`:
    - adds `connections.hook_key text unique check (hook_key ~ '^[A-Za-z0-9_-]{32}$')`;
    - members have no write grant on connections, so only the service role writes it.
    - `gen:types` was run and committed (one column).
  - **`connectCalendly`** makes 24 random bytes (base64url) on the first connect and keeps the existing key on every reconnect.
  - **Address:** `/api/hooks/calendly/<hook_key>`. The route folder was renamed from `[connectionId]` to `[hookKey]`.
  - **Route:**
    - A key of the wrong shape answers 404 before anything is looked up.
    - The lookup is `hook_key` + `provider = 'calendly'`.
    - A 404 is never counted toward the lockout, and the lockout is keyed on `calendly:<hook_key>`.
  - The ruling-53 line in admin-client-guard follows the new path.
- **I2: a daily webhook check, `calendlyWebhookPoll`** (in `calendly/client.ts`, registered in `POLLS`):
  - **Timing:** every 24 h, with up to 1 h of jitter.
  - **Call:** `GET /webhook_subscriptions/<uuid>` with the saved token.
  - **Codes:**
    - The state is not `active`, the answer is 404, or no webhook is saved: `CALENDLY_WEBHOOK_DISABLED` (401).
    - The token answers 401: `CALENDLY_TOKEN_REVOKED` (401).
  - **What happens:** a 401 is an "auth" failure, so run.ts marks the connection through `connectionFailed`, and the card shows `CALENDLY_INVALID_WORDS`:
    - "Calendly stopped sending bookings to us. Connect again to turn it back on."
    - "Calendly no longer accepts the saved token. Make a new one and connect again."
  - **Other failures** (Calendly down, a 429) leave the connection as it is.
  - **Scheduling:** connect sets `next_poll_at` to now + 24 h.
  - **Untouched:** health_check and webhook_health.
  - **The mock** gained `GET /webhook_subscriptions/{uuid}` and a `state` per subscription.
- **I3: email-only match.** `booking.ts` drops the phone from the `import_contacts` row whenever the invitee has an email. So the contact is matched and filled by email only, and the number goes nowhere. Only an invitee with no email is matched and kept by number. Contacts never get a consent row from a booking.
- **M1: the old webhook is removed last.**
  - It now goes after the new secret is stored and the row is marked connected, and only when its URI differs from the new one.
  - When the connection was working and Calendly refuses the new webhook, nothing changes: no invalid mark, the old webhook and key stay. The answer says so in words: "Calendly would not add the webhook for this token, so nothing changed: bookings keep coming in as before. Webhooks need a paid Calendly plan."
- **M6a:** the card's First line ends with "Only bookings on the pages of the person who makes the token come in."
- **M6b (optional, done):** `afterDisconnect` now reads "Disconnected. We asked Calendly to remove our webhook and deleted the saved token. To be sure, delete the token in Calendly too."
- **M7:** `google/calendar.ts` uses `bookingTitle`. Its own `TITLE_MAX` and `stripSensitive` import were removed.
- **Item 7 (lane-2 mock ports):** done by the controller, as the brief said.

## Tests
- **New integration tests** in `connectors-calendly.test.ts` (13 tests, was 9):
  - "the address is a random key: a numeric id is 404 and not counted, and only the real address locks out":
    - 130 posts to the numeric id all get 404, then a good post gets 200;
    - 120 wrong-signature posts to the real address get 401, then the next one gets 503 with Retry-After 60.
  - "the daily check marks a webhook Calendly disabled or deleted, and a token it no longer takes":
    - healthy: still connected, next check in more than 23 h;
    - `state: disabled`: CALENDLY_WEBHOOK_DISABLED;
    - deleted (404): CALENDLY_WEBHOOK_DISABLED;
    - token removed (401): CALENDLY_TOKEN_REVOKED;
    - the words for both codes are checked.
  - "an invitee with an email never lands on another contact by phone":
    - Bob shares Alice's number, and Dave shares the number of Carol, who has no email;
    - both get new contacts with no phone, and Alice and Carol are unchanged.
  - "a reconnect that Calendly refuses leaves the working webhook in place":
    - a Free-plan token leaves the webhook and the connected status;
    - another paid account makes its webhook first, then the old one is removed.
- **Changed integration tests:**
  - The first test asserts the hook key's shape, `next_poll_at` more than 23 h out, and that a reconnect keeps the key and address.
  - The booked test now expects `phone: null` (I3).
  - Every `post` uses the hook key.
- **E2E (`connections.spec.ts`):** the address must match `[A-Za-z0-9_-]{32}`, the card shows the scope line, and the Disconnect words are the new ones.
- **Unit:**
  - `polls.test.ts` fixture: adds `hook_key: null`.
  - describe.test: the two new codes are listed as not-reasons ("the Calendly card words them; no step waits on Calendly").

## Seen failing first
- With the route folder renamed but no migration or code yet, all 13 integration tests failed. The select of the missing `hook_key` column failed in each.
- After the code, a mutant per fix made its own test fail (1 failed, 12 skipped each):
  - I3 (phone kept);
  - I2 (the poll not registered);
  - M1 (the old webhook removed first);
  - I1 "kept on reconnect" (a new key every connect).
- E2E changes were made with the code and not watched red.

## Gate (after `npx supabase db reset` + `npm run seed:packs` + `npm run demo:seed`, at b8be57aa)
| Check | Result |
|---|---|
| `npm run test:db` | 113 files, 5,577 tests, PASS |
| Unit | 218 files, 5,138 tests passed |
| `npm run test:int` | 64 files, 587 tests passed (+4) |
| typecheck | clean. A stale `.next/dev/types` from an earlier dev server named the old route folder and was deleted. |
| lint | 0 errors; 1 warning that was already there (`.superpowers/.../mock-src/partners.mjs`) |
| `npm run build` | compiled; `/api/hooks/calendly/[hookKey]` listed |
| `npm run gen:types` | no diff after the committed regeneration |
| E2E connections + workflows + design + navigation + partners | 116/116 passed in one run (10.4 min) |
| `npm run demo:reset` | run at the end |

## Screenshots
Re-shot into `LEDGER\design\built\48\`, because the card now has the scope line:
- `calendly-connect-1440.png` and `-390.png`
- `calendly-connected-1440.png` and `-390.png`
- full-page versions of each

No sideways scroll at 390. They were taken by a temporary spec, which was deleted and never staged.

## Deviations
1. **The I2 poll lives in `calendly/client.ts`** next to the other Calendly calls, rather than in a new file.
2. **M1 goes slightly past the review.** A reconnect that Calendly refuses also leaves a working connection's status alone, not only its webhook. Otherwise the card would say invalid while bookings keep arriving, and the daily check (which polls connected rows only) would stop.

## Carried (from the review, unchanged)
- **M2:** a connect lock for two Connect presses at once.
- **M3:** a create that arrives after its own cancel.
- **M4:** answer 200 for deterministic failures, in all hook routes.
- **M5 and concern 5:** on a real account, check whether retries are signed with a new `t`, and the menu path.
- **Concern 2:** no-show events.
