# Task 11 report: webhooks in (endpoints, the public route, lead.received / webhook.received, the kick's first caller)

Status: DONE_WITH_CONCERNS (all checks pass; the concerns are two brief/carry wording choices that need a nod, and follow-ups for Tasks 12 and 15)
Worktree `C:\Users\Renan\Desktop\AI CRM Platform Automations`, branch `feat/automation-engine`, BASE 64e9b2e.
Commit: `d25753c feat(hooks): signed inbound webhooks with dedupe, field mapping, consent evidence and the kick` (17 files, staged by path; tree clean; not pushed).
Read first: task-11-brief.md, task-11-carries.md, dispatch-common.md, task-5/6/9/10 reports with every fix round, progress.md (EN35, EN39, the Task 11 carries), preflight.md (T11 rows, EF11, EF13, EF19, EF44), the plan's Global Constraints, Review Focus and Task 11, the connector rules, the shipped code it consumes (`connection_secret_store/read` and `connection_secret_name_check` in `20261010182040_send_gate.sql`, `engine_event_add` and the newest `import_contacts` in `20261010194535_engine_events.sql`, `engine_maintenance` in `20261011002348_engine_cron_fixes.sql`, `prepare-import.ts`, `phone.ts`, `funding/sensitive.ts`, `scoped-db.ts`, `kick.ts`, `catalog.ts`/`registry.ts`, the guard tests), and `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/route.md` and `01-getting-started/15-route-handlers.md` (typed `RouteContext` is global after `next typegen`; `request.text()`; non-GET handlers are never cached).

## Built, file by file

### `supabase/migrations/20261011005114_webhook_endpoints.sql` (made with `npx supabase migration new webhook_endpoints`)
- **`public.webhook_endpoints`**: every column, default and check of the brief verbatim (`direction`, `name` 1–80, `public_id` unique, `url ~ '^https://'`, `preset`, `auth_mode` default `standard`, `header_name`, `payload_key_path`, `id_path`, `mapping` default `{}`, `field_list`, `enabled`, `lead_source` default true, `vault_secret_name`, `last_delivery_at`, `last_status`, the two direction checks). Added checks: `public_id ~ '^[A-Za-z0-9_-]{24}$'`, `url` at most 2,048 characters, `preset ~ '^[a-z][a-z0-9_]{0,39}$'`, `header_name ~ '^[A-Za-z][A-Za-z0-9-]{0,63}$'` (`Headers.get` throws on anything else, which would have been a 500), the two paths 1–200 characters, `jsonb_typeof(mapping) = 'object'`, `last_status between 100 and 599`, `vault_secret_name is null or = 'conn_hook_' || id` (a row can never name another secret, so its delete can never delete one; Task 5's `connections` rule). Index `webhook_endpoints_client_id_idx (client_id)` (FK cover, EF28); `set_updated_at`; RLS.
- **Grants (brief verbatim)**: `select, delete` to authenticated; column `update (name, url, mapping, field_list, enabled, header_name, payload_key_path, id_path)`; service role full. Policies: select on `accessible_client_ids()`, update (using + with check) and delete on `admin_client_ids()`.
- **Delete trigger** `webhook_endpoint_deleted` → `private.webhook_endpoint_deleted()` (security definer, postgres-owned, `search_path=''`, no API role executes): deletes `vault.secrets` named `conn_hook_<old.id>`, then audits `webhook.deleted` (object id only, before/after null, actor `auth.uid()`). The audit row comes from a join on `clients`, so the cascade of a client delete still deletes the secret but writes no `webhook.deleted` (client.deleted covers it; its agency may be going too, whose FK would refuse an audit row). Tested both ways.
- **`public.webhook_endpoint_create(p_client_id, p_direction, p_name, p_url default null, p_preset default null) returns table (id, public_id, secret)`**: definer, `search_path=''`; `private.require_client_admin(p_client_id)` first (staff → CR007, another agency → 42501), then the explicit aal2 check (42501). Inbound public id `translate(encode(gen_random_bytes(18), 'base64'), '+/', '-_')` (24 base64url characters); secret `'whsec_' || encode(extensions.gen_random_bytes(32), 'base64')`; insert, `vault_secret_name = 'conn_hook_<id>'`, Task 5's `connection_secret_store` (its name check now resolves the endpoint through the late-bound branch, EF44); audit `webhook.created` with `{direction}` and the actor. The returned secret is the only time it leaves the database. Executable by authenticated (and service_role, whose calls fail `require_client_admin`), not anon.
- **`public.webhook_endpoint_rotate(p_id) returns text`**: same checks (an unknown id is `require_client_admin(null)` → 42501), then `for update` on the endpoint row (a concurrent delete waits and then deletes the new secret with the row), a new secret through `connection_secret_store`, audit `webhook.rotated` (id only).
- **`public.webhook_endpoint_resolve(p_public_id) returns table (id, client_id, enabled, auth_mode, header_name, payload_key_path, id_path, mapping, preset, name, lead_source)`**: sql, stable, **invoker** (the service role reads the table itself; no definer needed), `search_path=''`, inbound endpoints only; revoked from public, anon, authenticated; granted to service_role. `name` and `lead_source` are appended to the brief's columns (Deviation 1).
- **Carry 11**: `private.engine_maintenance` re-created from its newest body (`20261011002348_engine_cron_fixes.sql`). The body diff is exactly the partition-drop handler, now `exception when lock_not_available or deadlock_detected`, plus its comment. Revokes restated for `private.engine_maintenance()` and `private.enrollments_act(bigint[], text)` (public, anon, authenticated, service_role).

### `src/lib/automation/webhooks.ts` (no `server-only`; node:crypto, zod, phone, sensitive)
- `signStandardWebhook(secret, id, timestampSec, body)` → `v1,<base64 HMAC-SHA256(key, "<id>.<ts>.<body>")>`, key = base64 after `whsec_`.
- `verifyStandardWebhook(secret, headers, body, nowSec, toleranceSec = 300)`: `MISSING_HEADERS` when any header is missing or the timestamp is not 1–12 digits; `STALE` beyond ±300 s (300 passes, 301 does not); any space-separated `v1,` entry may match; each compared with `timingSafeEqual` on SHA-256 digests (equal length); other versions never count.
- `keyMatches(expected, actual)`: false on empty or null; else `timingSafeEqual` of SHA-256 digests (the `bearerMatches` hashing).
- `readPath(body, path)`: dot segments into objects and array positions; `name[key=value]` picks the first element whose `key` equals `value`; only own keys are read (`__proto__`, `constructor`, `toString` give undefined).
- `mappingSchema` (zod, strict): `fields { first_name?, last_name?, email?, phone?: path; source?: path | { const }; tags?: path[] (≤ 20); custom?: Record<key, path> }`, `consent? { sms?, email?: "marketing" | "transactional"; evidence_path? }`, `deal? { name }`. `type Mapping`, `type MappedConsent`, `type AuthMode`, `type Preset`.
- `mapPayload(mapping, body)` → `{ row: ImportRow; consent; warnings }`. Texts and numbers are read; objects and booleans are left out (booleans are kept for custom values). Every mapped text (names, source, tags, custom texts, evidence) goes through F's `stripSensitive`, adding the warning `SENSITIVE_REMOVED` (the constant's text; no value). Phone through `normalizePhone`; an invalid one is dropped with "Phone not valid". Consent evidence is the text at `evidence_path`, cut to 500 characters; empty when there is none.
- `PRESETS = { generic: { label: "Any form or tool (signed)", auth_mode: "standard", mapping: first_name/last_name/email/phone/source by their own names } }`.

### `src/lib/connectors/webhooks/spec.ts`
`webhookTriggers`: `lead.received` "New lead" (subjects `contact`; params `{ source?: /^[a-z][a-z0-9_]{0,39}$/, endpoint_id?: positive int }`; fields: a source select, the endpoint picker) and `webhook.received` "Webhook received" (subjects `contact`; params `{ endpoint_id? }`). Plain-word `describe` ("A new lead arrives", "… by webhook", "… through one chosen webhook"; "Any webhook receives a delivery"). Params are never changed (EN20), so `{ endpoint_id: 5 } <@ { source: "webhook", endpoint_id: 5 }` matches in SQL.

### `src/lib/automation/catalog.ts`
One import and the spread: `TRIGGERS = [...coreTriggers, ...webhookTriggers]` (`webhooks` was already in `CONNECTOR_KEYS`).

### `src/app/api/hooks/in/[publicId]/route.ts`
`POST(request, context: RouteContext<"/api/hooks/in/[publicId]">)`, `export const maxDuration = 20`, `GET` → 405 `Allow: POST`. Every answer carries `Cache-Control: no-store`. Answers: 413 `{"error":"Too large"}`, 404 `{"error":"Not found"}`, 401 `{"error":"Unauthorized"}`, 400 `{"error":"Invalid JSON"}`, 500 `{"error":"Failed"}`, 200 `{"ok":true}` / `{"ok":true,"duplicate":true}`.
1. A `content-length` over 262,144 → 413. The raw body is then read from the stream with a byte counter and cut off past 262,144 (`reader.cancel()`) → 413. A sender that sends no length cannot make it buffer more. It is decoded as `request.text()` decodes, before any parse.
2. `publicId` not `^[A-Za-z0-9_-]{24}$` → 404. Then `createAdminSupabase()` and `webhook_endpoint_resolve` (the ruling 53 lookup). Unknown or `enabled = false` → the same 404.
3. Everything after goes through `scopedDb(admin, endpoint.client_id)`. The secret comes from `connection_secret_read('conn_hook_<id>')`, read for this call only. `standard` → `verifyStandardWebhook`; `header_key` → `keyMatches(secret, headers.get(header_name))`; `payload_key` → parse (400 when invalid), then `keyMatches(secret, readPath(json, payload_key_path ?? preset's))`. A failure or a missing secret → 401, and no contact, consent or event is written.
4. Parse JSON (400). External id: the `webhook-id` header, else `readPath(json, id_path ?? preset's)`, else the SHA-256 of the body (hex). A sender's id counts only when it is text or a number of 1–200 characters.
5. Mapping: the endpoint's own mapping when it parses, else its preset's (a new endpoint stores `{}`). `mapPayload`, then `prepareImportRows`, with `field_definitions` read only when custom values are mapped. A custom value its field refuses is left out on its own (Deviation 2); the lead is still saved. Then `import_contacts(p_rows: [row with missing_required: []], p_fill_only: true)` (Deviation 3). A contact it created, at a lead-source endpoint, gets `imported_at = null`. Consent rows go in with `status granted`, `source "webhook:<endpoint name>"`, `evidence` = the mapped evidence or null, and `captured_at` now. All of this happens before the event, so the lead's first text never runs its gate without the consent. With no usable data at all, the answer is 200 `{"ok":true}` with nothing saved and no event (no contact for a trigger).
6. `engine_event_add`: kind `lead.received` when `lead_source`, else `webhook.received`; source `hook:<id>`; the external id; subject and contact = the contact; payload `{"match":{"source":"webhook","endpoint_id":id}}`. A null id answers 200 `{"ok":true,"duplicate":true}`.
7. For a known enabled endpoint (steps 3–7), `last_delivery_at` and `last_status` are written whatever the answer: 200, 400, 401 or 500. A failure to write them is logged by code and never changes the answer. `kickEngine()` is called only for a new event (not for a duplicate or a refusal), before the response is returned; `after()` runs it once the answer has gone. Errors: `console.error("webhook failed", { code: failureCode(error), endpointId })`, or `{ code }` alone before the endpoint is known. Never the body, a header value, a contact value or the secret.

### `src/lib/automation/kick.ts` (Task 10's file, changed for carry 2)
The unit test found two ways `kickEngine` broke the "never throws" rule: a synchronous throw inside the callback (`createAdminSupabase()` with a missing key ran before `.catch` was attached) and `after()` itself throwing outside a request scope. Both are now caught. The callback is `async` with try/catch around `runEngine(...)`, and the `after(...)` call sits in its own try/catch. Both log `"engine kick failed", { code: failureCode(error) }` only.

### Tests and guards
- `supabase/tests/webhook_endpoints.test.sql` (new, 41): the brief's 10 guard-block assertions with their exact texts, plus:
  - an admin without MFA is refused (42501);
  - the `webhook.created` row holds only the object type, id, `{"direction":"in"}` and the admin;
  - the public id's shape and safe defaults;
  - the secret is whsec_ + 32 bytes;
  - the secret returned is the one Vault keeps;
  - https outbound works, an inbound URL is 23514, an empty name is 23514, and outbound has no public id;
  - M2 and assigned staff change and delete nothing; staff see the endpoints; staff rotate → CR007;
  - rotate gives a new secret, Vault keeps only it, audit `webhook.rotated` (id only);
  - an admin edits through the column grants; a bad header name and a non-object mapping are 23514;
  - no member column grant on public_id, auth_mode, lead_source, vault_secret_name, last_status, last_delivery_at, client_id, direction or preset;
  - the service role cannot point vault_secret_name elsewhere (23514);
  - resolve as service role (with name and lead flag); an unknown id resolves to nothing;
  - `connection_secret_read` for the client works; another client's endpoint secret is 22023;
  - a client delete removes its endpoint secrets and writes no `webhook.deleted`;
  - each delete is audited with id and admin only;
  - function attributes (definers with an empty search_path; resolve service-role only); the trigger is a postgres-owned definer that no API role calls.
- `supabase/tests/rls.test.sql`: an inbound endpoint per client; verbs branch `webhook_endpoints` → `DELETE,SELECT,UPDATE` (plan unchanged, 77).
- `supabase/tests/schema.test.sql`: new full-string branch `authenticated:DELETE,authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE` (EF11); description extended (plan unchanged, 32).
- `supabase/tests/access.test.sql`: an endpoint for A, B and C. Not admin-only (assigned staff read it). Plan unchanged (36).
- `supabase/tests/engine_cron.test.sql` (carry 11, plan 81 → 83): the test probe trigger gains a `deadlock` mode raising 40P01. "maintenance completes when dropping a partition meets a deadlock" and "... the old partition waits for another night".
- `tests/unit/automation/webhooks.test.ts` (new, 19): the brief's seven, plus:
  - the exact spec signature computed independently;
  - a changed body, id or timestamp fails;
  - ±300 s passes;
  - only `v1` counts;
  - each missing header and a malformed timestamp give MISSING_HEADERS;
  - keyMatches cases;
  - readPath into objects, arrays and missing steps, and own keys only;
  - mapPayload: source path, tags list, non-text values left out, sensitive numbers removed everywhere with no value in the output, evidence empty or cut at 500;
  - the schema refuses bad mappings;
  - the generic preset.
- `tests/unit/automation/kick.test.ts` (new, 5, carry 2):
  - it schedules one `after` and runs nothing before it, returning at once while a never-ending tick is pending;
  - a failed tick resolves and logs `{ code: "UNEXPECTED" }` with no secret or phone in the log;
  - a database failure logs `DB_57014`;
  - a missing service-role key is caught inside the callback;
  - `after()` throwing never throws out of `kickEngine`.
- `tests/unit/automation/registry.test.ts`: the label map includes the two webhook triggers; 5 trigger samples (params never changed); a test of their params, subjects, connector and sentences.
- `tests/unit/admin-client-guard.test.ts` (carry 6): `src/app/api/hooks/**` was already in `ALLOWED` (Task 10). A new test pins that the route file exists, matches the allow-list, and that `src/app/api/hookshot/route.ts` would not.
- `tests/integration/hooks.test.ts` (new, 15; `vi.mock("@/lib/automation/kick")`; endpoints made by an aal2 owner through `webhook_endpoint_create`). Every answer is asserted `no-store`, and after every test no console line may hold an email, the phone, `whsec_`, the consent text, the SSN or the card. Tests:
  - "a signed lead creates a contact with source and consent evidence and starts speed-to-lead": 200, kick called once, contact normalized with source "Website form", `imported_at` null, the consent row, 1 event, `last_status` 200. A tick (as the kick runs it) gives `events: 1, started: 1`, the run completed with its tag and task.
  - "one delivery is one event ... (EN35)": 1 event; a workflow on both triggers starts once; a contact.created-only workflow does not start.
  - "a duplicate delivery makes one run".
  - "client A's signature on client B's endpoint is refused".
  - "an old timestamp is refused, and so is an unsigned delivery": ±301 s, and no headers.
  - "a body over 256 KB is refused with 413 before verification": through the declared length, through the stream with no length, and before the endpoint lookup. Exactly 262,144 bytes is taken.
  - "a disabled or unknown endpoint answers 404": the same body for disabled, unknown and three bad shapes; nothing written.
  - "payload_key mode accepts the right key and refuses another" (plus dedupe through `id_path`).
  - "header_key mode ..." (plus dedupe through the body hash).
  - "a contact made by intake counts as a lead" (a CSV-imported contact a delivery fills stays imported; filled, never overwritten).
  - "an endpoint that is not a lead source emits Webhook received ...".
  - "a lead whose custom field holds an SSN is created without it and answers 200" (EF19; a text field keeps the rest, a number field holding a card is left out, the name stripped).
  - "a custom value the field refuses is left out and the lead is still created".
  - "a body that is not JSON answers 400 and writes nothing".
  - "a failure answers 500 and logs a code only": the log is exactly `[["webhook failed", { code: "UNEXPECTED" }]]`.
- `src/lib/database.types.ts`: regenerated, additive (the table and three functions; `p_url` and `p_preset` optional).

## Carry 1: what one webhook delivery produces (EN35, EN39)

**One delivery adds exactly one engine event, or none.**
- An endpoint with `lead_source = true` (the default) adds `lead.received`; any other endpoint adds `webhook.received`. In both cases the source is `hook:<endpoint id>`, the external id is as above, the subject and contact are the saved contact, and the payload is `{"match":{"source":"webhook","endpoint_id":<id>}}`.
- A redelivery (same client, source and external id) adds nothing (`engine_event_add` returns null) and answers `duplicate: true` without a kick.
- A refused delivery (401, 404, 413, 400, 500 before the event) adds nothing.

**No `contact.created` for the contact a delivery creates, for two independent reasons:**
1. `import_contacts` sets `engine.bulk = on` for its transaction (Task 6, EN35), so `engine_emit` writes nothing.
2. It inserts the contact with `imported_at = now()`, and the capture trigger fires only `when (new.imported_at is null)`. The route's later `imported_at = null` is an UPDATE in its own statement, and the capture trigger is after INSERT only.

**No `contact.tag_added` either.** Tags filled into a matched contact are written inside `import_contacts` (bulk). Consents and the endpoint status write have no capture triggers.

**So a workflow triggered on either kind cannot double-start for one delivery**, and a contact.created-only workflow does not start for a webhook lead ("New lead" is the intended trigger). Tested in "one delivery is one event ..." (events = 1; the two-trigger workflow has 1 run; the contact.created-only workflow has 0).

**EN39:** the speed-to-lead test publishes and switches on the workflow before the delivery; the tick after the delivery starts exactly one run. The same test covers carry 7.

## Carries

| Carry | How it is met | Test |
|---|---|---|
| 1 One lead, one start | Above | int "one delivery is one event ..." |
| 2 kickEngine | Unit-tested: fires and forgets through `after`, returns before the tick, never throws (two holes fixed in `kick.ts`), logs a code only. First caller is the route, only for a new event. Live check: a real `next dev` delivery's `after()` kick matched the event. | unit kick.test.ts (5); live check |
| 3 Hygiene | `no-store` on every answer (incl. 404, 413, 405); one 404 body for bad shape, unknown and disabled; 401 writes no contact, consent or event; logs `{ code[, endpointId] }` only; the body cap is before any parse. See Deviation 4 (the status line on 401) and concern 2 (timing of a bad shape). | int (all 15 assert no-store and log contents; 404, 401, 413 tests) |
| 4 Sensitive data | Every mapped text is stripped (`SENSITIVE_REMOVED`, no value); `prepareImportRows` strips custom values again; the raw body is never stored; the event payload holds only `match` (and Task 6's `redact_payload` masks it anyway). | unit mapPayload; int SSN test |
| 5 CR007, aal2, secret once | `require_client_admin` then aal2 in create and rotate; the secret returned only there; audit rows hold ids (and `direction`) only. | pgTAP 1, 2, 3, 6, 10, 21, 24 |
| 6 Ruling 53 | `src/app/api/hooks/**` already allow-listed (Task 10); the route file pinned by a new test. Only `webhook_endpoint_resolve` uses the admin client unscoped. | unit guard |
| 7 Speed to lead | Event added, then the kick after the answer; the test's tick starts exactly one run and runs its first steps in that tick. | int first test |
| 8 Demo events | `npm run demo:reset` after the integration runs and after the live check; 289 queued (checked with a query). | — |
| 9 Rules | `migration new`; definers `search_path=''`; explicit grants and revokes; fixtures in rls/schema/access; pgTAP fixture clients back-dated; EN13 noted in the migration header. | pgTAP |
| 10 Next.js 16 | Read route.md and route-handlers.md; typed `RouteContext<"/api/hooks/in/[publicId]">` (`next typegen` in typecheck), raw body before parse. | typecheck; live check |
| 11 SQL nits | `engine_maintenance` from its newest body with `lock_not_available or deadlock_detected`; revokes restated for `engine_maintenance` and `enrollments_act`. | engine_cron +2 (red before, green after) |

## TDD evidence

- **Red, before any implementation:**
  - Unit, 4 files: `webhooks.test.ts` failed to import; registry 8 failed (labels, samples, describe); guard 1 failed (route missing); kick 2 failed (the two holes above).
  - pgTAP: `access.test.sql:121 relation "webhook_endpoints" does not exist` (and rls the same); engine_cron test 76 `died: 40P01` (the deadlock escaped `engine_maintenance`).
  - Integration, with the route moved aside: `Cannot find package '@/app/api/hooks/in/[publicId]/route'`.
- **First green runs:**
  - Unit: 1 expectation of mine was wrong (a number in a tag list is read as text "3"; test corrected).
  - pgTAP: my file had a data-modifying CTE inside a subquery, read Vault in the same statement as the create (the snapshot cannot see it), and lacked `grant select on fx to service_role`. Fixed; 41/41.
  - Integration: 15/15 on the first run.
- **Mutants:** each applied alone, the file run, the original restored (the backups were compared by `diff` afterwards).
  - Integration (14, all caught; failing tests in brackets):

    | Mutant | Failing tests |
    |---|---|
    | lead mark not cleared | 2 |
    | dedupe answer dropped | 3 |
    | kick on duplicate | 1 |
    | no stream cap | 1 |
    | header key always matches | 1 |
    | payload key unchecked | 1 |
    | per-key custom filter removed | 2 |
    | disabled answers differently | 1 |
    | no sensitive strip in mapPayload | 1 |
    | status line not written | 2 |
    | `lead_source` ignored | 1 |
    | consent not recorded | 1 |
    | `no-store` dropped on 404 | 1 |
    | no timestamp tolerance | 1 |

  - SQL (2, applied with `create or replace` / `grant` in this worktree's DB, then the database reset):
    - delete trigger without the Vault delete: tests 33 and 37 fail;
    - resolve granted to authenticated: 39 and 40 fail.

## Counts (in this worktree, after `npx supabase db reset`, `npm run seed:packs` (13 packs), `npm run demo:seed`)

| Check | Result |
|---|---|
| `npm run test:db` | 40 files, 2773 tests, PASS (2730 + 41 webhook_endpoints + 2 engine_cron) |
| `npm test` | 128 files, 3438 passed (3406 + 19 webhooks + 5 kick + 6 registry + 1 guard + 1 pgTAP-guard case for the new file) |
| `npm run test:int` | 12 files, 118 passed (103 + 15 hooks) |
| `npm run gen:types` | additive (`webhook_endpoints`, `webhook_endpoint_create/resolve/rotate`); re-run after the gate: no further change |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| e2e | not run: no page, layout, proxy, action or e2e helper changed; the route is new and outside the proxy since Task 10 |
| live check | `next dev -p 3100`. An unknown id and a bad shape → 404 `no-store`; 300 KB → 413 `no-store`; GET → 405 `Allow: POST`, `no-store`, no redirect. A Standard Webhooks-signed delivery to a probe endpoint (agency `probe-t11`) → 200 `{"ok":true}`, a redelivery → `{"ok":true,"duplicate":true}`, then the real `after()` kick matched the `lead.received` event (`hook:29`, payload match only), with the contact saved as a lead and `last_status` 200. The probe agency was deleted (its Vault secret went with it: 0 left) and the server stopped (port 3100 free, no worktree node process left). |
| `npm run demo:reset` | run after the integration suite and after the live check: 289 demo events queued (counted) |

## Deviations (and why)

1. **`webhook_endpoint_resolve` also returns `name` and `lead_source`** (appended after the brief's columns). Step 5 needs the endpoint's name (consent `source webhook:<name>`) and step 6 needs `lead_source` (event kind). One lookup serves the delivery instead of a second `scopedDb` read. Nothing reads the result by position.
2. **A custom value its field refuses is dropped on its own, not the whole lead.** `prepareImportRows` skips a CSV row with any invalid custom value; for a webhook that would lose the lead (a 200 with nothing saved, so no retry either). Each mapped custom key is first checked through `prepareImportRows` itself (the same conversions and checks as CSV) and kept only when it passes. This is GHL import's behaviour (`customOf`).
3. **A webhook lead is created even when a required custom field is missing** (`missing_required: []` on the row). `import_contacts` would otherwise return no contact and the lead would be lost; required fields bind people's edits. Say if leads should instead wait for the field.
4. **401 writes the endpoint's status line.** The brief's step 7 says every answer for a known endpoint (steps 3–7) writes `last_delivery_at` and `last_status`; carry 3 says "401 writes nothing". I read "nothing" as the delivery's data: no contact, consent or event (tested). The status line lets the owner see a sender with the wrong secret ("Failed … (answer 401)", Task 15's card). Cost: anyone who knows a public id can make one status update per request (the Vercel Firewall rate rule on `/api/hooks/*`, go-live §6, bounds it). If 401 must write nothing at all, the change is one condition.
5. **`kick.ts` changed** (Task 10's file): carry 2's test found two ways it could throw (see above).
6. **Files beyond the brief's list:** `kick.ts`, `kick.test.ts` (carry 2); `engine_cron.test.sql` (carry 11); `registry.test.ts` (its label map and "every trigger has a sample" test must name the new triggers).
7. **Choices where the brief was silent:**
   - Tags in a mapping are paths, like every other field string (a text or a list of texts each becomes a tag). Use the workflow's `add_tag` for a fixed tag.
   - `deal` is accepted by `mappingSchema` but the route creates no deal (the brief's steps do not). A workflow's `create_deal` does. Marked `ponytail:` in the file.
   - Consent evidence is null when the mapping names no evidence path or the payload has none there.
   - A `webhook.received` endpoint's new contacts keep `imported_at` set (not counted as leads).
   - A payload with nothing usable answers 200 and saves nothing, with no event (contact-subject triggers have nothing to start for).
   - A `payload_key` body that is not JSON answers 400 (it can be neither verified nor read).
   - `p_url` and `p_preset` have `default null` (same signature, simpler calls for Task 15).
   - The body cap reads the stream instead of `request.text()`, so the cap holds without a `content-length`.

## Concerns for later tasks

1. **Task 15 cannot set `lead_source` or `auth_mode` as built.** Neither is in the brief's column grant, and `webhook_endpoint_create` takes neither. The plan's card has a "These are leads" checkbox, and `saveWebhookMapping({ id, mapping, id_path?, auth_mode? })` saves the mode. Task 15 needs either an extra `webhook_endpoint_create` parameter (`p_lead_source`, and an auth mode from the preset) or a small definer to change them. Presets with another mode (Tasks 45 and 47) need the same: today a new endpoint is always `standard` unless the service role changes it.
2. **Timing of a bad-shape 404.** A bad shape answers without a database lookup, so it is faster than an unknown or disabled id; unknown and disabled each take one lookup and give the same answer. The shape rule is public (it is the address format), so this reveals nothing the caller did not send; the body and headers are identical. Looking up junk ids to equalize the time would let anyone make the database work for every malformed request. Say if equal timing is required anyway.
3. **A redelivery appends its consent rows again** (same values). Consents are written before the event (so the first text's gate always sees them), and the dedupe point is the event insert, which needs the contact first. The consent history gains a repeat row per redelivery; the gate is unaffected (latest wins, same status).
4. **Not atomic:** `import_contacts`, the `imported_at` reset, the consents and the event are separate statements. A failure in between answers 500, and the sender's retry is safe (fill-only import, then the event). The exception: if the `imported_at` reset itself failed, the retry finds the contact as matched (`created: false`) and leaves it imported. Rare; a `ponytail`-level ceiling, fixable with one service-role SQL function if it matters.
5. **The `deal` mapping** (Deviation 7) does nothing yet; Task 15's editor should not offer it until a task builds it.
6. **`contact.created` workflows do not start for webhook leads** (EN35 and the brief: "New lead" is the trigger). GHL users may expect "Contact created" to fire for form leads too; Task 17's speed-to-lead template uses `lead.received`. It is the same product question as the parity carry on tags (m8).
7. **Task 12** reuses the table for outbound endpoints: `url`, `field_list`, the same `conn_hook_<id>` secret and status columns. Outbound URLs are never audited (the delete and create audits hold ids only), but nothing audits an update of `url` today. Task 12 should add an update audit that names the id and changed column names only.
8. **EN13:** `20261011005114_webhook_endpoints.sql` is re-stamped before the merge, like the other engine migrations; nothing depends on its stamp.

## Fix round 1

Commit: `c12c60d fix(hooks): one transaction per delivery with dedupe first, consent only to the given address, numbers checked for card data` (8 files, staged by path; tree clean; not pushed). `d25753c` and `20261011005114_webhook_endpoints.sql` are untouched. Rulings EN47–EN51 applied.

### Changes

| Item | Where | Change |
|---|---|---|
| EN47 | new migration `supabase/migrations/20261011011955_webhook_delivery.sql` (made with `npx supabase migration new webhook_delivery`); route | `public.webhook_delivery(p_client_id, p_endpoint_id, p_external_id, p_row jsonb, p_consents jsonb) returns table (contact_id, event_id, duplicate, warnings text[])`: security definer, postgres-owned, `search_path=''`, revoked from public, anon, authenticated, granted to service_role (called through `scopedDb.rpc`). Steps, in one transaction: (1) The endpoint must be an enabled inbound endpoint of the client, and the id 1–200 characters, else 22023. (2) `pg_advisory_xact_lock(hashtextextended('webhook_delivery:<client>:hook:<endpoint>:<external id>', 0))`. (3) If `private.automation_events` already holds (client, `hook:<id>`, external id), it returns `duplicate = true` and writes nothing. (4) Otherwise it runs `public.import_contacts(client, [row], true)` (the same fill-only rules and `engine.bulk`), clears `imported_at` on a created contact at a lead source, writes the consent rows (EN48), and calls `engine_event_add`. A null event id there (only a writer outside the lock could cause it) raises 40001, so the whole delivery rolls back and the retry is answered as a duplicate. The route calls it once: a duplicate answers 200 `{ok: true, duplicate: true}`, writes only the endpoint's status line, and does not kick. |
| EN48 | the same function | An SMS row is written only when the row has a phone and the contact's stored phone equals it. An email row is written only when the row has an email and the stored email equals it, case-insensitive. Otherwise the row is skipped and a warning holding no value is added: "SMS consent not recorded: the contact's number is not the one sent" or "Email consent not recorded: the contact's email is not the one sent". A channel other than sms or email is 22023. Fill-only matching keeps a stored number, so a lead matched by email with another number gets no SMS consent. |
| I3 (EF19) | `src/lib/automation/webhooks.ts` | A custom value that is a number is checked with `findSensitive(String(value))`. A hit drops it with `SENSITIVE_REMOVED`; other numbers are kept. Numbers mapped to names, source or tags were already read as text and stripped. |
| EN49 | `webhooks.ts` | When `evidence_path` is set and its value is missing, null, empty, `false`, or the text `false`/`no`/`off`/`0` (any case, spaces ignored) or the number 0, no consent row is made and the warning is "Consent not given". `true` gives the evidence `"true"`; a text gives itself (cut at 500 characters). With no evidence path, consent rows are made as the mapping names them, with empty evidence (the ruling binds only when the path is set). |
| EN50 | `webhooks.ts` | `deal` is removed from `mappingSchema` (a mapping with it is refused). |
| M5 | route | A stored mapping of `{}` uses the preset's mapping. Any other mapping that fails `mappingSchema` logs `console.error("webhook mapping invalid", { code: "MAPPING_INVALID", endpointId })`, then runs the generic preset's fields with no consent. |
| M6 | route | `Answer` carries `eventId`; `kickEngine()` runs only when the delivery added an event (not for a duplicate, and not for a payload with nothing to save). |
| EN51 | the same function | When the delivery created the contact, the event's payload is `{"match": {"source": "webhook", "endpoint_id": id, "created": true}}`; otherwise the match is as before. The matcher is unchanged; trigger params stay contained in the match. |
| Nit | `supabase/tests/rls.test.sql:131` | The comment now says "owners and admins edit and delete, members read". |

### Tests

- `supabase/tests/webhook_delivery.test.sql` (new, 28). A new lead gets one contact, one event and no warnings, is saved as a lead, and has both consents with their source and evidence. Its event is `lead.received` about the contact, and its match carries `created: true` (EN51). Then the EN47 tests:
  - The owner records an opt-out and clears the source, then msg_1 arrives again. The result is a duplicate with no event, the opt-out stays the latest consent row, and the cleared field stays empty. There is one event for the id.
  - A redelivery after the contact was deleted is a duplicate, and the contact is not made again.
  - A lead with no email or phone is saved once across two deliveries.

  The EN48 tests:
  - A lead matched by email with another number gets no SMS consent; the warning holds no number. The email consent is recorded, the stored number is kept, the contact stays imported, and the match has no `created`.
  - The email matches in any case, so both consents are recorded.
  - A lead matched by phone with another email gets no email consent.

  The rest:
  - An endpoint that is not a lead source adds `webhook.received` (with `created`), and its new contact is not a lead.
  - These are refused with 22023: another client's endpoint, an empty id, and a `voice` consent. A refused delivery saves nothing.
  - Only the service role executes the function; it is a definer with an empty search_path.
- `tests/unit/automation/webhooks.test.ts` (19 → 21):
  - New: `{"budget": 4111111111111111}` is dropped with `SENSITIVE_REMOVED` and appears nowhere in the result, while `{"rooms": 4}` is kept.
  - New (EN49): each "not given" value (undefined, null, `""`, spaces, `false`, `"false"`, `"No"`, `"off"`, `"0"`, `0`) gives no consent and "Consent not given"; `true` and a text give consent.
  - Changed: `deal` is refused (EN50).
  - Changed: the invalid-phone test now also expects "Consent not given", since its payload has no evidence value.
- `tests/integration/hooks.test.ts` (15 → 19). New:
  - "a redelivery after a member revoked consent leaves the revoke in force and creates nothing (EN47)": the owner's revoke and cleared source survive; the redelivery answers duplicate with no kick and status 200; a name-only lead delivered twice is one contact.
  - "consent goes only to the number the lead gave (EN48)".
  - "a stored mapping of {} uses the preset; one that does not read uses the generic mapping with no consent, and says so by code (M5)": the log is exactly `["webhook mapping invalid", { code: "MAPPING_INVALID", endpointId }]`.
  - "a delivery with nothing to save answers 200, adds no event and does not kick the engine (M6)".
- Red first:
  - pgTAP: before the reset, `function webhook_delivery(...) does not exist` (0 of 28 ran).
  - Unit: 3 failed (number, EN49, `deal`).
  - Integration: the 4 new tests failed against the old route.
  - One integration expectation of mine was wrong: a contact made by hand emits its own `contact.created`, so the EN48 test now counts the delivery's event against a baseline.
- Mutants (each applied alone, run, then restored; SQL ones with `create or replace` in this DB, restored, then a fresh reset):

  | Mutant | Caught by |
  |---|---|
  | no dedupe-first check | pgTAP dies at the redelivery (`delivery already recorded`); 4 integration tests fail |
  | SMS address check off | pgTAP 14 and 15; the EN48 integration test |
  | no `created` key | pgTAP 4 and 22 (integration does not read the match) |
  | kick on every 200 | 3 integration tests |
  | invalid mapping silently uses the preset | 1 integration test |
  | invalid mapping keeps a consent | 1 integration test |

### Commands and outputs (in the worktree, after `npx supabase db reset`, `npm run seed:packs` (13 packs), `npm run demo:seed`)

| Command | Output |
|---|---|
| `npm run test:db` | 41 files, 2801 tests, PASS (2773 + 28) |
| `npm test` | 128 files, 3441 passed (3438 + 3: the number test, the EN49 test, and the new pgTAP file's guard case) |
| `npm run test:int` | 12 files, 122 passed (118 + 4) |
| `npm run gen:types` | additive: `webhook_delivery` |
| `npm run typecheck` | clean |
| `npm run lint` | clean |
| `npm run demo:reset` | run last: 289 demo events queued (counted) |
| e2e | not run: no page, layout, proxy or e2e helper changed |

### What one delivery produces now (carry 1, updated)

Unchanged from the first round, but now in one transaction and checked first:
- A new delivery adds exactly one event (`lead.received`, or `webhook.received`), with `created: true` in the match when the contact is new.
- A redelivery adds and changes nothing, and is not kicked.
- `contact.created` never fires for it: `import_contacts` runs with `engine.bulk`, inserts with `imported_at` set, and the lead mark is cleared by an update.

### Concerns

1. **Dedupe lasts as long as the event row.** Maintenance deletes processed events 7 days after processing, so a redelivery more than 7 days later is treated as new (a fill-only import, the consents again, a new event). Standard Webhooks senders retry for hours to a few days. A longer window would need a small delivery-id table. Marked `ponytail:` in the migration.
2. **EN49 reading.** Without an evidence path, the mapping's consent is still recorded (with empty evidence), because the ruling binds when the path is set. If "never by default" should also require an evidence path for any consent row, the change is one condition in `mapPayload` (and a refine in `mappingSchema`).
3. The first-round concerns 1 (Task 15 cannot set `lead_source` or `auth_mode`), 2 (timing of a badly shaped id), 6 (contact.created) and 7 (Task 12 update audit) stand. Concerns 3 (repeat consent rows), 4 (non-atomic delivery) and 5 (`deal`) are resolved by this round.
