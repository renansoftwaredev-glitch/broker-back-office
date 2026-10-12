"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { appUrl } from "@/lib/app-url";
import { mappingSchema, PRESETS } from "@/lib/automation/webhooks";
import { googleAuthUrl, googleConfigured, googleRedirectUri, stateParam } from "@/lib/connectors/google/oauth";
import { GOOGLE_SCOPE_KEYS, GOOGLE_SCOPES, type GoogleScopeKey } from "@/lib/connectors/google/spec";
import { WEBHOOK_FIELDS } from "@/lib/connectors/webhooks/spec";
import type { Json, TablesInsert } from "@/lib/database.types";
import { CONTACT_ZONES } from "@/lib/time";
import { attempt, begin, changes, dbFailure, fail, idOnly, invalid, isDay, recordId, requireClientAdmin, requiredText, type Supabase, writtenId } from "./common";
import type { ActionResult } from "./result";

// The client's Connections and Closed days settings (engine Task 15), and a contact's time zone. Owners and admins change everything here
// (requireClientAdmin first, then row-level security and the definers check again); any member who reaches a contact sets its zone. A
// webhook's secret leaves the database only in the answer to create or rotate: it is shown once and never stored, logged or sent again.

const NO_APP_URL = "This app's web address is not set up yet, so a webhook address cannot be made. Ask whoever runs the app.";
const ENDPOINT_NOT_FOUND = "Webhook not found.";
const WIDER = "You can make the window shorter, not longer.";
const HIGHER = "You can lower this limit, not raise it.";

const clientId = recordId("Choose a client");
const name = requiredText("Enter a name", 80);
// Blank is none.
const optionalPath = z.string().trim().max(200, "Use 200 characters or fewer").transform((text) => text || null).optional();

// An outbound address: https on the standard port, as the sender only posts there (Task 12's safePost refuses anything else), and a host
// that does not end in a dot (the same host, written so that what staff see of it, its domain, would be cut wrong; EN60).
const urlOf = (text: string) => {
  try {
    return new URL(text);
  } catch {
    return null;
  }
};
const httpsAddress = z
  .string()
  .trim()
  .max(2048, "Use 2,048 characters or fewer")
  .superRefine((text, ctx) => {
    const url = urlOf(text);
    if (!url || url.protocol !== "https:" || url.port !== "" || url.hostname === "") {
      ctx.addIssue({ code: "custom", message: "Use an https address on the standard port, like https://hooks.zapier.com/…" });
    } else if (url.hostname.endsWith(".")) ctx.addIssue({ code: "custom", message: "Remove the dot at the end of the address." });
  });
const fieldList = z.array(z.enum(WEBHOOK_FIELDS, "Choose values from the list")).max(WEBHOOK_FIELDS.length).transform((list) => [...new Set(list)]);

// A link copied into customer texts as it is: https and no spaces, at most 2,048 characters (the database checks the same). Blank clears it.
const messageLink = z
  .string()
  .trim()
  .max(2048, "Use 2,048 characters or fewer")
  .refine((text) => text === "" || /^https:\/\/\S+$/.test(text), "Use a link that starts with https:// and has no spaces")
  .transform((text) => text || null);

// The endpoint and its client, through row-level security, then the caller's role on that client.
async function adminEndpoint(supabase: Supabase, userId: string, id: number) {
  const { data, error } = await supabase.from("webhook_endpoints").select("client_id, direction").eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "load the webhook");
  if (!data) throw fail(ENDPOINT_NOT_FOUND);
  await requireClientAdmin(supabase, userId, data.client_id);
  return data;
}

// ---------------------------------------------------------------- webhook endpoints

const createSchema = z
  .object({
    client_id: clientId,
    direction: z.enum(["in", "out"], "Choose in or out"),
    name,
    url: z.string().optional(),
    preset: z.string().optional(),
    lead_source: z.boolean().optional(),
    field_list: fieldList.optional(),
  })
  .superRefine((input, ctx) => {
    if (input.direction === "out") {
      const url = httpsAddress.safeParse(input.url ?? "");
      if (!url.success) ctx.addIssue({ code: "custom", path: ["url"], message: url.error.issues[0]!.message });
    } else if (input.preset !== undefined && !Object.hasOwn(PRESETS, input.preset)) {
      ctx.addIssue({ code: "custom", path: ["preset"], message: "Choose a kind of sender from the list" });
    }
  });

/**
 * Makes an inbound endpoint (an address of ours a form or tool posts leads to) or an outbound one (an https address workflows post to),
 * with its own signing secret. The answer holds the secret, the only time it is ever shown, and an inbound endpoint's address.
 */
export async function createWebhookEndpoint(input: {
  client_id: number;
  direction: "in" | "out";
  name: string;
  url?: string;
  preset?: string;
  lead_source?: boolean;
  field_list?: string[];
}): Promise<ActionResult<{ id: number; address: string | null; secret: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(createSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const inbound = data.direction === "in";
    // checked before anything is made: an endpoint with no address to show would only be a stray secret
    if (inbound) addressOf("");
    const { data: made, error } = await supabase.rpc("webhook_endpoint_create", {
      p_client_id: data.client_id,
      p_direction: data.direction,
      p_name: data.name,
      ...(inbound ? { p_preset: data.preset ?? "generic" } : { p_url: data.url!.trim() }),
      p_lead_source: inbound ? (data.lead_source ?? true) : true,
      p_field_list: inbound ? [] : (data.field_list ?? []),
    });
    if (error) throw dbFailure(error, "add the webhook");
    const row = made?.[0];
    if (!row) throw fail("Could not add the webhook. Please try again.");
    return { ok: true, data: { id: row.id, address: row.public_id ? addressOf(row.public_id) : null, secret: row.secret } };
  });
}

// The address a sender posts to: APP_URL's (EF14), http on a dev machine.
function addressOf(publicId: string): string {
  try {
    return appUrl(`/api/hooks/in/${publicId}`);
  } catch {
    throw fail(NO_APP_URL);
  }
}

/** A new secret for the endpoint, shown once; senders using the old one are refused from now on. */
export async function rotateWebhookSecret(input: { id: number }): Promise<ActionResult<{ secret: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(idOnly, input);
    await adminEndpoint(supabase, userId, data.id);
    const { data: secret, error } = await supabase.rpc("webhook_endpoint_rotate", { p_id: data.id });
    if (error) throw dbFailure(error, "make a new secret");
    if (!secret) throw fail(ENDPOINT_NOT_FOUND);
    return { ok: true, data: { secret } };
  });
}

const mappingInput = z
  .object({
    id: recordId(),
    name: name.optional(),
    mapping: mappingSchema,
    id_path: optionalPath,
    auth_mode: z.enum(["standard", "header_key", "payload_key"], "Choose how the sender proves it is them").optional(),
    header_name: z
      .string()
      .trim()
      .refine((text) => text === "" || /^[A-Za-z][A-Za-z0-9-]{0,63}$/.test(text), "Use letters, digits and dashes, like X-Api-Key")
      .transform((text) => text || null)
      .optional(),
    payload_key_path: optionalPath,
    lead_source: z.boolean().optional(),
  })
  .superRefine((input, ctx) => {
    if (input.auth_mode === "header_key" && !input.header_name) ctx.addIssue({ code: "custom", path: ["header_name"], message: "Enter the header the key comes in" });
    if (input.auth_mode === "payload_key" && !input.payload_key_path) {
      ctx.addIssue({ code: "custom", path: ["payload_key_path"], message: "Enter where the key is in the payload" });
    }
  });

/**
 * An inbound endpoint's name and field mapping (checked with mappingSchema, so a mapping that does not read is never stored), with how its
 * sender proves it is them, where a delivery's own id is, and whether its deliveries are leads. Marketing consent needs an evidence path (EN52).
 */
export async function saveWebhookMapping(input: {
  id: number;
  name?: string;
  mapping: unknown;
  id_path?: string;
  auth_mode?: "standard" | "header_key" | "payload_key";
  header_name?: string;
  payload_key_path?: string;
  lead_source?: boolean;
}): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(mappingInput, input);
    const endpoint = await adminEndpoint(supabase, userId, data.id);
    if (endpoint.direction !== "in") throw fail("Only an inbound webhook has a field mapping.");
    // Only what was given changes; a new sender check clears the other check's field.
    const mode = data.auth_mode;
    const { data: rows, error } = await supabase
      .from("webhook_endpoints")
      .update(
        changes({
          name: data.name,
          mapping: data.mapping as NonNullable<Json>,
          id_path: data.id_path,
          auth_mode: mode,
          header_name: mode === undefined || mode === "header_key" ? data.header_name : null,
          payload_key_path: mode === undefined || mode === "payload_key" ? data.payload_key_path : null,
          lead_source: data.lead_source,
        }),
      )
      .eq("id", data.id)
      .select("id");
    return writtenId(rows, error, "save the mapping", ENDPOINT_NOT_FOUND);
  });
}

const updateSchema = z.object({ id: recordId(), name: name.optional(), enabled: z.boolean().optional(), url: httpsAddress.optional(), field_list: fieldList.optional() });

/** Renames an endpoint, switches it on or off, or (outbound) changes its address or the values it may carry. Each change is audited. */
export async function updateWebhookEndpoint(input: { id: number; name?: string; enabled?: boolean; url?: string; field_list?: string[] }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(updateSchema, input);
    const endpoint = await adminEndpoint(supabase, userId, data.id);
    if (endpoint.direction === "in" && (data.url !== undefined || data.field_list !== undefined)) throw fail("An inbound webhook has no address to set.");
    const { data: rows, error } = await supabase
      .from("webhook_endpoints")
      .update(changes({ name: data.name, enabled: data.enabled, url: data.url, field_list: data.field_list }))
      .eq("id", data.id)
      .select("id");
    return writtenId(rows, error, "save the webhook", ENDPOINT_NOT_FOUND);
  });
}

/** Deletes an endpoint and its secret: a sender still posting to it gets "Not found". */
export async function deleteWebhookEndpoint(input: { id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(idOnly, input);
    await adminEndpoint(supabase, userId, data.id);
    const { data: rows, error } = await supabase.from("webhook_endpoints").delete().eq("id", data.id).select("id");
    return writtenId(rows, error, "delete the webhook", ENDPOINT_NOT_FOUND);
  });
}

// ---------------------------------------------------------------- Connect Google (engine Task 20)

const GOOGLE_NOT_SET_UP = "Google is not set up yet, so it cannot be connected. Ask whoever runs the app.";
const GOOGLE_NO_APP_URL = "This app's web address is not set up yet, so Google cannot be connected. Ask whoever runs the app.";

const googleConnectSchema = z.object({
  client_id: clientId,
  scopes: z
    .array(z.enum(GOOGLE_SCOPE_KEYS as [GoogleScopeKey, ...GoogleScopeKey[]], "Choose what Google is used for from the list"))
    .min(1, "Choose what Google is used for")
    .max(GOOGLE_SCOPE_KEYS.length)
    .transform((keys) => [...new Set(keys)]),
});

/**
 * The first of the two clicks: a single-use state bound to this owner or admin and the client (10 minutes; oauth_state_create refuses
 * staff, a demo client and a session without MFA), then Google's own sign-in page, where the second click is Google's Allow. Google sends
 * the person back to GET /api/oauth/google/callback. Answers only when it refuses, in words; with no Google OAuth client or no APP_URL it
 * fails closed before anything is made (EN88, EF14).
 */
export async function startGoogleConnect(input: { client_id: number; scopes: GoogleScopeKey[] }): Promise<ActionResult<never>> {
  const started = await attempt<{ url: string }>(async () => {
    const { data, supabase, userId } = await begin(googleConnectSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    if (!googleConfigured()) throw fail(GOOGLE_NOT_SET_UP);
    try {
      googleRedirectUri();
    } catch {
      throw fail(GOOGLE_NO_APP_URL);
    }
    const { data: state, error } = await supabase.rpc("oauth_state_create", { p_client_id: data.client_id, p_provider: "google", p_scopes: data.scopes });
    if (error) throw dbFailure(error, "start the Google connection");
    if (!state) throw fail("Could not start the Google connection. Please try again.");
    return { ok: true, data: { url: googleAuthUrl(stateParam(data.client_id, state), data.scopes.map((key) => GOOGLE_SCOPES[key])) } };
  });
  if (!started.ok) return started;
  // outside the try (Next's redirect throws): the browser leaves for Google's page
  redirect(started.data.url);
}

// ---------------------------------------------------------------- agency alerts (Task 21)

const ALERTS_OWNER_ONLY = "Only the agency owner can choose where agency alerts come from.";
const alertSchema = z.object({ client_id: clientId });

/**
 * The agency's daily "Workflow failing" emails go out through this client's own email sender (agency_set_alert_client: the agency's
 * owner only, after MFA, audited). The member's own session: the database checks it all.
 */
export async function chooseAlertClient(input: { client_id: number }): Promise<ActionResult<{ client_id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(alertSchema, input);
    const { error } = await supabase.rpc("agency_set_alert_client", { p_client_id: data.client_id });
    if (error?.code === "CR007") throw fail(ALERTS_OWNER_ONLY);
    if (error) throw dbFailure(error, "choose the client for agency alerts");
    return { ok: true, data: { client_id: data.client_id } };
  });
}

// ---------------------------------------------------------------- sending rules and the pause

// A time as a type="time" box sends it ("13:00"), or as the database reads it back ("13:00:00").
const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d(:00)?$/, "Use a time like 09:00")
  .transform((text) => text.slice(0, 5));

const rulesSchema = z
  .object({
    client_id: clientId,
    quiet_start: time,
    quiet_end: time,
    sunday_start: time,
    marketing_sms_per_day: z.int("Enter a whole number").min(0, "Use 0 or more").max(3, HIGHER),
    sms_per_day: z.int("Enter a whole number").min(0, "Use 0 or more").max(5, HIGHER),
    hold_all: z.boolean(),
    held_workflow_ids: z.array(recordId("Choose a workflow")).max(500).transform((ids) => [...new Set(ids)]),
  })
  .superRefine((r, ctx) => {
    // Owners may narrow the window, never widen it (Decision 3): the law's 9 AM to 8 PM, from noon on Sundays, is the widest.
    const issue = (field: string, message: string) => ctx.addIssue({ code: "custom", path: [field], message });
    if (r.quiet_start < "09:00") issue("quiet_start", WIDER);
    if (r.quiet_end > "20:00") issue("quiet_end", WIDER);
    if (r.sunday_start < "12:00") issue("sunday_start", WIDER);
    if (r.quiet_end <= "20:00" && r.quiet_start >= "09:00" && r.quiet_end <= r.quiet_start) issue("quiet_end", "End the window after it starts");
    if (r.sunday_start >= "12:00" && r.quiet_end <= "20:00" && r.sunday_start >= r.quiet_end) issue("sunday_start", "Start Sundays before the window ends");
  });

// The client's sending settings row: changed in place, or made with these values the first time (members have no update right on
// client_id, so this is not an upsert). A second admin making it at the same moment meets 23505, and the update then finds the row.
async function writeSettings(supabase: Supabase, client: number, values: Omit<TablesInsert<"messaging_settings">, "client_id">) {
  for (let round = 0; round < 2; round++) {
    const updated = await supabase.from("messaging_settings").update(values).eq("client_id", client).select("client_id");
    if (updated.error) throw dbFailure(updated.error, "save the sending rules");
    if (updated.data?.length) return;
    const inserted = await supabase.from("messaging_settings").insert({ client_id: client, ...values }).select("client_id");
    if (!inserted.error) return;
    if (inserted.error.code !== "23505") throw dbFailure(inserted.error, "save the sending rules");
  }
  throw fail("Could not save the sending rules. Please try again.");
}

// The workflow ids the client's stored counsel holds name ([] before its first save). A hold that cannot be read stops the save: writing
// without it could drop a hold.
async function storedHolds(supabase: Supabase, client: number): Promise<number[]> {
  const { data, error } = await supabase.from("messaging_settings").select("holds").eq("client_id", client).maybeSingle();
  if (error) throw dbFailure(error, "save the sending rules");
  const workflows = (data?.holds as { workflows?: unknown } | undefined)?.workflows;
  return Array.isArray(workflows) ? workflows.filter((id): id is number => typeof id === "number") : [];
}

/**
 * The client's quiet window and daily text limits, which can only be made stricter than the law's, and its counsel holds: every message
 * of the client (texts and email, EN29) or of the workflows listed. Audited by the table's settings trigger. A stored hold on a workflow
 * that is in Deleted is kept whatever the form sends (final review C-I1): the form offers only live workflows, and a held workflow that
 * is restored and switched on must still be held. Restore it to clear its hold. A hold on a workflow purged for good drops away.
 */
export async function saveSendingRules(input: {
  client_id: number;
  quiet_start: string;
  quiet_end: string;
  sunday_start: string;
  marketing_sms_per_day: number;
  sms_per_day: number;
  hold_all: boolean;
  held_workflow_ids: number[];
}): Promise<ActionResult<{ client_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(rulesSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const stored = await storedHolds(supabase, data.client_id);
    const ids = [...new Set([...data.held_workflow_ids, ...stored])];
    let kept: number[] = [];
    if (ids.length > 0) {
      const { data: found, error } = await supabase.from("workflows").select("id, deleted_at").eq("client_id", data.client_id).in("id", ids);
      if (error) throw dbFailure(error, "check the workflows");
      const rows = new Map((found ?? []).map((w) => [w.id, w]));
      if (data.held_workflow_ids.some((id) => !rows.has(id))) throw invalid({ held_workflow_ids: "Choose workflows of this client" });
      kept = stored.filter((id) => !data.held_workflow_ids.includes(id) && rows.get(id)?.deleted_at != null);
    }
    await writeSettings(supabase, data.client_id, {
      quiet_start: data.quiet_start,
      quiet_end: data.quiet_end,
      sunday_start: data.sunday_start,
      marketing_sms_per_day: data.marketing_sms_per_day,
      sms_per_day: data.sms_per_day,
      holds: { all: data.hold_all, workflows: [...data.held_workflow_ids, ...kept] },
    });
    return { ok: true, data: { client_id: data.client_id } };
  });
}

const pauseSchema = z
  .object({ client_id: clientId, paused: z.boolean(), reason: z.string().optional() })
  .superRefine((input, ctx) => {
    if (!input.paused) return;
    const reason = (input.reason ?? "").trim();
    if (reason === "") ctx.addIssue({ code: "custom", path: ["reason"], message: "Enter why the workflows are paused" });
    else if (reason.length > 200) ctx.addIssue({ code: "custom", path: ["reason"], message: "Use 200 characters or fewer" });
  });

/**
 * Pauses every workflow of the client, with a reason everyone sees, or resumes them (GHL row O16). While paused, events still start runs
 * and schedules still fire, but nothing runs; on resume each run goes on from the step it reached, its gates checked again (Task 6).
 */
export async function setClientPause(input: { client_id: number; paused: boolean; reason?: string }): Promise<ActionResult<{ client_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(pauseSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    await writeSettings(supabase, data.client_id, { paused_reason: data.paused ? data.reason!.trim() : null });
    return { ok: true, data: { client_id: data.client_id } };
  });
}

const linksSchema = z.object({ client_id: clientId, booking_url: messageLink, review_url: messageLink });

/** The links {{business.booking_link}} and {{business.review_link}} put into messages, exactly as saved. Blank clears one. */
export async function saveMessageLinks(input: { client_id: number; booking_url: string; review_url: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(linksSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { data: rows, error } = await supabase
      .from("clients")
      .update({ booking_url: data.booking_url, review_url: data.review_url })
      .eq("id", data.client_id)
      .select("id");
    return writtenId(rows, error, "save the links", "Client not found.");
  });
}

// ---------------------------------------------------------------- closed days

const day = z.string().trim().refine((text) => isDay(text) && text < "2200-01-01", "Use a date");
const closedDaySchema = z
  .object({
    client_id: clientId,
    label: requiredText("Enter a label", 80),
    starts_on: day,
    // blank: the closed time is one day
    ends_on: z.string().trim().refine((text) => text === "" || (isDay(text) && text < "2200-01-01"), "Use a date"),
    repeats_yearly: z.boolean(),
  })
  .transform((input) => ({ ...input, ends_on: input.ends_on || input.starts_on }))
  .superRefine((input, ctx) => {
    if (input.ends_on < input.starts_on) ctx.addIssue({ code: "custom", path: ["ends_on"], message: "End on or after the first day" });
    // the database's own rule (client_closed_days): a yearly range spans fewer than 366 days
    else if (input.repeats_yearly && (Date.parse(input.ends_on) - Date.parse(input.starts_on)) / 86_400_000 >= 366) {
      ctx.addIssue({ code: "custom", path: ["ends_on"], message: "A yearly closed time must be shorter than a year" });
    }
  });

/** A closed day or range (a holiday, a week off), once or every year. Workflows set to pause on closed days wait; messages wait. */
export async function saveClosedDay(input: { client_id: number; label: string; starts_on: string; ends_on: string; repeats_yearly: boolean }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(closedDaySchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { data: rows, error } = await supabase
      .from("client_closed_days")
      .insert({ client_id: data.client_id, label: data.label, starts_on: data.starts_on, ends_on: data.ends_on, repeats_yearly: data.repeats_yearly })
      .select("id");
    return writtenId(rows, error, "save the closed day", "Client not found.");
  });
}

export async function deleteClosedDay(input: { id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(idOnly, input);
    const { data: found, error: readError } = await supabase.from("client_closed_days").select("client_id").eq("id", data.id).maybeSingle();
    if (readError) throw dbFailure(readError, "load the closed day");
    if (!found) throw fail("Closed day not found.");
    await requireClientAdmin(supabase, userId, found.client_id);
    const { data: rows, error } = await supabase.from("client_closed_days").delete().eq("id", data.id).select("id");
    return writtenId(rows, error, "delete the closed day", "Closed day not found.");
  });
}

// ---------------------------------------------------------------- a contact's time zone

const ZONE_MESSAGE = "Choose a time zone from the list";
const zoneSchema = z.object({
  contact_id: recordId(),
  timezone: z
    .string()
    .refine((zone) => zone === "" || CONTACT_ZONES.includes(zone), ZONE_MESSAGE)
    .transform((zone) => zone || null),
});

/**
 * The contact's own time zone, which decides when texts may go (spec §5 gate 6). Not set: texts go only while it is open both in New York
 * and in Los Angeles (12:00–8:00 PM Eastern), and a number outside the mainland waits for a zone. Any member who reaches the contact.
 */
export async function saveContactTimezone(input: { contact_id: number; timezone: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(zoneSchema, input);
    const { data: rows, error } = await supabase.from("contacts").update({ timezone: data.timezone }).eq("id", data.contact_id).select("id");
    // 23514: a zone this database does not know (its time zone list is older than the browser's)
    if (error?.code === "23514") throw fail(`${ZONE_MESSAGE}.`);
    return writtenId(rows, error, "save the time zone", "Contact not found.");
  });
}
