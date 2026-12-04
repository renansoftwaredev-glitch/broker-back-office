"use server";

import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { z } from "zod";
import { appUrl } from "@/lib/app-url";
import { CONNECTOR_CARDS } from "@/lib/automation/catalog";
import { isStatusOnly, twilioOff } from "@/lib/automation/content";
import { ProviderError } from "@/lib/automation/errors";
import { isYelpUrl } from "@/lib/automation/placeholders";
import { mappingSchema, PRESETS } from "@/lib/automation/webhooks";
import { forwardRefusal } from "@/lib/calls/words";
import { countGhlRequests, type GhlTexting, ghlTexting, toProviderError } from "@/lib/connectors/ghl-sms/sms";
import { CONNECT_GHL_FIRST } from "@/lib/connectors/ghl-sms/spec";
import { type GbpLocation, listGbpLocations } from "@/lib/connectors/google/gbp";
import { googleAuthUrl, googleConfigured, googleRedirectUri, revokeGoogle, stateParam } from "@/lib/connectors/google/oauth";
import { GOOGLE_SCOPE_KEYS, GOOGLE_SCOPES, type GoogleScopeKey } from "@/lib/connectors/google/spec";
import { pollA2p, pollSharedA2p, readSite, readStep, REGISTRATION_COLUMNS, type Registration, registrationStatus, serviceCampaign, statusLabel, type StepDone, stepRefusal, stepsOf } from "@/lib/connectors/twilio/a2p";
import {
  A2P_FIELD_KEYS,
  A2P_STATUS_WORDS,
  A2P_STATUSES,
  A2P_STEP_MODES,
  A2P_STEPS,
  type A2pDraft,
  type A2pField,
  type A2pProblem,
  type A2pStatus,
  type A2pStep,
  a2pDraftSchema,
  a2pFormSchema,
  type BrandType,
  codeInfo,
  feeLine,
  feeNotes,
  prefillA2p,
  reopenFields,
  reviewA2p,
  STEP_SID,
  STEP_WORDS,
  type StepGuide,
  stepGuide,
  TIMELINE,
} from "@/lib/connectors/twilio/a2p-checks";
import { readAccount, twilioAccountPoll } from "@/lib/connectors/twilio/account";
import { inactiveCode, type TwilioAuth, twilioCredentials } from "@/lib/connectors/twilio/client";
import { inboundUrl } from "@/lib/connectors/twilio/inbound";
import {
  attachNumber,
  buyNumber,
  detachNumber,
  onService,
  ensureService,
  hostOf,
  listNumbers,
  listServices,
  localPrice,
  type NumberSettings,
  numberSettings,
  ownedNumber,
  pointNumber,
  readNumber,
  readService,
  searchLocal,
  serviceMembers,
  serviceNumbers,
  settingsForm,
  twilioServiceName,
} from "@/lib/connectors/twilio/numbers";
import { getBrand } from "@/lib/brand";
import { ACCOUNT_SID, AUTH_TOKEN, FORWARD_MAX, INACTIVE_WORDS, oneAddressWords, twilioCard, type TwilioNumber, VOICE_ELSEWHERE_WORDS } from "@/lib/connectors/twilio/spec";
import { setNumberVoice, type VoiceBefore, voiceStepUrl } from "@/lib/connectors/twilio/voice";
import { removeVoiceApp } from "@/lib/connectors/twilio/voice-app";
import { dmarcProblem, dmarcRecords, organizationalDomain } from "@/lib/connectors/dmarc";
import { resendKey } from "@/lib/connectors/resend/client";
import { domainIdOf, ensureWebhook, findOrAddDomain, readDomain, replyDomainView, resendRepliesPoll, verifyDomain } from "@/lib/connectors/resend/domains";
import { type DomainView, EMAIL_PROVIDER_WORDS, emailSenderChoices, keyWords, RECHECKING, REPLIES_ELSEWHERE, replyDomainOf, type ReplyView, RESEND_REPLIES_ELSEWHERE, RESEND_REPLY_DOMAIN_REFUSED } from "@/lib/connectors/resend/spec";
import { deauthorizeStripe, stripeAuthorizeUrl, stripeConnectConfigured, stripeRedirectUri } from "@/lib/connectors/stripe/connect";
import { INVITE_STARTERS, type InviteProvider, invitePath } from "@/lib/connectors/invites";
import { newLinkToken } from "@/lib/proposals/token";
import { API_LOGIN_ID, SIGNATURE_KEY, TRANSACTION_KEY } from "@/lib/connectors/authorizenet/spec";
import { anetConnection, anetCredentials, anetHookUrl, anetHookUrlOf, checkKeys, ensureAnetWebhook, removeAnetWebhook, storedKeys } from "@/lib/payments/providers/authorizenet";
import { addCalendlyWebhook, calendlyHookUrl, calendlyMe, calendlySecret, calendlySecretName, calendlyWebhookPoll, removeCalendlyWebhook } from "@/lib/connectors/calendly/client";
import { CALENDLY_TOKEN, CALENDLY_TOKEN_MAX } from "@/lib/connectors/calendly/spec";
import { WEBHOOK_FIELDS } from "@/lib/connectors/webhooks/spec";
import type { Json, TablesInsert, TablesUpdate } from "@/lib/database.types";
import { GhlAuthError } from "@/lib/ghl/types";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { type ScopedDb, scopedDb } from "@/lib/sync/scoped-db";
import { CONTACT_ZONES } from "@/lib/time";
import { attempt, begin, CODE_MESSAGES, changes, dbFailure, fail, idOnly, invalid, isDay, recordId, refuseDemo, requireClientAdmin, requiredText, type Supabase, writtenId } from "./common";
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
  const { data, error } = await supabase.from("webhook_endpoints").select("client_id, direction, preset").eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "load the webhook");
  // a Resend endpoint (Task 58) is the Resend card's own: a new secret or a change here would cut Resend's events off
  if (!data || data.preset === "resend") throw fail(ENDPOINT_NOT_FOUND);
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
      ...(inbound ? { p_preset: data.preset ?? "generic", ...senderCheck(data.preset ?? "generic") } : { p_url: data.url!.trim() }),
      p_lead_source: inbound ? (data.lead_source ?? true) : true,
      p_field_list: inbound ? [] : (data.field_list ?? []),
    });
    if (error) throw dbFailure(error, "add the webhook");
    const row = made?.[0];
    if (!row) throw fail("Could not add the webhook. Please try again.");
    return { ok: true, data: { id: row.id, address: row.public_id ? addressOf(row.public_id) : null, secret: row.secret } };
  });
}

// How a preset's sender proves it is them, set when the endpoint is made (Tasks 45, 47): Standard Webhooks, a header key or a payload key.
function senderCheck(key: string) {
  const preset = PRESETS[key]!;
  return {
    p_auth_mode: preset.auth_mode,
    ...(preset.header_name ? { p_header_name: preset.header_name } : {}),
    ...(preset.payload_key_path ? { p_payload_key_path: preset.payload_key_path } : {}),
  };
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

// ---------------------------------------------------------------- Connect Stripe (engine Task 26)

const STRIPE_NOT_SET_UP = "Stripe is not set up yet, so it cannot be connected. Ask whoever runs the app.";
const STRIPE_NO_APP_URL = "This app's web address is not set up yet, so Stripe cannot be connected. Ask whoever runs the app.";
const stripeConnectSchema = z.object({ client_id: clientId });

/**
 * The first of the two clicks: the client's own Stripe account through Stripe's OAuth page (EN28 11, EN168), where the second click
 * is Stripe's Connect. A funding or credit-repair client is refused with PY001's words before anything is made (EN3, A7; the callback
 * and the connections trigger refuse it too). Payments and invoices come with every package, so no package is checked (FR66). A single-use
 * state bound to this owner or admin and the client (oauth_state_create: staff, a demo client and a session without MFA are refused), then
 * Stripe's page. Answers only when it refuses, in words.
 */
export async function startStripeConnect(input: { client_id: number }): Promise<ActionResult<never>> {
  const started = await attempt<{ url: string }>(async () => {
    const { data, supabase, userId } = await begin(stripeConnectSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { data: client, error: clientError } = await supabase.from("clients").select("pack_key").eq("id", data.client_id).maybeSingle();
    if (clientError) throw dbFailure(clientError, "read the client");
    if (isStatusOnly(client?.pack_key ?? null)) throw fail(CODE_MESSAGES.PY001!);
    if (!stripeConnectConfigured()) throw fail(STRIPE_NOT_SET_UP);
    try {
      stripeRedirectUri();
    } catch {
      throw fail(STRIPE_NO_APP_URL);
    }
    const { data: state, error } = await supabase.rpc("oauth_state_create", { p_client_id: data.client_id, p_provider: "stripe", p_scopes: ["read_write"] });
    if (error) throw dbFailure(error, "start the Stripe connection");
    if (!state) throw fail("Could not start the Stripe connection. Please try again.");
    return { ok: true, data: { url: stripeAuthorizeUrl(stateParam(data.client_id, state)) } };
  });
  if (!started.ok) return started;
  // outside the try (Next's redirect throws): the browser leaves for Stripe's page
  redirect(started.data.url);
}

// ---------------------------------------------------------------- Connect invite links (engine Task 69)

const inviteSchema = z.object({ client_id: clientId, provider: z.enum(Object.keys(INVITE_STARTERS) as [InviteProvider, ...InviteProvider[]], "Choose a connection that takes an invite") });
const NO_LINK = "The invite link could not be made, so none was sent. Please try again.";

/**
 * "Send an invite link" on the Google and Stripe cards, for owners and admins: a link the client opens to connect its own account (no
 * sign-in, no password shared), for 7 days, once. connect_invite_create (the member's own session: owners and admins, after MFA, never a
 * demo client) makes the invite and cancels the open one; then the server issues its token through scopedDb (connect_invite_issue_token,
 * EN153), so no member chooses one. The raw token leaves only here, once, in the link shown to the member; it is never stored or logged.
 * When the token cannot be issued, the invite is cancelled. The same refusals as the owner's own Connect come first, in words.
 */
export async function createConnectInvite(input: { client_id: number; provider: InviteProvider }): Promise<ActionResult<{ link: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(inviteSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    if (data.provider === "stripe") {
      const { data: client, error: clientError } = await supabase.from("clients").select("pack_key").eq("id", data.client_id).maybeSingle();
      if (clientError) throw dbFailure(clientError, "read the client");
      if (isStatusOnly(client?.pack_key ?? null)) throw fail(CODE_MESSAGES.PY001!);
      if (!stripeConnectConfigured()) throw fail(STRIPE_NOT_SET_UP);
    } else if (!googleConfigured()) throw fail(GOOGLE_NOT_SET_UP);
    let link: (token: string) => string;
    try {
      appUrl("/");
      link = (token) => appUrl(invitePath(token));
    } catch {
      throw fail("This app's web address is not set up yet, so an invite link cannot be made. Ask whoever runs the app.");
    }
    const starter = INVITE_STARTERS[data.provider];
    const { data: id, error } = await supabase.rpc("connect_invite_create", { p_client_id: data.client_id, p_provider: data.provider, p_scopes: starter.scopes });
    if (error) throw dbFailure(error, "make the invite link");
    if (!id) throw fail(NO_LINK);
    const { token, hash } = newLinkToken();
    const issued = await clientDb(data.client_id).rpc("connect_invite_issue_token", { p_invite_id: id, p_token_sha256: hash });
    if (issued.error) {
      console.error("connect invite: token not issued", { code: `DB_${issued.error.code ?? "unknown"}`, clientId: data.client_id });
      // through the service role (review M6): a member session that just lost its MFA cannot leave a link nobody saw on the card
      const { error: offError } = await clientDb(data.client_id).update("connect_invites", { revoked_at: new Date().toISOString() }).eq("id", id).is("revoked_at", null);
      if (offError) throw dbFailure(offError, "cancel the unfinished invite");
      throw fail(NO_LINK);
    }
    return { ok: true, data: { link: link(token) } };
  });
}

/** "Cancel the invite": the link stops working at once (connect_invite_revoke: owners and admins, after MFA; audited). */
export async function revokeConnectInvite(input: { id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idOnly, input);
    const { error } = await supabase.rpc("connect_invite_revoke", { p_id: data.id });
    if (error) throw dbFailure(error, "cancel the invite");
    return { ok: true, data: { id: data.id } };
  });
}

// ---------------------------------------------------------------- Business Profile: the location choice (engine Task 31)

// Owners and admins only (requireClientAdmin first); then the client's Google token through the service role, scoped to the client (EF13),
// to list what the connected Google account manages. Saving lists again and keeps only locations Google listed, so a location the account
// does not manage can never be chosen; review_locations_set audits the choice with the member.
const gbpLocationsSchema = z.object({
  client_id: clientId,
  refs: z.array(z.string().max(100), "Choose the locations").max(50, "Choose 50 locations or fewer").transform((refs) => [...new Set(refs)]),
});

async function gbpListed(client: number): Promise<GbpLocation[]> {
  try {
    return await listGbpLocations(clientDb(client));
  } catch (error) {
    const code = error instanceof ProviderError ? error.code : "UNEXPECTED";
    console.error("gbp: list the locations", { code, clientId: client });
    if (code === "GBP_WAITING_APPROVAL") throw fail("Waiting for Google's API approval: the locations can be listed once Google approves this app's Business Profile access.");
    if (/^GOOGLE_|^GBP_SCOPE_MISSING$|^GBP_HTTP_401$/.test(code)) throw fail("Connect Business Profile first.");
    if (code === "GBP_FORBIDDEN") throw fail("Google refused to list the locations for this Google account.");
    throw fail("Google did not answer. Try again in a minute.");
  }
}

/** The Business Profile locations the client's connected Google account manages, for the owner or admin to choose from. */
export async function findGbpLocations(input: { client_id: number }): Promise<ActionResult<{ locations: GbpLocation[] }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ client_id: clientId }), input);
    await requireClientAdmin(supabase, userId, data.client_id);
    return { ok: true, data: { locations: await gbpListed(data.client_id) } };
  });
}

/** Saves the chosen locations (each is checked every 30 minutes for new reviews); one not chosen any more goes with its reviews. */
export async function saveGbpLocations(input: { client_id: number; refs: string[] }): Promise<ActionResult<{ saved: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(gbpLocationsSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const listed = await gbpListed(data.client_id);
    const chosen = listed.filter((location) => data.refs.includes(location.ref));
    if (chosen.length !== data.refs.length) throw fail("Google no longer lists one of these locations. Find the locations again.");
    const { error } = await clientDb(data.client_id).rpc("review_locations_set", {
      p_locations: chosen.map((location) => ({ ref: location.ref, title: location.title, new_review_uri: location.newReviewUri })),
      p_actor: userId,
    });
    if (error) throw dbFailure(error, "save the locations");
    return { ok: true, data: { saved: chosen.length } };
  });
}

// ---------------------------------------------------------------- Twilio: the client's own account and numbers (engine Task 27)

// Owners and admins only (requireClientAdmin first, the member's own session, aal2 through row-level security); then the client's
// connection, its Vault secret and its sending settings through the service role, scoped to that client (EF13: the account and service
// columns have no member grant). The Auth Token is sent to Twilio as the password of Basic auth and kept in Vault only: never returned,
// logged or put in an error. Logs hold codes and ids.

const TWILIO_BAD_VALUES = "Twilio did not accept these two values. Copy them again from your Twilio Console home page.";
const TWILIO_TRIAL = "Upgrade your Twilio account first: trial accounts cannot register for business texting.";
const TWILIO_NO_ANSWER = "Twilio did not answer. Try again in a minute.";
const TWILIO_NOT_CONNECTED = "Connect Twilio for this client first.";
const TWILIO_NO_APP_URL = "This app's web address is not set up yet, so Twilio cannot be connected. Ask whoever runs the app.";
const TWILIO_PRICE_UNREAD = "We could not read Twilio's price. Check it in your Twilio Console.";

const twilioClient = z.object({ client_id: clientId });
const twilioConnectSchema = z.object({
  client_id: clientId,
  account_sid: z.string("Paste the Account SID").trim().regex(ACCOUNT_SID, "Paste the Account SID from your Twilio Console home page: AC followed by 32 letters and digits"),
  auth_token: z.string("Paste the Auth Token").trim().regex(AUTH_TOKEN, "Paste the Auth Token from your Twilio Console home page: 32 letters and digits"),
});

// The owner's or admin's check, then the client's own database handle through the service role.
// Credit-repair clients text through GoHighLevel only (gate 2a): their card is hidden, and every Twilio action refuses them too (review M2),
// so a direct call can never connect Twilio or take gate 5's provider. Ruling EN962: funding accounts connect Twilio as every other pack.
const TWILIO_NOT_FOR_PACK = "This client texts through GoHighLevel, so Twilio is not used here.";

// The client's own database handle through the service role (EF13): only ever after requireClientAdmin, only through scopedDb.
const clientDb = (client: number) => scopedDb(createAdminSupabase(), client);

async function twilioAdmin<S extends z.ZodType<{ client_id: number }>>(schema: S, input: unknown) {
  const { data, supabase, userId } = await begin(schema, input);
  const client = data.client_id;
  await requireClientAdmin(supabase, userId, client);
  const { data: row, error } = await supabase.from("clients").select("pack_key").eq("id", client).maybeSingle();
  if (error) throw dbFailure(error, "check the client");
  if (row?.pack_key && twilioCard.hiddenForPacks?.includes(row.pack_key)) throw fail(TWILIO_NOT_FOR_PACK);
  return { data, supabase, userId, db: clientDb(client), client };
}

// A Twilio call's failure in words; the code is logged with the client's id only.
function twilioFailed(error: unknown, client: number, what: string): never {
  const code = error instanceof ProviderError ? error.code : "UNEXPECTED";
  console.error(`twilio: ${what}`, { code, clientId: client });
  if (error instanceof ProviderError && inactiveCode(error.code) === "TWILIO_ACCOUNT_INACTIVE") throw fail(INACTIVE_WORDS);
  throw fail(TWILIO_NO_ANSWER);
}

// The client's stored account and token; a client with none is told to connect first.
async function storedTwilio(db: ScopedDb, client: number, connected = true): Promise<{ auth: TwilioAuth; serviceSid: string | null; shared: boolean }> {
  try {
    return await twilioCredentials(db, { connected });
  } catch (error) {
    if (error instanceof ProviderError && error.code === "TWILIO_NOT_CONNECTED") throw fail(TWILIO_NOT_CONNECTED);
    return twilioFailed(error, client, "read the connection");
  }
}

const nextCheck = () => new Date(Date.now() + twilioAccountPoll.everyMs).toISOString();

async function wakeHeld(db: ScopedDb, client: number) {
  const woken = await db.rpc("engine_connection_restored", { p_provider: "twilio" });
  if (woken.error) console.error("twilio: held runs not woken", { code: `DB_${woken.error.code}`, clientId: client }); // they go on when their hold ends
}

/**
 * Connects the client's own upgraded Twilio account with its Account SID and Auth Token (EN28 1, 7): Twilio must accept the two values,
 * the account must be upgraded and active. Then the token goes to Vault, the client gets its own Messaging Service in that account (the
 * stored one when it still exists, else "Trifecta <client id>"; EN28 6), the account and service are saved, the connection is marked
 * connected (audited by the connections trigger, with this member) and steps held for Twilio go on. Nothing is stored for a refusal.
 */
export async function connectTwilio(input: { client_id: number; account_sid: string; auth_token: string }): Promise<ActionResult<{ client_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId, db, client } = await twilioAdmin(twilioConnectSchema, input);
    const { data: row, error } = await supabase.from("clients").select("agencies!clients_agency_id_fkey(is_demo)").eq("id", client).maybeSingle();
    if (error) throw dbFailure(error, "check the client");
    if (row?.agencies?.is_demo) throw fail(CODE_MESSAGES.EN004!);
    let inbound: string;
    try {
      inbound = inboundUrl(); // the address the inbound route signs over (Task 28)
    } catch {
      throw fail(TWILIO_NO_APP_URL);
    }
    const auth = { accountSid: data.account_sid, authToken: data.auth_token };
    let account: { status: string; type: string };
    try {
      account = await readAccount(auth);
    } catch (failure) {
      if (failure instanceof ProviderError && failure.status === 401) throw fail(TWILIO_BAD_VALUES);
      return twilioFailed(failure, client, "read the account");
    }
    if (account.type !== "Full") throw fail(TWILIO_TRIAL);
    if (account.status !== "active") throw fail(`This Twilio account is ${["suspended", "closed"].includes(account.status) ? account.status : "not active"}. Fix it in Twilio first.`);

    // everything Twilio must accept comes first (review M1): a failure at Twilio writes nothing, so a previous connection stays as it was
    const before = await db.select("messaging_settings", "twilio_account_sid, messaging_service_sid, a2p_provider, twilio_service_shared").maybeSingle();
    if (before.error) throw dbFailure(before.error, "connect Twilio");
    const was = before.data as { twilio_account_sid: string | null; messaging_service_sid: string | null; a2p_provider: string | null; twilio_service_shared: boolean } | null;
    const sameAccount = was?.twilio_account_sid === auth.accountSid;
    // F2-O (EN964): connecting the same account again keeps a shared registered service as it is (read, never changed); one gone from the
    // account falls back to the CRM's own
    const keptShared = sameAccount && was?.twilio_service_shared ? was.messaging_service_sid : null;
    let serviceSid: string;
    let shared = false;
    let onService: { sid: string; phone_number: string }[] = [];
    try {
      shared = !!keptShared && (await readService(auth, keptShared)) !== null;
      if (shared) serviceSid = keptShared!;
      else {
        serviceSid = await ensureService(auth, client, sameAccount && !keptShared ? (was?.messaging_service_sid ?? null) : null, inbound);
        onService = await serviceNumbers(auth, serviceSid);
      }
    } catch (failure) {
      return twilioFailed(failure, client, "make the Messaging Service");
    }

    // then the row with the secret's name (a new one stays 'pending' until the end, and its delete removes the secret), and the token
    const secretName = `conn_twilio_${client}`;
    const named = await db.upsert("connections", { provider: "twilio", vault_secret_name: secretName }, { onConflict: "client_id,provider" });
    if (named.error) throw dbFailure(named.error, "connect Twilio");
    const stored = await db.rpc("connection_secret_store", { p_name: secretName, p_secret: auth.authToken });
    if (stored.error) throw dbFailure(stored.error, "connect Twilio");
    // another account than before: the old account's numbers and its A2P registration are not this one's
    if (was?.twilio_account_sid && !sameAccount) {
      const cleared = await db.delete("phone_numbers").eq("provider", "twilio");
      if (cleared.error) throw dbFailure(cleared.error, "connect Twilio");
      // through a2p_status_set, so the client and the agency's onboarding deal are told (review M4)
      if (was.a2p_provider === "twilio") await setA2pStatus(db, "not_started");
    }
    const saved = await db.upsert(
      "messaging_settings",
      { twilio_account_sid: auth.accountSid, messaging_service_sid: serviceSid, twilio_service_shared: shared },
      { onConflict: "client_id" },
    );
    if (saved.error) throw dbFailure(saved.error, "connect Twilio");
    // the numbers already on the client's own service are its own again (a reconnect after Disconnect, review I1); one another Trifecta
    // client holds stays that client's (23505). On a shared service (F2-O) only numbers moved here are, and those rows are kept
    const known = await db.select("phone_numbers", "provider_ref").eq("provider", "twilio");
    if (known.error) throw dbFailure(known.error, "connect Twilio");
    const mine = new Set(((known.data ?? []) as { provider_ref: string }[]).map((n) => n.provider_ref));
    for (const n of onService.filter((x) => !mine.has(x.sid))) {
      const added = await db.insert("phone_numbers", { provider: "twilio", e164: n.phone_number, provider_ref: n.sid });
      if (added.error && added.error.code !== "23505") throw dbFailure(added.error, "connect Twilio");
    }
    const connected = await db
      .update("connections", { status: "connected", account_ref: auth.accountSid, last_error_code: null, connected_by: userId, next_poll_at: nextCheck() })
      .eq("provider", "twilio");
    if (connected.error) throw dbFailure(connected.error, "connect Twilio");
    await wakeHeld(db, client);
    await a2pAfterConnect(db, client, auth, serviceSid, shared);
    return { ok: true, data: { client_id: client } };
  });
}

/** "Check again": reads the account with the stored token. Active: connected again, and held steps go on; else marked, in words. */
export async function checkTwilio(input: { client_id: number }): Promise<ActionResult<{ client_id: number }>> {
  return attempt(async () => {
    const { db, client } = await twilioAdmin(twilioClient, input);
    const { auth } = await storedTwilio(db, client, false);
    let active: boolean;
    try {
      active = (await readAccount(auth)).status === "active";
    } catch (failure) {
      if (!(failure instanceof ProviderError && failure.status === 401)) return twilioFailed(failure, client, "read the account");
      active = false;
    }
    if (!active) {
      const marked = await db.update("connections", { status: "invalid", last_error_code: "TWILIO_ACCOUNT_INACTIVE" }).eq("provider", "twilio");
      if (marked.error) throw dbFailure(marked.error, "check Twilio");
      throw fail(INACTIVE_WORDS);
    }
    const restored = await db.update("connections", { status: "connected", last_error_code: null, next_poll_at: nextCheck() }).eq("provider", "twilio");
    if (restored.error) throw dbFailure(restored.error, "check Twilio");
    await wakeHeld(db, client);
    return { ok: true, data: { client_id: client } };
  });
}

// Task F2-O (Rulings EN963, EN964): Settings, Phone numbers lists the account's numbers and its Messaging Services; a client may text through
// an existing registered service of its account that another app (GoHighLevel) uses too. The CRM only reads that service (never its inbound
// settings, never UseInboundWebhookOnNumber), reads its A2P campaign, and moves a number to the CRM one at a time: the number's own SMS and
// voice settings are stored first (twilio_number_move_save), then pointed here; moving it back puts back exactly what was stored. Numbers not
// moved are never touched. Owners and admins only (twilioAdmin), never on credit repair, never for a demo client.

const SHARED_USE_MOVE = "On a shared Messaging Service, use Move here.";
const SERVICE_GONE = "This Messaging Service is not in this Twilio account any more. Refresh the list.";
const SERVICE_TAKEN = "Another business here texts through this Messaging Service.";
const SERVICE_HAS_NUMBERS =
  "Numbers already text from the CRM's own Messaging Service here. Take them off it in your Twilio Console first, then disconnect Twilio, connect again and choose this service.";
const MOVE_BACK_FIRST = "Move every number back first, then switch to the CRM's own service.";
const NOT_SHARED = "Choose a registered Messaging Service first.";
const NOT_MOVED = "This number was not moved here, so there is nothing to put back.";
const A2P_SHARED = "This Messaging Service's A2P registration is read from Twilio. Change it where it was filed.";
const NOT_TAKEN = "Twilio did not take the new settings for this number, so it was put back as it was. Check it in your Twilio Console.";
const NOT_TAKEN_NOT_PUT_BACK = "Twilio did not take the new settings for this number, and putting it back failed too. Press Move back for it.";
const HELD_ELSEWHERE = "This number is used by another business here.";
const HELD_ELSEWHERE_NOT_PUT_BACK = "This number is used by another business here, and putting it back failed. Press Move back for it.";
const onOtherService = (name: string) => `This number is on the Messaging Service ${name}, so it cannot move here. Choose that service to use it.`;

// `gone` (fix round 1, review I3): stored moves whose number is no longer in this account (released, or another account's), each cleared
// with Move back (nothing to put back at Twilio then)
export type TwilioAccountView = {
  numbers: TwilioNumber[];
  service: { sid: string; name: string; shared: boolean; oneAddress: string | null } | null;
  gone: { provider_ref: string; e164: string; was: string | null }[]; // was: where its texts went before (fix round 2, N2)
};
export type TwilioServiceRow = { sid: string; name: string; a2p: A2pStatus; numbers: number; current: boolean };
// service_sid (fix round 1, I3, m3): the service the CRM added the number to, null when it was on it already
type Move = { provider_ref: string; e164: string; before: Partial<NumberSettings>; added: boolean; service_sid: string | null; repointed: boolean };

async function movesOf(db: ScopedDb): Promise<Move[]> {
  const { data, error } = await db.rpc("twilio_number_moves_of", {});
  if (error) throw dbFailure(error, "read the moved numbers");
  return (Array.isArray(data) ? data : []) as Move[];
}
// A demo agency's client never changes an outside account (EN004, as Connect), and a typed demo client sends nothing (DS-9)
async function refuseDemoAccount(supabase: Supabase, client: number) {
  const { data: row, error } = await supabase.from("clients").select("agencies!clients_agency_id_fkey(is_demo)").eq("id", client).maybeSingle();
  if (error) throw dbFailure(error, "check the client");
  if (row?.agencies?.is_demo) throw fail(CODE_MESSAGES.EN004!);
  await refuseDemo(supabase, client);
}
// A shared registered service's registration was filed with the other app: it is read from Twilio, never filed or set here (EN964)
async function refuseShared(db: ScopedDb) {
  const { data, error } = await db.select("messaging_settings", "twilio_service_shared").maybeSingle();
  if (error) throw dbFailure(error, "read the Messaging Service");
  if ((data as { twilio_service_shared: boolean } | null)?.twilio_service_shared) throw fail(A2P_SHARED);
}
async function recordedRefs(db: ScopedDb): Promise<Set<string>> {
  const { data, error } = await db.select("phone_numbers", "provider_ref").eq("provider", "twilio");
  if (error) throw dbFailure(error, "read the numbers");
  return new Set(((data ?? []) as { provider_ref: string }[]).map((n) => n.provider_ref));
}
function crmInbound(): string {
  try {
    return inboundUrl();
  } catch {
    throw fail(TWILIO_NO_APP_URL);
  }
}
// What a moved number gets (EN964): its own SMS address and its calls point here (an app SID would take over the addresses, so it goes),
// as Connect's service and Take calls here set them; its SMS fallback goes, its fallback's method is left
const crmSettings = (inbound: string) => ({
  SmsUrl: inbound,
  SmsMethod: "POST",
  SmsFallbackUrl: "",
  SmsApplicationSid: "",
  VoiceUrl: voiceStepUrl("in"),
  VoiceMethod: "POST",
  VoiceFallbackUrl: voiceStepUrl("fallback"),
  VoiceFallbackMethod: "POST",
  VoiceApplicationSid: "",
  StatusCallback: voiceStepUrl("status"),
  StatusCallbackMethod: "POST",
});
const voiceOf = (b: Partial<NumberSettings>): VoiceBefore => ({
  voice_url: b.voice_url ?? "",
  voice_method: b.voice_method ?? "POST",
  voice_fallback_url: b.voice_fallback_url ?? "",
  voice_fallback_method: b.voice_fallback_method ?? "POST",
  status_callback: b.status_callback ?? "",
  status_callback_method: b.status_callback_method ?? "POST",
});

/** The account's numbers, each in use here, used elsewhere (and where) or free, with what one press does, and the Messaging Service texts go
 *  through (EN113; F2-O). A shared service that sends every text to one address names that address's host (oneAddress; "" for none). */
export async function listTwilioNumbers(input: { client_id: number }): Promise<ActionResult<TwilioAccountView>> {
  return attempt(async () => {
    const { db, client } = await twilioAdmin(twilioClient, input);
    const { auth, serviceSid, shared } = await storedTwilio(db, client);
    const [recorded, moves] = await Promise.all([recordedRefs(db), movesOf(db)]);
    try {
      const service = serviceSid ? await readService(auth, serviceSid) : null;
      const oneAddress = shared && service?.use_inbound_webhook_on_number === false ? (hostOf(service.inbound_request_url) ?? "") : null;
      const numbers = await listNumbers(auth, serviceSid, { shared, recorded, moved: new Set(moves.map((m) => m.provider_ref)), oneAddress: oneAddress !== null });
      const gone = moves
        .filter((m) => !numbers.some((n) => n.provider_ref === m.provider_ref))
        .map((m) => ({ provider_ref: m.provider_ref, e164: m.e164, was: m.before.sms_application_sid ? "a Twilio app" : hostOf(m.before.sms_url) }));
      return { ok: true, data: { numbers, service: service && { sid: service.sid, name: service.friendly_name || service.sid, shared, oneAddress }, gone } };
    } catch (failure) {
      return twilioFailed(failure, client, "list the numbers");
    }
  });
}

/** The account's Messaging Services, each with its A2P campaign's status as Twilio reads it and how many numbers it holds. */
export async function listTwilioServices(input: { client_id: number }): Promise<ActionResult<{ services: TwilioServiceRow[] }>> {
  return attempt(async () => {
    const { db, client } = await twilioAdmin(twilioClient, input);
    const { auth, serviceSid } = await storedTwilio(db, client);
    try {
      const services: TwilioServiceRow[] = [];
      for (const s of await listServices(auth)) {
        const [a2p, numbers] = await Promise.all([serviceCampaign(auth, s.sid), serviceNumbers(auth, s.sid)]);
        services.push({ sid: s.sid, name: s.friendly_name || s.sid, a2p, numbers: numbers.length, current: s.sid === serviceSid });
      }
      return { ok: true, data: { services } };
    } catch (failure) {
      return twilioFailed(failure, client, "list the Messaging Services");
    }
  });
}

const serviceSchema = z.object({ client_id: clientId, service_sid: z.string().regex(/^MG[0-9a-f]{32}$/, "Choose a service from the list").nullable() });

/**
 * Texts go through an existing Messaging Service of the account (EN964: shared, read only, its A2P status from its campaign), or (null, or
 * the CRM's own "Trifecta <id>" chosen from the list) through the CRM's own as Connect makes it. A client with numbers on its own service
 * keeps it until they are off it; a shared one is left only once every moved number is back.
 */
export async function chooseTwilioService(input: { client_id: number; service_sid: string | null }): Promise<ActionResult<{ shared: boolean; a2p: A2pStatus }>> {
  return attempt<{ shared: boolean; a2p: A2pStatus }>(async () => {
    const { data, supabase, db, client } = await twilioAdmin(serviceSchema, input);
    await refuseDemoAccount(supabase, client);
    const { auth, serviceSid, shared } = await storedTwilio(db, client);
    let chosen: Awaited<ReturnType<typeof readService>> = null;
    try {
      chosen = data.service_sid ? await readService(auth, data.service_sid) : null;
    } catch (failure) {
      return twilioFailed(failure, client, "read the Messaging Service");
    }
    if (data.service_sid && !chosen) throw fail(SERVICE_GONE);
    const own = !chosen || chosen.friendly_name === twilioServiceName((await getBrand()).name, client);

    if (own) {
      if ((await movesOf(db)).length > 0) throw fail(MOVE_BACK_FIRST);
      let sid: string;
      try {
        sid = await ensureService(auth, client, shared ? null : serviceSid, crmInbound()); // never the shared one's SID: it would be changed
      } catch (failure) {
        return twilioFailed(failure, client, "make the Messaging Service");
      }
      const saved = await db.update("messaging_settings", { messaging_service_sid: sid, twilio_service_shared: false }).select("client_id");
      if (saved.error) throw dbFailure(saved.error, "change the Messaging Service");
      if (shared) await setA2pStatus(db, "not_started"); // the shared campaign is not the CRM service's; its own registration is read next
      await a2pAfterConnect(db, client, auth, sid, false);
      const after = await db.select("messaging_settings", "a2p_status").maybeSingle();
      return { ok: true, data: { shared: false, a2p: ((after.data as { a2p_status: A2pStatus } | null)?.a2p_status ?? "not_started") as A2pStatus } };
    }

    if (chosen!.sid !== serviceSid && (await recordedRefs(db)).size > 0) throw fail(shared ? "Move every number back first, then choose another service." : SERVICE_HAS_NUMBERS);
    const saved = await db.update("messaging_settings", { messaging_service_sid: chosen!.sid, twilio_service_shared: true }).select("client_id");
    if (saved.error?.code === "23505") throw fail(SERVICE_TAKEN);
    if (saved.error) throw dbFailure(saved.error, "change the Messaging Service");
    try {
      return { ok: true, data: { shared: true, a2p: await pollSharedA2p(db, auth, chosen!.sid) } };
    } catch (failure) {
      console.error("twilio: the shared service's A2P status was not read", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId: client });
      return { ok: true, data: { shared: true, a2p: "not_started" } }; // the daily check reads it
    }
  });
}

const moveSchema = z.object({ client_id: clientId, provider_ref: z.string().regex(/^PN[0-9a-f]{32}$/, "Choose numbers from the list") });

/**
 * Moves one number to the CRM on a shared service (EN964): its own SMS and voice settings are stored first (a second press keeps the first
 * stored ones), it joins the service when it was on none, then its texts and calls point here; it is recorded as the client's, taking
 * calls, with its earlier call setup kept for Calls off (EN143). A number on another service, or answered by a trunk, is refused.
 * Fix round 1: refused while the service keeps every text at one address (m4); a number Twilio says is on the service already (21710) is
 * stored as not added, so Move back leaves it there (m3); the number is read back after its update and put back if Twilio did not take
 * it (m7b); one another business here holds is put back before the refusal (m5); a re-pointed mark is cleared (m7e).
 */
export async function moveTwilioNumber(input: { client_id: number; provider_ref: string }): Promise<ActionResult<{ e164: string }>> {
  return attempt(async () => {
    const { data, supabase, db, client, userId } = await twilioAdmin(moveSchema, input);
    await refuseDemoAccount(supabase, client);
    const { auth, serviceSid, shared } = await storedTwilio(db, client);
    if (!serviceSid || !shared) throw fail(NOT_SHARED);
    const inbound = crmInbound();
    const ref = data.provider_ref;
    let read: Awaited<ReturnType<typeof readNumber>>;
    let on: { sid: string; name: string } | undefined;
    try {
      [read, on] = await Promise.all([readNumber(auth, ref), serviceMembers(auth).then((members) => members.get(ref))]);
    } catch (failure) {
      if (failure instanceof ProviderError && failure.status === 404) throw fail(NUMBER_GONE);
      return twilioFailed(failure, client, "read the number");
    }
    if (on && on.sid !== serviceSid) throw fail(onOtherService(on.name));
    if (read.trunk_sid) throw fail(VOICE_ELSEWHERE_WORDS);
    let service: Awaited<ReturnType<typeof readService>>;
    try {
      service = await readService(auth, serviceSid);
    } catch (failure) {
      return twilioFailed(failure, client, "read the Messaging Service");
    }
    if (service?.use_inbound_webhook_on_number === false) throw fail(oneAddressWords(service.friendly_name || service.sid, hostOf(service.inbound_request_url)));
    // fix round 2 (re-review N3): stored before any Twilio write, with the service it joins when it is on none (one read of that service's
    // sender, past any page), so a crash between the two, or a second press, never leaves an unrecorded number on the other app's service;
    // a second press keeps the first stored move. Only then does it join the service ("already": the first press added it)
    let joined = false;
    try {
      joined = !on && !(await onService(auth, serviceSid, ref));
    } catch (failure) {
      return twilioFailed(failure, client, "read the number");
    }
    const kept = await db.rpc("twilio_number_move_save", {
      p_provider_ref: ref,
      p_e164: read.phone_number,
      p_before: numberSettings(read) as Json,
      p_service_sid: (joined ? serviceSid : null) as string,
      p_actor: userId,
    });
    if (kept.error) throw dbFailure(kept.error, "move the number");
    const stored = (await movesOf(db)).find((m) => m.provider_ref === ref)!;
    if (joined) {
      let outcome: Awaited<ReturnType<typeof attachNumber>>;
      try {
        outcome = await attachNumber(auth, serviceSid, ref);
      } catch (failure) {
        return twilioFailed(failure, client, "move the number"); // stored: Move back (offered for it) takes it off if it joined
      }
      if (outcome === "elsewhere") {
        if (kept.data === true) await db.rpc("twilio_number_move_drop", { p_provider_ref: ref, p_actor: userId });
        throw fail("This number joined another Messaging Service just now. Refresh the list.");
      }
    }
    let after: Awaited<ReturnType<typeof readNumber>>;
    try {
      await pointNumber(auth, ref, crmSettings(inbound));
      after = await readNumber(auth, ref);
    } catch (failure) {
      if (!(failure instanceof ProviderError)) throw failure;
      return twilioFailed(failure, client, "move the number"); // what was stored stays: Move back (offered for it) puts it back
    }
    const voice = voiceStepUrl("in");
    if (after.sms_url !== inbound || after.sms_application_sid || after.voice_application_sid || after.voice_url !== voice) {
      throw fail((await putBackOrSay(db, auth, stored, userId, client)) ? NOT_TAKEN : NOT_TAKEN_NOT_PUT_BACK);
    }
    const known = await db.select("phone_numbers", "id").eq("provider", "twilio").eq("provider_ref", ref).maybeSingle();
    if (known.error) throw dbFailure(known.error, "save the number");
    if (!known.data) {
      const added = await db.insert("phone_numbers", { provider: "twilio", e164: read.phone_number, provider_ref: ref }).select("id").single();
      if (added.error?.code === "23505") {
        // a second press of this client's recorded it meanwhile (that press sets its calls); else another business here holds it (two
        // clients on one account), so it goes back as it was first, and the words never say a failed put-back worked (fix round 2, N1)
        const ours = await db.select("phone_numbers", "id").eq("provider", "twilio").eq("provider_ref", ref).maybeSingle();
        if (ours.error) throw dbFailure(ours.error, "save the number");
        if (!ours.data) throw fail((await putBackOrSay(db, auth, stored, userId, client)) ? HELD_ELSEWHERE : HELD_ELSEWHERE_NOT_PUT_BACK);
        return { ok: true, data: { e164: read.phone_number } };
      }
      if (added.error) throw dbFailure(added.error, "save the number");
      const calls = await db.rpc("number_calls_set", {
        p_phone_number_id: (added.data as { id: number }).id,
        p_voice_on: true,
        p_forward_to: [],
        p_ring_seconds: 20,
        p_greeting: null as unknown as string,
        p_before: voiceOf(numberSettings(read)) as unknown as Json,
        p_actor: userId,
      });
      if (calls.error) throw dbFailure(calls.error, "save the number's calls");
    }
    const checked = await db.rpc("twilio_number_move_checked", { p_provider_ref: ref, p_here: true });
    if (checked.error) console.error("twilio: the number's re-pointed mark not cleared", { code: checked.error.code, clientId: client }); // the poll does
    return { ok: true, data: { e164: read.phone_number } };
  });
}

// A put-back after a refusal: true when it worked; false (logged by code) when Twilio refused it too, so the words tell the owner to press
// Move back, never that it was put back (fix round 2, re-review N1). A database failure still throws.
async function putBackOrSay(db: ScopedDb, auth: TwilioAuth, move: Move, actor: string, client: number): Promise<boolean> {
  try {
    await putBack(db, auth, move, actor);
    return true;
  } catch (failure) {
    if (!(failure instanceof ProviderError)) throw failure;
    console.error("twilio: a number was not put back", { code: failure.code, clientId: client });
    return false;
  }
}

// Puts a moved number back exactly as stored (and off the very service the CRM added it to, whatever the client texts through now: fix
// round 1, I3), then it is no longer the client's. Best effort at Disconnect too (restoreCalls); a number gone from the account only loses
// its record.
async function putBack(db: ScopedDb, auth: TwilioAuth, move: Move, actor: string | null) {
  try {
    await pointNumber(auth, move.provider_ref, settingsForm(move.before));
    if (move.service_sid) await detachNumber(auth, move.service_sid, move.provider_ref);
  } catch (failure) {
    if (!(failure instanceof ProviderError && failure.status === 404)) throw failure;
  }
  const gone = await db.delete("phone_numbers").eq("provider", "twilio").eq("provider_ref", move.provider_ref);
  if (gone.error) throw dbFailure(gone.error, "move the number back");
  const dropped = await db.rpc("twilio_number_move_drop", { p_provider_ref: move.provider_ref, p_actor: actor as string });
  if (dropped.error) throw dbFailure(dropped.error, "move the number back");
}

/** Moves a number back where it was before the CRM (EN964): exactly its stored settings, and off the service when the CRM added it. */
export async function moveTwilioNumberBack(input: { client_id: number; provider_ref: string }): Promise<ActionResult<{ e164: string }>> {
  return attempt(async () => {
    const { data, supabase, db, client, userId } = await twilioAdmin(moveSchema, input);
    await refuseDemoAccount(supabase, client);
    const { auth } = await storedTwilio(db, client);
    const move = (await movesOf(db)).find((m) => m.provider_ref === data.provider_ref);
    if (!move) throw fail(NOT_MOVED);
    try {
      await putBack(db, auth, move, userId);
    } catch (failure) {
      if (!(failure instanceof ProviderError)) throw failure;
      return twilioFailed(failure, client, "move the number back");
    }
    return { ok: true, data: { e164: move.e164 } };
  });
}

const numberSid = z.string().regex(/^PN[0-9a-f]{32}$/, "Choose numbers from the list");
const attachSchema = z.object({
  client_id: clientId,
  provider_refs: z.array(numberSid).min(1, "Tick at least one number.").max(10, "Tick 10 numbers or fewer at a time").transform((refs) => [...new Set(refs)]),
});

/**
 * Adds only the ticked numbers (1 to 10) to the client's Messaging Service, after the screen said what that does (EN28 5), and records
 * them as the client's. A number another service holds stays where it is ("elsewhere", 21712); one already on ours counts as added.
 */
export async function attachTwilioNumbers(
  input: { client_id: number; provider_refs: string[] },
): Promise<ActionResult<{ attached: string[]; elsewhere: string[]; voice_changed?: string[] }>> {
  return attempt(async () => {
    const { data, db, client } = await twilioAdmin(attachSchema, input);
    const { auth, serviceSid, shared } = await storedTwilio(db, client);
    if (!serviceSid) throw fail(TWILIO_NOT_CONNECTED);
    // F2-O (EN964): a shared service defers to each number's own address, so a number joins it only by a move (its address set here)
    if (shared) throw fail(SHARED_USE_MOVE);
    const attached: string[] = [];
    const elsewhere: string[] = [];
    const voiceChanged: string[] = [];
    for (const ref of data.provider_refs) {
      let e164: string;
      let outcome: Awaited<ReturnType<typeof attachNumber>>;
      try {
        const read = await readNumber(auth, ref);
        e164 = read.phone_number;
        outcome = await attachNumber(auth, serviceSid, ref);
        // EN143 (verify row 54): no page says a Messaging Service leaves a number's calls alone, so the voice address is read back
        if (outcome === "attached" && ((await readNumber(auth, ref)).voice_url ?? "") !== (read.voice_url ?? "")) voiceChanged.push(e164);
      } catch (failure) {
        if (failure instanceof ProviderError && failure.status === 404) throw fail("A ticked number is not in this Twilio account any more. Refresh the list.");
        return twilioFailed(failure, client, "add a number");
      }
      if (outcome === "elsewhere") {
        elsewhere.push(e164);
        continue;
      }
      const mine = await db.select("phone_numbers", "id").eq("provider", "twilio").eq("provider_ref", ref).maybeSingle();
      if (mine.error) throw dbFailure(mine.error, "save the number");
      if (!mine.data) {
        const added = await db.insert("phone_numbers", { provider: "twilio", e164, provider_ref: ref });
        // another client of Trifecta on the same Twilio account holds it
        if (added.error?.code === "23505") {
          elsewhere.push(e164);
          continue;
        }
        if (added.error) throw dbFailure(added.error, "save the number");
      }
      attached.push(e164);
    }
    return { ok: true, data: { attached, elsewhere, ...(voiceChanged.length > 0 && { voice_changed: voiceChanged }) } };
  });
}

// Task R4b-4: an area code, or a city and its state (a US state's two letters)
const findSchema = z
  .object({
    client_id: clientId,
    area_code: z.string().trim().regex(/^([2-9][0-9]{2})?$/, "Enter a 3-digit US area code, like 312").optional(),
    city: z.string().trim().max(60, "Use 60 characters or fewer.").regex(/^[A-Za-z .'-]*$/, "Use letters only, like Allentown").optional(),
    state: z.string().trim().toUpperCase().regex(/^([A-Z]{2})?$/, "Enter the state's two letters, like PA.").optional(),
  })
  .superRefine((v, ctx) => {
    if (v.area_code) return;
    if (!v.city) ctx.addIssue({ code: "custom", path: ["area_code"], message: "Enter an area code, or a city and its state." });
    else if (!v.state) ctx.addIssue({ code: "custom", path: ["state"], message: "Enter the state's two letters, like PA." });
  });
export type FoundNumbers = { numbers: { e164: string; place: string | null }[]; monthly_price: string };

/** Available local numbers by area code, or by city and state, with Twilio's monthly price for a local number (EN28 4, EN114). Buys nothing. */
export async function findTwilioNumbers(input: { client_id: number; area_code?: string; city?: string; state?: string }): Promise<ActionResult<FoundNumbers>> {
  return attempt(async () => {
    const { data, db, client } = await twilioAdmin(findSchema, input);
    const { auth } = await storedTwilio(db, client);
    const where = data.area_code ? { areaCode: data.area_code } : { city: data.city!, state: data.state! };
    const near = data.area_code ? `area code ${data.area_code}` : `${data.city}, ${data.state}`;
    let found: Awaited<ReturnType<typeof searchLocal>>;
    let price: string | null = null;
    try {
      found = await searchLocal(auth, where);
      if (Array.isArray(found) && found.length > 0) price = await localPrice(auth);
    } catch (failure) {
      return twilioFailed(failure, client, "find a number");
    }
    if (found === "address") throw fail(`Twilio needs an address on file for the numbers in ${near}. Try another area code.`);
    if (found.length === 0) throw fail(`Twilio has no number in ${near} right now. Try another area code.`);
    if (!price) throw fail(TWILIO_PRICE_UNREAD);
    return { ok: true, data: { numbers: found, monthly_price: price } };
  });
}

const buySchema = z.object({
  client_id: clientId,
  e164: z.string().regex(/^\+1[2-9][0-9]{9}$/, "Find a number first"),
  monthly_price: z.string().regex(/^[0-9]{1,4}(\.[0-9]{1,4})?$/, "Find a number first"),
});

const BUY_BUSY = "A number is being bought for this business now. Wait a minute, then refresh the page.";
// fix round 1, m5: the words name the buttons there are (Choose, then Yes, buy it)
const BUY_UNSURE = "Not sure it was bought. Choose the number and press Yes, buy it again: it looks in your Twilio account first and never buys a number twice.";
// fix round 1, m2: a number of the account that is set up for something else is never taken as bought; the account's list on Phone numbers uses it, with its warning
const OWNED_ELSEWHERE = "This number is already in the Twilio account and set up for something else. Use it from the numbers in your Twilio account on this page, which say what that changes.";
// a number of the account this buy may take as its own: one set up for nothing else (no SMS address or app of its own; its Messaging
// Service is checked when it is added)
const setUpForNothing = (n: { sms_url?: string | null; sms_application_sid?: string | null }) => !n.sms_url && !n.sms_application_sid;

/**
 * The owner's yes to "Buy <number> for $<price> a month on your Twilio account?": the price is read again and nothing is bought when it is
 * not the one shown. At most once (Task R4b-4): the client's buy claim (number_buy_claim, its own private table: fix round 1, m3, EN352)
 * lets one buy run at a time, and the account is asked for the number first, so a second press or a retry after a lost answer records the
 * number Twilio already sold instead of buying another; a refused buy looks again (m1). A number the account holds for something else is
 * refused (m2). Bought in the client's own account, added to its service (as a number connected today is: its calls stay as they were
 * until Take calls here is switched on), then recorded (audited, ids only; local; the default when it is the first).
 */
export async function buyTwilioNumber(input: { client_id: number; e164: string; monthly_price: string }): Promise<ActionResult<{ e164: string }>> {
  return attempt(async () => {
    const { data, db, client, userId } = await twilioAdmin(buySchema, input);
    const { auth, serviceSid, shared } = await storedTwilio(db, client);
    if (!serviceSid) throw fail(TWILIO_NOT_CONNECTED);
    const inbound = shared ? crmInbound() : null; // F2-O: a number bought on a shared service gets its own SMS address here
    if (shared) {
      // fix round 2 (re-review N4): not while the service keeps every text at one address (Move here's own refusal), before any price
      let service: Awaited<ReturnType<typeof readService>>;
      try {
        service = await readService(auth, serviceSid);
      } catch (failure) {
        return twilioFailed(failure, client, "read the Messaging Service");
      }
      if (service?.use_inbound_webhook_on_number === false) throw fail(oneAddressWords(service.friendly_name || service.sid, hostOf(service.inbound_request_url)));
    }
    let price: string | null;
    try {
      price = await localPrice(auth);
    } catch (failure) {
      return twilioFailed(failure, client, "read the price");
    }
    if (!price) throw fail(TWILIO_PRICE_UNREAD);
    if (price !== data.monthly_price) throw fail("The price changed: check it again");

    const claim = await db.rpc("number_buy_claim", {});
    if (claim.error) throw dbFailure(claim.error, "buy the number");
    const claimedAt = claim.data as string | null;
    if (!claimedAt) throw fail(BUY_BUSY);
    try {
      let bought: Awaited<ReturnType<typeof ownedNumber>>;
      try {
        bought = await ownedNumber(auth, data.e164);
      } catch (failure) {
        return twilioFailed(failure, client, "look for the number");
      }
      if (bought && !setUpForNothing(bought)) throw fail(OWNED_ELSEWHERE);
      if (!bought) {
        try {
          bought = await buyNumber(auth, data.e164);
        } catch (failure) {
          console.error("twilio: buy a number", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId: client });
          if (failure instanceof ProviderError && failure.status !== null && failure.status >= 400 && failure.status < 500) {
            if (failure.status === 401) throw fail(INACTIVE_WORDS);
            // m1: Twilio refuses a number it sold a moment before (an earlier buy whose answer was lost): look again before saying no
            const again = await ownedNumber(auth, data.e164).catch(() => null);
            if (!again || !setUpForNothing(again)) throw fail("Twilio did not sell this number. Find another one.");
            bought = again;
          } else if (failure instanceof ProviderError && !failure.reached) throw fail("Twilio did not answer, so nothing was bought. Try again.");
          else throw fail(BUY_UNSURE);
        }
      }
      // added for texting first: a number on another Messaging Service is refused before anything is recorded (m2)
      // F2-O (EN964): on a shared service a bought number is a move from nothing (its blank settings kept), so Move back takes it off again
      if (inbound) {
        const kept = await db.rpc("twilio_number_move_save", { p_provider_ref: bought.sid, p_e164: bought.phone_number, p_before: numberSettings(bought) as Json, p_service_sid: serviceSid, p_actor: userId });
        if (kept.error) throw dbFailure(kept.error, "save the number");
      }
      let added: Awaited<ReturnType<typeof attachNumber>>;
      try {
        added = await attachNumber(auth, serviceSid, bought.sid);
        if (inbound && added !== "elsewhere") await pointNumber(auth, bought.sid, { SmsUrl: inbound, SmsMethod: "POST" });
      } catch (failure) {
        console.error("twilio: add a bought number", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId: client });
        throw fail("The number was bought, but it could not be added for texting. Choose it and press Yes, buy it again: nothing more is bought.");
      }
      if (added === "elsewhere") {
        if (inbound) await db.rpc("twilio_number_move_drop", { p_provider_ref: bought.sid, p_actor: userId }); // not the client's after all
        throw fail(OWNED_ELSEWHERE);
      }
      const known = await db.select("phone_numbers", "id").eq("provider", "twilio").eq("provider_ref", bought.sid).maybeSingle();
      if (known.error) throw dbFailure(known.error, "save the number");
      if (!known.data) {
        const recorded = await db.rpc("twilio_number_bought", { p_e164: bought.phone_number, p_provider_ref: bought.sid, p_actor: userId });
        if (recorded.error?.code === "23505") throw fail("This number is used by another business here."); // two clients on one Twilio account
        if (recorded.error) throw dbFailure(recorded.error, "save the number");
        const typed = await db.update("phone_numbers", { number_type: "local" }).eq("id", recorded.data as number);
        if (typed.error) console.error("twilio: the number's type not recorded", { code: typed.error.code, clientId: client });
      }
      return { ok: true, data: { e164: bought.phone_number } };
    } finally {
      const released = await db.rpc("number_buy_release", { p_claimed_at: claimedAt });
      if (released.error) console.error("twilio: the buy claim not released", { code: released.error.code, clientId: client }); // it lapses
    }
  });
}

// ---------------------------------------------------------------- A2P help (engine Task 29)

// A registration that starts over: every account-bound field and the fee tick go; the form is kept.
async function resetRegistration(db: ScopedDb, what: string) {
  const reset = await db.update("a2p_registrations", {
    twilio_account_sid: null, mode: null, steps: {}, profile_sid: null, brand_sid: null, campaign_sid: null, brand_status: null, brand_identity_status: null,
    campaign_status: null, rejection_codes: [], last_error_code: null, fees_accepted_at: null, fees_accepted_by: null, fees_brand_type: null, submitted_at: null,
    checked_at: null, brand_resubmissions: 0, status_set_by: null, status_set_at: null,
  });
  if (reset.error) throw dbFailure(reset.error, what);
}

// After a Connect (Task 27 concern): another account than the registration's starts its steps over (that account's profile, brand and
// campaign are not this one's; the form is kept); the same account again is read back at once, as Disconnect reset gate 5's status. A
// failed read is logged by code and waits for the daily check. A shared registered service (F2-O) is read from its campaign instead.
async function a2pAfterConnect(db: ScopedDb, client: number, auth: TwilioAuth, serviceSid: string, shared: boolean) {
  if (shared) {
    await pollSharedA2p(db, auth, serviceSid, Date.now() + 10_000).catch((failure: unknown) =>
      console.error("twilio: the shared service's A2P status was not read", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId: client }),
    );
    return;
  }
  const { data, error } = await db.select("a2p_registrations", "twilio_account_sid").maybeSingle();
  if (error) throw dbFailure(error, "connect Twilio");
  const account = (data as { twilio_account_sid: string | null } | null)?.twilio_account_sid;
  if (!account) return;
  if (account !== auth.accountSid) return resetRegistration(db, "connect Twilio");
  try {
    await pollA2p(db, auth, serviceSid, Date.now() + 10_000);
  } catch (failure) {
    console.error("twilio: the A2P registration was not read after connecting", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId: client });
  }
}

// Owners and admins only (twilioAdmin). The form holds an EIN and a representative's contact: it is written through the member's own session
// (row-level security: owners and admins after MFA) and never logged; the fee tick, the SIDs, the statuses and the codes through the
// service role scoped to the client. EN123: every step is filed by the owner in Twilio's Console; Trifecta only reads the records back.

const A2P_TICK_FIRST = "Tick the line on Twilio's fees first: nothing is filed until you do.";
const A2P_NO_FORM = "Save the form first.";
const A2P_WITH_TWILIO = "Twilio has this registration now. Change it in your Twilio Console.";
const A2P_NEW_TYPE = "The registration type changed after the fees were accepted, so this is a new registration. Tick the line on its fees, then press Submit.";
const A2P_NO_RESUBMIT = "Carriers do not accept this registration again as it is, so it cannot be resubmitted. Each code above says why.";

export type A2pStepState = { step: A2pStep; mode: "api" | "console"; done: StepDone | null; open: boolean; byHand: boolean; waiting: string | null; sidLabel: string; guide: StepGuide };
export type A2pView = {
  form: A2pDraft;
  prefilled: boolean;
  fees: { line: string; notes: string[] } | null;
  feesAccepted: boolean;
  status: A2pStatus;
  statusWords: string;
  note: string | null;
  steps: A2pStepState[];
  rejection: { code: string; meaning: string; fix: string; link: string; resubmittable: boolean }[];
  reopen: A2pField[];
  resubmitNote: string | null;
  offService: { e164: string; provider_ref: string }[];
  shared: boolean; // F2-O (EN964): a shared registered service, its status read from its campaign
  timeline: string;
};

async function a2pRegistration(db: ScopedDb): Promise<Registration | null> {
  const { data, error } = await db.select("a2p_registrations", REGISTRATION_COLUMNS).maybeSingle();
  if (error) throw dbFailure(error, "load the registration");
  return data as Registration | null;
}
const formOf = (r: Registration | null): A2pDraft => {
  const parsed = a2pDraftSchema.safeParse(r?.form ?? {});
  return parsed.success ? parsed.data : {};
};
// The step Twilio rejected, and the fields Fix and resubmit may change (review I1): computed from that step while its rejection stands
// (the step still marked done), never from a code list a resubmission cleared; none once the fix is under way.
const failedStep = (r: Registration): "brand" | "campaign" | null =>
  r.brand_status === "FAILED" ? "brand" : r.campaign_status === "FAILED" ? "campaign" : null;
const reopenOf = (r: Registration): A2pField[] => {
  const step = failedStep(r);
  return step && stepsOf(r)[step] ? reopenFields(r.rejection_codes, step) : [];
};
const resubmittable = (r: Registration) => r.rejection_codes.every((code) => codeInfo(code).resubmittable);
const brandTypeOf = (d: A2pDraft): BrandType => d.brand_type ?? (d.has_ein === "no" ? "sole_proprietor" : "low_volume_standard");

// Gate 5's status through a2p_status_set (once per change it tells the client and the agency's onboarding deal); not before Twilio has it.
async function setA2pStatus(db: ScopedDb, status: A2pStatus) {
  const set = await db.rpc("a2p_status_set", { p_status: status, p_label: statusLabel(status) });
  if (set.error) throw dbFailure(set.error, "save the A2P status");
}

/**
 * The client's A2P section: the saved form (or one filled with what Trifecta holds), the fees for its brand type, the guided steps with
 * the values to copy, the status in words, a rejection's codes with their meaning and fix, and after approval any number not on the
 * client's Messaging Service.
 */
export async function loadA2p(input: { client_id: number }): Promise<ActionResult<A2pView>> {
  return attempt(async () => {
    const { supabase, db, client } = await twilioAdmin(twilioClient, input);
    const [r, settings, named] = await Promise.all([
      a2pRegistration(db),
      db.select("messaging_settings", "messaging_service_sid, a2p_status, a2p_provider, twilio_service_shared").maybeSingle(),
      supabase.from("clients").select("name").eq("id", client).maybeSingle(),
    ]);
    if (settings.error) throw dbFailure(settings.error, "load the registration");
    if (named.error) throw dbFailure(named.error, "load the registration");
    const s = settings.data as { messaging_service_sid: string | null; a2p_status: string; a2p_provider: string | null; twilio_service_shared: boolean } | null;
    let form = formOf(r);
    if (!r) {
      const { data: me } = await supabase.auth.getUser();
      try {
        form = await prefillA2p(db, { name: named.data?.name ?? "", email: me.user?.email ?? null });
      } catch {
        console.error("twilio: the A2P form was not prefilled", { code: "PREFILL_READ", clientId: client });
      }
    }
    const status: A2pStatus = s?.a2p_provider === "twilio" && (A2P_STATUSES as readonly string[]).includes(s.a2p_status) ? (s.a2p_status as A2pStatus) : "not_started";
    const done = r ? stepsOf(r) : {};
    const resubmit = !!r && registrationStatus(r) === "rejected";
    const brand = await getBrand();
    const steps = A2P_STEPS.map((step): A2pStepState => {
      const refusal = r ? stepRefusal(r, step) : A2P_TICK_FIRST;
      return {
        step,
        mode: A2P_STEP_MODES[step],
        done: done[step] ?? null,
        open: !refusal && !done[step],
        byHand: (step === "brand" || step === "campaign") && done[step]?.read === false,
        waiting: !done[step] && refusal?.startsWith("Wait") ? refusal : null,
        sidLabel: STEP_WORDS[step].sid,
        guide: stepGuide(step, form, { clientId: client, serviceName: twilioServiceName(brand.name, client), serviceSid: s?.messaging_service_sid ?? null, resubmit }),
      };
    });
    // after approval: numbers of the client that are not on its Messaging Service (removed in the Console) are offered back
    let offService: { e164: string; provider_ref: string }[] = [];
    if (status === "approved" && s?.messaging_service_sid) {
      const mine = await db.select("phone_numbers", "e164, provider_ref").eq("provider", "twilio").order("e164");
      if (mine.error) throw dbFailure(mine.error, "load the numbers");
      try {
        const { auth } = await twilioCredentials(db);
        const on = new Set((await serviceNumbers(auth, s.messaging_service_sid)).map((n) => n.sid));
        offService = ((mine.data ?? []) as { e164: string; provider_ref: string }[]).filter((n) => !on.has(n.provider_ref));
      } catch (failure) {
        console.error("twilio: the service's numbers were not read", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId: client });
      }
    }
    const brandType = form.brand_type ?? null;
    return {
      ok: true,
      data: {
        form,
        prefilled: !r,
        fees: brandType ? { line: feeLine(brandType), notes: feeNotes(brandType) } : null,
        feesAccepted: !!r?.fees_accepted_at,
        status,
        statusWords: A2P_STATUS_WORDS[status],
        note: r?.brand_status?.startsWith("DELETION_") ? "Twilio shows this brand as being deleted. Check it in your Twilio Console." : null,
        steps,
        rejection: (r?.rejection_codes ?? []).map((code) => {
          const info = codeInfo(code);
          return { code, meaning: info.meaning, fix: info.fix, link: info.link, resubmittable: info.resubmittable };
        }),
        reopen: r && registrationStatus(r) === "rejected" ? reopenOf(r) : [],
        // review M7: Twilio says the fourth brand resubmission may cost a fee (error 21724)
        resubmitNote: (r?.brand_resubmissions ?? 0) >= 3 ? `This brand has been resubmitted ${r!.brand_resubmissions} times. Twilio says a further resubmission may cost a fee (Twilio code 21724).` : null,
        offService,
        shared: s?.twilio_service_shared === true,
        timeline: TIMELINE,
      },
    };
  });
}

const a2pFormInput = z.object({ client_id: clientId, form: a2pDraftSchema });

/**
 * Saves the form (half-filled is fine) and answers the review: every rule it breaks, in words, with the carrier code it prevents. Once
 * Twilio has the registration only a rejection's reopened fields change; anything else sent is kept as it was.
 */
export async function saveA2pForm(input: { client_id: number; form: A2pDraft }): Promise<ActionResult<{ problems: A2pProblem[] }>> {
  return attempt(async () => {
    const { data, supabase, db, client } = await twilioAdmin(a2pFormInput, input);
    const r = await a2pRegistration(db);
    let form: A2pDraft = data.form;
    if (r?.fees_accepted_at) {
      const reopen = new Set<string>(registrationStatus(r) === "rejected" ? reopenOf(r) : []);
      if (reopen.size === 0) throw fail(A2P_WITH_TWILIO);
      const sent = data.form as Record<string, unknown>;
      const stored = formOf(r) as Record<string, unknown>;
      form = Object.fromEntries(A2P_FIELD_KEYS.map((key) => [key, reopen.has(key) ? sent[key] : stored[key]]).filter(([, v]) => v !== undefined)) as A2pDraft;
    }
    // the member's own session: row-level security lets owners and admins write the form and the brand type only
    const values = { form: form as NonNullable<Json>, brand_type: brandTypeOf(form) };
    const updated = await supabase.from("a2p_registrations").update(values).eq("client_id", client).select("client_id");
    if (updated.error) throw dbFailure(updated.error, "save the form");
    if (!updated.data?.length) {
      const inserted = await supabase.from("a2p_registrations").insert({ client_id: client, ...values }).select("client_id");
      if (inserted.error) throw dbFailure(inserted.error, "save the form");
    }
    return { ok: true, data: { problems: reviewA2p(form, await readSite(form)) } };
  });
}

const submitSchema = z.object({ client_id: clientId, fees_accepted: z.boolean("Tick the line on Twilio's fees") });

/**
 * The one Submit: refused until the review has nothing but warnings and the owner ticked the fee line (stored as fees_accepted_at and
 * fees_accepted_by; Twilio bills the client's own account, EN28 3). It opens the guided steps (mode 'guided', EN123). After a rejection
 * whose codes can all be resubmitted, the same button is Fix and resubmit: the review again, then the rejected step opens for an edit in
 * the Console.
 */
export async function submitA2p(input: { client_id: number; fees_accepted: boolean }): Promise<ActionResult<{ submitted: boolean; problems: A2pProblem[] }>> {
  return attempt<{ submitted: boolean; problems: A2pProblem[] }>(async () => {
    const { data, db, userId, client } = await twilioAdmin(submitSchema, input);
    await refuseShared(db); // F2-O (EN964)
    const r = await a2pRegistration(db);
    if (!r) throw fail(A2P_NO_FORM);
    // the type changed around the form after the fees were accepted (review I1): that is a new registration with its own fees
    if (r.fees_accepted_at && r.fees_brand_type && brandTypeOf(formOf(r)) !== r.fees_brand_type) {
      await resetRegistration(db, "submit the registration");
      if (registrationStatus(r) !== "not_started") await setA2pStatus(db, "not_started");
      throw fail(A2P_NEW_TYPE);
    }
    const rejected = !!r.fees_accepted_at && registrationStatus(r) === "rejected";
    if (r.fees_accepted_at && !rejected) return { ok: true, data: { submitted: true, problems: [] } }; // pressed twice: nothing more to do
    if (rejected && !resubmittable(r)) throw fail(A2P_NO_RESUBMIT);
    if (!r.fees_accepted_at && !data.fees_accepted) throw fail(A2P_TICK_FIRST);
    const form = formOf(r);
    const problems = reviewA2p(form, await readSite(form));
    if (problems.some((p) => !p.warning)) return { ok: true, data: { submitted: false, problems } };
    const parsed = a2pFormSchema.parse(form); // the review passed, so every rule holds
    const { auth } = await storedTwilio(db, client);
    let saved;
    if (rejected) {
      // the rejected part and every step after it open again; the statuses stay what Twilio says until the step is marked again
      const from = r.brand_status === "FAILED" ? "brand" : "campaign";
      const steps = Object.fromEntries(Object.entries(stepsOf(r)).filter(([step]) => A2P_STEPS.indexOf(step as A2pStep) < A2P_STEPS.indexOf(from)));
      saved = await db
        .update("a2p_registrations", { steps, rejection_codes: [], ...(from === "brand" && { brand_resubmissions: r.brand_resubmissions + 1 }) })
        .select("client_id");
    } else {
      saved = await db
        .update("a2p_registrations", {
          form: parsed as NonNullable<Json>,
          brand_type: brandTypeOf(parsed),
          mode: "guided",
          fees_accepted_at: new Date().toISOString(),
          fees_accepted_by: userId,
          fees_brand_type: brandTypeOf(parsed),
          twilio_account_sid: auth.accountSid,
        })
        .select("client_id");
    }
    if (saved.error) throw dbFailure(saved.error, "submit the registration");
    return { ok: true, data: { submitted: true, problems } };
  });
}

const stepSchema = z.object({ client_id: clientId, step: z.enum(A2P_STEPS, "Choose a step"), sid: z.string("Paste the SID").trim().max(64, "Paste the SID") });

/**
 * "I did this": the SID Twilio showed for a Console step, checked against the step's prefix and read back with the client's own token. A
 * record the API does not return is kept as entered by the owner (EN123), who then sets its status by hand. The Messaging Service must be
 * the client's own, holding its numbers (a sole proprietor: exactly one). Gate 5's status follows (EN124).
 */
export async function markA2pStepDone(input: { client_id: number; step: A2pStep; sid: string }): Promise<ActionResult<{ status: A2pStatus; read: boolean }>> {
  return attempt(async () => {
    const { data, db, client } = await twilioAdmin(stepSchema, input);
    await refuseShared(db); // F2-O (EN964)
    const r = await a2pRegistration(db);
    if (!r) throw fail(A2P_NO_FORM);
    const refusal = stepRefusal(r, data.step);
    if (refusal) throw fail(refusal);
    if (!STEP_SID[data.step].test(data.sid)) {
      const prefix = STEP_SID[data.step].source.slice(1, 3);
      throw invalid({ sid: `This SID starts with ${prefix} and has 32 more letters and digits. Copy it from its page in your Twilio Console.` });
    }
    const { auth, serviceSid } = await storedTwilio(db, client);
    if (data.step === "service_link") {
      if (data.sid !== serviceSid) throw invalid({ sid: `Choose the Messaging Service named "${twilioServiceName((await getBrand()).name, client)}" (${serviceSid ?? "connect Twilio again"}).` });
      const numbers = await db.select("phone_numbers", "id").eq("provider", "twilio");
      if (numbers.error) throw dbFailure(numbers.error, "check the numbers");
      const count = numbers.data?.length ?? 0;
      if (count === 0) throw fail("Add one of your numbers for texting first (above), then link the service.");
      if (r.brand_type === "sole_proprietor" && count > 1) throw fail("A sole-proprietor registration texts from exactly one number: keep one number on the service.");
    }
    let read: Awaited<ReturnType<typeof readStep>>;
    try {
      read = await readStep(auth, data.step, data.sid, serviceSid);
    } catch (failure) {
      return twilioFailed(failure, client, "read an A2P step");
    }
    const found = read.found ? read : null;
    const now = new Date().toISOString();
    const next: Registration = { ...r, steps: { ...stepsOf(r), [data.step]: { at: now, read: !!found } } };
    if (data.step === "profile") next.profile_sid = data.sid;
    if (data.step === "brand") {
      // not returned by the API: pending until the owner says what Twilio shows
      next.brand_sid = data.sid;
      next.brand_status = found ? found.status : "PENDING";
      next.brand_identity_status = found ? found.identity : null;
    }
    if (data.step === "campaign") {
      next.campaign_sid = data.sid;
      next.campaign_status = found ? found.status : "PENDING";
    }
    if (data.step === "brand" || data.step === "campaign") next.rejection_codes = found?.status === "FAILED" ? found.codes : [];
    const saved = await db
      .update("a2p_registrations", {
        steps: next.steps as NonNullable<Json>,
        profile_sid: next.profile_sid,
        brand_sid: next.brand_sid,
        campaign_sid: next.campaign_sid,
        brand_status: next.brand_status,
        brand_identity_status: next.brand_identity_status,
        campaign_status: next.campaign_status,
        rejection_codes: next.rejection_codes,
        ...(data.step === "campaign" && { submitted_at: now }),
      })
      .select("client_id");
    if (saved.error) throw dbFailure(saved.error, "save the step");
    const status = registrationStatus(next);
    if (status !== "not_started") await setA2pStatus(db, status);
    return { ok: true, data: { status, read: !!found } };
  });
}

const byHandSchema = z.object({
  client_id: clientId,
  step: z.enum(["brand", "campaign"], "Choose the brand or the campaign"),
  status: z.enum(["in_review", "approved", "rejected"], "Choose what Twilio shows"),
  codes: z.array(z.string().trim().regex(/^\d{5}$/, "Use the 5-digit codes Twilio shows, like 30909")).max(10).optional(),
});
const BY_HAND = {
  brand: { in_review: "IN_REVIEW", approved: "APPROVED", rejected: "FAILED" },
  campaign: { in_review: "IN_PROGRESS", approved: "VERIFIED", rejected: "FAILED" },
} as const;

/** "Twilio shows: In review / Approved / Rejected" for a step Twilio's API did not return (EN123), with the codes Twilio shows. */
export async function setA2pStatusByHand(input: {
  client_id: number;
  step: "brand" | "campaign";
  status: "in_review" | "approved" | "rejected";
  codes?: string[];
}): Promise<ActionResult<{ status: A2pStatus }>> {
  return attempt(async () => {
    const { data, db, userId } = await twilioAdmin(byHandSchema, input);
    await refuseShared(db); // F2-O (EN964)
    const r = await a2pRegistration(db);
    if (!r || stepsOf(r)[data.step]?.read !== false) throw fail("Twilio's own status is read every day for this step, so it is not set by hand.");
    const value = BY_HAND[data.step][data.status];
    const codes = data.status === "rejected" ? [...new Set(data.codes ?? [])] : [];
    const changes =
      data.step === "brand"
        ? { brand_status: value, brand_identity_status: data.status === "approved" ? "VERIFIED" : r.brand_identity_status, rejection_codes: codes }
        : { campaign_status: value, rejection_codes: codes };
    // review M3: who said what Twilio shows, and when (an owner's "Approved" opens gate 5, EN123)
    const traced = { ...changes, status_set_by: userId, status_set_at: new Date().toISOString() };
    const saved = await db.update("a2p_registrations", traced).select("client_id");
    if (saved.error) throw dbFailure(saved.error, "save the status");
    const status = registrationStatus({ ...r, ...changes });
    if (status !== "not_started") await setA2pStatus(db, status);
    return { ok: true, data: { status } };
  });
}

// ---------------------------------------------------------------- Calls on the client's numbers (engine Task 83)

const forwardNumber = z.string().regex(/^\+[1-9][0-9]{1,14}$/, "Enter the number with + and the country code, like +13125550100");
const callsSchema = z
  .object({
    client_id: clientId,
    phone_number_id: recordId("Choose a number"),
    voice_on: z.boolean("Tick or untick Take calls here"),
    // blanks dropped, each one E.164, each once
    forward_to: z
      .array(z.string("Enter a phone number").trim())
      .max(FORWARD_MAX + 3)
      .transform((list) => list.filter(Boolean))
      .pipe(z.array(forwardNumber).max(FORWARD_MAX, `Forward to ${FORWARD_MAX} numbers or fewer`))
      .transform((list) => [...new Set(list)]),
    ring_seconds: z.int("Ring for 10 to 60 seconds.").min(10, "Ring for 10 to 60 seconds.").max(60, "Ring for 10 to 60 seconds."),
    voicemail_greeting: z
      .string()
      .trim()
      .max(300, "Use 300 characters or fewer")
      .nullable()
      .transform((text) => text || null),
    // Task 93: recording (off by default) and what callers hear first; blank keeps the stored words, which recording on needs
    record_calls: z.boolean("Tick or untick Record calls"),
    record_notice: z
      .string()
      .trim()
      .max(200, "Use 200 characters or fewer")
      .transform((text) => text || null),
  })
  .extend({ transcribe_calls: z.boolean("Tick or untick Write out recorded calls and voicemails").optional() }) // Task R4b-3 fix round 1 (EN325); left out: unchanged
  .refine((v) => !v.record_calls || v.record_notice !== null, { path: ["record_notice"], message: "Write what callers hear first, or turn recording off." });
const CALLS_NO_APP_URL = "This app's web address is not set up yet, so calls cannot come here. Ask whoever runs the app.";
const NUMBER_GONE = "This number is not in this Twilio account any more. Refresh the page.";

// A number's earlier voice settings, as kept by number_calls_set; null when none are kept or they do not read.
async function keptVoice(db: ScopedDb, numberId: number): Promise<VoiceBefore | null> {
  const kept = await db.rpc("number_voice_before", { p_phone_number_id: numberId });
  if (kept.error) throw dbFailure(kept.error, "read the number's earlier call settings");
  return kept.data && typeof kept.data === "object" && !Array.isArray(kept.data) ? (kept.data as VoiceBefore) : null;
}

/**
 * One number's call settings, in one form with one Save (owners and admins): take calls here, up to 3 numbers that ring at once, the ring
 * time and the voicemail greeting (blank: the usual one), and whether calls are recorded with what callers hear first (Task 93). While calls are on, each save points the number at Trifecta in the client's own
 * account (setNumberVoice: refused for a number on a Twilio app or trunk, EN143); switched off, what answered before goes back. Then the
 * row and its audit (ids only) through number_calls_set. Nothing is saved when Twilio refuses.
 */
export async function saveNumberCalls(input: {
  client_id: number;
  phone_number_id: number;
  voice_on: boolean;
  forward_to: string[];
  ring_seconds: number;
  voicemail_greeting: string | null;
  record_calls: boolean;
  record_notice: string;
  transcribe_calls?: boolean;
}): Promise<ActionResult<{ voice_on: boolean }>> {
  return attempt(async () => {
    const { data, db, client, userId } = await twilioAdmin(callsSchema, input);
    const read = await db.select("phone_numbers", "id, provider_ref, voice_on").eq("id", data.phone_number_id).maybeSingle();
    if (read.error) throw dbFailure(read.error, "read the number");
    const number = read.data as { id: number; provider_ref: string; voice_on: boolean } | null;
    if (!number) throw fail("Number not found.");
    // Task C174 (C169, n4): a forward number is a call too, checked with the client's switch before Twilio is asked (number_calls_set
    // refuses it again, CL013)
    const settings = await db.select("messaging_settings", "calls_abroad").maybeSingle();
    if (settings.error) throw dbFailure(settings.error, "read the call settings");
    const abroad = (settings.data as { calls_abroad: boolean } | null)?.calls_abroad ?? false;
    const refused: Record<string, string> = {};
    for (const e164 of data.forward_to) {
      const why = forwardRefusal(e164, abroad);
      if (why) refused[`forward_to.${input.forward_to.findIndex((typed) => typed.trim() === e164)}`] ??= why;
    }
    if (Object.keys(refused).length > 0) throw invalid(refused);
    let before: VoiceBefore | null = null;
    if (data.voice_on || number.voice_on) {
      const { auth } = await storedTwilio(db, client);
      try {
        appUrl("/"); // the addresses Twilio is given
      } catch {
        throw fail(CALLS_NO_APP_URL);
      }
      try {
        if (data.voice_on) before = await setNumberVoice(auth, number.provider_ref, true);
        else await setNumberVoice(auth, number.provider_ref, false, await keptVoice(db, number.id));
      } catch (failure) {
        if (failure instanceof ProviderError && failure.code === "TWILIO_VOICE_ELSEWHERE") throw fail(VOICE_ELSEWHERE_WORDS);
        if (failure instanceof ProviderError && failure.status === 404) throw fail(NUMBER_GONE);
        return twilioFailed(failure, client, "set the number's calls");
      }
    }
    const saved = await db.rpc("number_calls_set", {
      p_phone_number_id: number.id,
      p_voice_on: data.voice_on,
      p_forward_to: data.forward_to,
      p_ring_seconds: data.ring_seconds,
      p_greeting: data.voicemail_greeting as string, // null: the usual greeting (the generated type leaves null out)
      p_before: before as Json,
      p_actor: userId,
      p_record_calls: data.record_calls,
      ...(data.record_notice !== null && { p_record_notice: data.record_notice }), // left out: the stored words stay
      ...(data.transcribe_calls !== undefined && { p_transcribe_calls: data.transcribe_calls })
    });
    if (saved.error) {
      // Twilio already sends the calls here, but the earlier setup was not kept: put it back now, or it would be lost (EN143)
      if (data.voice_on && before) {
        const { auth } = await storedTwilio(db, client);
        await setNumberVoice(auth, number.provider_ref, false, before).catch((failure: unknown) =>
          console.error("twilio: calls not put back", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId: client }),
        );
      }
      throw dbFailure(saved.error, "save the call settings");
    }
    return { ok: true, data: { voice_on: data.voice_on } };
  });
}

// What a disconnect must put back in Twilio (EN143): each number taking calls, with what answered it before, and the token to do it with.
// Read before the disconnect, since the numbers' rows and the token go with the connection; put back only after it succeeded (review M6),
// so a refused disconnect changes nothing at Twilio. Best effort, at most 20 numbers [A]: a failure is logged by code and the disconnect
// stands (the owner can set the number in Twilio's Console).
// F2-O (EN964): numbers moved here from a shared service's other app are put back too, exactly as stored (their stored settings outlive
// the disconnect when this fails, so a later connect can still move them back).
type CallsToRestore = { auth: TwilioAuth; numbers: { ref: string; before: VoiceBefore | null }[]; moves: Move[] } | null;
async function callsToRestore(client: number): Promise<CallsToRestore> {
  try {
    const db = clientDb(client);
    const read = await db.select("phone_numbers", "id, provider_ref").eq("voice_on", true).order("id").limit(20);
    if (read.error) return null;
    const moves = await movesOf(db);
    if (!read.data?.length && moves.length === 0) return null;
    const { auth } = await twilioCredentials(db, { connected: false });
    const numbers = [];
    for (const n of (read.data ?? []) as { id: number; provider_ref: string }[]) numbers.push({ ref: n.provider_ref, before: await keptVoice(db, n.id) });
    return { auth, numbers, moves };
  } catch (failure) {
    console.error("twilio: calls not put back", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId: client });
    return null;
  }
}
// Fix round 2 (re-review R1): the moved numbers it could not put back (often a rotated Auth Token: every update answers 401), whose
// stored moves stay for Move back after a new Connect; Disconnect names them, and Health names each after 15 minutes
async function restoreCalls(client: number, calls: CallsToRestore, actor: string): Promise<string[]> {
  for (const n of calls?.numbers ?? []) {
    await setNumberVoice(calls!.auth, n.ref, false, n.before).catch((failure: unknown) =>
      console.error("twilio: calls not put back", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId: client }),
    );
  }
  const left: string[] = [];
  for (const move of calls?.moves ?? []) {
    try {
      await putBack(clientDb(client), calls!.auth, move, actor);
    } catch (failure) {
      console.error("twilio: a moved number not put back", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId: client });
      left.push(move.e164);
    }
  }
  return left;
}
const notPutBackWords = (left: string[]) =>
  `${left.length === 1 ? "This number" : "These numbers"} could not be put back, so ${left.length === 1 ? "its" : "their"} texts and calls reach ` +
  `neither app: connect Twilio again and press Move back for ${left.join(", ")}.`;

// ---------------------------------------------------------------- Disconnect (Task 26's interface, built by Task 27: EN99)

const DISCONNECTABLE: string[] = CONNECTOR_CARDS.filter((card) => card.afterDisconnect).map((card) => card.key);
const disconnectSchema = z.object({ client_id: clientId, provider: z.string().refine((key) => DISCONNECTABLE.includes(key), "Choose a connection") });

// Before the row goes (Task 26): Stripe is told (POST /oauth/deauthorize with the account id), then the row is marked so
// connection_disconnect lets it go (PY003 otherwise: Task 27 review M9); Google's refresh token is revoked at Google (Task 20's carry).
// A provider's failure is logged as a code and never stops the local delete.
async function tellProvider(client: number, provider: string) {
  const db = clientDb(client);
  try {
    if (provider === "google") await revokeGoogle(db);
    if (provider === "authorize_net") return await removeOurWebhook(db);
    if (provider === "calendly") return await removeCalendly(db, client);
    if (provider === "twilio") return await removeVoiceApp(db, client); // Task R4b-2: the calling key and app, in the client's own account
    if (provider !== "stripe") return;
    const { data, error } = await db.select("connections", "status, account_ref").eq("provider", "stripe").maybeSingle();
    if (error) throw dbFailure(error, "read the Stripe connection");
    const row = data as { status: string; account_ref: string | null } | null;
    if (row?.status !== "connected" || !row.account_ref) return;
    try {
      await deauthorizeStripe(row.account_ref);
    } catch (failure) {
      console.error("stripe: not deauthorized", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId: client });
    }
    const { error: markError } = await db.update("connections", { status: "invalid", last_error_code: "STRIPE_DISCONNECTING" }).eq("provider", "stripe");
    if (markError) throw dbFailure(markError, "disconnect Stripe");
  } catch (failure) {
    if (provider === "stripe") throw failure; // the row was not marked: connection_disconnect would refuse it
    console.error(`${provider}: not revoked`, { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId: client });
  }
}

// Task 41: our webhook leaves the client's Authorize.net account with the keys (best effort: a failure is logged by tellProvider).
async function removeOurWebhook(db: ScopedDb) {
  const row = await anetConnection(db);
  if (row) await removeAnetWebhook(await anetCredentials(db, { stopped: true }), anetHookUrlOf(row));
}

// Task 48: our webhook leaves the client's Calendly account, with the saved token (best effort: a failure is logged by tellProvider).
async function removeCalendly(db: ScopedDb, client: number) {
  const saved = await calendlySecret(db, client);
  if (saved?.webhook) await removeCalendlyWebhook(saved.token, saved.webhook);
}

/**
 * Disconnects a provider for the client (EN28 16): connection_disconnect (owners and admins, after MFA) deletes the connection, and with
 * it the saved secret in the same transaction, and audits it with the provider only. The answer is the card's sentence on what to change
 * at the provider. Stripe and Google are told first (tellProvider).
 */
export async function disconnectProvider(input: { client_id: number; provider: string }): Promise<ActionResult<{ message: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(disconnectSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const card = CONNECTOR_CARDS.find((c) => c.key === data.provider)!;
    const calls = data.provider === "twilio" ? await callsToRestore(data.client_id) : null; // Task 83
    // Task 92-1 fix round 3 (re-review R1-m2): Calendly's Disconnect takes the lease a connect (or the daily check) holds, so it never
    // deletes the row while a connect is between Calendly and Vault; it is refused with the busy words until the lease is free
    const held = data.provider === "calendly" ? await calendlyLease(clientDb(data.client_id)) : null;
    if (held === "busy") throw fail(CALENDLY_BUSY);
    try {
      await tellProvider(data.client_id, data.provider);
      const { data: deleted, error } = await supabase.rpc("connection_disconnect", { p_client_id: data.client_id, p_provider: data.provider });
      if (error) throw dbFailure(error, `disconnect ${card.label}`);
      if (!deleted) throw fail(`${card.label} is not connected.`);
    } finally {
      // a Disconnect that did not delete the row lets its lease go (its own only); after a delete there is nothing to let go
      if (held && held !== "none") await clientDb(data.client_id).update("connections", { poll_locked_until: null }).eq("provider", "calendly").eq("poll_locked_until", held.lease);
    }
    const left = await restoreCalls(data.client_id, calls, userId);
    return { ok: true, data: { message: left.length > 0 ? `${card.afterDisconnect!} ${notPutBackWords(left)}` : card.afterDisconnect! } };
  });
}

// ---------------------------------------------------------------- GoHighLevel texting (Task 70)

const ghlClientSchema = z.object({ client_id: clientId });
const ghlA2pSchema = z.object({ client_id: clientId, approved: z.boolean("Tick or untick the box") });
const GHL_NO_READ =
  "GoHighLevel did not let this key read messages. Add the Conversations permissions (send and read) to the GoHighLevel key, then press Turn on again.";
const GHL_NO_ANSWER = "GoHighLevel did not answer. Try again in a minute.";

/**
 * Turns on texting through the client's own GoHighLevel account (EN131): the core GHL connection must be connected; one export read of the
 * last minute proves the key may read messages (conversations/message.readonly, needed for replies and STOP). No endpoint lists a key's
 * scopes, so the send permission is proven by the first text (task-70-verify.md row 12). Then the texting switch (connections 'ghl', the
 * location as its account, no secret: the core token is never copied), audited as connection.connected with this member (Task 20's
 * trigger), its poll from now (a switch turned on again keeps where its poll got to), the client's texts set to go through GoHighLevel,
 * and steps held for GoHighLevel go on. Texts still wait for the client's own campaign: confirmGhlA2p (gate 5).
 */
export async function enableGhlTexting(input: { client_id: number }): Promise<ActionResult<{ client_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(ghlClientSchema, input);
    const client = data.client_id;
    await requireClientAdmin(supabase, userId, client);
    const db = clientDb(client);
    let texting: GhlTexting;
    try {
      texting = await ghlTexting(db, { texting: false });
    } catch (failure) {
      if (failure instanceof ProviderError && failure.code === "GHL_TEXTING_OFF") throw fail(CONNECT_GHL_FIRST);
      console.error("ghl: texting not turned on", { code: toProviderError(failure).code, clientId: client });
      throw fail(GHL_NO_ANSWER);
    }
    try {
      await texting.ghl.exportMessages({ startDate: new Date(Date.now() - 60_000).toISOString(), limit: 10 });
    } catch (failure) {
      console.error("ghl: texting check failed", { code: toProviderError(failure).code, clientId: client });
      throw fail(failure instanceof GhlAuthError ? GHL_NO_READ : GHL_NO_ANSWER);
    } finally {
      await countGhlRequests(db, texting.count());
    }
    const now = new Date().toISOString();
    const on = await db.upsert(
      "connections",
      { provider: "ghl", status: "connected", account_ref: texting.locationId, vault_secret_name: null, last_error_code: null, connected_by: userId, next_poll_at: now },
      { onConflict: "client_id,provider" },
    );
    if (on.error) throw dbFailure(on.error, "turn on GoHighLevel texting");
    const cursor = await db.update("connections", { poll_cursor: now }).eq("provider", "ghl").is("poll_cursor", null);
    if (cursor.error) throw dbFailure(cursor.error, "turn on GoHighLevel texting");
    await writeSettings(supabase, client, { sms_provider: "ghl" });
    const woken = await db.rpc("engine_connection_restored", { p_provider: "ghl" });
    if (woken.error) console.error("ghl: held runs not woken", { code: `DB_${woken.error.code}`, clientId: client }); // they go on when their hold ends
    return { ok: true, data: { client_id: client } };
  });
}

/** Turns GoHighLevel texting off (connection_disconnect: owners and admins after MFA, audited). The core GHL connection and its token stay. */
export async function disableGhlTexting(input: { client_id: number }): Promise<ActionResult<{ message: string }>> {
  return disconnectProvider({ ...input, provider: "ghl" });
}

/**
 * The owner's or admin's word that the client's own GoHighLevel location shows its own approved campaign and that the sending number
 * shows A2P Verified (EN134: no API reads it; Trifecta's own approval never counts, EN28 13). ghl_a2p_confirm checks the member and MFA,
 * and audits it. Unticked takes it back.
 */
export async function confirmGhlA2p(input: { client_id: number; approved: boolean }): Promise<ActionResult<{ approved: boolean }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(ghlA2pSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { error } = await supabase.rpc("ghl_a2p_confirm", { p_client_id: data.client_id, p_approved: data.approved });
    if (error?.code === "22023") throw fail("Turn on GoHighLevel texting first.");
    if (error) throw dbFailure(error, "save the texting registration");
    return { ok: true, data: { approved: data.approved } };
  });
}

// ---------------------------------------------------------------- the client's own Resend account (Task 58)

const RESEND_NO_APP_URL = "This app's web address is not set up yet, so Resend cannot be connected. Ask whoever runs the app.";
const RESEND_NO_ANSWER = "Resend did not answer. Try again in a minute.";
const RESEND_NOT_CONNECTED = "Connect Resend for this client first.";
const RESEND_DOMAIN_TAKEN = "This domain is already in another Resend account. Remove it there first, or use another domain.";
const RESEND_DOMAIN_GONE = "Resend no longer has this domain. Connect again to add it.";
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

// EN137: the key's shape is only a hint (re_ in Resend's examples, verify row 6): any key Resend accepts is fine.
const resendConnectSchema = z
  .object({
    client_id: clientId,
    api_key: z.string("Paste the API key").trim().min(1, "Paste the API key").max(200, "Paste the API key from Resend"),
    domain: z.string("Enter your domain").trim().toLowerCase().max(253, "Enter a domain like mail.yourbusiness.com").regex(HOST, "Enter a domain like mail.yourbusiness.com"),
    from_email: z.string("Enter the From address").trim().pipe(z.email("Enter one email address").max(254, "Use 254 characters or fewer")),
  })
  .superRefine((r, ctx) => {
    if (r.from_email.slice(r.from_email.lastIndexOf("@") + 1).toLowerCase() !== r.domain) {
      ctx.addIssue({ code: "custom", path: ["from_email"], message: `Use an address on ${r.domain}` });
    }
  });
const resendClient = z.object({ client_id: clientId });

// A Resend call's failure in words (EN137 for the key); the code is logged with the client's id only, never the key or Resend's words.
function resendFailed(error: unknown, client: number, what: string): never {
  const code = error instanceof ProviderError ? error.code : "UNEXPECTED";
  console.error(`resend: ${what}`, { code, clientId: client });
  const words = error instanceof ProviderError ? keyWords(error.code, error.status) : null;
  throw fail(words ?? RESEND_NO_ANSWER);
}

// The From domain's DMARC warning (dmarc.ts); no lookup when the From domain is the verified one's own (it always aligns).
async function dmarcOf(from: string, domain: string): Promise<string | null> {
  const fromDomain = from.slice(from.lastIndexOf("@") + 1).toLowerCase();
  return organizationalDomain(fromDomain) === organizationalDomain(domain) ? null : dmarcProblem(fromDomain, domain, await dmarcRecords(fromDomain));
}

// The domain verified: connected, held email steps go on, and Resend sends the client's email when no sender was chosen yet (an owner's
// own choice is never changed; the Gmail callback's rule).
// Task R6d-3 fix round (EN477 I1): the connection saved with what its reply subdomain allows. One client per sending domain reads replies
// (connections_resend_reply_domain_key): when another client already does, the database refuses `receiving` (23505), and this client keeps
// sending with no Reply-To (scopes []), its card saying why (RESEND_REPLIES_ELSEWHERE). EN477 M2: when Resend could not answer about the
// subdomain (receiving null), what is stored for replies stays (`keep`: the same sending domain as before; another domain starts from none).
// Task R6d-3c (C254): stored `receiving` brings the daily re-check of the subdomain a day out (resendRepliesPoll); replies off, none.
const REPLY_CODES = [RESEND_REPLIES_ELSEWHERE, RESEND_REPLY_DOMAIN_REFUSED];
const recheckAt = (receiving: boolean) => (receiving ? new Date(Date.now() + resendRepliesPoll.everyMs).toISOString() : null);
async function saveResend(db: ScopedDb, change: TablesUpdate<"connections">, replies: ReplyView, action: string, keep: boolean): Promise<ReplyView> {
  if (replies.receiving === null && keep) {
    const saved = await db.update("connections", change).eq("provider", "resend");
    if (saved.error) throw dbFailure(saved.error, action);
    // EN478 R2: a subdomain read in the account is no longer refused; another client's hold is kept until a lasting answer
    const kept = replies.exists ? [RESEND_REPLIES_ELSEWHERE] : REPLY_CODES;
    const cleared = await db.update("connections", { last_error_code: null }).eq("provider", "resend").not("last_error_code", "in", `(${kept.join(",")})`);
    if (cleared.error) throw dbFailure(cleared.error, action);
    return replies;
  }
  const receiving = replies.receiving === true;
  const saved = await db.update("connections", { ...change, scopes: receiving ? ["receiving"] : [], last_error_code: replies.code ?? null, next_poll_at: recheckAt(receiving) }).eq("provider", "resend");
  if (saved.error?.code === "23505" && receiving) {
    const kept = await db.update("connections", { ...change, scopes: [], last_error_code: RESEND_REPLIES_ELSEWHERE, next_poll_at: recheckAt(false) }).eq("provider", "resend");
    if (kept.error) throw dbFailure(kept.error, action);
    return { ...replies, receiving: false, words: REPLIES_ELSEWHERE, records: [] };
  }
  if (saved.error) throw dbFailure(saved.error, action);
  return replies;
}

async function resendVerified(db: ScopedDb, client: number) {
  const chosen = await db.upsert("messaging_settings", { email_provider: "resend" }, { onConflict: "client_id", ignoreDuplicates: true });
  const unset = chosen.error ? chosen : await db.update("messaging_settings", { email_provider: "resend" }).is("email_provider", null);
  if (unset.error) console.error("resend: email sender not chosen", { code: `DB_${unset.error.code}`, clientId: client }); // the owner can choose it
  const woken = await db.rpc("engine_connection_restored", { p_provider: "resend" });
  if (woken.error) console.error("resend: held runs not woken", { code: `DB_${woken.error.code}`, clientId: client }); // they go on when their hold ends
}

/**
 * Connects the client's own Resend account (EN28 8, EN137): a Full access key, the domain the client sends from and the From address on
 * it. Everything Resend must accept comes first: the key (one read of the account's domains), the domain (the one already there, else
 * added), its records, and the webhook to the client's own address (made by API, EN140; the inbound endpoint is made first so the address
 * exists, and removed again if Resend refuses). Then the webhook's signing secret and the key go to Vault, and the connection is saved:
 * pending until the domain is verified (account_ref = the From address). The key is never returned or logged. The answer is the domain
 * with each DNS record to add.
 */
export async function connectResend(input: { client_id: number; api_key: string; domain: string; from_email: string }): Promise<ActionResult<DomainView>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(resendConnectSchema, input);
    const client = data.client_id;
    await requireClientAdmin(supabase, userId, client);
    const { data: row, error } = await supabase.from("clients").select("agencies!clients_agency_id_fkey(is_demo)").eq("id", client).maybeSingle();
    if (error) throw dbFailure(error, "check the client");
    if (row?.agencies?.is_demo) throw fail(CODE_MESSAGES.EN004!);
    try {
      appUrl("/");
    } catch {
      throw fail(RESEND_NO_APP_URL);
    }
    const db = clientDb(client);
    const key = data.api_key;
    let view: Omit<DomainView, "dmarc" | "replies">;
    try {
      view = await readDomain(client, key, await findOrAddDomain(client, key, data.domain));
    } catch (failure) {
      // a domain another Resend team holds (row 17: 403 "registered already")
      if (failure instanceof ProviderError && failure.code === "RESEND_DOMAIN_NOT_VERIFIED") throw fail(RESEND_DOMAIN_TAKEN);
      return resendFailed(failure, client, "add the domain");
    }

    // the client's own address for Resend's events: its Resend endpoint, kept across reconnects so the webhook stays the same
    const found = await db.select("webhook_endpoints", "id, public_id").eq("preset", "resend").eq("direction", "in").maybeSingle();
    if (found.error) throw dbFailure(found.error, "connect Resend");
    let endpoint = found.data as { id: number; public_id: string } | null;
    const made = !endpoint;
    if (!endpoint) {
      const created = await supabase.rpc("webhook_endpoint_create", { p_client_id: client, p_direction: "in", p_name: "Resend events", p_preset: "resend", p_lead_source: false });
      if (created.error) throw dbFailure(created.error, "connect Resend");
      const first = created.data?.[0];
      if (!first?.public_id) throw fail("Could not connect Resend. Please try again.");
      endpoint = { id: first.id, public_id: first.public_id };
    }
    let signing: string;
    try {
      signing = await ensureWebhook(client, key, appUrl(`/api/hooks/resend/${endpoint.public_id}`));
    } catch (failure) {
      if (made) {
        const removed = await db.delete("webhook_endpoints").eq("id", endpoint.id);
        if (removed.error) console.error("resend: endpoint not removed", { code: `DB_${removed.error.code}`, clientId: client });
      }
      return resendFailed(failure, client, "make the webhook");
    }
    // Task R6d-3: the reply subdomain for replies, added in the client's account (a failure there never stops the connection)
    const subdomain = await replyDomainView(client, key, data.domain, { verify: false });
    const before = await db.select("connections", "account_ref, reply_domains").eq("provider", "resend").maybeSingle();
    if (before.error) throw dbFailure(before.error, "connect Resend");
    const prior = before.data as { account_ref: string | null; reply_domains: string[] | null } | null;
    const was = prior?.account_ref ?? null;
    const wasDomain = was === null ? null : was.slice(was.lastIndexOf("@") + 1).toLowerCase();
    const sameDomain = wasDomain === data.domain;
    // Task R6d-3c (C253): the reply domains used before, newest first, so replies to email sent from an old domain still file (inbound.ts);
    // the current one is never on the list; at most 10 (the column's check)
    const current = replyDomainOf(data.domain);
    const used = [...(wasDomain !== null && !sameDomain ? [replyDomainOf(wasDomain)] : []), ...(prior?.reply_domains ?? [])];
    const replyDomains = used.filter((d) => d !== current).slice(0, 10);

    // then Vault and the connection (a new row stays 'pending' until the end, and its delete removes the key)
    const hookSecret = await db.rpc("connection_secret_store", { p_name: `conn_hook_${endpoint.id}`, p_secret: signing });
    if (hookSecret.error) throw dbFailure(hookSecret.error, "connect Resend");
    const secretName = `conn_resend_${client}`;
    const named = await db.upsert("connections", { provider: "resend", vault_secret_name: secretName }, { onConflict: "client_id,provider" });
    if (named.error) throw dbFailure(named.error, "connect Resend");
    const stored = await db.rpc("connection_secret_store", { p_name: secretName, p_secret: key });
    if (stored.error) throw dbFailure(stored.error, "connect Resend");
    const replies = await saveResend(db, { status: view.sendable ? "connected" : "pending", account_ref: data.from_email, connected_by: userId, reply_domains: replyDomains }, subdomain, "connect Resend", sameDomain);
    if (view.sendable) await resendVerified(db, client);
    return { ok: true, data: { ...view, dmarc: await dmarcOf(data.from_email, data.domain), replies } };
  });
}

// The sending domain's statuses that say something lasting on Check again (domainState); any other keeps a connected client (C243, F2)
const DECIDED = new Set(["verified", "partially_verified", "not_started", "failed", "partially_failed"]);

/**
 * "Check again" (EN138): Resend's verify, then the domain read again (row 13: verify answers no statuses), each record with its status.
 * A domain that can send makes the connection connected (held email steps go on); any other status keeps it pending, in words.
 */
export async function checkResendDomain(input: { client_id: number }): Promise<ActionResult<DomainView>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(resendClient, input);
    const client = data.client_id;
    await requireClientAdmin(supabase, userId, client);
    const db = clientDb(client);
    let saved: { key: string; from: string; status: string };
    try {
      saved = await resendKey(db, { connected: false });
    } catch (failure) {
      if (failure instanceof ProviderError && failure.code === "RESEND_NOT_CONNECTED") throw fail(RESEND_NOT_CONNECTED);
      return resendFailed(failure, client, "read the connection");
    }
    const domain = saved.from.slice(saved.from.lastIndexOf("@") + 1).toLowerCase();
    let view: Omit<DomainView, "dmarc" | "replies">;
    try {
      const id = await domainIdOf(client, saved.key, domain);
      if (!id) throw fail(RESEND_DOMAIN_GONE);
      // Task R6d-3c (C243, EN478 R2's rule): read first; verify only one that is not verified yet (a verify marks it pending meanwhile)
      view = await readDomain(client, saved.key, id);
      if (view.status !== "verified") {
        await verifyDomain(client, saved.key, id);
        view = await readDomain(client, saved.key, id);
      }
    } catch (failure) {
      if (!(failure instanceof ProviderError)) throw failure;
      // the saved key no longer works: the card says so until the owner connects again
      if (failure.status === 401 || failure.status === 403) {
        const marked = await db.update("connections", { status: "invalid", last_error_code: failure.code }).eq("provider", "resend");
        if (marked.error) throw dbFailure(marked.error, "check Resend");
      }
      return resendFailed(failure, client, "check the domain");
    }
    // Task R6d-3: the reply subdomain checked too (added if it is missing); its MX record found turns the Reply-To on
    const subdomain = await replyDomainView(client, saved.key, domain, { verify: true });
    // the first time it can send, the member is written too: the connections trigger audits connection.connected (provider only) with
    // them, once (review I1)
    const first = view.sendable && saved.status !== "connected";
    // C243: pending (Resend checking), temporary_failure (it could not check) and (fold EN487 F2, as EN483 M-c for replies) a status Resend
    // has not documented say nothing lasting: a connected client stays connected
    const kept = saved.status === "connected" && !DECIDED.has(view.status);
    const status = view.sendable ? "connected" : kept ? saved.status : "pending";
    const replies = await saveResend(db, { status, ...(first && { connected_by: userId }) }, subdomain, "check Resend", true);
    if (view.sendable) await resendVerified(db, client);
    // fold EN487 F7: kept on a pending read, the card says Resend is checking again, not that the records are awaited
    const words = kept && view.status === "pending" ? RECHECKING : view.words;
    return { ok: true, data: { ...view, words, dmarc: await dmarcOf(saved.from, domain), replies } };
  });
}

// "Send email through" (the Sending rules card): only an account that can send now (emailSenderChoices).
const EMAIL_PROVIDERS = ["gmail", "resend"] as const;
const emailProviderSchema = z.object({ client_id: clientId, provider: z.enum(EMAIL_PROVIDERS, "Choose how email goes out") });

async function emailProviderProblem(supabase: Supabase, client: number, provider: string): Promise<string | null> {
  const { data, error } = await supabase.from("connections").select("provider, status, scopes, account_ref").eq("client_id", client);
  if (error) throw dbFailure(error, "check the connections");
  if (emailSenderChoices(data ?? []).some((choice) => choice.provider === provider)) return null;
  return `Connect ${EMAIL_PROVIDER_WORDS[provider] ?? provider} first, then choose it here.`;
}

/** Which connected account sends the client's engine email (messaging_settings.email_provider; Task 5's column and grant). */
export async function setEmailProvider(input: { client_id: number; provider: string }): Promise<ActionResult<{ provider: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(emailProviderSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const problem = await emailProviderProblem(supabase, data.client_id, data.provider);
    if (problem) throw invalid({ provider: problem });
    await writeSettings(supabase, data.client_id, { email_provider: data.provider });
    return { ok: true, data: { provider: data.provider } };
  });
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
    // "Text through" (Task 70); left out keeps the provider. Telnyx joins with Task 59.
    sms_provider: z.enum(["twilio", "ghl"], "Choose how texts go out").optional(),
    // "Send email through" (Task 58); left out keeps the sender. Only an account that can send now (setEmailProvider's check).
    email_provider: z.enum(EMAIL_PROVIDERS, "Choose how email goes out").optional(),
    // "AI spending cap" (Task 33): the cost guard on Trifecta's AI key, each month, in cents; left out keeps it. $10,000 at most [A].
    ai_monthly_cap_cents: z.int("Enter an amount in dollars, like 20.00").min(0, "Use $0 or more").max(1_000_000, "Use $10,000 or less").optional(),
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
  sms_provider?: string;
  email_provider?: string;
  ai_monthly_cap_cents?: number;
}): Promise<ActionResult<{ client_id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(rulesSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    if (data.sms_provider === "twilio") {
      // credit-repair clients text through GoHighLevel only (gate 2a, F rule 14); Ruling EN962: a funding account may choose Twilio
      const { data: row, error } = await supabase.from("clients").select("pack_key").eq("id", data.client_id).maybeSingle();
      if (error) throw dbFailure(error, "check the client");
      if (twilioOff(row?.pack_key ?? null)) throw invalid({ sms_provider: "This client texts through GoHighLevel only." });
    }
    const emailProblem = data.email_provider ? await emailProviderProblem(supabase, data.client_id, data.email_provider) : null;
    if (emailProblem) throw invalid({ email_provider: emailProblem });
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
      ...(data.sms_provider ? { sms_provider: data.sms_provider } : {}),
      ...(data.email_provider ? { email_provider: data.email_provider } : {}),
      ...(data.ai_monthly_cap_cents !== undefined && { ai_monthly_cap_cents: data.ai_monthly_cap_cents }),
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

// Task 100 fix round 1 (I6): Yelp asks businesses never to ask for reviews (S34), so a Yelp address is never the review link
const linksSchema = z.object({
  client_id: clientId,
  booking_url: messageLink,
  review_url: messageLink.refine((url) => !isYelpUrl(url), "Yelp asks businesses not to request reviews, so a Yelp link cannot be the review link. Use your Google review link."),
});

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

// ---------------------------------------------------------------- the client's own Authorize.net account (Task 41)

const ANET_BAD_VALUES =
  "Authorize.net did not accept these keys. Copy the API Login ID again and make a new Transaction Key, then try again. Sandbox keys work only on a sandbox setup.";
const ANET_NOT_ACTIVE = "Authorize.net says this account is not active. Fix it in Authorize.net, then connect again.";
const ANET_NO_DETAILS =
  "Authorize.net refused to show this account's transactions, which the app needs to confirm payments. Turn on the Transaction Details API in Authorize.net, then connect again.";
const ANET_NO_ANSWER = "Authorize.net did not answer. Try again in a minute.";
const ANET_NO_APP_URL = "This app's web address is not set up yet, so Authorize.net cannot be connected. Ask whoever runs the app.";

const anetConnectSchema = z.object({
  client_id: clientId,
  api_login_id: z.string("Paste the API Login ID").trim().regex(API_LOGIN_ID, "Paste the API Login ID: up to 25 letters and digits"),
  transaction_key: z.string("Paste the Transaction Key").trim().regex(TRANSACTION_KEY, "Paste the Transaction Key: 16 letters and digits"),
  signature_key: z.string("Paste the Signature Key").trim().regex(SIGNATURE_KEY, "Paste the Signature Key: letters and digits only"),
});

// An Authorize.net refusal in words; the code is logged with the client's id only, never a key.
function anetFailed(error: unknown, client: number, what: string): never {
  const code = error instanceof ProviderError ? error.code : "UNEXPECTED";
  console.error(`authorize.net: ${what}`, { code, clientId: client });
  throw fail(code === "ANET_E00007" ? ANET_BAD_VALUES : code === "ANET_E00008" ? ANET_NOT_ACTIVE : code === "ANET_E00011" ? ANET_NO_DETAILS : ANET_NO_ANSWER);
}

/**
 * Connects the client's own Authorize.net account (Ruling EN192 5, 6) with its API Login ID, Transaction Key and Signature Key: the keys
 * must work and the transactions must be readable (task-41-verify.md rows 22, 47), else nothing is stored. Then the two keys go to Vault
 * (the Login ID is the connection's account_ref), our webhook is made in the client's account for this connection's own address (rows
 * 25-28; when Authorize.net refuses it, the answer holds the address to add by hand), the connection is marked connected (audited with
 * this member) with its daily check due now (Task 92-4: missed payments applied), Authorize.net becomes the default payment provider
 * when the default was Manual, and steps held for it go on. The keys are never returned or logged.
 */
export async function connectAuthorizeNet(input: { client_id: number; api_login_id: string; transaction_key: string; signature_key: string }): Promise<ActionResult<{ webhook: string | null; madeDefault: boolean }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(anetConnectSchema, input);
    const client = data.client_id;
    await requireClientAdmin(supabase, userId, client);
    const { data: row, error } = await supabase.from("clients").select("agencies!clients_agency_id_fkey(is_demo)").eq("id", client).maybeSingle();
    if (error) throw dbFailure(error, "check the client");
    if (row?.agencies?.is_demo) throw fail(CODE_MESSAGES.EN004!);
    try {
      appUrl("/");
    } catch {
      throw fail(ANET_NO_APP_URL);
    }
    const creds = { loginId: data.api_login_id, transactionKey: data.transaction_key, signatureKey: data.signature_key };
    try {
      await checkKeys(creds);
    } catch (failure) {
      return anetFailed(failure, client, "check the keys");
    }

    // review C6: another account than before: its keys are read now (the new ones replace them below), and our webhook leaves the old
    // account once the new keys are stored and the connection saved (Task 41 re-review: a failed store keeps the old webhook working).
    // Task 92 (C06): a connection made before Task 92 (no key yet) has its webhook at the old numbered address; in the same account it
    // leaves the same way, with the keys just checked
    const db = clientDb(client);
    const before = await anetConnection(db);
    let oldAccount: { creds: Awaited<ReturnType<typeof anetCredentials>>; hook: string } | null = null;
    if (before?.account_ref && before.account_ref !== creds.loginId) {
      try {
        oldAccount = { creds: await anetCredentials(db, { stopped: true }), hook: anetHookUrlOf(before) };
      } catch (failure) {
        console.error("authorize.net: old webhook not removed", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId: client });
      }
    } else if (before && !before.hook_key) oldAccount = { creds, hook: anetHookUrlOf(before) };

    // the row with the secret's name and the address's random key (Task 92, C06: made on the first connect and kept, so the address
    // never changes; a new row stays 'pending' until the end, and its delete removes the secret), then the keys
    const secretName = `conn_authorize_net_${client}`;
    const hookKey = before?.hook_key ?? randomBytes(24).toString("base64url");
    const named = await db.upsert("connections", { provider: "authorize_net", vault_secret_name: secretName, hook_key: hookKey }, { onConflict: "client_id,provider" }).select("id").single();
    if (named.error) throw dbFailure(named.error, "connect Authorize.net");
    const stored = await db.rpc("connection_secret_store", { p_name: secretName, p_secret: storedKeys(creds) });
    if (stored.error) throw dbFailure(stored.error, "connect Authorize.net");
    const hookUrl = anetHookUrl(hookKey);
    let byHand: string | null = null;
    try {
      await ensureAnetWebhook(creds, hookUrl);
    } catch (failure) {
      console.error("authorize.net: webhook not made", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId: client });
      byHand = hookUrl;
    }
    // Task 92-4 (C03): the daily check runs at once with no cursor, so what the webhook missed in the last 30 days is applied (a check
    // already running under the old lease saves nothing)
    const connected = await db
      .update("connections", { status: "connected", account_ref: creds.loginId, last_error_code: null, connected_by: userId, next_poll_at: new Date().toISOString(), poll_cursor: null, poll_locked_until: null })
      .eq("provider", "authorize_net");
    if (connected.error) throw dbFailure(connected.error, "connect Authorize.net");
    if (oldAccount) {
      try {
        await removeAnetWebhook(oldAccount.creds, oldAccount.hook);
      } catch (failure) {
        console.error("authorize.net: old webhook not removed", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId: client });
      }
    }

    // the default payment provider when it was Manual (or never set): an owner's other choice is never changed
    // (review M1: the answer says when it switched)
    const made = await db.upsert("payment_settings", { default_provider: "authorize_net" }, { onConflict: "client_id", ignoreDuplicates: true }).select("client_id");
    const chosen = made.error ? made : await db.update("payment_settings", { default_provider: "authorize_net" }).eq("default_provider", "manual").select("client_id");
    if (chosen.error) console.error("authorize.net: not made the default", { code: `DB_${chosen.error.code}`, clientId: client }); // the owner can choose it
    const madeDefault = !chosen.error && ((made.data?.length ?? 0) > 0 || (chosen.data?.length ?? 0) > 0);
    const woken = await db.rpc("engine_connection_restored", { p_provider: "authorize_net" });
    if (woken.error) console.error("authorize.net: held runs not woken", { code: `DB_${woken.error.code}`, clientId: client }); // they go on when their hold ends
    return { ok: true, data: { webhook: byHand, madeDefault } };
  });
}

// ---------------------------------------------------------------- the client's own Calendly account (Task 48)

/**
 * Task 92 (C79; fix round 3, R1-m2): the Calendly connection's lease (poll_locked_until, the daily check's own) for 120 s, taken only when
 * free or run out, in one statement. "busy" when another connect, a Disconnect or the daily check holds it; "none" when there is no row.
 */
async function calendlyLease(db: ScopedDb): Promise<{ lease: string; status: string; hook_key: string | null } | "busy" | "none"> {
  const lease = new Date(Date.now() + 120_000).toISOString();
  const taken = await db
    .update("connections", { poll_locked_until: lease })
    .eq("provider", "calendly")
    .or(`poll_locked_until.is.null,poll_locked_until.lte.${new Date().toISOString()}`)
    .select("status, hook_key");
  if (taken.error) throw dbFailure(taken.error, "take the Calendly lease");
  const row = taken.data?.[0] as { status: string; hook_key: string | null } | undefined;
  if (row) return { lease, ...row };
  const there = await db.select("connections", "id").eq("provider", "calendly").maybeSingle();
  if (there.error) throw dbFailure(there.error, "take the Calendly lease");
  return there.data ? "busy" : "none";
}

const CALENDLY_BAD_TOKEN = "Calendly did not accept this token. Make a new personal access token in Calendly and paste it again.";
const CALENDLY_NO_ANSWER = "Calendly did not answer. Try again in a minute.";
const CALENDLY_NO_APP_URL = "This app's web address is not set up yet, so Calendly cannot be connected. Ask whoever runs the app.";
const CALENDLY_CONNECTED = "Calendly connected. New bookings come in within a minute.";
const CALENDLY_BUSY = "Calendly is being connected or checked right now. Try again in a minute.";
const CALENDLY_DISCONNECTED = "Calendly was disconnected while it was being connected. Press Connect again.";
// the card's own words for it, without "so no bookings come in" (nothing came in yet)
const CALENDLY_NO_WEBHOOK = "Calendly would not add the webhook. Webhooks need a paid Calendly plan: check it, then connect again.";
const CALENDLY_NO_WEBHOOK_KEPT = "Calendly would not add the webhook for this token, so nothing changed: bookings keep coming in as before. Webhooks need a paid Calendly plan.";

const calendlySchema = z.object({
  client_id: clientId,
  token: z
    .string("Paste the personal access token")
    .trim()
    .min(20, "Paste the whole personal access token")
    .max(CALENDLY_TOKEN_MAX, "That is longer than a Calendly token. Paste the token only.")
    .regex(CALENDLY_TOKEN, "Paste the token only, with no spaces"),
});

/**
 * Connects the client's own Calendly account (engine Task 48) with a personal access token an owner or admin pastes: Calendly must take
 * it (GET /users/me), else nothing is stored. Our webhook (the token's own bookings, invitee.created and invitee.canceled) is made for this
 * connection's address (its kept random key) with a new signing key; the token, the key and the webhook's URI go to Vault; the connection
 * is marked connected (account_ref: the Calendly user's URI) with its daily check due in a day; only then does the webhook made before
 * leave Calendly (fix round 1, M1). When Calendly refuses the webhook (a Free plan), a working connection is left as it was, and any other
 * says so (CALENDLY_WEBHOOK_REFUSED). The token is never returned or logged. Task 92 (C79, Task 48 review M2): the connect holds the
 * connection's lease (poll_locked_until, the daily check's own) from before it reads the saved webhook until it ends, so a second press in
 * another tab is refused before it reaches Calendly, and no two connects can leave Vault with a key no live subscription uses.
 */
export async function connectCalendly(input: { client_id: number; token: string }): Promise<ActionResult<{ message: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(calendlySchema, input);
    const client = data.client_id;
    await requireClientAdmin(supabase, userId, client);
    const { data: row, error } = await supabase.from("clients").select("agencies!clients_agency_id_fkey(is_demo)").eq("id", client).maybeSingle();
    if (error) throw dbFailure(error, "check the client");
    if (row?.agencies?.is_demo) throw fail(CODE_MESSAGES.EN004!);
    try {
      appUrl("/");
    } catch {
      throw fail(CALENDLY_NO_APP_URL);
    }
    const failed = (failure: unknown, what: string, words: string): never => {
      console.error(`calendly: ${what}`, { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId: client });
      throw fail(words);
    };
    let me: Awaited<ReturnType<typeof calendlyMe>>;
    try {
      me = await calendlyMe(data.token);
    } catch (failure) {
      return failed(failure, "check the token", failure instanceof ProviderError && failure.status === 401 ? CALENDLY_BAD_TOKEN : CALENDLY_NO_ANSWER);
    }

    // C79: the row (a first connect makes it, 'pending' until the end), then its lease, taken only when free or run out, in one statement
    const db = clientDb(client);
    const secretName = calendlySecretName(client);
    const made = await db
      .upsert("connections", { provider: "calendly", vault_secret_name: secretName }, { onConflict: "client_id,provider", ignoreDuplicates: true })
      .select("id");
    if (made.error) throw dbFailure(made.error, "connect Calendly");
    const was = await calendlyLease(db);
    if (was === "busy" || was === "none") throw fail(CALENDLY_BUSY); // "none": a Disconnect deleted the row made just above
    const lease = was.lease;
    try {
      // the address's random key (fix round 1, I1): made on the first connect and kept on every reconnect, so the address never changes
      const hookKey = was.hook_key ?? randomBytes(24).toString("base64url");
      const before = await calendlySecret(db, client);
      const named = await db.update("connections", { vault_secret_name: secretName, hook_key: hookKey }).eq("provider", "calendly").select("id");
      if (named.error) throw dbFailure(named.error, "connect Calendly");
      // review m8: a Disconnect in another tab since the lease was taken deleted the row; stop before anything reaches Calendly or Vault
      if (!named.data?.length) throw fail(CALENDLY_BUSY);
      const signingKey = randomBytes(32).toString("base64url");
      let webhook: string;
      try {
        webhook = await addCalendlyWebhook(data.token, me, calendlyHookUrl(hookKey), signingKey);
      } catch (failure) {
        // a connection that is working stays as it is, with its webhook and key (M1); any other is marked so the card says why
        if (was.status !== "connected") {
          const refused = failure instanceof ProviderError && failure.status === 403;
          const marked = await db.update("connections", { status: "invalid", last_error_code: "CALENDLY_WEBHOOK_REFUSED", connected_by: userId }).eq("provider", "calendly");
          if (marked.error) console.error("calendly: not marked", { code: `DB_${marked.error.code}`, clientId: client });
          return failed(failure, "webhook not made", refused ? CALENDLY_NO_WEBHOOK : CALENDLY_NO_ANSWER);
        }
        // re-review N1: the daily check runs within a minute, so a kept webhook that is no longer active is said at once
        const soon = await db.update("connections", { next_poll_at: new Date().toISOString() }).eq("provider", "calendly");
        if (soon.error) console.error("calendly: check not brought forward", { code: `DB_${soon.error.code}`, clientId: client });
        return failed(failure, "webhook not made", failure instanceof ProviderError && failure.status === 403 ? CALENDLY_NO_WEBHOOK_KEPT : CALENDLY_NO_ANSWER);
      }
      const stored = await db.rpc("connection_secret_store", { p_name: secretName, p_secret: JSON.stringify({ token: data.token, signingKey, webhook }) });
      if (stored.error) throw dbFailure(stored.error, "connect Calendly");
      const connected = await db
        .update("connections", { status: "connected", account_ref: me.user, last_error_code: null, connected_by: userId, next_poll_at: new Date(Date.now() + calendlyWebhookPoll.everyMs).toISOString() })
        .eq("provider", "calendly")
        .select("id");
      if (connected.error) throw dbFailure(connected.error, "connect Calendly");
      // fix round 3 (R1-m2): the row went while Calendly answered (a Disconnect that found the lease run out): the token just stored has
      // no connection behind it, so it goes, and so does the new webhook (best effort); the owner is told to connect again
      if (!connected.data?.length) {
        const dropped = await db.rpc("connection_secret_drop", { p_name: secretName });
        if (dropped.error) console.error("calendly: orphan token not deleted", { code: `DB_${dropped.error.code}`, clientId: client });
        try {
          await removeCalendlyWebhook(data.token, webhook);
        } catch (failure) {
          console.error("calendly: new webhook not removed", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId: client });
        }
        throw fail(CALENDLY_DISCONNECTED);
      }
      // M1: the webhook made before goes only now, when the new one is made and saved (best effort; for the same account and address
      // Calendly's 409 path above has replaced it already, and this answers 404, which is nothing to do)
      if (before?.webhook && before.webhook !== webhook) {
        try {
          await removeCalendlyWebhook(before.token, before.webhook);
        } catch (failure) {
          console.error("calendly: old webhook not removed", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId: client });
        }
      }
      return { ok: true, data: { message: CALENDLY_CONNECTED } };
    } finally {
      // the lease goes whatever happened, but only this connect's own (a poll that took it after it ran out keeps its own)
      const freed = await db.update("connections", { poll_locked_until: null }).eq("provider", "calendly").eq("poll_locked_until", lease);
      if (freed.error) console.error("calendly: lease not let go", { code: `DB_${freed.error.code}`, clientId: client }); // it runs out
    }
  });
}
