### Task 11: Webhooks in

**Files:**
- Create: `src/lib/automation/webhooks.ts`, `src/lib/connectors/webhooks/spec.ts`, `src/app/api/hooks/in/[publicId]/route.ts`, `supabase/migrations/<stamp>_webhook_endpoints.sql`, `supabase/tests/webhook_endpoints.test.sql`, `tests/unit/automation/webhooks.test.ts`, `tests/integration/hooks.test.ts`
- Modify: `src/lib/automation/catalog.ts` (one spread line), `tests/unit/admin-client-guard.test.ts` (allow-list), `supabase/tests/rls.test.sql`, `supabase/tests/schema.test.sql`, `supabase/tests/access.test.sql`, `src/lib/database.types.ts`

**Used by:** trigger "Webhook received" → the speed-to-lead template (Task 17); the E6 presets (Zapier, Make, n8n, Google Ads lead forms); the Connections page (Task 15).

**Interfaces:**
- Consumes: `connection_secret_read` (Task 5), `engine_event_add` (Task 6), `import_contacts` (fill-only, R42), `prepareImportRows` (`src/lib/contacts/prepare-import.ts`: phones normalized, sensitive numbers removed; EF19), `normalizePhone` (ruling 21), `kickEngine` (Task 10), `scopedDb`.
- Produces (SQL):
  - `public.webhook_endpoints`: `direction text not null check (direction in ('in','out'))`, `name text not null check (char_length(name) between 1 and 80)`, `public_id text unique` (in: 24 base64url characters), `url text check (url is null or url ~ '^https://')` (out), `preset text`, `auth_mode text not null default 'standard' check (auth_mode in ('standard','header_key','payload_key'))`, `header_name text`, `payload_key_path text`, `id_path text`, `mapping jsonb not null default '{}'`, `field_list text[] not null default '{}'`, `enabled boolean not null default true`, `lead_source boolean not null default true`, `vault_secret_name text`, `last_delivery_at timestamptz`, `last_status int` (the last delivery's time and HTTP status, inbound or outbound, written by the service role only; GHL row Q2); `check ((direction = 'in') = (public_id is not null))`, `check ((direction = 'out') = (url is not null))`. Grants: `select, delete`; column `update (name, url, mapping, field_list, enabled, header_name, payload_key_path, id_path)`; policies: select on `accessible_client_ids()`, update and delete on `admin_client_ids()`. A delete trigger removes the Vault secret and writes the audit row `webhook.deleted` (id only: an outbound URL can carry a secret path, so no URL is ever audited).
  - `public.webhook_endpoint_create(p_client_id bigint, p_direction text, p_name text, p_url text, p_preset text) returns table (id bigint, public_id text, secret text)`: definer, `private.require_client_admin(p_client_id)` then aal2 first; secret `'whsec_' || encode(extensions.gen_random_bytes(32), 'base64')` stored as `conn_hook_<id>`; the only time the secret leaves the database (shown once); audit `webhook.created` (id, direction). `public.webhook_endpoint_rotate(p_id bigint) returns text`: same checks, new secret, audit `webhook.rotated`.
  - `public.webhook_endpoint_resolve(p_public_id text) returns table (id bigint, client_id bigint, enabled boolean, auth_mode text, header_name text, payload_key_path text, id_path text, mapping jsonb, preset text)`: service_role only.
- Produces (TS, `webhooks.ts`):
  - `signStandardWebhook(secret: string, id: string, timestampSec: number, body: string): string` → `"v1,<base64 HMAC-SHA256(base64-decoded secret after 'whsec_', \`${id}.${timestampSec}.${body}\`)>"` (Standard Webhooks, CN §1).
  - `verifyStandardWebhook(secret: string, headers: Headers, body: string, nowSec: number, toleranceSec = 300): { ok: true; id: string } | { ok: false; code: "MISSING_HEADERS" | "STALE" | "BAD_SIGNATURE" }`: tolerance both ways (5 min [A], Stripe's library default); any of the space-separated `v1,` signatures may match; comparison with `timingSafeEqual` on equal-length digests.
  - `keyMatches(expected: string, actual: string | null): boolean` (constant time, the `bearerMatches` hashing).
  - `readPath(body: unknown, path: string): unknown`: dot segments; a segment `name[key=value]` picks the first array element whose `key` equals `value` (for Google Ads `user_column_data[column_id=EMAIL].string_value`).
  - `mappingSchema` (zod): `{ fields: { first_name?: string; last_name?: string; email?: string; phone?: string; source?: string | { const: string }; tags?: string[]; custom?: Record<string, string> }; consent?: { sms?: "marketing" | "transactional"; email?: "marketing" | "transactional"; evidence_path?: string }; deal?: { name: string } }`.
  - `mapPayload(mapping: Mapping, body: unknown): { row: ImportRow; consent: { channel: "sms" | "email"; purpose: string; evidence: string }[]; warnings: string[] }`. An invalid phone is dropped with the warning "Phone not valid" (no value in it).
  - `PRESETS: Record<string, { label: string; auth_mode: AuthMode; id_path?: string; payload_key_path?: string; mapping: Mapping }>` with `generic` here; Tasks 45 and 47 add theirs.
- Produces (route `POST /api/hooks/in/[publicId]`, typed `RouteContext<"/api/hooks/in/[publicId]">`, `export const maxDuration = 20`, every answer `Cache-Control: no-store`):
  1. `content-length` over 262,144 → 413; read `await request.text()` (raw body, before any parse) and refuse over 262,144 bytes (spec §3 limit).
  2. `publicId` not `^[A-Za-z0-9_-]{24}$`, unknown or disabled → 404.
  3. Verify by `auth_mode` with the secret from `connection_secret_read` (`conn_hook_<id>`): `standard` → `verifyStandardWebhook`; `header_key` → `keyMatches(secret, headers.get(header_name))`; `payload_key` → parse, then `keyMatches(secret, readPath(json, payload_key_path))`. Failure → 401 `{ "error": "Unauthorized" }`, nothing written.
  4. Parse JSON (400 when invalid). External id: `webhook-id`, else `readPath(json, id_path)`, else the SHA-256 of the body.
  5. `mapPayload` → `prepareImportRows` (an SSN or card number in any mapped value is removed with the warning `SENSITIVE_REMOVED` and no value, as CSV import does; EF19) → `import_contacts(p_rows: [row], p_fill_only: true)` through `scopedDb`; a contact it created gets `imported_at = null` again (a webhook lead is a lead on the dashboard and HQ); consent rows (`source` `webhook:<endpoint name>`, `evidence` from `evidence_path`, `captured_at now()`).
  6. `engine_event_add` kind `lead.received` when the endpoint's `lead_source` is true, else `webhook.received`; source `hook:<endpoint id>`, the external id, subject contact, payload `{ "match": { "source": "webhook", "endpoint_id": id } }` (no body kept). A duplicate (null) answers 200 `{ "ok": true, "duplicate": true }`.
  7. `kickEngine()`, then 200 `{ "ok": true }`. Errors: 500 `{ "error": "Failed" }`, logged by code only. Every answer for a known endpoint (steps 3–7) writes its `last_delivery_at` and `last_status`.
- Produces (`src/lib/connectors/webhooks/spec.ts`): `webhookTriggers` = [`lead.received` "New lead" (subjects `contact`, params `{ source?: string; endpoint_id?: number }`), `webhook.received` "Webhook received" (subjects `contact`, params `{ endpoint_id?: number }`)]; spread into `TRIGGERS`. `webhook_endpoints.lead_source boolean not null default true`: an endpoint that is a lead source emits `lead.received` (`match` `{ source: "webhook", endpoint_id }`), any other emits `webhook.received`. Every later lead connector (Google Ads, Meta, CallRail forms, Zapier) emits `lead.received` with its own `source`, so one speed-to-lead template serves them all.

- [ ] **Step 1: Write the failing tests.**

```ts
// tests/unit/automation/webhooks.test.ts
test("sign and verify round trip", () => {
  const body = '{"email":"ana@example.com"}', secret = "whsec_" + Buffer.alloc(32, 7).toString("base64");
  const headers = new Headers({ "webhook-id": "msg_1", "webhook-timestamp": "1760000000", "webhook-signature": signStandardWebhook(secret, "msg_1", 1760000000, body) });
  expect(verifyStandardWebhook(secret, headers, body, 1760000000)).toEqual({ ok: true, id: "msg_1" });
});
test("a wrong secret is BAD_SIGNATURE", ...)
test("a timestamp 301 s old or 301 s ahead is STALE", ...)
test("one valid signature among several passes", ...)            // "v1,bad v1,<good>"
test("readPath picks array elements by key", () => expect(readPath({ user_column_data: [{ column_id: "EMAIL", string_value: "a@b.co" }] }, "user_column_data[column_id=EMAIL].string_value")).toBe("a@b.co"));
test("mapPayload builds the import row, normalizes the phone and records consent evidence", ...)
test("an invalid phone is dropped with a warning that holds no value", ...)
// tests/integration/hooks.test.ts (kick mocked with vi.mock("@/lib/automation/kick"))
test("a signed lead creates a contact with source and consent evidence and starts speed-to-lead", ...) // POST → 200; contact source "Website form"; consent row; tick → run of the webhook.received workflow
test("a duplicate delivery makes one run", ...)                    // same webhook-id twice → one event, one run, second answer duplicate: true
test("client A's signature on client B's endpoint is refused", ...) // 401; no contact, no event in B
test("an old timestamp is refused", ...)
test("a body over 256 KB is refused with 413 before verification", ...)
test("a disabled or unknown endpoint answers 404", ...)
test("payload_key mode accepts the right key and refuses another", ...)
test("a contact made by intake counts as a lead", ...)
test("a lead whose custom field holds an SSN is created without it and answers 200", ...)   // EF19              // imported_at null
```

```sql
-- supabase/tests/webhook_endpoints.test.sql (guard block)
select throws_ok($$select * from webhook_endpoint_create((select a from fx), 'in', 'Site form', null, 'generic')$$, 'CR007', null, 'staff cannot create an endpoint');      -- S, assigned to A
select ok((select secret like 'whsec_%' from webhook_endpoint_create((select a from fx), 'in', 'Site form', null, 'generic')), 'an admin creates one and sees the secret once'); -- D
select is((select count(*) from vault.secrets where name like 'conn_hook_%'), 1::bigint, 'the secret is in Vault');
select is((select action from audit_log order by id desc limit 1), 'webhook.created', 'creating an endpoint is audited without its URL or secret');   -- superuser read
select ok(not exists (select 1 from information_schema.columns where table_name = 'webhook_endpoints' and column_name like '%secret' and column_name <> 'vault_secret_name'), 'the table holds no secret');
select throws_ok($$select * from webhook_endpoint_create((select a from fx), 'out', 'Zap', 'http://hooks.example.com', null)$$, '23514', null, 'an outbound URL must be https');
select is((select count(*) from webhook_endpoints), 0::bigint, 'another agency''s admin sees none');   -- M2
select throws_ok($$select webhook_endpoint_rotate((select e from fx))$$, '42501', null, 'and cannot rotate it');
-- (D deletes it)
select is((select count(*) from vault.secrets where name like 'conn_hook_%'), 0::bigint, 'deleting an endpoint deletes its secret');
select ok(not has_function_privilege('authenticated', 'public.webhook_endpoint_resolve(text)', 'execute'), 'only the service role resolves a public id');
```

- [ ] **Step 2: Guards:** fixture row for `webhook_endpoints` (and A, B, C rows in `access.test.sql`); verbs `'DELETE,SELECT,UPDATE'`; grant line: a new full-string branch `'authenticated:DELETE,authenticated:SELECT,service_role:DELETE,service_role:INSERT,service_role:SELECT,service_role:UPDATE'` (the column update grant does not appear in `relacl`; EF11).
- [ ] **Step 3: Run** `npm test -- tests/unit/automation/webhooks.test.ts`, `npx supabase db reset && npm run test:db`, `npm run test:int -- tests/integration/hooks.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** the Interfaces; add `src/app/api/hooks/**` to the admin-client allow-list.
- [ ] **Step 5: Run** the same commands, then `npm run gen:types && npm run typecheck && npm run lint`. Expected: PASS.
- [ ] **Step 6: Commit** `git add src/lib/automation/webhooks.ts src/lib/connectors/webhooks/spec.ts "src/app/api/hooks/in/[publicId]/route.ts" src/lib/automation/catalog.ts supabase/migrations/*_webhook_endpoints.sql supabase/tests/webhook_endpoints.test.sql supabase/tests/rls.test.sql supabase/tests/schema.test.sql supabase/tests/access.test.sql tests/unit/automation/webhooks.test.ts tests/unit/admin-client-guard.test.ts tests/integration/hooks.test.ts src/lib/database.types.ts`, then `git commit -m "feat(hooks): signed inbound webhooks with dedupe, field mapping, consent evidence and the kick"`.

---

