# Task 58 report: the client's own Resend account and domain as its email sender; bounces and complaints

Status: DONE_WITH_CONCERNS (all built and green; concerns are hand-offs and [A] readings, below).
Checkout `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine, BASE 0198b90 (af4d1c7 at start). Not pushed.
Staged by path only; nothing under .superpowers/, .claude/ or .env.local staged. No real Resend call anywhere: the mock only.

Commits:
- c69cf4e feat(db): Resend events applied once per event id, forward only; a permanent bounce blocks email to that address in the send gate
- f72b3dd feat(resend): the client's own Resend account and domain as its email sender; bounces and complaints
- 41a3f17 test(e2e): an owner connects Resend, copies the DNS records and sees Verified after the check
- f51fa03 test(engine): the window test's fake sender sees the step's idempotency key

## Built, file by file

### SQL `supabase/migrations/20261013100629_resend.sql` (`npx supabase migration new resend`)
- `messages.status` check re-made with `undelivered` (EN139: a Transient/Undetermined bounce; forward rank sending < sent < delivered =
  undelivered < failed).
- `private.email_suppressions (client_id, email_sha256, source 'bounce', created_at)`, PK (client_id, email_sha256), cascade on client;
  revoked from every API role. `private.email_hash(text)` = sha256(lower(btrim(email))), revoked from every API role.
- `private.send_gate` re-created from its NEWEST body (20261013045153_contact_dnd.sql, copied by script; diff = `v_email` declared, the
  contact's email read in the existing select, one check 4b before A2P: email to a suppressed address → block `EMAIL_BOUNCED`, fallback
  `none`). Revoke restated.
- `public.resend_event(p_client_id, p_event_id, p_type, p_email_id, p_to, p_bounce_type) returns text` (definer, postgres-owned,
  `search_path=''`, service_role only): 22023 for a bad event id shape; Deleted client → 'deleted' (writes nothing); a type outside the six
  → 'ignored'; the email must be this client's Resend message (`provider 'resend'`, provider_id = email id) else 'unknown'; dedupe through
  `engine_event_add(client, <type>, 'resend', <svix-id>, contact…)` → 'duplicate'; then delivered → delivered; bounced Permanent →
  failed `RESEND_BOUNCED` + suppression of `p_to` (contacts only, not staff notices); bounced other → undelivered `RESEND_BOUNCED_SOFT`;
  failed → failed `RESEND_FAILED`; suppressed → failed `RESEND_SUPPRESSED`; complained → revoked email MARKETING consent (source
  `complaint`) + `error_code RESEND_COMPLAINED` (status kept); delivery_delayed → nothing. Status only moves forward.
- `supabase/tests/resend.test.sql` (new, 24): each event type, duplicate id, one engine event, forward-only (late delivered, bounce after
  delivered), the gate block and its case-insensitive hash, a new address goes, complaint consent + gate OPTED_OUT, another client's email
  unknown, Deleted client, bad id 22023, grants/definer/owner/search_path, suppressions closed to API roles.
- `src/lib/database.types.ts` regenerated (resend_event).

### TypeScript
- `src/lib/connectors/resend/spec.ts` (client-safe): `resendCard` ("Resend email"; billedBy and afterDisconnect verbatim from the brief;
  no hiddenForPacks: funding/credit email is allowed, the gate's copy rules apply as for Gmail), `RESEND_EVENTS`, `KEY_HINT`,
  `keyWords(code, status)` (EN137 sentences), `domainState` (EN138 words; partially_verified sendable only with
  `capabilities.sending === "verified"` [A]), `RECORD_STATUS_WORDS` (known words, others shown raw), `RESEND_INVALID_WORDS`,
  `emailSenderChoices(connections)` and `emailProviderLine` (carry 12 lines, sourced and dated 2026-10-13), `EMAIL_PROVIDER_WORDS`.
- `src/lib/connectors/resend/client.ts` (server-only): `resendUrl` (RESEND_BASE_URL at call time, test-only, else api.resend.com),
  `resendError` by error name (401 restricted → RESEND_SEND_ONLY_KEY; 403 restricted/suspended → RESEND_KEY_OFF; 429 → RATE_LIMIT /
  DAILY_QUOTA / MONTHLY_QUOTA; 409 → KEY_REUSED / IN_FLIGHT; 403 validation_error → RESEND_DOMAIN_NOT_VERIFIED; else RESEND_HTTP_<n>),
  `resendCall` (one throttle per client account, 10 per second, ponytail per process: Task 70 M2 pattern on `createThrottle`), `resendKey`
  (connection + Vault per call; not connected → RESEND_NOT_CONNECTED 401 not reached), `resendSender(db)`: From = the connection's
  account_ref (the From address on the verified domain) with the from-name, Reply-To, `checkEmailParts` guards (shared with Gmail),
  text body, headers (List-Unsubscribe pair on marketing), `Idempotency-Key` header from the step; 409 in-flight re-thrown as not reached.
- `src/lib/connectors/resend/domains.ts`: `findOrAddDomain` (reuse by name, else POST), `domainIdOf`, `verifyDomain`, `readDomain` (records
  exactly as returned: type, name, value, ttl, status, priority), `ensureWebhook` (the existing webhook for our address from the list,
  else POST /webhooks with the six events; signing_secret shape checked).
- `src/lib/connectors/resend/webhook.ts`: `readEvent` (64 KB [A] cap, content-length and streamed), `receiveResendEvent(db, endpointId,
  headers, raw, nowSec)`: endpoint secret from Vault, `verifyStandardWebhook` (401), JSON (400), `resend_event` RPC.
- `src/lib/connectors/dmarc.ts`: `organizationalDomain` (ponytail two-part suffix list), `dmarcProblem` (the brief's sentence verbatim),
  `dmarcRecords` (one TXT lookup, 2 s, never for .test/.example/.invalid/.localhost).
- `src/app/api/hooks/resend/[publicId]/route.ts`: no-store; 413 over 64 KB; 404 for a bad id, an unknown endpoint or one that is not
  preset 'resend'; Deleted client → 200, nothing written; signature before any write (401); 500 on a database failure (logged by code and
  client id only). GET 405.
- `src/lib/automation/webhooks.ts`: `verifyStandardWebhook` also reads `svix-id/-timestamp/-signature` (row 33); the clock was already a
  parameter. `src/app/api/hooks/in/[publicId]/route.ts`: a Resend endpoint answers 404 there (it never makes leads).
- `src/lib/connectors/email.ts`: `resend` in `emailSenderFor`; `EmailSender.send` gains `idempotencyKey?`. `gmail.ts`: guards moved into
  exported `checkEmailParts` (buildMime unchanged in behaviour).
- `src/lib/automation/step.ts`: every email send passes `idempotencyKey = trifecta-step-<run>-<node>-<visit>`; a Resend send fails with
  delivery `idempotent_key` (an unclear 5xx/timeout is retried under the same key, released, never `unknown`) unless the next try would land
  past 24 h after the first failure (`IDEMPOTENCY_KEY_MS`, errors.ts) → unknown; RESEND_DAILY_QUOTA holds to the next 00:00 UTC,
  RESEND_MONTHLY_QUOTA to the 1st of next month 00:00 UTC [A]; every rate-limit hold now passes `release: true` (see Deviation 5).
- `needs.ts` EMAIL_SENDERS_BUILT += resend; `catalog.ts` resendCard + card key type; `providers.ts` comment; `describe.ts` REASON_TEXT for
  the 18 new codes; `load.ts` `fromAddress` for resend (account_ref).
- `src/lib/actions/connections.ts`: `connectResend` (requireClientAdmin, demo EN004, APP_URL check; Resend first: domain found/added and
  read; then the endpoint (webhook_endpoint_create as the member, preset 'resend', lead_source false; reused on reconnect), the webhook
  (removed endpoint if Resend refuses), signing secret → Vault `conn_hook_<id>`, connection row, key → Vault `conn_resend_<client>`, status
  pending/connected, account_ref = From address; verified → email_provider 'resend' when none chosen + engine_connection_restored),
  `checkResendDomain` (verify then read; 401/403 marks the connection invalid with the code; status words), `setEmailProvider`,
  `saveSendingRules` takes `email_provider` (same check), `adminEndpoint` refuses Resend endpoints (no rotate/edit/delete from Webhooks).
  `saveResendWebhookSecret` not built (EN140: no paste step).
- UI: `src/components/resend-card.tsx` (API key password field cleared after every try, Domain, From address, Connect / Connect again; Check
  again; Disconnect with confirm and focus handling; "DNS records to add" list, each record as returned with its own Copy button; the
  DMARC warning when any). `connections-panel.tsx`: Resend controls for owners/admins, "Waiting for the domain to be verified" status,
  "Sends from <address>" for every member, invalid words. `sending-rules-form.tsx`: "Send email through" select (connected accounts, each
  with its line; a stored sender that cannot send now shown "(not connected)"; sent only when changed), staff Facts line. Connections page:
  Resend endpoints left out of Webhooks (and the Webhooks in card), choices passed in. `contact-sections.tsx`: undelivered in words.

### Tests
- Unit: `tests/unit/connectors/dmarc.test.ts` (3, the brief's names), `tests/unit/connectors/resend.test.ts` (4: the official Svix vector
  at its own timestamp 1731705121, ±300 s edge, other secret/body/id, missing header, webhook-* names still work; key words; domain words;
  errors by name), `step.test.ts` (+1 Resend: key passed, retried within 24 h, unknown past it, Gmail unknown at once, quota holds released
  with their reset times; 1 expectation p_release false → true), `gmail.test.ts` (resend sender now built), `admin-client-guard.test.ts`
  (route on the list, connector code never reaches the service role, ENGINE_DIRECT_CALLS += the route's `from webhook_endpoints`).
- Integration: `tests/integration/mocks/resend.ts` (bounded 64 KB reads, port 0 sets RESEND_BASE_URL until closed; key permissions, domain
  ownership, verify via `dnsAdded`, webhooks with secrets, Idempotency-Key semantics, failSend queue) and
  `tests/integration/connectors-resend.test.ts` (11: the brief's eight by name + key refusals, Deleted client, same-key retry + daily
  quota then sent next day). After every test: no log line holds a key or a signing secret. `vitest.integration.config.ts`:
  RESEND_BASE_URL = 127.0.0.1:9. `engine-window.test.ts`: the fake sender's expectation includes the key.
- e2e: `tests/e2e/resend.spec.ts` (the brief's test: paste, Connect, key field empty, 3 records, Copy into the clipboard, Check again
  waiting → records added → Verified, card Connected, the select shows "Resend: from <domain>, for workflows and bulk mail", no key in the
  page, axe, 375 px). `app-url.ts` RESEND_MOCK_PORT 4696; `playwright.config.ts` RESEND_BASE_URL; `connections.spec.ts` staff card count 6.

## TDD evidence
- Unit RED: dmarc + resend test files failed on import (no modules), 0 tests ran. GREEN: 3/3 and 4/4 (gmail 10/10).
- Integration RED: `connectors-resend.test.ts` failed on import of the route (0 ran). First full run 9/11: two test errors of mine (run
  status is 'completed' not 'done'; the quota contact also started the first workflow). Fixed in the test → 11/11.
- Mutant: the rate-limit hold with `release: false` → the "next day it goes" assertion fails (1 failed); restored → green.
- pgTAP RED: `resend.test.sql` → `function public.resend_event(...) does not exist` (planned 24, ran 0). GREEN 24/24 after
  `npx supabase migration up --local`.
- e2e RED: `RESEND_MOCK_PORT` not exported (no tests found). GREEN first run 1/1.
- Order honesty: the step.test Resend unit test was written after step.ts changed (it failed twice on fixture details, visit_no 4 and the
  1 s rung, before passing); the window test expectation and the connections.spec count were updated after the suites showed them.

## Gate (one run each, after `npx supabase db reset && npm run seed:packs && npm run demo:seed`, all exit 0)

| Check | Result |
|---|---|
| `npm run test:db` | 73 files, 4037 tests, PASS |
| `npm test` | 169 files, 4460 passed |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 35 files, 340 passed (first run 339/340: engine-window expectation, fixed in f51fa03, file re-run 5/5, suite re-run 340/340) |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npm run gen:types` | no diff (line endings only) |
| `npm run build` | success; `/api/hooks/resend/[publicId]` listed (ƒ) |
| whole e2e (`npx playwright test`; playwright.config.ts and app-url.ts changed) | 274 passed (13.2 m), first run |
| `npm run demo:reset` | exit 0 (after the e2e) |

## Deviations (and why)
1. **account_ref = the From address**, not Resend's domain id (brief): the sender needs the From address and connections has one free
   column; the domain id is found by name in the client's account on Check again (one list call), and `clientFacts.fromAddress` (Task 81
   carry) reads account_ref like Gmail's.
2. **No `PRESETS.resend`**: PRESETS is the list of lead senders a person picks under Webhooks; a Resend endpoint is made only by
   connectResend (preset string 'resend' on the row), hidden from the Webhooks list, refused by `/api/hooks/in/` and by the webhook
   actions.
3. **No `saveResendWebhookSecret`**: EN140, the webhook is made by API with its secret in Vault.
4. **Idempotency-Key from the step, not the message id** (carry 8): a refused try frees the step and the next try makes a new message row
   (engine_hold release), so the message id changes between tries; `trifecta-step-<run>-<node>-<visit>` is the same for every try of one
   step, which is what makes the retry idempotent. Gmail ignores the field.
5. **Every rate-limit hold is released** (`p_release: true`). Found while building the quota hold: engine_hold frees a begun step by itself
   only for RATE_LIMIT/CONNECTION_INVALID, so a GMAIL_DAILY_LIMIT hold (Task 21) left the step begun and the next day's claim would settle
   it as INTERRUPTED (never sent). One flag in the shared path fixes Gmail's daily limit and Resend's quotas; RATE_LIMIT itself behaves
   as before. Covered by the integration "next day it goes" assertion (mutant caught).
6. **messages.status gains 'undelivered'** for EN139's Transient/Undetermined bounce (the column had no such value).
7. **Permanent-bounce block is a per-client address suppression** (private.email_suppressions + gate 4b) rather than a contact flag, so a
   changed address is not blocked (EN139 "until the address changes").
8. **Quota "Needs-line sentence"** (carry 11) is the run log's held line (REASON_TEXT for RESEND_DAILY_QUOTA / RESEND_MONTHLY_QUOTA); the
   Workflows Needs list stays about missing connections.
9. **Unknown public id → 404, Deleted client → 200** on the route (the brief's "the endpoint must have preset 'resend'"); a direct
   service-role read of webhook_endpoints with clients(deleted_at) (pinned in the guard test), as the Twilio status route does.
10. Extra files beyond the brief's list: errors.ts, describe.ts, load.ts, gmail.ts, the in-route, resend-card.tsx, contact-sections.tsx,
    the Connections page, step.test.ts, engine-window.test.ts, admin-client-guard.test.ts, gmail.test.ts, vitest.integration.config.ts,
    playwright.config.ts, app-url.ts, connections.spec.ts. executors.ts needed no change (staff notices take the Resend sender through
    emailSenderFor; no key, at most once).

## Concerns for later tasks / Renan
- **Renan**: each client makes its own Resend account and a Full access key (EN137); Trifecta holds that key per client in Vault. No
  RESEND_* variable is needed in production (RESEND_BASE_URL is test-only).
- [A] `partially_verified` is read as sendable only when `capabilities.sending === "verified"`; Resend's docs do not show the field's
  shape. Re-check against a real partially verified domain.
- [A] The monthly quota is taken to reset on the 1st at 00:00 UTC (Resend states midnight UTC for the daily one only).
- [A] 64 KB body cap, 5-minute signature tolerance (our own, row 38).
- `dmarcProblem` never fires today: the From address must be on the verified domain (zod), so From always aligns; the check runs only when
  the organizational domains differ (no DNS lookup otherwise). It is ready if a later task allows another From domain.
- The domain list is read one page only (ponytail; Scale accounts with many domains).
- The Resend webhook stays in the client's Resend account after Disconnect (we delete the key; the card tells the owner to delete it in
  Resend); its events keep verifying against the endpoint's secret, which stays until the endpoint is removed. A client that connects
  another Resend account gets a second webhook there; the old one's events then fail the signature (401) until Resend switches it off.
- Microsoft (Task 53) joins `emailSenderChoices`, EMAIL_SENDERS_BUILT and the select; its line is already written.
- Delete-client (EN100): the route answers 200 for a Deleted client; Resend events for a client restored later are not replayed.

## Fix round 1 (review C1, I1, M1–M4)

Status: DONE. Commits (staged by path, not pushed):
- 880b3b3 fix(db): engine_hold keeps when a step's idempotency key first reached the provider; an unmatched spam complaint still revokes marketing email (review C1, M3)
- 6525b42 fix(resend): never send under a key past its 24 hours, a reused key is unknown, the first verify is audited, any 403 key is turned off, a switched-off endpoint writes nothing (review C1, I1, M1, M2, M4)

### Changes
| Item | Change |
|---|---|
| C1 | New migration `20261013105546_resend_fixes.sql` (`npx supabase migration new resend_fixes`): `engine_hold` dropped and created again from its newest body (20261011050743_engine_steps_lease.sql) with `p_key_first_at timestamptz default null`, merged into `wait.key_first_at` only when absent (the earliest is kept; engine_advance replaces `wait` when the step ends); grants restated (service_role only). `step.ts`: a reached-unclear failure under `idempotent_key` (5xx, timeout, network, unreadable answer) holds with `keyFirstAt = now`; a definite refusal (429, 401/403, 409 in flight) keeps none. The transient branch now counts from `wait.key_first_at` (not first_failed_at). In `sendMessage`, after the gate and before `email.send`, an idempotent_key send whose key first reached the provider more than `IDEMPOTENCY_SAFE_MS` (24 h − 1 h margin [A], errors.ts) ago finishes the step `unknown` with `IDEMPOTENCY_KEY_EXPIRED` and goes to the next node, never sent. REASON_TEXT added. |
| I1 | `checkResendDomain`: when the stored status was not connected and the domain can send, the update writes `connected_by` (the member), so the connections trigger audits `connection.connected` (provider only) once. `resendKey` returns the stored status. |
| M1 | `errors.ts` `LOST_CODES = {RESEND_KEY_REUSED}`: classify answers `unknown` whatever the 409 status, so the step finishes unknown, the run goes on, no on_fail. |
| M2 | `keyWords`: any 403 except `RESEND_DOMAIN_NOT_VERIFIED` reads "This key is turned off in Resend." |
| M3 | `resend_event` re-created from its newest body (20261013100629): an `email.complained` with no matching message revokes email marketing (source `complaint`) for the client's contacts whose address equals `p_to` (case and spaces ignored), once per event id (engine_event_add, no subject); an unknown address or any other unmatched event is `unknown` and writes nothing. Grants restated. |
| M4 | Resend route reads `enabled`; a switched-off endpoint answers 200 and writes nothing (as a Deleted client). |

### RED (before the fixes)
- Unit: `step.test.ts` + `resend.test.ts`: 3 failed / 101 passed — the C1 test (no `p_key_first_at`, the late try sent), the M1 test (failed + on_fail instead of unknown), the M2 words (`invalid_api_key` 403 → "did not answer").
- Integration `connectors-resend.test.ts`: 2 failed / 10 — I1 (no connection.connected row after pending → verified), M4 (the switched-off endpoint's bounce failed the message).
- pgTAP `resend_fixes.test.sql` (new, 12): stopped at `function public.engine_hold(..., timestamptz) does not exist`; tests 1, 2, 4, 5 (M3) failed of the 8 that ran.

### GREEN
- Unit 173/173 (step, resend, errors, describe); integration resend 12/12; pgTAP resend_fixes 12/12, resend 24/24, engine_steps 99/99.
- The earlier Resend unit test's "past 24 hours" case now sets `wait.key_first_at` (the guard no longer reads first_failed_at).

### Gate (after `npx supabase db reset && npm run seed:packs && npm run demo:seed`, all exit 0)
| Check | Result |
|---|---|
| `npm run test:db` | 74 files, 4049 tests, PASS |
| `npm test` | 169 files, 4463 passed |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 35 files, 341 passed |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npm run gen:types` | no diff after 880b3b3 (line endings only) |
| `npx playwright test tests/e2e/resend.spec.ts tests/e2e/connections.spec.ts` | 11 passed |
| `npm run demo:reset` | exit 0 |

No shared e2e helper or layout changed this round, so only the Resend and Connections specs ran. Build not re-run (no route or page added).

### Notes
- The 1-hour margin before Resend's 24-hour key life is ours [A].
- A step that ends `IDEMPOTENCY_KEY_EXPIRED` leaves its new message `unknown` (the earlier try's message is `failed` TRANSIENT, as any released try).

## Fix round 2 (Retry key, sender switch)

Status: DONE. Commit (staged by path, not pushed): 950c47a `fix(engine): a Retry drops the old key's time, and a sender switch after a try that may have gone through Resend is unknown, never sent again`.

### Changes
- New migration `20261013110850_resend_fixes_2.sql` (`npx supabase migration new resend_fixes_2`): `private.enrollments_act` re-created from its newest body (20261011175741_workflow_trash.sql; diff = one line) so Retry and Skip, which move the run to a new visit (a new step key), drop `key_first_at` from `wait`. The person's Retry is their own choice to send again, as with Gmail's INTERRUPTED. Revoke restated. Its header corrects 20261013105546's comment ("lasts exactly as long as the step's key": a Retry used to keep it).
- `step.ts sendMessage`: an email step whose run carries `key_first_at` and whose sender is no longer the key's provider (not Resend now) finishes `unknown` with the new code `SENDER_CHANGED` and goes on, never sent through the new sender. REASON_TEXT: "the email may already have gone out through the earlier sender, so it is not sent again through the new one". The 23-hour check (IDEMPOTENCY_KEY_EXPIRED) is unchanged.

### RED
- pgTAP `resend_fixes.test.sql` (plan 12 → 17): 1 failed / 17 — "after a Retry (a new visit) the wait keeps no key time". The promised step-end assertion (engine_apply to the next node clears `key_first_at`) passed before the fix, as engine_advance replaces `wait`.
- Unit `step.test.ts`: 1 failed / 101 — "a sender switch after a try that may have gone through Resend is unknown, never sent through the new sender" (Gmail sent it).

### GREEN and gate (no db reset this round; the migration went in with `npx supabase migration up --local`)
| Check | Result |
|---|---|
| pgTAP resend_fixes + workflow_functions + workflow_trash | 160/160 |
| `npm run test:db` | 74 files, 4054 tests, PASS |
| `npm test` | 169 files, 4464 passed |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 35 files, 341 passed |
| `npm run typecheck` / `npm run lint` | clean / clean |
| `npm run gen:types` | no diff (no signature changed) |
| `npm run demo:reset` | exit 0 |
