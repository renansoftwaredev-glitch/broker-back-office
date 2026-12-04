// Webhooks in (Task 11): the Standard Webhooks signature, the key modes, paths into a payload, and an endpoint's mapping from a payload
// to an import row and consent rows. No server imports beyond node:crypto, so the route and the Connections page (Task 15) share it.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { normalizePhone } from "@/lib/contacts/phone";
import type { ImportRow } from "@/lib/contacts/prepare-import";
import { findSensitive, SENSITIVE_REMOVED, stripSensitive } from "@/lib/funding/sensitive";
import { redact } from "./redact";

export type AuthMode = "standard" | "header_key" | "payload_key";

const sha256 = (value: string) => createHash("sha256").update(value).digest();

// ---------------------------------------------------------------- Standard Webhooks (CN §1)

// The key is the base64 after "whsec_".
const keyOf = (secret: string) => Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : secret, "base64");

/** `v1,<base64 HMAC-SHA256 of "<id>.<timestamp>.<body>">`, the Standard Webhooks signature. */
export function signStandardWebhook(secret: string, id: string, timestampSec: number, body: string): string {
  return `v1,${createHmac("sha256", keyOf(secret)).update(`${id}.${timestampSec}.${body}`).digest("base64")}`;
}

/**
 * Checks webhook-id, webhook-timestamp and webhook-signature, or Svix's svix-id, svix-timestamp and svix-signature, the same values under
 * Svix's names (Resend, Task 58: task-58-verify.md row 33). The timestamp may be `toleranceSec` off either way (5 minutes [A], Stripe's
 * library default; no official number, row 38); `nowSec` is the caller's clock. Any of the space-separated v1 signatures may match.
 * Signatures are compared in constant time, on SHA-256 digests of equal length.
 */
export function verifyStandardWebhook(
  secret: string,
  headers: Headers,
  body: string,
  nowSec: number,
  toleranceSec = 300,
): { ok: true; id: string } | { ok: false; code: "MISSING_HEADERS" | "STALE" | "BAD_SIGNATURE" } {
  const id = headers.get("webhook-id") ?? headers.get("svix-id");
  const timestamp = headers.get("webhook-timestamp") ?? headers.get("svix-timestamp");
  const signatures = headers.get("webhook-signature") ?? headers.get("svix-signature");
  if (!id || !timestamp || !signatures || !/^\d{1,12}$/.test(timestamp)) return { ok: false, code: "MISSING_HEADERS" };
  const ts = Number(timestamp);
  if (Math.abs(nowSec - ts) > toleranceSec) return { ok: false, code: "STALE" };
  const expected = sha256(signStandardWebhook(secret, id, ts, body));
  const match = signatures.split(" ").some((signature) => signature.startsWith("v1,") && timingSafeEqual(sha256(signature), expected));
  return match ? { ok: true, id } : { ok: false, code: "BAD_SIGNATURE" };
}

/** Whether a key sent in a header or the payload is the endpoint's secret: constant time, on SHA-256 digests (the bearerMatches hashing). */
export function keyMatches(expected: string, actual: string | null): boolean {
  if (!expected || !actual) return false;
  return timingSafeEqual(sha256(expected), sha256(actual));
}

// ---------------------------------------------------------------- paths

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
// A text or number as text; anything else (an object, a list, true) is not a value a field takes.
const scalar = (value: unknown): string | undefined => (typeof value === "string" ? value : typeof value === "number" && Number.isFinite(value) ? String(value) : undefined);
const SEGMENT = /^([^[\]]+)(?:\[([^=[\]]+)=([^\]]*)\])?$/;

/**
 * The value at a dotted path, or undefined. `a.b.0` steps into objects and array positions; a segment `name[key=value]` takes the first
 * element of the array `name` whose `key` equals `value` (Google Ads: `user_column_data[column_id=EMAIL].string_value`). Only the
 * payload's own keys are read.
 */
export function readPath(body: unknown, path: string): unknown {
  let value = body;
  for (const segment of path.split(".")) {
    const parts = SEGMENT.exec(segment);
    if (!parts || !isRecord(value)) return undefined;
    const [, name, key, wanted] = parts;
    value = Object.hasOwn(value, name!) ? value[name!] : undefined;
    if (key !== undefined) {
      value = Array.isArray(value) ? value.find((item) => isRecord(item) && Object.hasOwn(item, key) && scalar(item[key]) === wanted) : undefined;
    }
  }
  return value;
}

// ---------------------------------------------------------------- mapping

const path = z.string("Enter a path").min(1, "Enter a path").max(200, "Use 200 characters or fewer");
// a person's value may be read from one of several paths, the first with a value winning (Google's EMAIL, else WORK_EMAIL; fix round 1, I2)
// The cap is checked first, on the length alone: zod 4.6.7 (GHSA-mrhx-c7xc-m3w5) stops an over-long array before its items and a plain
// union whose options all stop says only "Invalid input" (EN385). The union never sees more than 5 paths.
const PATHS_MAX = "Use 5 paths or fewer";
const personPath = z
  .unknown()
  .refine((value) => !(Array.isArray(value) && value.length > 5), PATHS_MAX)
  .pipe(z.union([path, z.array(path).min(1, "Enter a path").max(5, PATHS_MAX)]));
const purpose = z.enum(["marketing", "transactional"], "Choose marketing or transactional");

// Every string in `fields` is a path into the payload; `source` may instead be a fixed text ({ const }). `tags` are paths too: each
// value found (a text, or a list of texts) is a tag. `custom` maps a custom field's key to a path.
export const mappingSchema = z.strictObject({
  // a lead is a person: at least a name, an email or a phone is mapped
  fields: z
    .strictObject({
      first_name: personPath.optional(),
      last_name: personPath.optional(),
      // one value with the whole name (Google Ads' FULL_NAME, a form's "name"): split at the first space when no first or last name came
      full_name: personPath.optional(),
      email: personPath.optional(),
      phone: personPath.optional(),
      source: z.union([path, z.strictObject({ const: z.string().min(1).max(100) })]).optional(),
      tags: z.array(path).max(20).optional(),
      custom: z.record(z.string().min(1).max(60), path).optional(),
    })
    .refine((f) => [f.first_name, f.last_name, f.full_name, f.email, f.phone].some((value) => value !== undefined), "Map at least a first name, last name, email or phone"),
  // With an evidence path, consent is recorded only for a payload that answers yes there (EN49, EN52b); marketing consent needs one
  // (EN52). Deals come from a workflow's create_deal (Task 17), never from a mapping (EN50).
  consent: z
    .strictObject({ sms: purpose.optional(), email: purpose.optional(), evidence_path: path.optional() })
    .refine((c) => c.evidence_path !== undefined || (c.sms !== "marketing" && c.email !== "marketing"), {
      path: ["evidence_path"],
      message: "Marketing consent needs the field that shows they agreed",
    })
    .optional(),
});
export type Mapping = z.infer<typeof mappingSchema>;

const UTM = ["utm_source", "utm_medium", "utm_campaign"];

export type MappedConsent = { channel: "sms" | "email"; purpose: string; evidence: string };

// What a form sends for a ticked box (EN52b). Anything else ("unchecked", "n", "declined", "false", a sentence) is no consent: an odd word
// for yes reads as no, the safe side. webhook_delivery checks the same words again, trimming the same whitespace (space, tab, CR, LF, FF,
// VT): a no-break space or any other Unicode space is not trimmed by either, so it reads as no.
const GIVEN = /^[ \t\r\n\f\v]*(true|yes|on|1|checked|agreed?)[ \t\r\n\f\v]*$/i;
// The evidence kept is the value the form sent (EN58), redacted as message bodies are and cut to this length.
const EVIDENCE_MAX = 500;

/**
 * The import row and consent rows a payload gives under a mapping. Nothing here is refused: an invalid phone is dropped ("Phone not
 * valid"), and a Social Security or card number in any mapped text is taken out (SENSITIVE_REMOVED), so a lead is never lost to a 500
 * that its sender retries forever (EF19). No warning holds a value. Email, limits and custom values are checked next by prepareImportRows.
 */
export function mapPayload(mapping: Mapping, body: unknown): { row: ImportRow; consent: MappedConsent[]; warnings: string[] } {
  const warnings = new Set<string>();
  const clean = (value: string) => {
    const stripped = stripSensitive(value);
    if (stripped.removed > 0) warnings.add(SENSITIVE_REMOVED);
    return stripped.text;
  };
  const one = (at: string) => {
    const value = scalar(readPath(body, at));
    return value === undefined ? undefined : clean(value);
  };
  // one path, or the first of several whose value is not blank
  const text = (at: string | readonly string[] | undefined) => {
    if (at === undefined) return undefined;
    if (typeof at === "string") return one(at);
    const values = at.map(one);
    return values.find((value) => !!value?.trim()) ?? values.find((value) => value !== undefined);
  };
  const { fields } = mapping;
  const row: ImportRow = {};

  for (const key of ["first_name", "last_name", "email"] as const) {
    const value = text(fields[key]);
    if (value !== undefined) row[key] = value;
  }
  const full = row.first_name || row.last_name ? undefined : text(fields.full_name)?.trim();
  if (full) {
    const [first, ...rest] = full.split(/\s+/);
    row.first_name = first!;
    if (rest.length > 0) row.last_name = rest.join(" ");
  }
  const phone = text(fields.phone);
  if (phone !== undefined && phone.trim() !== "") {
    const normalized = normalizePhone(phone);
    if (normalized) row.phone = normalized;
    else warnings.add("Phone not valid");
  }
  // First touch (roadmap R3): with no source sent, the UTM tags name it ("facebook / paid_social / fall_tune_up"). A fixed source (Google
  // Ads) is never replaced. A contact keeps the first source it was given: the import fills it only while it is empty (R42).
  let source = typeof fields.source === "object" ? clean(fields.source.const) : text(fields.source);
  // Only for a person: UTM tags alone are not a lead (M6).
  const person = [row.first_name, row.last_name, row.email, row.phone].some((value) => !!value?.trim());
  if (person && typeof fields.source !== "object" && !source?.trim()) {
    const utm = UTM.map((at) => text(at)?.trim()).filter((value) => !!value);
    if (utm.length > 0) source = utm.join(" / ");
  }
  if (source !== undefined) row.source = source;
  const tags = (fields.tags ?? []).flatMap((at) => {
    const value = readPath(body, at);
    return (Array.isArray(value) ? value : [value]).map(scalar).filter((tag) => tag !== undefined).map(clean);
  });
  if (tags.length > 0) row.tags = tags;
  const custom: Record<string, unknown> = {};
  for (const [key, at] of Object.entries(fields.custom ?? {})) {
    const value = readPath(body, at);
    if (typeof value === "string") custom[key] = clean(value);
    else if (typeof value === "number" && findSensitive(String(value)) !== null) warnings.add(SENSITIVE_REMOVED); // a card number sent as a number
    else if (typeof value === "number" || typeof value === "boolean") custom[key] = value;
    else if (Array.isArray(value) && value.every((item) => typeof item === "string")) custom[key] = value.map(clean);
  }
  if (Object.keys(custom).length > 0) row.custom = custom;

  // Consent is never granted by default: with an evidence path, only a yes there counts (EN49, EN52b), and the evidence kept is the value
  // sent there, redacted (EN58); marketing consent with no evidence path is not recorded at all (EN52; a mapping stored before the schema
  // said so).
  const consent: MappedConsent[] = [];
  const at = mapping.consent?.evidence_path;
  const answer = at === undefined ? undefined : readPath(body, at);
  const sent = scalar(answer === true ? "true" : answer);
  const given = sent !== undefined && GIVEN.test(sent);
  let evidence = "";
  if (given) {
    evidence = String(redact(sent)).slice(0, EVIDENCE_MAX);
    if (evidence !== sent.slice(0, EVIDENCE_MAX)) warnings.add(SENSITIVE_REMOVED);
  }
  for (const channel of ["sms", "email"] as const) {
    const purposeOf = mapping.consent?.[channel];
    if (!purposeOf) continue;
    if (at !== undefined && !given) warnings.add("Consent not given");
    else if (at === undefined && purposeOf === "marketing") warnings.add("Marketing consent not recorded: no field shows it was given");
    else consent.push({ channel, purpose: purposeOf, evidence });
  }
  return { row, consent, warnings: [...warnings] };
}

// ---------------------------------------------------------------- presets

// header_name / payload_key_path: where the key comes, set on the endpoint when it is made; test_path: a payload value that is true (or the
// text "true", as Zapier's Data fields send it) for a tool's test lead (saved with the tag test_lead, starting nothing); sample: the lead the Connections page shows, the same as the one in
// docs/connectors/recipes.md (tests/unit/connectors/recipes.test.ts).
export type Preset = {
  label: string;
  auth_mode: AuthMode;
  header_name?: string;
  payload_key_path?: string;
  id_path?: string;
  test_path?: string;
  mapping: Mapping;
  sample?: Record<string, unknown>;
};

// Zapier, Make and n8n (Task 45): their webhooks can set a header but not sign (Zapier) or not easily sign the Standard Webhooks way (Make,
// n8n), so the key comes in x-webhook-key, never in the address (spec §6). `message` is kept in a custom field with that key, if the client
// has one. A tool's test step sends a real record; `test` set to true marks it as a test lead (M5).
const HEADER_KEY = "x-webhook-key";
// Broker P0 Task 10: the header's old name, still taken from a sender set up with it; no screen shows it.
const OLD_HEADER_KEY = "x-trifecta-key";

/** The key a header_key endpoint was sent: its own header, or for an x-webhook-key endpoint the old x-trifecta-key. */
export function sentKey(headers: Headers, headerName: string): string | null {
  return headers.get(headerName) ?? (headerName.toLowerCase() === HEADER_KEY ? headers.get(OLD_HEADER_KEY) : null);
}
const toolPreset = (label: string, sample: Record<string, unknown>): Preset => ({
  label,
  auth_mode: "header_key",
  header_name: HEADER_KEY,
  id_path: "id",
  test_path: "test",
  mapping: { fields: { first_name: "first_name", last_name: "last_name", email: "email", phone: "phone", source: "source", custom: { message: "message" } } },
  sample,
});

// One per tool. An endpoint with no mapping of its own uses its preset's.
export const PRESETS: Record<string, Preset> = {
  generic: {
    label: "Any form or tool (signed)",
    auth_mode: "standard",
    mapping: { fields: { first_name: "first_name", last_name: "last_name", email: "email", phone: "phone", source: "source" } },
  },
  zapier: toolPreset("Zapier", {
    id: "zap-1001",
    first_name: "Maria",
    last_name: "Lopez",
    email: "maria.lopez@example.com",
    phone: "(312) 555-0142",
    message: "Can someone look at my furnace this week?",
    utm_source: "facebook",
    utm_medium: "paid_social",
    utm_campaign: "fall_tune_up",
  }),
  make: toolPreset("Make", {
    id: "make-2001",
    first_name: "James",
    last_name: "Carter",
    email: "james.carter@example.com",
    phone: "+13125550157",
    source: "Website form",
    message: "Quote for a new AC unit, please.",
  }),
  n8n: toolPreset("n8n", { id: "n8n-3001", first_name: "Priya", email: "priya.shah@example.com", phone: "+1 312 555 0163", utm_source: "google", utm_medium: "cpc" }),
  // Google Ads lead forms (Task 47; developers.google.com/google-ads/webhook/docs/implementation, checked 2026-10-14): the key comes in the
  // body as google_key, lead_id is Google's own id (a lead can be delivered more than once), answers come in user_column_data by column_id,
  // and is_test marks "Send test data". Other fields are left out. The source is fixed: Task 60's cost per Google Ads lead counts it.
  google_ads: {
    label: "Google Ads lead forms",
    auth_mode: "payload_key",
    payload_key_path: "google_key",
    id_path: "lead_id",
    test_path: "is_test",
    mapping: {
      fields: {
        first_name: "user_column_data[column_id=FIRST_NAME].string_value",
        last_name: "user_column_data[column_id=LAST_NAME].string_value",
        full_name: "user_column_data[column_id=FULL_NAME].string_value",
        // a business form asks for a work email and a work phone (fix round 1, I2)
        email: ["user_column_data[column_id=EMAIL].string_value", "user_column_data[column_id=WORK_EMAIL].string_value"],
        phone: [
          "user_column_data[column_id=PHONE_NUMBER].string_value",
          "user_column_data[column_id=PHONE_NUMBER_VERIFIED].string_value",
          "user_column_data[column_id=WORK_PHONE].string_value",
        ],
        source: { const: "Google Ads" },
      },
    },
    sample: {
      lead_id: "LeAd-7f3a9c21-sample",
      api_version: "1.0",
      form_id: 40000000001,
      campaign_id: 12345678901,
      google_key: "the key from this app",
      is_test: false,
      gcl_id: "EAIaIQobChMI-sample",
      user_column_data: [
        { column_name: "Full Name", string_value: "Daniel Reyes", column_id: "FULL_NAME" },
        { column_name: "User Email", string_value: "daniel.reyes@example.com", column_id: "EMAIL" },
        { column_name: "User Phone", string_value: "+13125550178", column_id: "PHONE_NUMBER" },
      ],
    },
  },
};

// ---------------------------------------------------------------- rate limit

// Refused posts (a wrong key, or not JSON) a minute one inbound address takes; past it the route answers 503 with Retry-After before the
// body is read or the key is looked up (fix round 1, I1). Only refusals count, so a sender with the key is never throttled, and 503 is an
// answer every sender retries (Google retries a 5xx, never a 4xx).
export const HOOK_LIMIT = 120;
// Only an endpoint that exists is counted, so the map holds at most one entry per endpoint.
const refusals = new Map<string, { start: number; count: number }>();
const live = (address: string, now: number) => {
  const hit = refusals.get(address);
  return hit && now - hit.start < 60_000 ? hit : undefined;
};
/** Whether the address had HOOK_LIMIT refused posts this minute. ponytail: in memory, per server instance; Vercel Firewall rate limits on
 *  /api/hooks/* at go-live (spec "Abuse") are the shared guard. */
export const hookBlocked = (address: string, now = Date.now()): boolean => (live(address, now)?.count ?? 0) >= HOOK_LIMIT;
/** Counts one refused post to an endpoint's address. */
export function hookRefused(address: string, now = Date.now()): void {
  // Task 69: the /c/ links count by the caller's address, which anyone can vary; past 10,000 entries the minute-old ones are dropped
  if (refusals.size >= 10_000) for (const [key, hit] of refusals) if (now - hit.start >= 60_000) refusals.delete(key);
  const hit = live(address, now);
  if (hit) hit.count += 1;
  else refusals.set(address, { start: now, count: 1 });
}
