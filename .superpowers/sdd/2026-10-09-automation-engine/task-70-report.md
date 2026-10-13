# Task 70 report: GoHighLevel texting (the client's connected GHL account as an SMS provider)

Status: DONE_WITH_CONCERNS (all built and green; concerns are unverified GoHighLevel details and hand-offs, below).
Checkout `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch feat/automation-engine, BASE 30f5206 (controller's 803498e on top). Not pushed.
Staged by path only; nothing under .superpowers/, .claude/ or .env.local staged. No real GoHighLevel call; no `ghl` MCP tool used.

## Commits
- 9264cd9 feat(db): ghl_a2p_confirm: owners and admins confirm the client's own GoHighLevel texting campaign by hand, audited
- 1a8002d feat(ghl): text through the client's GoHighLevel account behind the send gate; replies and STOP from GHL by polling
- ed25d86 feat(ghl): the GoHighLevel texting card: Text through GoHighLevel then Turn on, the owner's campaign tick, one sentence on what is missing; Text through on the sending rules, GoHighLevel only for funding and credit
- cc3a076 fix(ghl): a GoHighLevel read or contact upsert that fails before a text is sent is tried again, never an unknown outcome; needs say Turn on GoHighLevel texting
- 92916ea test(ghl): the pre-send failure test pins the retry ladder's wait past the tick

## Rulings applied
- **EN131 (poll, no route):** no `src/app/api/hooks/ghl/**`, no `ghl_sms` preset, no address/key on the card. `ghlSmsInboundPoll` (PollSpec provider `ghl`, every 5 min [A], jitter 1 min) reads `GET /conversations/messages/export` and hands each inbound text to `handleInboundSms(db, { provider: "ghl", from, body, providerId: <GHL message id> }, client)`; duplicates by `(client, provider, provider_id)`. A guard test pins that `src/app/api/hooks/ghl` does not exist.
- **EN132 (send body):** `POST /conversations/messages` with exactly `{ type: "SMS", contactId, message, status: "pending", toNumber }`. `status` is required by the v3 schema (verify row 4; enum delivered/failed/pending/read); "pending" is my choice [A] (the only value that reads as "to be sent"; no page says which value a real send takes). `toNumber` (documented, optional) is the gate-checked number, so a GHL contact whose phone differs is never texted at another number. The mock enforces this exact key set and the status enum. A 400 is `GHL_HTTP_400`, permanent; tried once; a lost answer is `GHL_TIMEOUT` (unknown, never re-sent).
- **EN133 (DND):** before each send the GHL contact is read; `dnd === true` or `dndSettings.SMS.status` `active`/`permanent` → `contact_dnd_auto(contact, ['sms'], on, 'ghl')` and `ProviderError("GHL_DND", 400, false)`. No `sms_opt_out` from this read. See Deviation 2 for how "fallback/on_fail apply".
- **EN134 (A2P):** `ghl_a2p_confirm` + `confirmGhlA2p`; checkbox "This client's own GoHighLevel account shows an approved texting campaign" with the hint "Confirm this location shows its own approved texting campaign in GoHighLevel (Settings → Phone System → Trust Center) and that the sending number shows A2P Verified. Trifecta's own approval does not count." A GHL error carrying 30034 (in GHL's error code or text) maps to `GHL_A2P_UNREGISTERED` (status 401: the auth/hold class, like Twilio's 21608): the texting connection is marked invalid with that code, the step holds `CONNECTION_INVALID`, the card names both checks.
- **EN135:** the content gate's lines are unchanged (our "Reply STOP to opt out." stays even though GHL may add its own).
- **Carries:** 2 (no `sms_opt_in` anywhere in this task); 3 / 28b M4 (the GHL import turns a DND switch on only when it records a new revoked consent for that channel, i.e. when GHL's DND changed since the last import; `permanent` now counts like `active`); 4 (polls and sends skip Deleted clients through the engine's existing claims); 5 ("Text through" for funding/credit shows GoHighLevel only, and `saveSendingRules` refuses Twilio for them); 6 (poll: at most 10 pages × 100 texts, stops 2 s before the tick's deadline, keeps its cursor; the GHL client's throttle applies; requests counted with `ghl_requests_add`); 7 (no function re-created; `send_gate` untouched); 13 (`enableGhlTexting` proves read access with one export call of the last minute; the send scope is proven by the first text); 14 (429 → `GHL_HTTP_429` with the client's Retry-After or its 10 s default, the engine's bounded ladder).

## Built, file by file
### SQL
- `supabase/migrations/20261013073914_ghl_sms.sql` (`npx supabase migration new ghl_sms`): `public.ghl_a2p_confirm(p_client_id bigint, p_approved boolean) returns void` — definer, postgres-owned, `search_path=''`; `require_client_admin` (staff CR007, other agency 42501) then aal2 (42501); `p_approved` null → 22023; only when the client's `messaging_settings.sms_provider = 'ghl'` (else 22023, so a stray confirm never takes a Twilio client's gate 5); sets `a2p_status` approved/not_started with `a2p_provider 'ghl'`; audits `messaging.ghl_a2p_confirmed` (object client, after `{"approved": …}`, actor auth.uid()). Execute: authenticated only.
- `supabase/tests/ghl_sms.test.sql` (new, 13): staff CR007; other agency 42501; admin aal1 42501; a refusal changes nothing; admin confirms → `approved:ghl`; audit action, actor, after; owner unticks → `not_started:ghl`; a Twilio client 22023 and its approval stays; definer/owner/search_path/grants.
- `src/lib/database.types.ts`: `ghl_a2p_confirm`.
### TypeScript
- `src/lib/ghl/client.ts`: `sendSms({ contactId, message, toNumber? })` (tried once; `messageId` required) and `exportMessages({ startDate, cursor?, limit })` (locationId, channel SMS, sortBy createdAt, sortOrder asc, limit clamped 10–1000, ISO 8601 startDate [A] — verify row 38; a cursor that does not advance throws).
- `src/lib/ghl/types.ts`: `dndOn(contact, channel)` (dnd, active or permanent), `smsDndOn`, `GhlExportMessage`, `GhlMessagePage`.
- `src/lib/connectors/ghl-sms/spec.ts` (client-safe): `ghlTextingCard` (the brief's label, does, outsideWait, billedBy verbatim; `afterDisconnect` "GoHighLevel texting is off. The GoHighLevel connection in Settings → GHL stays as it is."), `GHL_INVALID_WORDS`, `CONNECT_GHL_FIRST`, `A2P_CONFIRM_WORDS`, `STATUS_ONLY_TEXT_WORDS` (the brief's line), `ghlTextingMissing(facts)` (one sentence: connect GHL first / add the Conversations permissions (send and read) / confirm the campaign / the invalid words).
- `src/lib/connectors/ghl-sms/sms.ts` (server-only): `toProviderError` (the brief's map plus `GHL_ANSWER_INVALID` for a 2xx without what is needed, and `GHL_A2P_UNREGISTERED`; only the code travels), `ghlTexting(db, { texting?, deadline? })` (texting switch + core connection must be connected, else `GHL_TEXTING_OFF` 401 not reached; token through `ghl_token_read` per call; a counting throttle), `countGhlRequests`, `ghlSmsSender(db)`: the run's contact from the message row → `sync_map` (record_type contact) else `upsertContact({ phone: to, firstName })` and a sync_map row (`on conflict do nothing`) → `getContact` → DND check → `sendSms`. Any failure before `sendSms` is re-thrown as not reached (cc3a076: a 5xx on the pre-send read was "unknown" before, which would have skipped a text that was never sent).
- `src/lib/connectors/ghl-sms/inbound.ts`: `ghlSmsInboundPoll` (above). Cursor: the newest `dateAdded` read (ISO), or `{"at", "more": true}` when the poll stopped at its bound; a plain cursor re-reads a 2-minute overlap [A] (late-listed texts; repeats are duplicates), a "more" cursor reads from its time exactly, so a burst larger than one poll never loops on its first 1,000.
- `src/lib/connectors/sms.ts`: `ghl` → `ghlSmsSender`.
- `src/lib/automation/polls.ts`: registers the poll; `PollContext.clientName()` (the opt-out confirmation names the business). `run.ts`: passes it (read once per tick through the existing client cache).
- `src/lib/automation/step.ts`: on `GHL_DND` the step is freed with a hold of now (`engine_hold` p_release: the text is marked failed GHL_DND) so the gate, asked again, blocks it as DND (email fallback, else the run goes on); a second GHL_DND in a row goes through providerFailed (permanent) so it never loops.
- `src/lib/automation/errors.ts`: `PERMANENT_CODES += GHL_DND`. `describe.ts`: words for GHL_DND and GHL_TEXTING_OFF (the brief's), GHL_A2P_UNREGISTERED, GHL_HTTP_401/403/429, GHL_UNREACHABLE, GHL_TIMEOUT, GHL_ANSWER_INVALID.
- `src/lib/automation/catalog.ts`: card key `"ghl"`, `ghlTextingCard` appended. `needs.ts`: "Turn on GoHighLevel texting" when the client texts through GHL and the switch is off. `load.ts`: the Workflows list's "Texts wait for A2P approval" now counts an approval only for the provider that texts (as gate 5 does).
- `src/lib/actions/connections.ts`: `enableGhlTexting`, `disableGhlTexting` (= `disconnectProvider` with `ghl`: `connection_disconnect`, audited `connection.disconnected`; deletes no secret), `confirmGhlA2p`; `saveSendingRules` takes `sms_provider` (twilio|ghl; Twilio refused for status-only packs); one `clientDb()` helper keeps exactly one `createAdminSupabase()` in the file (guard test).
- `src/lib/sync/import-contacts.ts`: carry 3 and `permanent` (above). `src/lib/audit/labels.ts`: `messaging.ghl_a2p_confirmed` "Confirmed the GoHighLevel texting registration".
- UI: `src/components/ghl-texting-card.tsx` (owners/admins, once GHL is connected): "Text through GoHighLevel" → one sentence + "Turn on" (focused) / "Cancel"; "Turn off" → "Yes, turn off GoHighLevel texting" / "Cancel" (focus moves both ways); the campaign checkbox + Save; every form `method="post"`, errors `role="alert"`, results `role="status"`. `connections-panel.tsx`: the card for every member, "Still needed: <sentence>" (not repeated when the status line already gives the invalid words), GHL invalid words merged. Connections page reads `ghl_connections.status` and `sms_provider`; `SendingRulesForm` is keyed by the provider (so the select shows GoHighLevel after Turn on) and gets "Text through" (`SelectField`: Twilio, GoHighLevel; status-only clients: GoHighLevel only with the brief's line); staff read "Text through" in words.
### Tests
- Unit `tests/unit/connectors/ghl-sms.test.ts` (18): the brief's five error rows plus 403, 400, 502, 2xx, two 30034 shapes; Retry-After kept; words and PERMANENT_CODES; `dndOn` (dnd, active, permanent, inactive); `sendSms` body and URL; tried once on 500 and on a missing messageId; `exportMessages` query and limit clamp; card words and `ghlTextingMissing`.
- Unit, updated: `admin-client-guard.test.ts` (+1: no GHL route, no service role in ghl-sms), `errors.test.ts` (set), `labels.test.ts` (code list), `needs.test.ts` (+1 line), `sync/import-contacts.test.ts` (+2).
- Integration `tests/integration/connectors-ghl-sms.test.ts` (13), against `tests/e2e/mock-ghl.ts` (GHL_BASE_URL stubbed to GHL_MOCK_URL for the file; Twilio stays at the config's dead port): sends through GHL (v3 body, toNumber, provider ghl, requests counted, connection.connected audited with the owner); no text until the client's own campaign is confirmed (A2P_NOT_APPROVED with a Twilio approval in place; staff refused); upserted once and mapped (no DND field sent); GHL DND → no text, a `ghl` switch, no suppression or revoked consent, email fallback sent; lost send → unknown, one POST; a pre-send 503 → TRANSIENT, step freed; 401 → texting invalid GHL_HTTP_401, CONNECTION_INVALID hold with provider ghl, core sync untouched, Turn on again resumes; STOP by the poll → suppression `stop`, `sms_stop` switch, the queued text not sent, cursor = the text's time, a second poll stores no duplicate; a reply by the poll ends a stop-on-reply run, outbound export rows ignored; 1,005 texts → 1,000 on the first poll, 1,005 on the next; a key that may not read is refused and nothing written, and a client without GHL is told to connect first; Turn off keeps the Vault token and the core connection, audited; a funding client cannot choose Twilio. After every test: no log line holds a token, the phone or the text.
- `tests/e2e/mock-ghl.ts`: GET /contacts/:id (dnd fields), POST /conversations/messages (EN132 shape enforced), GET /conversations/messages/export (ISO or ms startDate [A], 10–1000 limit, cursor pages), `fail` (status or dropped connection), `sent`, `texts`; the upsert keeps firstName.
- E2E `tests/e2e/ghl-texting.spec.ts` (2): two clicks to turn on (focus on Turn on), only the export read reaches the mock with the client's token, "Text through" shows GoHighLevel, the campaign tick removes "Still needed", no token on the page, axe clean, 375 px no sideways scroll; a credit-repair client's "Text through" offers GoHighLevel only with the brief's line, no Twilio card, and "Connect GoHighLevel first, in Settings → GHL." with no buttons. `tests/e2e/users.ts` gains `saveGhlConnection`; `connections.spec.ts` counts 5 cards for staff.

## TDD evidence
- pgTAP RED: `ghl_sms.test.sql` 11 of 13 failed (`function ghl_a2p_confirm(bigint, boolean) does not exist`); after `migration up --local`: 13/13.
- Unit RED: `ghl-sms.test.ts` could not import `@/lib/connectors/ghl-sms/sms` (0 ran); GREEN 18/18. `import-contacts.test.ts` RED 2 (permanent; the member's off re-set) → GREEN. errors/labels/guard tests were updated when the change made them fail.
- Integration: written after the sender and the actions (order honesty). First run: 11 failed (test client names with spaces made a token `createGhlClient` refuses — a test error), then 3 failed: calls not reset between tests (test error) and a real bug — the poll's 2-minute overlap made a burst of more than 1,000 texts re-read its first 1,000 forever; fixed with the "more" cursor. The pre-send-failure test was shown RED against the committed sender (`git show HEAD:…` swapped in: the 503 read became an unknown and the text was not retried) and GREEN with cc3a076. In the full run that test once let the ladder retry inside the same tick (random wait ≥ 1 s); 92916ea pins `random` so the wait is past the tick.
- E2E: first run failed on a real bug — after Turn on, the sending rules select still said Twilio (uncontrolled `defaultValue` kept across `router.refresh`), so saving the rules would have switched texts back to Twilio; fixed by keying the form by the provider. Then 2/2.
- `needs.test.ts`'s GHL line was written after the code.

## Counts (one run each, after `npx supabase db reset && npm run seed:packs && npm run demo:seed`, exit 0)
| Check | Result |
|---|---|
| `npm run test:db` | 71 files, 3968 tests, PASS |
| `npm test` | 167 files, 4443 passed |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | first run 33 files: 317 passed, 1 failed (the ladder-timing test above); after 92916ea: 33 files, 318 passed (connectors-ghl-sms 13/13; worker.test.ts passed in both runs) |
| `npm run typecheck` / `npm run lint` | exit 0 / exit 0 |
| `npm run gen:types` | no diff |
| `npm run build` | exit 0 |
| whole e2e (`npx playwright test`; shared helpers users.ts and mock-ghl.ts changed) | 271 tests, 271 passed (13.0 m); ghl-texting 2/2, connections, twilio, a2p included. Earlier focused run: connections + twilio + a2p + ghl-texting 17/17 |
| `npm run demo:reset` | exit 0 (after the e2e) |

## Deviations (and why)
1. **No route, no preset, no address/key** (EN131). `enableGhlTexting` returns `{ client_id }`, not `{ address, key }`. `tests/unit/admin-client-guard.test.ts` gets no allow-list line; instead a test pins that no GHL route exists.
2. **GHL_DND and the fallback.** GHL_DND is in PERMANENT_CODES, but a permanent provider failure takes `on_fail` only, never the email fallback (that lives in the gate's block path). So step.ts frees the step on GHL_DND and lets the gate block it as DND at once — the email fallback when the step has one, else the run goes on like any DND/opt-out block (no staff task). A second GHL_DND in a row (switch did not hold) fails the step permanently.
3. **`CONNECTOR_KEYS` unchanged.** GoHighLevel texting is a card (`ConnectorCard.key` "ghl"), like Twilio (Task 27 Deviation 4): no step names it as a connector, so a key would need words in CONNECTOR_WORDS / CONNECTOR_SUFFIX for nothing. "Turn on GoHighLevel texting" comes from the sms_provider need.
4. **`toNumber` sent** and **`status: "pending"`** in the send body (EN132; see above).
5. **GHL_A2P_UNREGISTERED is detected from 30034 in GHL's error code or text** only on a send's error answer; GHL documents no send error codes (verify row 8) and 30034 more likely comes later as a delivery status, which this task does not read (see concerns).
6. **`ghl_a2p_confirm` refuses (22023) a client not texting through GHL**, and emits no `a2p.status_changed` (Twilio's `a2p_status_set` does); the brief asks only for the status and the audit.
7. **Turn on also sets `sms_provider = 'ghl'`** through the member's session (audited by the settings trigger): "Text through GoHighLevel" is the first of the two clicks. The "Text through" select can switch back.
8. **Requests counted** against the client's GHL daily budget (`ghl_requests_add`) for sends, the poll and the Turn on check, so the sync's daily cap sees them.
9. **PollContext gains `clientName()`** (run.ts), because the poll's opt-out confirmation names the business and scopedDb cannot read `clients`.
10. **Extra files** beyond the brief's list: errors.ts, load.ts, run.ts, step.ts, import-contacts.ts, labels.ts, connections-panel.tsx, the Connections page, ghl-texting-card.tsx, users.ts, connections.spec.ts, and the unit tests above.

## Concerns for later tasks / Renan
- **First real send:** whether GHL accepts `status: "pending"` (or needs another value or none) is not documented; a 400 shows as `GHL_HTTP_400` on the step. Same for the export's `startDate` format (ISO 8601 [A]); if GHL wants milliseconds, the poll's first call answers 4xx and the connection keeps its cursor with the code stored.
- **Delivery status is not read** for GHL texts (they stay `sent`); 30034/30033/30037 after acceptance are not seen. The export carries `status` and `error` for outbound texts, so the poll could move them (it reads them already and skips them).
- **A STOP GHL handles itself** sets GHL's DND; we record the person's suppression when the poll sees the STOP text (`stop`) and turn on the `ghl` switch at the next send. With `stop_confirmation` off (default) a keyword STOP gets no Trifecta confirmation through GHL; whether GHL replies to STOP itself is not documented.
- **Deleted clients:** polls skip them, so a GHL STOP sent while a client is in Deleted is read only after a Restore (from the kept cursor); a reply read then can still emit `message.replied` late (EN102 spirit).
- **The poll's 2-minute overlap** is [A]: a text GHL lists more than 2 minutes late is missed.
- **A stale `sync_map` GHL id** (contact deleted in GHL) makes `getContact` answer 404 → `GHL_HTTP_404` permanent; no re-upsert.
- **Agency onboarding deal** is not told of a GHL confirmation (Deviation 6).
- Lawyer packet (unchanged): F23 / status-only content classes.

## Status
DONE_WITH_CONCERNS. Commits 9264cd9, 1a8002d, ed25d86, cc3a076, 92916ea. Concerns: `status: "pending"` and the export date format are unverified until the first real call; GHL delivery statuses (30034 after acceptance) are not read; replies/STOP up to ~5 min late (EN131).

## Fix round 1 (review I1, M1–M5)

Commit: 9ce3b49 fix(sms): no late opt-out confirmation after a poll catches up; GHL 30034 hold only on a 4xx, one throttle per location, a poll that cannot move its time fails and keeps its cursor, the card says when replies did not come back, the campaign tick checks the member first (staged by path, not pushed). No SQL change.

### Changes
| Item | Where | Change |
|---|---|---|
| I1 | `src/lib/connectors/sms-inbound.ts` (shared), `twilio/inbound.ts`, `ghl-sms/inbound.ts` | `InboundText.receivedAt` (ISO): the Twilio route passes now, the GHL poll passes GHL's `dateAdded`. The opt-out confirmation is sent only when the text is at most `CONFIRM_WITHIN_MS` = 4 min [A] old (an unreadable time counts as too old). An older opt-out still records the suppression and the revoked consents; it only logs `{ code: "CONFIRM_TOO_LATE", clientId }`. `CONFIRM_TOO_LATE` is listed in describe.test's NOT_REASONS (a log code). |
| M1 | `ghl-sms/sms.ts` `toProviderError` | 30034 maps to `GHL_A2P_UNREGISTERED` only when 400 <= status < 500; a 502 carrying 30034 stays `GHL_HTTP_502` (unknown). |
| M2 | `ghl-sms/sms.ts` | `throttleFor(locationId)`: one throttle per location in a module-level Map, shared by sends, the poll and the Turn on check (each call still counts its own requests). A `ponytail:` comment names the ceiling (per process; N instances = N windows) and the upgrade (share the window through the database). |
| M3 | `ghl-sms/inbound.ts` | A non-empty page with no readable `dateAdded` throws `GHL_ANSWER_INVALID`. A "more" poll whose newest time equals the time it started from throws `GHL_ANSWER_INVALID`. In both cases the engine keeps the cursor and stores the code. A poll that read no page (no time left before page 0) returns the incoming cursor unchanged. |
| M4 | `ghl-sms/spec.ts` `ghlTextingMissing` | When texting is connected and the switch has a `last_error_code` (the reply poll's), the card says "GoHighLevel did not return this client's replies; texts still go out." The panel already passes the code. |
| M5 | `actions/connections.ts` `confirmGhlA2p` | `requireClientAdmin(supabase, userId, client)` runs before the RPC. |

### TDD evidence
- **Unit** (`ghl-sms.test.ts`, +2 tests, +1 table row, +1 assertion). RED: 3 failed: the 502 row (`GHL_A2P_UNREGISTERED`), `throttleFor is not a function`, and the M4 sentence (null). GREEN: 20/20.
- **Integration** (`connectors-ghl-sms.test.ts`, +6). RED: 5 failed, 1 passed:
  - I1, late: a confirmation was sent (`msg-2`);
  - M3, unreadable page: `last_error_code` null;
  - M3, stuck "more": `last_error_code` null;
  - M3, no time left: the cursor came back as a new value;
  - M5: an unknown client id got the 42501 words, not "Only owners and admins can do this.".

  The fresh-opt-out test passed before the change, as intended: it pins that a fresh opt-out still gets exactly one confirmation. First GREEN run: 1 failure, a test error (the Turn on export call was counted as the poll's). Then 19/19. `connectors-twilio-inbound` stayed 16/16.

### Counts
Each was run once, after `npx supabase db reset && npm run seed:packs && npm run demo:seed` (exit 0).

| Check | Result |
|---|---|
| `npm run test:db` | 71 files, 3968 tests, PASS |
| `npm test` | 167 files, 4445 passed |
| `npm run test:int` (NODE_OPTIONS=--max-old-space-size=4096) | 33 files, 324 passed |
| `npm run typecheck` / `npm run lint` | exit 0 / exit 0 |
| `npm run gen:types` | no diff |
| e2e `ghl-texting.spec.ts` + `connections.spec.ts` | 12 passed |
| `npm run demo:reset` | exit 0 |

### Notes
- M4 is covered by a unit test only. The panel shows the sentence through the same `ghlTextingMissing`.
- The 4-minute window [A] also applies to Twilio's route. There `receivedAt` is the moment of the request, so its behaviour is unchanged.

## Fix round 2 (poll overlap)

Commit: acb94e5 fix(ghl): a reply poll whose 2-minute overlap fills its bound drops the overlap once instead of failing for good; the card shows the campaign step and the replies sentence together (staged by path, not pushed). No SQL change.

### Changes
- **The overlap regression** (`ghl-sms/inbound.ts`). Fix round 1's M3 check also fired on a plain cursor. After a burst of 1,000 or more texts within 2 minutes, every later poll's overlap re-read the same 1,000 and threw, so replies and STOP stopped for good. Now:
  - A plain cursor that fills the bound without moving returns `{"at": <its time>, "more": true}`. This drops the overlap once, and the next poll reads from that time exactly.
  - `GHL_ANSWER_INVALID` is thrown only when the read began at a "more" cursor and still did not move. That means a full bound of texts at one instant, with no overlap involved.
- **The card** (`ghl-sms/spec.ts` `ghlTextingMissing`). The replies sentence no longer hides the campaign step. When both apply, both show, the campaign sentence first: "Confirm below that this client's own GoHighLevel account shows an approved texting campaign. GoHighLevel did not return this client's replies; texts still go out."

### TDD evidence
- **Integration.** The test "the poll reads every page up to its bound and goes on from where it stopped" now runs four polls:
  - poll 3 is the overlap re-read; it must keep no error and leave a "more" cursor at the burst's last time;
  - poll 4 must store one text newer than the burst (1,006 stored).

  RED on 9ce3b49: poll 3 left `last_error_code: "GHL_ANSWER_INVALID"` and the plain cursor. GREEN: `connectors-ghl-sms` 19/19 (NODE_OPTIONS=--max-old-space-size=4096).
- **Unit.** A new `ghl-sms.test.ts` assertion covers both sentences together. RED: it got the replies sentence only. GREEN: tests/unit/connectors 244/244.

### Counts
| Check | Result |
|---|---|
| `npm test` | 167 files, 4445 passed |
| `tests/integration/connectors-ghl-sms.test.ts` | 19 passed |
| `npm run typecheck` / `npm run lint` | exit 0 / exit 0 |

The coordinator asked for no db reset, no full test:int and no e2e this round.
