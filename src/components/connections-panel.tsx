import { ChevronDown } from "lucide-react";
import { AuthorizeNetConnect, CalendlyConnect, DisconnectControl, StripeConnect } from "@/components/connection-controls";
import { ConnectInvite, type InviteView } from "@/components/connect-invite";
import { AlertClientForm, GoogleConnect } from "@/components/google-connect";
import { CONNECTOR_CARDS, type ConnectorCard } from "@/lib/automation/catalog";
import { GhlTextingControls } from "@/components/ghl-texting-card";
import { ResendControls } from "@/components/resend-card";
import { NumberCallSettings } from "@/components/phone-number-settings";
import { TwilioControls } from "@/components/twilio-card";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { GHL_INVALID_WORDS, ghlTextingMissing } from "@/lib/connectors/ghl-sms/spec";
import { ANET_INVALID_WORDS, ANET_WEBHOOK_INACTIVE, ANET_WEBHOOK_INACTIVE_STATUS, ANET_WEBHOOK_INACTIVE_WORDS } from "@/lib/connectors/authorizenet/spec";
import { CALENDLY_INVALID_WORDS, CALENDLY_TEXTS } from "@/lib/connectors/calendly/spec";
import { allowedLine, INVALID_WORDS as GOOGLE_INVALID_WORDS, notAllowedLine } from "@/lib/connectors/google/spec";
import { RESEND_INVALID_WORDS } from "@/lib/connectors/resend/spec";
import { STRIPE_INVALID_WORDS } from "@/lib/connectors/stripe/spec";
import { A2P_STATUS_WORDS, type A2pStatus } from "@/lib/connectors/twilio/a2p-checks";
import { CALLS_BILLED, type NumberCalls, textBackLine, TWILIO_INVALID_WORDS } from "@/lib/connectors/twilio/spec";

// The connection cards of a client's Connections page (engine Task 15), one per CONNECTOR_CARDS entry: its status in words, what it does,
// who bills for it, and what must happen first. Every member sees them; owners and admins also get a card's own connect button (Google,
// Task 20; Twilio's fields and buttons, Task 27; Stripe's connect and every Disconnect, Task 26; "Send an invite link" on Google and Stripe, Task 69; Authorize.net's three keys, Task 41; Calendly's token, Task 48). What can be changed for webhooks lives in the cards below them. A card whose
// hiddenForPacks holds the client's pack is not shown (Twilio for funding and credit repair, whose texts go through GoHighLevel only).

type Connection = { provider: string; status: string; last_error_code?: string | null; scopes?: string[]; account_ref?: string | null };
// numbers: the client's Twilio numbers that text through Trifecta (phone_numbers), shown to every member; a2p: its A2P status through
// Twilio (Task 29), in words for every member; ghl: the core GHL connection's status ("none" without one) and whether this client's own
// GoHighLevel campaign is confirmed (Task 70); calls: each Twilio number's call settings (Task 83), for every member in words and for
// owners and admins as a form while Twilio is connected; business: the client's name, which the usual voicemail greeting says;
// lastBooking: when the newest Calendly booking came in, in words in the client's zone, or null for none yet (Task 48); invites: the
// newest invite link per provider, in words, for owners and admins (Task 69)
type Facts = {
  connections: Connection[];
  endpoints: { direction: string; enabled: boolean }[];
  numbers?: string[];
  packKey?: string | null;
  a2p?: A2pStatus;
  ghl?: { sync: string; a2p: boolean };
  calls?: NumberCalls[];
  business?: string;
  lastBooking?: string | null;
  invites?: Partial<Record<"google" | "stripe", InviteView>>;
};
const INVALID_WORDS: Readonly<Record<string, string>> = { ...GOOGLE_INVALID_WORDS, ...TWILIO_INVALID_WORDS, ...GHL_INVALID_WORDS, ...RESEND_INVALID_WORDS, ...STRIPE_INVALID_WORDS, ...ANET_INVALID_WORDS, ...CALENDLY_INVALID_WORDS };

// What stops after a Disconnect, asked before it (Google and Stripe, Task 26; Authorize.net, Task 41). Twilio and Resend ask in their own controls.
const DISCONNECT_QUESTIONS: Readonly<Record<string, string>> = {
  google: "Disconnect Google? Workflow email through Gmail and calendar bookings stop until it is connected again.",
  stripe: "Disconnect Stripe? Payment links and invoices stop until it is connected again. Your payments stay in your Stripe account.",
  authorize_net: "Disconnect Authorize.net? Payment links and invoices stop until it is connected again. Your payments stay in your Authorize.net account.",
  calendly: "Disconnect Calendly? New bookings stop coming in. Appointments already here stay.",
};

// The status chip's colour: a working connection, one that needs a person (stopped, or waiting for DNS), or none yet. Always with words.
const statusTone = (status: string): ChipTone => (status === "Connected" ? "success" : status === "Not connected" ? "neutral" : "warning");

// Task 96f (direction §3.5): a card whose controls take credentials (Twilio's SID and token, Resend's key, Authorize.net's keys) keeps them
// closed until the owner asks: "Connect Twilio" (or "Manage Twilio" once there is a connection) opens them. Native <details>: keyboard
// operable, and it stays open through the page's refresh after a save, so the next step (numbers, DNS records) is where the owner is.
function Controls({ label, connected, children }: { label: string; connected: boolean; children: React.ReactNode }) {
  return (
    <details className="group mt-1">
      <summary className="inline-flex h-9 cursor-pointer list-none items-center gap-1.5 rounded-md border bg-card px-3 text-sm font-medium shadow-xs hover:bg-accent [&::-webkit-details-marker]:hidden">
        {connected ? `Manage ${label}` : `Connect ${label}`}
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <div className="mt-4 border-t pt-4">{children}</div>
    </details>
  );
}

// A webhook card counts as connected while the client has a switched-on webhook that way; any other card follows its connection row. A
// connection the provider stopped says so plainly (INVALID_WORDS), never with its code.
function cardStatus(card: ConnectorCard, facts: Facts): string {
  if (isWebhookCard(card)) {
    const direction = card.key === "webhooks_in" ? "in" : "out";
    return facts.endpoints.some((e) => e.direction === direction && e.enabled) ? "Connected" : "Not connected";
  }
  const connection = connectionOf(card, facts);
  if (connection?.status === "connected") return webhookInactive(card, connection) ? ANET_WEBHOOK_INACTIVE_STATUS : "Connected";
  // Resend (Task 58): the key is saved and the domain waits for its DNS records (EN138)
  if (connection?.status === "pending" && card.key === "resend") return "Waiting for the domain to be verified";
  if (connection?.status !== "invalid") return "Not connected";
  const code = connection.last_error_code ?? "";
  return Object.hasOwn(INVALID_WORDS, code) ? INVALID_WORDS[code]! : "Needs reconnecting";
}
const connectionOf = (card: ConnectorCard, facts: Facts) => facts.connections.find((c) => c.provider === card.key);
// Task 92-4 (C03): Authorize.net's daily check could not put the webhook right; the connection still works
const webhookInactive = (card: ConnectorCard, connection: Connection | undefined) =>
  card.key === "authorize_net" && connection?.status === "connected" && connection.last_error_code === ANET_WEBHOOK_INACTIVE;

// What must happen first for a webhook card; any other card says it in its own outsideWait.
const ADD_A_WEBHOOK = "First: add one under Webhooks below. Nothing outside this app needs to happen.";
const isWebhookCard = (card: ConnectorCard) => card.key === "webhooks_in" || card.key === "webhooks_out";

// `alerts` (Task 21): whether this client sends the agency's daily "Workflow failing" emails, and whether the member is the agency's owner
// (the only one who can choose it). Nothing shows to anyone else while another client sends them.
type Alerts = { chosen: boolean; owner: boolean };
const ALERTS_WORDS =
  "When a workflow needs a person, the agency's owners and admins get one email a day about it. On the 2nd of each month, the owners get every client's monthly results from it too, so its Sent folder holds every client's numbers.";

export function ConnectionsPanel({ facts, clientId, admin, alerts }: { facts: Facts; clientId: number; admin: boolean; alerts?: Alerts }) {
  return (
    <>
      <ConnectionCards facts={facts} clientId={clientId} admin={admin} />
      {alerts && (alerts.chosen || alerts.owner) && (
        <section aria-labelledby="alerts-title" className="card flex min-w-0 flex-col gap-2 p-5">
          <h2 id="alerts-title" className="section-title">Agency alerts and monthly results</h2>
          <p className="text-sm">{alerts.chosen ? "The agency's alert emails and the monthly results go out from this client's email." : ALERTS_WORDS}</p>
          {alerts.chosen && <p className="meta">{ALERTS_WORDS}</p>}
          {!alerts.chosen && <AlertClientForm clientId={clientId} />}
        </section>
      )}
    </>
  );
}

function ConnectionCards({ facts, clientId, admin }: { facts: Facts; clientId: number; admin: boolean }) {
  return (
    <ul aria-label="Connections" className="flex flex-col gap-3">
      {CONNECTOR_CARDS.filter((card) => !(facts.packKey && card.hiddenForPacks?.includes(facts.packKey))).map((card) => {
        const status = cardStatus(card, facts);
        const first = card.outsideWait ?? (isWebhookCard(card) ? ADD_A_WEBHOOK : null);
        const connection = connectionOf(card, facts);
        const connected = card.key === "google" && connection?.status === "connected";
        const allowed = connected ? allowedLine(connection.scopes ?? []) : null;
        const notAllowed = connected ? notAllowedLine(connection.scopes ?? []) : null;
        // GoHighLevel texting: one sentence on what is still missing, for every member (Task 70)
        const ghlFacts = { ghl: facts.ghl?.sync ?? "none", texting: connection ? { status: connection.status, code: connection.last_error_code ?? null } : null, a2p: facts.ghl?.a2p ?? false };
        const missing = card.key === "ghl" && connection?.status !== "invalid" ? ghlTextingMissing(ghlFacts) : null; // invalid: the status line says it
        return (
          <li key={card.key} className="card flex min-w-0 flex-col gap-2 p-5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 className="section-title">{card.label}</h2>
              <Chip tone={statusTone(status)} dot>{status}</Chip>
            </div>
            <p className="max-w-prose text-sm">{card.does}</p>
            {allowed && <p className="text-sm">{allowed}</p>}
            {notAllowed && <p className="text-sm">{notAllowed}</p>}
            {card.key === "calendly" && connection?.status === "connected" && (
              <p className="text-sm">{facts.lastBooking ? <><span className="font-medium">Last booking received</span> {facts.lastBooking}</> : "Waiting for the first booking."}</p>
            )}
            {card.key === "calendly" && <p className="meta">{CALENDLY_TEXTS}</p>}
            {webhookInactive(card, connection) && <p className="text-sm">{ANET_WEBHOOK_INACTIVE_WORDS}</p>}
            {card.billedBy && <p className="meta">{card.billedBy}</p>}
            {first && <p className="meta">{first}</p>}
            {card.key === "twilio" && facts.numbers && facts.numbers.length > 0 && <p className="text-sm">Numbers texting through Trifecta: {facts.numbers.join(", ")}</p>}
            {card.key === "twilio" && connection && <p className="text-sm">Texting registration (A2P): {A2P_STATUS_WORDS[facts.a2p ?? "not_started"]}</p>}
            {card.key === "twilio" && <p className="meta">{CALLS_BILLED}</p>}
            {card.key === "twilio" && <p className="meta">{textBackLine(facts.business ?? "")}</p>}
            {card.key === "twilio" &&
              connection &&
              facts.calls?.map((n) => (
                <NumberCallSettings key={n.id} clientId={clientId} number={n} business={facts.business ?? ""} admin={admin && connection.status === "connected"} />
              ))}
            {missing && <p className="text-sm">Still needed: {missing}</p>}
            {card.key === "resend" && connection?.account_ref && <p className="text-sm [overflow-wrap:anywhere]">Sends from {connection.account_ref}</p>}
            {card.key === "google" && admin && <GoogleConnect clientId={clientId} again={!!connection} />}
            {card.key === "stripe" && admin && <StripeConnect clientId={clientId} again={!!connection} />}
            {(card.key === "google" || card.key === "stripe") && admin && (
              <ConnectInvite clientId={clientId} provider={card.key} label={card.label} invite={facts.invites?.[card.key] ?? null} />
            )}
            {card.key === "authorize_net" && admin && (
              <Controls label={card.label} connected={!!connection}>
                <AuthorizeNetConnect clientId={clientId} again={!!connection} />
              </Controls>
            )}
            {card.key === "calendly" && admin && (
              <Controls label={card.label} connected={!!connection}>
                <CalendlyConnect clientId={clientId} again={!!connection} />
              </Controls>
            )}
            {admin && Object.hasOwn(DISCONNECT_QUESTIONS, card.key) && (
              <DisconnectControl clientId={clientId} provider={card.key} name={card.label} connected={!!connection} question={DISCONNECT_QUESTIONS[card.key]!} />
            )}
            {card.key === "ghl" && admin && ghlFacts.ghl === "connected" && (
              <GhlTextingControls clientId={clientId} connection={connection ? (connection.status === "connected" ? "connected" : "invalid") : null} a2p={ghlFacts.a2p} />
            )}
            {card.key === "resend" && admin && (
              <Controls label={card.label} connected={!!connection}>
                <ResendControls clientId={clientId} connection={(connection?.status as "connected" | "invalid" | "pending" | undefined) ?? null} />
              </Controls>
            )}
            {card.key === "twilio" && admin && (
              <Controls label={card.label} connected={!!connection}>
                <TwilioControls clientId={clientId} connection={(connection?.status as "connected" | "invalid" | "pending" | undefined) ?? null} />
              </Controls>
            )}
          </li>
        );
      })}
    </ul>
  );
}
