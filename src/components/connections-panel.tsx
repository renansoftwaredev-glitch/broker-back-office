import { CalendarDays, CreditCard, Mail, MessageSquareText, Plug, Send, Smartphone, Webhook } from "lucide-react";
import type { ReactNode } from "react";
import { AuthorizeNetConnect, CalendlyConnect, DisconnectControl, StripeConnect } from "@/components/connection-controls";
import { ConnectInvite, type InviteView } from "@/components/connect-invite";
import { ConnectionRow, ConnectionsNotice } from "@/components/connection-row";
import { AlertClientForm, GoogleConnect } from "@/components/google-connect";
import { CONNECTOR_CARDS, type ConnectorCard } from "@/lib/automation/catalog";
import { isStatusOnly } from "@/lib/automation/content";
import { GhlTextingControls } from "@/components/ghl-texting-card";
import { ResendControls } from "@/components/resend-card";
import { AppLink } from "@/components/app-link";
import { TwilioControls } from "@/components/twilio-card";
import { buttonVariants } from "@/components/ui/button";
import { Chip, type ChipTone } from "@/components/ui/chip";
import { GHL_INVALID_WORDS, ghlTextingMissing } from "@/lib/connectors/ghl-sms/spec";
import { ANET_INVALID_WORDS, ANET_WEBHOOK_INACTIVE, ANET_WEBHOOK_INACTIVE_STATUS, ANET_WEBHOOK_INACTIVE_WORDS } from "@/lib/connectors/authorizenet/spec";
import { CALENDLY_INVALID_WORDS, CALENDLY_TEXTS } from "@/lib/connectors/calendly/spec";
import { allowedLine, INVALID_WORDS as GOOGLE_INVALID_WORDS, notAllowedLine } from "@/lib/connectors/google/spec";
import { RESEND_INVALID_WORDS, repliesLine } from "@/lib/connectors/resend/spec";
import { STRIPE_INVALID_WORDS } from "@/lib/connectors/stripe/spec";
import { A2P_STATUS_WORDS, type A2pStatus } from "@/lib/connectors/twilio/a2p-checks";
import { CALLS_BILLED, textBackLine, TWILIO_FUNDING_DOES, TWILIO_INVALID_WORDS } from "@/lib/connectors/twilio/spec";

// The connection cards of a client's Connections page (engine Task 15), one per CONNECTOR_CARDS entry: its status in words, what it does,
// who bills for it, and what must happen first (one row each since Task 98-4e). Every member sees them; owners and admins also get a card's own connect button (Google,
// Task 20; Twilio's fields and buttons, Task 27; Stripe's connect and every Disconnect, Task 26; "Send an invite link" on Google and Stripe, Task 69; Authorize.net's three keys, Task 41; Calendly's token, Task 48). What can be changed for webhooks lives in the cards below them. A card whose
// hiddenForPacks holds the client's pack is not shown (Twilio for credit repair, whose texts go through GoHighLevel only; Ruling EN962:
// funding accounts get the whole card), unless an account is still connected there (C01: then only what removes it). A status-only client's
// texts are about the client's own file (gate 2a refuses the missed-call text), so its Twilio card does not promise that text.

type Connection = { provider: string; status: string; last_error_code?: string | null; scopes?: string[]; account_ref?: string | null };
// numbers: the client's Twilio numbers that text through Trifecta (phone_numbers), shown to every member; a2p: its A2P status through
// Twilio (Task 29), in words for every member; ghl: the core GHL connection's status ("none" without one) and whether this client's own
// GoHighLevel campaign is confirmed (Task 70); business: the client's name, which the missed-call text says (each number's call
// settings moved to Settings, Phone numbers in Task R4b-4);
// lastBooking: when the newest Calendly booking came in, in words in the client's zone, or null for none yet (Task 48); invites: the
// newest invite link per provider, in words, for owners and admins (Task 69)
type Facts = {
  connections: Connection[];
  endpoints: { direction: string; enabled: boolean }[];
  numbers?: string[];
  packKey?: string | null;
  a2p?: A2pStatus;
  ghl?: { sync: string; a2p: boolean };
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

// The question before Disconnect on a row the client's pack hides (C01), for a provider whose card asks in its own controls elsewhere.
const REMOVE_ONLY_QUESTIONS: Readonly<Record<string, string>> = {
  twilio: "Disconnect Twilio texting? Texts through Twilio stop. Your numbers stay in your Twilio account.", // it cannot be connected again here (C142 s)
};

// The status chip's colour: a working connection, one that needs a person (stopped, or waiting for DNS), or none yet. Always with words.
const statusTone = (status: string): ChipTone => (status === "Connected" ? "success" : status === "Not connected" ? "neutral" : "warning");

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

// Task 98-4e (direction §3.5, C125): one row per outside account: its name and what it does in one sentence, its status, and its action;
// everything else (who bills it, what must happen first, its numbers, its forms) opens under the row on demand. Google and Stripe connect in
// one press from the row (their own pages take it from there). C01: a card the client's pack hides still shows while an account is
// connected, with only what removes it, so a client moved to funding or credit repair can always disconnect.
const ICONS: Readonly<Record<string, ReactNode>> = {
  webhooks_in: <Webhook />,
  webhooks_out: <Webhook />,
  google: <Mail />,
  twilio: <Smartphone />,
  ghl: <MessageSquareText />,
  resend: <Send />,
  stripe: <CreditCard />,
  authorize_net: <CreditCard />,
  calendly: <CalendarDays />,
};
// the cards whose connect is a form that takes keys, opened under the row
const KEYED = new Set(["twilio", "resend", "authorize_net", "calendly"]);
// The first sentence of what a card does is its line; the rest opens with the row.
const firstSentence = (does: string) => /^.+?[.!?](?=\s|$)/.exec(does)?.[0] ?? does;

function ConnectionCards({ facts, clientId, admin }: { facts: Facts; clientId: number; admin: boolean }) {
  return (
    <section aria-labelledby="connections-title" className="card flex min-w-0 flex-col">
      <div className="px-5 pt-4 pb-3 max-md:px-4">
        <h2 id="connections-title" className="section-title">Connections</h2>
        <p className="meta">Each outside account this client uses, with its status. Connect opens what it needs.</p>
      </div>
      <ConnectionsNotice>
        <ul aria-label="Connections" className="flex flex-col border-t">
          {CONNECTOR_CARDS.map((card) => {
            const connection = connectionOf(card, facts);
            const hidden = !!facts.packKey && !!card.hiddenForPacks?.includes(facts.packKey);
            if (hidden && !connection) return null;
            return <Row key={card.key} card={card} connection={connection} hidden={hidden} facts={facts} clientId={clientId} admin={admin} />;
          })}
        </ul>
      </ConnectionsNotice>
    </section>
  );
}

function Row({ card, connection, hidden, facts, clientId, admin }: {
  card: ConnectorCard;
  connection: Connection | undefined;
  hidden: boolean;
  facts: Facts;
  clientId: number;
  admin: boolean;
}) {
  const status = cardStatus(card, facts);
  const chip = <Chip tone={statusTone(status)} dot>{status}</Chip>;
  // F2-N fix round 1 (review I1): a status-only pack that sees Twilio (funding) gets words with no workflow texts in them
  const does = card.key === "twilio" && isStatusOnly(facts.packKey ?? null) ? TWILIO_FUNDING_DOES : card.does;
  const lead = firstSentence(does);
  const rest = does.slice(lead.length).trim();
  if (isWebhookCard(card)) {
    // nothing to open: its webhooks are made in the Webhooks card below
    return (
      <ConnectionRow
        name={card.label}
        icon={ICONS[card.key]}
        does={card.does}
        status={chip}
        action={admin && <a href="#webhooks-title" className={buttonVariants({ variant: "ghost" })}>Add below<span className="sr-only">: {card.label}</span></a>}
      />
    );
  }
  const googleOn = card.key === "google" && connection?.status === "connected";
  const allowed = googleOn ? allowedLine(connection.scopes ?? []) : null;
  const notAllowed = googleOn ? notAllowedLine(connection.scopes ?? []) : null;
  // GoHighLevel texting: one sentence on what is still missing, for every member (Task 70); it stays on the row, as it is the status's reason
  const ghlFacts = { ghl: facts.ghl?.sync ?? "none", texting: connection ? { status: connection.status, code: connection.last_error_code ?? null } : null, a2p: facts.ghl?.a2p ?? false };
  const missing = card.key === "ghl" && connection?.status !== "invalid" ? ghlTextingMissing(ghlFacts) : null; // invalid: the status says it
  const ghlControls = card.key === "ghl" && admin && !hidden && ghlFacts.ghl === "connected";
  const redirect = card.key === "google" || card.key === "stripe";
  const toggle = !admin ? "Details" : connection ? "Manage" : KEYED.has(card.key) || ghlControls ? "Connect" : "Details";
  const disconnect = admin && Object.hasOwn(DISCONNECT_QUESTIONS, card.key) && (
    <DisconnectControl clientId={clientId} provider={card.key} name={card.label} connected={!!connection} question={DISCONNECT_QUESTIONS[card.key]!} />
  );
  return (
    <ConnectionRow
      name={card.label}
      icon={ICONS[card.key] ?? <Plug />}
      does={lead}
      status={chip}
      note={missing && <p className="text-sm">Still needed: {missing}</p>}
      action={admin && !hidden && redirect && !connection && (card.key === "google" ? <GoogleConnect clientId={clientId} again={false} /> : <StripeConnect clientId={clientId} again={false} />)}
      toggle={toggle}
    >
      {hidden ? (
        // Fix round 1 (I4, M1): only what removes the account. Every other Twilio control is refused for these packs (TWILIO_NOT_FOR_PACK),
        // so none renders and none loads; staff read who can act.
        <>
          <p className="text-sm">
            {`This client's industry pack does not use ${card.label}. ${admin ? "Disconnect it" : "An owner or admin can disconnect it"} to remove the access it still has.`}
          </p>
          {admin && (
            <DisconnectControl clientId={clientId} provider={card.key} name={card.label} connected question={DISCONNECT_QUESTIONS[card.key] ?? REMOVE_ONLY_QUESTIONS[card.key] ?? `Disconnect ${card.label}?`} outside />
          )}
        </>
      ) : (
        <>
          {rest && <p className="max-w-prose text-sm">{rest}</p>}
          {allowed && <p className="text-sm">{allowed}</p>}
          {notAllowed && <p className="text-sm">{notAllowed}</p>}
          {card.key === "resend" && connection?.status === "connected" && <p className="text-sm">{repliesLine(connection)}</p>}
          {card.key === "calendly" && connection?.status === "connected" && (
            <p className="text-sm">{facts.lastBooking ? <><span className="font-medium">Last booking received</span> {facts.lastBooking}</> : "Waiting for the first booking."}</p>
          )}
          {card.key === "calendly" && <p className="meta">{CALENDLY_TEXTS}</p>}
          {webhookInactive(card, connection) && <p className="text-sm">{ANET_WEBHOOK_INACTIVE_WORDS}</p>}
          {card.billedBy && <p className="meta">{card.billedBy}</p>}
          {card.outsideWait && <p className="meta">{card.outsideWait}</p>}
          {card.key === "twilio" && facts.numbers && facts.numbers.length > 0 && <p className="text-sm">Numbers texting through this app: {facts.numbers.join(", ")}</p>}
          {card.key === "twilio" && connection && <p className="text-sm">Texting registration (A2P): {A2P_STATUS_WORDS[facts.a2p ?? "not_started"]}</p>}
          {card.key === "twilio" && <p className="meta">{CALLS_BILLED}</p>}
          {card.key === "twilio" && !isStatusOnly(facts.packKey ?? null) && <p className="meta">{textBackLine(facts.business ?? "")}</p>}
          {/* Task R4b-4 (EN345): each number's name, default and call settings live on Settings, Phone numbers */}
          {card.key === "twilio" && connection && (
            <p className="text-sm">
              <AppLink href={`/clients/${clientId}/settings/phone-numbers`}>Manage phone numbers</AppLink>
            </p>
          )}
          {card.key === "resend" && connection?.account_ref && <p className="text-sm [overflow-wrap:anywhere]">Sends from {connection.account_ref}</p>}
          {admin && redirect && connection && (card.key === "google" ? <GoogleConnect clientId={clientId} again /> : <StripeConnect clientId={clientId} again />)}
          {admin && redirect && <ConnectInvite clientId={clientId} provider={card.key as "google" | "stripe"} label={card.label} invite={facts.invites?.[card.key as "google" | "stripe"] ?? null} />}
          {card.key === "authorize_net" && admin && <AuthorizeNetConnect clientId={clientId} again={!!connection} />}
          {card.key === "calendly" && admin && <CalendlyConnect clientId={clientId} again={!!connection} />}
          {disconnect}
          {ghlControls && (
            <GhlTextingControls clientId={clientId} connection={connection ? (connection.status === "connected" ? "connected" : "invalid") : null} a2p={ghlFacts.a2p} />
          )}
          {card.key === "resend" && admin && (
            <ResendControls clientId={clientId} connection={(connection?.status as "connected" | "invalid" | "pending" | undefined) ?? null} />
          )}
          {card.key === "twilio" && admin && (
            <TwilioControls clientId={clientId} connection={(connection?.status as "connected" | "invalid" | "pending" | undefined) ?? null} />
          )}
        </>
      )}
    </ConnectionRow>
  );
}
