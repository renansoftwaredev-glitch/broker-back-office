# Task 48 report (lane 1): Calendly bookings

**Status: DONE_WITH_CONCERNS**

Branch feat/automation-engine. Not pushed. Staged by path only. Nothing under .superpowers/, .claude/ or docs/screenshots/ was staged.

## Commits
| Hash | Subject |
|---|---|
| 05b08015 | feat(calendly): bookings into appointments with signed webhooks |
| 1fff167b | feat(calendly): the Calendly card on Connections: paste the token once, last booking received, Disconnect |
| 94373734 | fix(calendly): the card's status line sits right under what it does, as in the mock |
| 638cc6d5 | chore(calendly): CALENDLY_BASE_URL in go-live and .env.example; the Calendly route's connection lookup and its codes in the guard tests |

## What I checked first (live docs, fetched 2026-10-15)
| Source | What it says | Used for |
|---|---|---|
| https://developer.calendly.com/receive-data-from-scheduled-events-in-real-time-with-webhook-subscriptions | `POST /webhook_subscriptions` takes `url`, `events`, `organization` and `scope` (`user` or `organization`). Regular members may use `user` scope only. Events include `invitee.created` and `invitee.canceled`. | The subscription; scope `user` |
| https://developer.calendly.com/openapi/calendly-api.yaml | `signing_key` is optional on create. `organization` is required even with `user` scope. The 201 answer is `{resource:{uri, callback_url, state,…}}`. 409 means "Attempt to create a resource that already exists". `DELETE /webhook_subscriptions/{webhook_uuid}` answers 204. `GET /webhook_subscriptions` needs `organization` and `scope`, and takes `user` and `count` (≤100). `GET /users/me` returns `resource.uri` and `resource.current_organization`. The Invitee has `uri`, `email`, `name`, `first_name`, `last_name`, `text_reminder_number`, `rescheduled`, `old_invitee`, `new_invitee`, and `scheduled_event{uri,name,start_time,end_time}`. Other events exist, including `invitee_no_show.created`. | client.ts, webhook.ts, the mock |
| https://developer.calendly.com/api-docs/overview/webhooks/webhook-signatures | The `Calendly-Webhook-Signature` header is `t=<unix>,v1=<hex>`. The signature is HMAC-SHA256 of `t + "." + body` with the signing key. Their example rejects anything outside 3 minutes. With a personal access token, the signing key is set at create. | verifyCalendly |
| https://developer.calendly.com/docs/api-guides/see-how-webhook-payloads-change-when-invitees-reschedule-events | A reschedule fires both `invitee.canceled` (with `rescheduled: true`) and `invitee.created` (for the new event, with `old_invitee`). The page gives no order. | The reschedule rule |
| https://developer.calendly.com/api-docs/overview/webhooks/webhook-errors | Calendly retries any non-2xx for 24 hours with back-off. After that the webhook is disabled and has to be made again. | 200 for a client in Deleted and for a signed body we cannot read |
| https://developer.calendly.com/api-docs/overview/rate-limits | Limits are 500 requests per user per minute on paid plans and 50 on Free. A 429 comes with `X-RateLimit-Reset` and no `Retry-After`. | The app makes 2–4 calls per Connect and 1 per Disconnect, so it never comes near the limit |
| calendly.com/help/calendly-api-overview (via search, 2026-10-15) and third-party guides | Webhooks need a paid plan. The help page lists Professional/Standard/Teams/Enterprise; third-party guides say Standard or higher. The token is made under Integrations & apps → API & webhooks (Hookdeck guide). | The card's "First" line and the refusal words |

**How a reschedule is handled:** the cancel marked `rescheduled: true` is ignored. The create that names `old_invitee` moves that appointment: same row, new `external_id`, new time and title. So in either order, the result is one appointment at the new time. This is GHL row D21.

## What was built
- **`src/lib/connectors/booking.ts`**
  - `BookingEvent` (the plan's shape plus `previousId`) and `applyBooking(db, source, event)`. It returns `{appointmentId, contactId} | null` and is shared with Cal.com in Task 66.
  - Behaviour:
    - A cancel sets `cancelled` on booked or confirmed appointments only.
    - The same external id seen again returns the existing appointment.
    - A move updates the old one.
    - Otherwise the contact is found or filled through `prepareImportRows` → `import_contacts`. That is fill-only, and EF19 cleaning applies. Then the appointment is upserted with `ignoreDuplicates` on (client, source, external_id).
    - A contact made here has `imported_at` cleared and emits `contact.created` itself (the intake carry, EN35).
  - Titles have sensitive numbers removed and are cut to 200 characters.
  - No consent is recorded, so the send gate blocks texts with NO_CONSENT.
- **`src/lib/connectors/calendly/spec.ts`**: the card (`calendlyCard` with `afterDisconnect`), the token pattern, the events, the 180 s tolerance, the texts line and the invalid words. The facts list includes URLs and dates.
- **`src/lib/connectors/calendly/client.ts`**: `calendlyMe`, `addCalendlyWebhook`, `removeCalendlyWebhook`, `calendlyHookUrl` (through appUrl, EF14), and reading and writing the Vault secret.
  - `addCalendlyWebhook` handles a 409 by finding our callback URL, deleting it and making it again, once.
  - Calendly's URIs are never fetched as given. Only a uuid matched by `^https://api\.calendly\.com/<kind>/<uuid>$` is put after our own base, so the token cannot be sent to another host.
- **`src/lib/connectors/calendly/webhook.ts`** (pure):
  - `signatureShape` and `verifyCalendly`. The check uses `|now − t| ≤ 180 s` and `timingSafeEqual` on two 32-byte buffers.
  - `readCalendlyEvent` turns a delivery into a BookingEvent, or null.
- **`src/app/api/hooks/calendly/[connectionId]/route.ts`**, in this order:
  1. the Task 45/47 refusal counter: 503 with Retry-After once there are 120 refusals in a minute;
  2. a 256 KB body cap (413);
  3. the connection by id (404 if it is not Calendly; 200 for a client in Deleted);
  4. the header shape, checked before Vault is read (401, counted);
  5. the HMAC and the timestamp with this connection's own key (401, counted);
  6. a signed body that does not parse gets 200 and a logged code;
  7. `applyBooking`, then `kickEngine` if anything changed.

  Logs hold a code and the client id only.
- **`src/lib/actions/connections.ts`**:
  - `connectCalendly({client_id, token})` does the following:
    - It checks owner/admin access, refuses the demo agency (EN004) and checks APP_URL.
    - It calls `users/me`. A 401 gives "Calendly did not accept this token…", and nothing is stored.
    - It removes the old webhook with the old saved token.
    - It upserts the connection row.
    - It makes the subscription with a new 32-byte base64url signing key. If Calendly answers 403 (Free plan), the row becomes `invalid` / `CALENDLY_WEBHOOK_REFUSED` with words.
    - It stores `{token, signingKey, webhook}` in Vault (`conn_calendly_<client>`) and marks the row connected (`account_ref` = the user URI).
  - Disconnect: `tellProvider` now removes our subscription with the saved token (best effort, logged by code). `connection_disconnect` then deletes the row and the secret.
- **Catalog, panel and page**:
  - `calendlyCard` was added to CONNECTOR_CARDS and to the ConnectorCard key union.
  - The panel shows Controls ("Connect Calendly" / "Manage Calendly") with `CalendlyConnect` for owners and admins, a Disconnect question, and the invalid words.
  - The status line reads "Last booking received <date, time, zone>" or "Waiting for the first booking."
  - The texts line is shown to everyone.
  - The page reads the newest `appointments.created_at` with `source = 'calendly'` under row-level security. No schema change.
- **`src/components/connection-controls.tsx`**: `CalendlyConnect` has one password field. It is cleared on every submit and never filled back. It has a hint, `role=status` with focus, and `method="post"`.
- **`src/lib/connectors/test-override.ts`**: `CALENDLY_BASE_URL` (vendor origin https://api.calendly.com). It is also listed in docs/go-live.md §11(a) and .env.example.
- **Tests and test setup**:
  - `tests/integration/mocks/calendly.ts`: users/me, webhook create/list/delete with 401/403/409/404, and `deliver` signing the way Calendly documents it.
  - `tests/e2e/app-url.ts`: CALENDLY_MOCK_PORT 4693.
  - `playwright.config.ts`: CALENDLY_BASE_URL for the app.
- **No migration.** Appointments already allow `source 'calendly'`. Connections take any provider key. The service role already has write access to appointments. send_gate, call_record and health_check were not touched, and no engine function was re-created.

## Tests
- **Integration, `tests/integration/connectors-calendly.test.ts` (9).** The plan's six by name, plus:
  - "a token Calendly refuses, a Free plan and staff each get their own answer"
  - "Disconnect removes our webhook at Calendly and deletes the saved token"
  - "a client in Deleted answers 200 and saves nothing"

  Coverage includes:
  - Vault-only storage, and a reconnect replacing the subscription (still one, with a new key).
  - A 409 left behind replaced.
  - The contact made from the invitee: E.164 phone, source "Calendly", `imported_at` null, no consents.
  - An SSN-shaped title stripped.
  - The reminders template's confirmation sent and its run waiting for the day before.
  - Reschedule in both orders.
  - Refusals: another key, ±4 minutes, no header, a header of the wrong shape, a changed body, another client's connection, 404s and 413. A 170 s-old delivery is accepted.
  - Two identical deliveries at once.
  - Logs never contain the token or the signing key.
- **Unit, `tests/unit/connectors/calendly.test.ts` (5)**: the documented signature, refusals at 180/181 s either way, bad headers, how events read (booked, moved, cancelled, reschedule-cancel ignored, junk).
- **E2E, `connections.spec.ts`**:
  - New: "an owner connects Calendly with a token and a booking shows as received". It pastes the token, checks the focused status and the cleared field, sees "Waiting for the first booking.", posts a forged delivery (401) and a signed one (200), reloads to see "Last booking received", runs axe, then Disconnects and checks the webhook is gone.
  - Staff test: the card count goes from 8 to 9, and staff see the Calendly card in words only.
- **Guard tests**: admin-client-guard has the route's `from connections` line. The describe.test code scanner has `CALENDLY_BASE_URL`, `CALENDLY_ANSWER_INVALID` and `MISSING` as not-reasons.

## Seen failing first
- **Integration:** the whole file failed before the route and action existed (import of the route).
- **The integration tests passed on their first run after the code.** So I ran mutants:
  - The tolerance check removed: "stale" failed.
  - The rescheduled-cancel rule removed: "reschedule" failed.
  - The early "already known" return removed: it survived, because the later upsert covers it, so that return is an early exit, not a guard.
- **Unit:** the tests were written after webhook.ts and passed on their first run (not watched red).
- **E2E:** the staff test failed on the card count (8 → 9) and was updated. The new Calendly e2e test passed on its first run (not watched red).
- **Full unit suite:** the first run failed 4 tests (admin guard, code scanner, and two env checklist tests). They were fixed in 638cc6d5.

## Gate (after `npx supabase db reset` + `npm run seed:packs` + `npm run demo:seed`, at 638cc6d5 except the e2e on 94373734 code)
| Check | Result |
|---|---|
| `npm run test:db` | 113 files, 5,577 tests, PASS |
| Unit (`vitest run`) | 218 files, 5,138 tests passed |
| `npm run test:int` | 64 files, 583 tests passed |
| typecheck | clean |
| lint | 0 errors; 1 warning that was already there (`.superpowers/.../mock-src/partners.mjs`) |
| `npm run build` | compiled; `/api/hooks/calendly/[connectionId]` listed |
| `npm run gen:types` | no content diff (line endings only, restored) |
| E2E connections + workflows + design + navigation + partners | 116/116 passed in one run (10.7 min) |
| `npm run demo:reset` | run at the end |
| Impeccable detector on connection-controls.tsx and connections-panel.tsx | `[]` |

The e2e set ran after the chore commit; that commit only touched docs and tests.

## Design (impeccable, Operate, mock first)
- There is no PRODUCT.md or DESIGN.md, so the incumbent connection-card system is the authority. This is an extension, not a new world.
- The skill's one-time question to the user could not be asked: the brief forbids subagents and messages to other sessions, and this session is an implementer. I proceeded on the brief.
- **Mock:**
  - Source: `LEDGER\design\mock-src\calendly-48.mjs`, renderer `calendly-48-render.mjs`.
  - HTML: `LEDGER\design\mock-calendly.html` and `mock-calendly-new.html`.
  - PNGs (1440 and 390, connected and not-connected-with-form-open): `LEDGER\design\mocks\48\`.
- **Built screenshots, in `LEDGER\design\built\48\`:**
  - `calendly-connect-1440.png` and `-390.png`
  - `calendly-connected-1440.png` and `-390.png`
  - full-page versions of each: `*-page-1440.png` and `*-page-390.png`

  No sideways scroll at 390 (checked in the temporary spec). The temporary spec was deleted and never staged.
- **One fix from inspecting the screenshots (94373734):** "Last booking received" sat below the billing and First lines. It now sits right under what the card does, as in the mock.

## Deviations
1. **`BookingEvent` gains `previousId`** (the old invitee for a move), and **`applyBooking` takes `source`** ("calendly" | "calcom"). The plan's type had no way to name the appointment being moved.
2. **No migration and no new column for "last booking received".** It is read from the newest Calendly appointment's `created_at`. A cancellation alone does not update it.
3. **The webhook uses scope `user`** (that token's own bookings). Any member's token can make it, so it works on every Calendly plan level. A team account whose bookings belong to several Calendly users needs one token per user, or organization scope later.
4. **The allow-list (ruling 53) needed no new glob.** `src/app/api/hooks/**` and `connections.ts` were already on it. Only the route's cross-client lookup line was added to ENGINE_DIRECT_CALLS.
5. **Health monitoring (Task 89, `noteWebhook`/`watched`) is not wired for Calendly.** `webhook_health`'s provider check and `health_check` would have to be re-created, and the brief forbids touching health_check. Refusals use the Task 45/47 in-memory counter instead.
6. **A new invitee emits `contact.created`** (the intake carry), not `lead.received`. Someone who has already booked should not start speed-to-lead.
7. **The connect action refuses the demo agency (EN004)**, as Authorize.net's does.

## Concerns
- **A disabled webhook goes unnoticed.** Calendly disables the webhook after 24 hours of failed deliveries, sends no alert, and the card does not check the subscription's `state`. A "check the webhook" poll (or a check on page load) would catch it. Not built.
- **No-shows from Calendly are not used.** `invitee_no_show.created` exists and could mark appointments `no_show` (which would start the no-show rebook template). Not subscribed: outside the plan.
- **The e2e mock port is shared with lane 2.** CALENDLY_MOCK_PORT defaults to 4693, and lane 2's `.env.local` does not set it. If both lanes ran connections e2e at the same time they would collide (the same as ANET_MOCK_PORT 4694).
- **The webhook URL contains the connection's numeric id.** Like Authorize.net's, it can be guessed. Without the signing key the route only refuses, and refusals are rate-limited.
- **The card wording needs a real-account check.** "Integrations & apps → API & webhooks" comes from a third-party guide; Calendly's own help page was only seen via search. Worth a click-through when Renan has a paid Calendly account.
- **Funding clients:** bookings record no consent, and status-only SMS rules still apply through the gate, so funding customers get no texts from a booking.
- **The agency's own discovery calls:** they reach the agency's client like any client's, once that client connects its Calendly. No special code.
