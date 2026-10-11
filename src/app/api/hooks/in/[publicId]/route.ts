import { createHash } from "node:crypto";
import { DbError } from "@/lib/automation/errors";
import { kickEngine } from "@/lib/automation/kick";
import { keyMatches, mappingSchema, mapPayload, PRESETS, readPath, verifyStandardWebhook } from "@/lib/automation/webhooks";
import { prepareImportRows } from "@/lib/contacts/prepare-import";
import type { Database, Json } from "@/lib/database.types";
import type { FieldDefinition } from "@/lib/fields/validate";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { type ScopedDb, scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";

// Webhooks in (Task 11, spec §3 and §11): a form or tool posts a lead to /api/hooks/in/<public id>. The route checks the size, finds the
// endpoint, verifies the sender with the endpoint's secret, saves the lead (fill-only, R42; cleaned as a CSV row is, EF19), records the
// consent the endpoint's mapping names, and queues one engine event: lead.received for a lead source, else webhook.received. The body is
// never stored or logged. Outside the proxy's session check (src/proxy.ts): the signature or key is what guards it.
export const maxDuration = 20;

const MAX_BODY = 262_144; // spec §3
const PUBLIC_ID = /^[A-Za-z0-9_-]{24}$/;

type Endpoint = Database["public"]["Functions"]["webhook_endpoint_resolve"]["Returns"][number];
type Answer = { status: number; body: Record<string, unknown> };

// Every answer, whatever it says, is never cached (spec §11).
const reply = ({ status, body }: Answer) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const TOO_LARGE: Answer = { status: 413, body: { error: "Too large" } };
// One answer for an id of the wrong shape, an unknown id and a switched-off endpoint, so none of them can be told apart.
const NOT_FOUND: Answer = { status: 404, body: { error: "Not found" } };
const UNAUTHORIZED: Answer = { status: 401, body: { error: "Unauthorized" } };
const INVALID_JSON: Answer = { status: 400, body: { error: "Invalid JSON" } };
const FAILED: Answer = { status: 500, body: { error: "Failed" } };

export async function POST(request: Request, context: RouteContext<"/api/hooks/in/[publicId]">) {
  try {
    if (Number(request.headers.get("content-length")) > MAX_BODY) return reply(TOO_LARGE);
    const raw = await readCapped(request);
    if (raw === null) return reply(TOO_LARGE);
    const { publicId } = await context.params;
    if (!PUBLIC_ID.test(publicId)) return reply(NOT_FOUND);

    const admin = createAdminSupabase();
    // the one cross-client lookup (ruling 53); everything after it is scoped to the endpoint's client
    const { data, error } = await admin.rpc("webhook_endpoint_resolve", { p_public_id: publicId });
    if (error) throw new DbError("find the endpoint", error.code);
    const endpoint = data?.[0];
    if (!endpoint?.enabled) return reply(NOT_FOUND);

    const db = scopedDb(admin, endpoint.client_id);
    let answer = FAILED;
    try {
      answer = await deliver(db, endpoint, request.headers, raw);
    } catch (failure) {
      console.error("webhook failed", { code: failureCode(failure), endpointId: endpoint.id });
    }
    // the endpoint's last delivery and its answer, whatever it was (the Connections page shows it; GHL row Q2)
    const saved = await db.update("webhook_endpoints", { last_delivery_at: new Date().toISOString(), last_status: answer.status }).eq("id", endpoint.id);
    if (saved.error) console.error("webhook status not saved", { code: `DB_${saved.error.code}`, endpointId: endpoint.id });
    if (answer.body.ok === true && answer.body.duplicate !== true) kickEngine(); // after the answer: the lead's first steps run within the minute
    return reply(answer);
  } catch (error) {
    console.error("webhook failed", { code: failureCode(error) }); // a code only: a message can quote the payload
    return reply(FAILED);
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
  if (!secret) return UNAUTHORIZED;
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
    if (!endpoint.header_name || !keyMatches(secret, headers.get(endpoint.header_name))) return UNAUTHORIZED;
  } else if (endpoint.auth_mode === "payload_key") {
    if (!parse()) return INVALID_JSON;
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

  // 3. the lead: mapped, then cleaned as a CSV row is (phones, emails, limits, custom values; sensitive numbers out, EF19)
  const stored = mappingSchema.safeParse(endpoint.mapping);
  const mapped = mapPayload(stored.success ? stored.data : preset.mapping, body);
  let defs: FieldDefinition[] = [];
  if (mapped.row.custom) {
    const { data, error } = await db.select("field_definitions", "key, type, options, required").eq("object", "contact");
    if (error) throw new DbError("read the custom fields", error.code);
    defs = (data ?? []) as FieldDefinition[];
  }
  // A custom value its field refuses is left out on its own: prepareImportRows would skip the whole row, and a lead is never dropped.
  const custom = Object.fromEntries(Object.entries(mapped.row.custom ?? {}).filter(([key, value]) => prepareImportRows([{ custom: { [key]: value } }], defs).rows.length > 0));
  const row = prepareImportRows([{ ...mapped.row, custom }], defs).rows[0];
  if (!row) return { status: 200, body: { ok: true } }; // nothing to save, so nothing a contact's workflow could start for

  // A lead is created even when a required custom field is missing: required fields bind people's edits, and a lead is never dropped.
  const { data: imported, error: importError } = await db.rpc("import_contacts", { p_rows: [{ ...row, missing_required: [] }] as unknown as Json, p_fill_only: true });
  if (importError) throw new DbError("save the lead", importError.code);
  const contactId = imported?.[0]?.contact_id;
  if (contactId == null) throw new DbError("save the lead", "no_contact");
  // A contact the delivery made is a new lead on the dashboard and HQ (import_contacts marks it imported). Clearing the mark is an
  // update, so it emits no contact.created: the delivery's one event is the one below (EN35).
  if (imported?.[0]?.created && endpoint.lead_source) {
    const { error } = await db.update("contacts", { imported_at: null }).eq("id", contactId);
    if (error) throw new DbError("mark the lead", error.code);
  }
  // Consent before the event, so the lead's first text never runs its gate without it.
  if (mapped.consent.length > 0) {
    const { error } = await db.insert(
      "consents",
      mapped.consent.map((c) => ({ contact_id: contactId, channel: c.channel, purpose: c.purpose, status: "granted", source: `webhook:${endpoint.name}`, evidence: c.evidence || null })),
    );
    if (error) throw new DbError("record the consent", error.code);
  }

  // 4. one event (the body is not kept: the match keys only); null when this delivery came before
  const { data: eventId, error: eventError } = await db.rpc("engine_event_add", {
    p_kind: endpoint.lead_source ? "lead.received" : "webhook.received",
    p_source: `hook:${endpoint.id}`,
    p_external_id: externalId,
    p_subject_type: "contact",
    p_subject_id: contactId,
    p_contact_id: contactId,
    p_payload: { match: { source: "webhook", endpoint_id: endpoint.id } },
  });
  if (eventError) throw new DbError("queue the event", eventError.code);
  return eventId === null ? { status: 200, body: { ok: true, duplicate: true } } : { status: 200, body: { ok: true } };
}
