import { createHash } from "node:crypto";
import { DbError } from "@/lib/automation/errors";
import { kickEngine } from "@/lib/automation/kick";
import { hookBlocked, hookRefused, keyMatches, type Mapping, mappingSchema, mapPayload, PRESETS, readPath, sentKey, verifyStandardWebhook } from "@/lib/automation/webhooks";
import { fitCustom, prepareImportRows } from "@/lib/contacts/prepare-import";
import type { Database, Json } from "@/lib/database.types";
import type { FieldDefinition } from "@/lib/fields/validate";
import { noteFailure, retryRepeats } from "@/lib/monitoring/webhooks";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { type ScopedDb, scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";

// Webhooks in (Task 11, spec §3 and §11): a form or tool posts a lead to /api/hooks/in/<public id>. The route checks the size, finds the
// endpoint, verifies the sender with the endpoint's secret, then in one transaction (webhook_delivery) skips a redelivery, saves the lead
// (fill-only, R42; cleaned as a CSV row is, EF19), records the consent the mapping names for the addresses the lead gave, and queues one
// engine event: lead.received for a lead source, else webhook.received. The body is never stored or logged. Outside the proxy's
// session check (src/proxy.ts): the signature or key is what guards it.
export const maxDuration = 20;

const MAX_BODY = 262_144; // spec §3
const PUBLIC_ID = /^[A-Za-z0-9_-]{24}$/;

type Endpoint = Database["public"]["Functions"]["webhook_endpoint_resolve"]["Returns"][number];
// eventId: the event this delivery added, the only answer that kicks the engine (M6); stored: the status the Connections card shows when it
// is not the one answered (a signed sender's post with nothing to save: 200, stored as 422; a test lead: 200, stored as 202); refused: a
// post refused before the key was found good, the only kind the rate limit counts (fix round 2, N3)
type Answer = { status: number; body: Record<string, unknown>; eventId?: number; stored?: number; refused?: true };

// Every answer, whatever it says, is never cached (spec §11).
const reply = ({ status, body }: Answer) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const TOO_LARGE: Answer = { status: 413, body: { error: "Too large" } };
// One answer for an id of the wrong shape, an unknown id, a switched-off endpoint, one of a client in Deleted (webhook_endpoint_resolve) and
// one whose secret is gone (Task 92), so none of them can be told apart. Only the last kind is found, so its card records the delivery
// (last_status 404), which no sender can see.
const NOT_FOUND: Answer = { status: 404, body: { error: "Not found" } };
const UNAUTHORIZED: Answer = { status: 401, body: { error: "Unauthorized" }, refused: true };
const INVALID_JSON: Answer = { status: 400, body: { error: "Invalid JSON" } };
const INVALID_JSON_UNKEYED: Answer = { ...INVALID_JSON, refused: true }; // payload-key mode: the key cannot be read yet
const FAILED: Answer = { status: 500, body: { error: "Failed" } };
// Task 92 (C81, Task 48 review M4): a failure every retry repeats (SQLSTATE class 22 or 23) answers 200, so the sender does not retry it
// for days; the Connections card still shows 500, and (fix round 2, EN240) it is recorded for Health: a problem there once the same code
// repeats more than 3 times within the hour
const failedBy = (code: string, clientId?: number): Answer => {
  if (!retryRepeats(code)) return FAILED;
  noteFailure({ provider: "hooks_in", clientId }, code);
  return { ...FAILED, status: 200, stored: 500 };
};
const NOTHING: Answer = { status: 422, body: { error: "No name, email or phone" } };

export async function POST(request: Request, context: RouteContext<"/api/hooks/in/[publicId]">) {
  try {
    if (Number(request.headers.get("content-length")) > MAX_BODY) return reply(TOO_LARGE);
    const { publicId } = await context.params;
    if (!PUBLIC_ID.test(publicId)) return reply(NOT_FOUND);
    // an address with HOOK_LIMIT refused posts this minute is closed until the minute ends, before the body is read or the key looked up;
    // 503 so the sender tries again (fix round 1, I1)
    if (hookBlocked(publicId)) return Response.json({ error: "Try again later" }, { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "60" } });
    const raw = await readCapped(request);
    if (raw === null) return reply(TOO_LARGE);

    const admin = createAdminSupabase();
    // the one cross-client lookup (ruling 53); everything after it is scoped to the endpoint's client
    const { data, error } = await admin.rpc("webhook_endpoint_resolve", { p_public_id: publicId });
    if (error) throw new DbError("find the endpoint", error.code);
    const endpoint = data?.[0];
    // a Resend endpoint (Task 58) takes only Resend's events, at /api/hooks/resend/<public id>; it never makes leads
    if (!endpoint?.enabled || endpoint.preset === "resend") return reply(NOT_FOUND);

    const db = scopedDb(admin, endpoint.client_id);
    let answer = FAILED;
    try {
      answer = await deliver(db, endpoint, request.headers, raw);
    } catch (failure) {
      const code = failureCode(failure);
      console.error("webhook failed", { code, endpointId: endpoint.id });
      answer = failedBy(code, endpoint.client_id);
    }
    // the endpoint's last delivery and its answer, whatever it was (the Connections page shows it; GHL row Q2)
    if (answer.refused) hookRefused(publicId);
    const saved = await db.update("webhook_endpoints", { last_delivery_at: new Date().toISOString(), last_status: answer.stored ?? answer.status }).eq("id", endpoint.id);
    if (saved.error) console.error("webhook status not saved", { code: `DB_${saved.error.code}`, endpointId: endpoint.id });
    if (answer.eventId !== undefined) kickEngine(); // a new event only; after the answer, so the lead's first steps run within the minute
    return reply(answer);
  } catch (error) {
    const code = failureCode(error);
    console.error("webhook failed", { code }); // a code only: a message can quote the payload
    return reply(failedBy(code));
  }
}

export function GET() {
  return Response.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
}

// The raw body, read before anything parses it and cut off past MAX_BODY bytes (a sender that sends no length cannot make it read more);
// null when it is longer. Decoded as request.text() decodes it.
async function readCapped(request: Request): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new TextDecoder().decode(Buffer.concat(chunks));
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

// An id a sender gives (a header or a payload value): text or a number, 1 to 200 characters.
const deliveryId = (value: unknown) => {
  const text = typeof value === "number" ? String(value) : value;
  return typeof text === "string" && text.length >= 1 && text.length <= 200 ? text : undefined;
};

async function deliver(db: ScopedDb, endpoint: Endpoint, headers: Headers, raw: string): Promise<Answer> {
  const preset = PRESETS[endpoint.preset ?? "generic"] ?? PRESETS.generic!;

  // 1. the sender: the endpoint's secret, read for this call only and never logged
  const { data: secret, error: secretError } = await db.rpc("connection_secret_read", { p_name: `conn_hook_${endpoint.id}` });
  if (secretError) throw new DbError("read the endpoint's secret", secretError.code);
  if (!secret) return NOT_FOUND; // Task 92: answered as an unknown address, never counted toward the lockout (the card still shows 404)
  let body: unknown;
  let parsed = false;
  const parse = () => {
    try {
      body = JSON.parse(raw);
      parsed = true;
    } catch {
      // answered 400 below
    }
    return parsed;
  };
  if (endpoint.auth_mode === "standard") {
    if (!verifyStandardWebhook(secret, headers, raw, Math.floor(Date.now() / 1000)).ok) return UNAUTHORIZED;
  } else if (endpoint.auth_mode === "header_key") {
    if (!endpoint.header_name || !keyMatches(secret, sentKey(headers, endpoint.header_name))) return UNAUTHORIZED;
  } else if (endpoint.auth_mode === "payload_key") {
    if (!parse()) return INVALID_JSON_UNKEYED;
    const path = endpoint.payload_key_path ?? preset.payload_key_path;
    const key = path === undefined ? undefined : readPath(body, path);
    if (typeof key !== "string" || !keyMatches(secret, key)) return UNAUTHORIZED;
  } else {
    return UNAUTHORIZED;
  }
  if (!parsed && !parse()) return INVALID_JSON;

  // 2. the delivery's id, so a redelivery starts nothing twice: the signed webhook-id, else the payload's own id, else the body's hash
  const idPath = endpoint.id_path ?? preset.id_path;
  const externalId =
    deliveryId(headers.get("webhook-id")) ?? (idPath ? deliveryId(readPath(body, idPath)) : undefined) ?? createHash("sha256").update(raw).digest("hex");

  // 3. the lead: mapped, then cleaned as a CSV row is (phones, emails, limits, custom values; sensitive numbers out, EF19). A stored
  // mapping of {} means the preset's; one that does not read is logged by code and the generic mapping runs, granting no consent (M5).
  const stored = mappingSchema.safeParse(endpoint.mapping);
  let mapping: Mapping = preset.mapping;
  if (stored.success) mapping = stored.data;
  else if (JSON.stringify(endpoint.mapping) !== "{}") {
    console.error("webhook mapping invalid", { code: "MAPPING_INVALID", endpointId: endpoint.id });
    mapping = { fields: PRESETS.generic!.mapping.fields };
  }
  const mapped = mapPayload(mapping, body);
  // a tool's test lead (Google's "Send test data", Task 47) is saved with the tag test_lead and starts nothing
  const flag = preset.test_path === undefined ? undefined : readPath(body, preset.test_path);
  const test = flag === true || flag === "true";
  if (test) mapped.row.tags = [...(mapped.row.tags ?? []), "test_lead"];
  let defs: FieldDefinition[] = [];
  if (mapped.row.custom) {
    const { data, error } = await db.select("field_definitions", "key, type, options, required").eq("object", "contact");
    if (error) throw new DbError("read the custom fields", error.code);
    defs = (data ?? []) as FieldDefinition[];
  }
  // C576 fix round 1 (EN900): long text cut to its field's bound, a ZIP mended or left out (fitCustom); each change logged by field and
  // reason only, never the value
  const fitted = fitCustom(defs, mapped.row.custom ?? {});
  for (const warning of fitted.warnings) console.warn("webhook lead custom value changed", { code: "CUSTOM_VALUE_FITTED", endpointId: endpoint.id, warning });
  // A custom value its field refuses is left out on its own: prepareImportRows would skip the whole row, and a lead is never dropped.
  const custom = Object.fromEntries(Object.entries(fitted.input).filter(([key, value]) => prepareImportRows([{ custom: { [key]: value } }], defs).rows.length > 0));
  const row = prepareImportRows([{ ...mapped.row, custom }], defs).rows[0];
  // Nothing to save, so nothing a contact's workflow could start for: said with 422 so a tool's test step shows it (fix round 1, I3). A
  // signed sender retries anything but a 2xx, so it gets 200; the card still shows 422.
  const person = row && [row.first_name, row.last_name, row.email, row.phone].some((value) => !!value); // a fixed source alone is not a lead
  if (!row || !person) return endpoint.auth_mode === "standard" ? { status: 200, body: { ok: true }, stored: 422 } : NOTHING;

  // 4. the delivery, in one transaction (EN47): a redelivery is found first and writes nothing; otherwise the fill-only import, the lead
  // mark, the consents (only to the address the lead gave, EN48) and the one event. A lead is created even when a required custom field
  // is missing: required fields bind people's edits, and a lead is never dropped.
  const { data, error } = await db.rpc("webhook_delivery", {
    p_endpoint_id: endpoint.id,
    p_external_id: externalId,
    p_row: { ...row, missing_required: [] } as unknown as Json,
    p_consents: mapped.consent as unknown as Json,
    p_test: test,
  });
  if (error) throw new DbError("save the delivery", error.code);
  const delivered = data?.[0];
  if (!delivered) throw new DbError("save the delivery", "no_result");
  if (delivered.duplicate) return { status: 200, body: { ok: true, duplicate: true } };
  // a test lead adds no event, so nothing to kick; the card is told it was a test (202), never a live lead (fix round 2, N1)
  if (test) return { status: 200, body: { ok: true }, stored: 202 };
  return { status: 200, body: { ok: true }, eventId: delivered.event_id ?? undefined };
}
