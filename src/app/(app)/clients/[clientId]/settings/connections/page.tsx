import { BusinessProfile } from "@/components/business-profile";
import type { InviteView } from "@/components/connect-invite";
import { ConnectionsPanel } from "@/components/connections-panel";
import { type LeadSourceRow, LeadSources } from "@/components/lead-sources";
import { MessageLinksForm, PauseWorkflowsForm, type SendingRules, SendingRulesForm } from "@/components/sending-rules-form";
import { type EndpointRow, WebhookEndpoints } from "@/components/webhook-endpoints";
import { appUrl } from "@/lib/app-url";
import { isStatusOnly } from "@/lib/automation/content";
import { deliveryWords, leadSourceStatus } from "@/lib/automation/describe";
import { type AuthMode, mappingSchema, PRESETS } from "@/lib/automation/webhooks";
import { GOOGLE_SCOPES, googleReturnNotice, locationNote } from "@/lib/connectors/google/spec";
import { formatDateTime } from "@/lib/format";
import { stripeReturnNotice } from "@/lib/connectors/stripe/spec";
import { EMAIL_PROVIDER_WORDS, emailSenderChoices } from "@/lib/connectors/resend/spec";
import { A2P_STATUSES, type A2pStatus } from "@/lib/connectors/twilio/a2p-checks";
import { getClient, getClientPowers, getUserId, one, parseId, row, rows } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";

export const metadata = { title: "Connection settings" };

// The tools on "Bring in leads from other tools" (Tasks 45, 47), in this order; each is a preset in PRESETS.
const LEAD_SOURCE_PRESETS = ["zapier", "make", "n8n", "google_ads"] as const;

const isA2pStatus = (value: string): value is A2pStatus => (A2P_STATUSES as readonly string[]).includes(value);

// A client's connections (engine Task 15): the connection cards, its webhooks, its sending rules, pausing its workflows, and the links its
// messages carry. Every member who reaches the client reads all of it; owners and admins change it (EF21). The Google sign-in comes back
// here with ?connected=google or ?error=<kind> (Task 20), Stripe with ?connected=stripe or ?error=stripe_<kind> (Task 26): the words for it
// are shown at the top, and any other value shows nothing.

// The newest invite link of a provider (Task 69) in words, in the client's zone; a cancelled one says nothing (the card then offers a new one).
type InviteRow = { id: number; created_at: string; expires_at: string; used_at: string | null; revoked_at: string | null; account_ref: string | null };
// connected: the provider's connection is connected now, so an invite with no account noted (a rare failed note, review M2) still says so.
function inviteView(row: InviteRow | undefined, timeZone: string, connected: boolean): InviteView | undefined {
  if (!row || row.revoked_at) return undefined;
  const day = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone }).format(new Date(iso));
  if (row.used_at) {
    const line = row.account_ref
      ? `Connected through the invite on ${day(row.used_at)} (${row.account_ref}).`
      : connected
        ? `Connected through the invite on ${day(row.used_at)}.`
        : `The invite was opened on ${day(row.used_at)} but did not connect. Send a new one.`;
    return { id: row.id, line, open: false };
  }
  if (Date.parse(row.expires_at) <= Date.now()) return { id: row.id, line: `The invite sent on ${day(row.created_at)} ran out without being used.`, open: false };
  return { id: row.id, line: `Invite sent on ${day(row.created_at)}, not used yet. It works until ${day(row.expires_at)}.`, open: true };
}

// The defaults the gate reads when a client has no sending settings yet (messaging_settings' column defaults).
const DEFAULT_RULES: SendingRules = { quiet_start: "09:00", quiet_end: "20:00", sunday_start: "12:00", marketing_sms_per_day: 3, sms_per_day: 5, hold_all: false, held_workflow_ids: [], sms_provider: "twilio", email_provider: null, ai_cap_cents: 2_000 };

// The address senders post to, or null while APP_URL is not set (the card says so).
const addressOf = (publicId: string) => {
  try {
    return appUrl(`/api/hooks/in/${publicId}`);
  } catch {
    return null;
  }
};

export default async function ConnectionsPage({ params, searchParams }: PageProps<"/clients/[clientId]/settings/connections">) {
  const clientId = parseId((await params).clientId);
  const query = await searchParams;
  const returned = googleReturnNotice(query) ?? stripeReturnNotice(query); // Google (Task 20) or Stripe (Task 26) sent the owner back
  const supabase = await createServerSupabase();
  const [client, powers, userId, links, connections, endpoints, settings, workflows, numbers, ghl, locations, booking, invites] = await Promise.all([
    getClient(clientId),
    getClientPowers(clientId),
    getUserId(),
    // the agency's alert client (Task 21): its foreign key names the embed, alert_client_id being a second link between the two tables
    supabase.from("clients").select("booking_url, review_url, agency_id, agencies!clients_agency_id_fkey(alert_client_id)").eq("id", clientId).maybeSingle(),
    supabase.from("connections").select("provider, status, last_error_code, scopes, account_ref").eq("client_id", clientId),
    supabase
      .from("webhook_endpoints")
      .select("id, name, direction, public_id, url_domain, enabled, last_delivery_at, last_status, lead_source, mapping, preset, auth_mode, header_name, payload_key_path, id_path, field_list")
      .eq("client_id", clientId)
      .order("name")
      .order("id"),
    supabase
      .from("messaging_settings")
      .select("quiet_start, quiet_end, sunday_start, marketing_sms_per_day, sms_per_day, holds, paused_reason, a2p_status, a2p_provider, sms_provider, email_provider, ai_monthly_cap_cents")
      .eq("client_id", clientId)
      .maybeSingle(),
    // live and in Deleted: a held workflow in Deleted keeps its hold (saveSendingRules), and the form says so (final review C-I1)
    supabase.from("workflows").select("id, name, deleted_at").eq("client_id", clientId).order("name").order("id"),
    // the client's Twilio numbers (Task 27) and their call settings (Task 83)
    supabase.from("phone_numbers").select("id, e164, voice_on, forward_to, ring_seconds, voicemail_greeting, record_calls, record_notice, transcribe_calls").eq("client_id", clientId).order("e164"),
    // the core GHL connection, which GoHighLevel texting rides on (Task 70)
    supabase.from("ghl_connections").select("status").eq("client_id", clientId).maybeSingle(),
    // the Business Profile locations whose reviews come in (Task 31)
    supabase.from("review_locations").select("location_ref, title, polled_at, note_code").eq("client_id", clientId).order("title").order("id"),
    // the newest booking Calendly brought in (Task 48), for the card's "Last booking received"
    supabase.from("appointments").select("created_at").eq("client_id", clientId).eq("source", "calendly").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    // the invite links (Task 69): owners and admins read them, anyone else reads none
    supabase.from("connect_invites").select("id, provider, created_at, expires_at, used_at, revoked_at, account_ref").eq("client_id", clientId).order("id", { ascending: false }).limit(20),
  ]);
  const admin = powers.admin;
  const numberRows = rows(numbers, "load the numbers");
  // Task R4b-3 re-review R-5: a healthcare (hipaa) pack, the test ai_step_facts and pack_hipaa use, so the transcript switch says why it is off
  const flags = client.pack_key
    ? (await supabase.from("packs").select("flags:definition->compliance_flags").eq("key", client.pack_key).eq("version", client.pack_version ?? 0).maybeSingle()).data
    : null;
  const hipaa = Array.isArray(flags?.flags) && flags.flags.includes("hipaa");
  // a Resend endpoint (Task 58) is the Resend card's own: made and kept by Connect, never listed or changed as a webhook
  const endpointRows = rows(endpoints, "load the webhooks").filter((e) => e.preset !== "resend");
  const connectionRows = rows(connections, "load the connections");
  // EN59: an outbound URL is a credential; members read its host, owners and admins the whole address through a definer
  const urls = new Map<number, string>();
  if (admin && endpointRows.some((e) => e.direction === "out")) {
    for (const u of rows(await supabase.rpc("webhook_endpoint_urls", { p_client_id: clientId }), "load the webhook addresses")) urls.set(u.id, u.url);
  }
  const s = row(settings, "load the sending rules");
  const holds = (s?.holds ?? {}) as { all?: unknown; workflows?: unknown };
  const rules: SendingRules = s
    ? {
        quiet_start: s.quiet_start.slice(0, 5),
        quiet_end: s.quiet_end.slice(0, 5),
        sunday_start: s.sunday_start.slice(0, 5),
        marketing_sms_per_day: s.marketing_sms_per_day,
        sms_per_day: s.sms_per_day,
        hold_all: holds.all === true,
        held_workflow_ids: Array.isArray(holds.workflows) ? holds.workflows.filter((id): id is number => typeof id === "number") : [],
        sms_provider: s.sms_provider,
        email_provider: s.email_provider,
        ai_cap_cents: s.ai_monthly_cap_cents,
      }
    : DEFAULT_RULES;
  // the AI spending cap's line (Task 33): this month's use, and the add-on's tier for owners and admins (ai_status); unread, no line
  const ai = await supabase.rpc("ai_status", { p_client_id: clientId });
  const aiStatus = ai.data as { addon: boolean; tier: string | null; used_microcents: number } | null;
  const aiUse = aiStatus ? { addon: aiStatus.addon, tier: aiStatus.tier, usedCents: Math.ceil(aiStatus.used_microcents / 1_000_000) } : null;
  // "Send email through" (Task 58): the accounts that can send now, each with its line; a stored sender that cannot send now is named too
  const emailChoices = emailSenderChoices(connectionRows);
  if (rules.email_provider && !emailChoices.some((c) => c.provider === rules.email_provider)) {
    emailChoices.push({ provider: rules.email_provider, line: `${EMAIL_PROVIDER_WORDS[rules.email_provider] ?? rules.email_provider} (not connected)` });
  }
  const allWorkflows = rows(workflows, "load the workflows");
  const live = allWorkflows.filter((w) => w.deleted_at === null).map(({ id, name }) => ({ id, name }));
  const heldInDeleted = allWorkflows.filter((w) => w.deleted_at !== null && rules.held_workflow_ids.includes(w.id)).map(({ id, name }) => ({ id, name }));
  const shown: EndpointRow[] = endpointRows.map((e) => {
    const own = mappingSchema.safeParse(e.mapping);
    const preset = PRESETS[e.preset ?? "generic"] ?? PRESETS.generic!;
    // {} is "use the preset's"; anything else that no longer reads is said, not hidden (the route then uses the usual names, no consent)
    const broken = !own.success && JSON.stringify(e.mapping) !== "{}";
    return {
      id: e.id,
      name: e.name,
      direction: e.direction === "out" ? "out" : "in",
      address: e.public_id ? addressOf(e.public_id) : null,
      host: e.url_domain, // EN60: the domain only (a host name can hold a token)
      url: urls.get(e.id) ?? null, // the full outbound address only to those who may change it
      enabled: e.enabled,
      lastDelivery: deliveryWords(e.last_delivery_at, e.last_status, client.timezone, e.direction === "out" ? "out" : "in"),
      leadSource: e.lead_source,
      mapping: own.success ? own.data : preset.mapping,
      mappingProblem: broken ? (own.error?.issues[0]?.message ?? "it does not read") : null,
      authMode: e.auth_mode as AuthMode,
      headerName: e.header_name,
      payloadKeyPath: e.payload_key_path,
      idPath: e.id_path,
      fieldList: e.field_list,
    };
  });
  // each tool's endpoint: the first one made with its preset, a switched-on one first
  const leadSources: LeadSourceRow[] = LEAD_SOURCE_PRESETS.map((key) => {
    const mine = endpointRows.filter((e) => e.direction === "in" && e.preset === key);
    const e = mine.find((m) => m.enabled) ?? mine[0];
    return {
      key,
      endpoint: e ? { id: e.id, address: e.public_id ? addressOf(e.public_id) : null, enabled: e.enabled } : null,
      status: e ? leadSourceStatus(e.last_delivery_at, e.last_status, client.timezone, { testField: PRESETS[key]!.test_path === "test" }) : null,
      headerName: PRESETS[key]!.header_name ?? null,
      sample: JSON.stringify(PRESETS[key]!.sample ?? {}, null, 2),
    };
  });
  const business = row(links, "load the message links");
  // the agency's owner chooses the client whose email sends the agency's daily "Workflow failing" alerts (Task 21)
  const role = business
    ? row(await supabase.from("agency_members").select("role").eq("agency_id", business.agency_id).eq("user_id", userId).maybeSingle(), "load your role")
    : null;
  const alerts = { chosen: one(business?.agencies)?.alert_client_id === clientId, owner: role?.role === "owner" };
  const google = connectionRows.find((c) => c.provider === "google");
  const lastBooking = row(booking, "load the last Calendly booking")?.created_at;
  const inviteRows = rows(invites, "load the invite links");
  const latestInvite = (provider: string) => inviteView(inviteRows.find((i) => i.provider === provider), client.timezone, connectionRows.some((c) => c.provider === provider && c.status === "connected"));
  const chosen = rows(locations, "load the Business Profile locations").map((l) => ({
    ref: l.location_ref,
    title: l.title,
    status: locationNote(l.note_code) ?? (l.polled_at ? `Last checked ${formatDateTime(l.polled_at, client.timezone)}` : "Not checked yet: the first check runs within about 5 minutes"),
  }));

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {returned && (
        <p role={returned.kind} className={`card max-w-3xl p-4 text-sm font-medium${returned.kind === "alert" ? " text-destructive" : ""}`}>
          {returned.text}
        </p>
      )}
      <ConnectionsPanel
        facts={{
          connections: connectionRows,
          endpoints: endpointRows,
          numbers: numberRows.map((n) => n.e164),
          calls: numberRows,
          business: client.name,
          lastBooking: lastBooking ? formatDateTime(lastBooking, client.timezone) : null,
          invites: { google: latestInvite("google"), stripe: latestInvite("stripe") },
          packKey: client.pack_key,
          hipaa,
          // the A2P status through Twilio (Task 29), in words for every member
          a2p: s?.a2p_provider === "twilio" && isA2pStatus(s.a2p_status) ? s.a2p_status : "not_started",
          // GoHighLevel texting (Task 70): the core connection and the owner's confirmation of this client's own campaign
          ghl: { sync: row(ghl, "load the GoHighLevel connection")?.status ?? "none", a2p: s?.a2p_provider === "ghl" && s.a2p_status === "approved" },
        }}
        clientId={clientId}
        admin={admin}
        alerts={alerts}
      />

      <LeadSources sources={leadSources} admin={admin} clientId={clientId} />

      <BusinessProfile clientId={clientId} admin={admin} allowed={google?.status === "connected" && !!google.scopes?.includes(GOOGLE_SCOPES.gbp)} chosen={chosen} />

      <section aria-labelledby="webhooks-title" className="card flex min-w-0 flex-col gap-3 p-5">
        <h2 id="webhooks-title" tabIndex={-1} className="section-title outline-none">Webhooks</h2>
        <p className="meta max-w-prose">
          Inbound webhooks take leads from forms and other tools; outbound ones send values workflows choose to a tool such as Zapier. Each is signed
          with its own secret.
        </p>
        <WebhookEndpoints
          endpoints={shown}
          admin={admin}
          clientId={clientId}
          presets={Object.entries(PRESETS).map(([key, preset]) => ({ key, label: preset.label }))}
          statusOnly={isStatusOnly(client.pack_key)}
        />
      </section>

      <section aria-labelledby="rules-title" className="card flex min-w-0 flex-col gap-3 p-5">
        <h2 id="rules-title" className="section-title">Sending rules</h2>
        {/* keyed by the providers: turning GoHighLevel texting on or verifying Resend changes them, and the selects must show it (Tasks 70, 58) */}
        <SendingRulesForm
          key={`${rules.sms_provider} ${rules.email_provider}`}
          clientId={clientId}
          rules={rules}
          emailChoices={emailChoices}
          workflows={live}
          heldInDeleted={heldInDeleted}
          admin={admin}
          statusOnly={isStatusOnly(client.pack_key)}
          aiUse={aiUse}
        />
      </section>

      <section aria-labelledby="pause-title" className="card flex min-w-0 flex-col gap-3 p-5">
        <h2 id="pause-title" className="section-title">Workflows for this client</h2>
        <PauseWorkflowsForm clientId={clientId} reason={s?.paused_reason ?? null} admin={admin} />
      </section>

      <section aria-labelledby="links-title" className="card flex min-w-0 flex-col gap-3 p-5">
        <h2 id="links-title" className="section-title">Links in messages</h2>
        <MessageLinksForm clientId={clientId} bookingUrl={business?.booking_url ?? null} reviewUrl={business?.review_url ?? null} admin={admin} />
      </section>
    </div>
  );
}
