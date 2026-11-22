// GoHighLevel texting (engine Task 70): a client texts through its own connected GoHighLevel account, billed by GoHighLevel, once that
// client's own location shows its own approved campaign (EN28 13; Trifecta's approval never covers a client). Credit-repair clients text
// only this way (gate 2a); funding accounts this way or through Twilio (Ruling EN962). No server imports: the Connections card reads this file.
import type { ConnectorCard } from "@/lib/automation/catalog";

// The card (CONNECTOR_CARDS). Its key is the connection row's provider ('ghl'): a texting switch on top of the core GHL connection, whose
// token it reads and never copies, so turning it off deletes no secret.
export const ghlTextingCard: ConnectorCard = {
  key: "ghl",
  label: "GoHighLevel texting",
  does: "Send texts through this client's GoHighLevel account, once its own texting registration is approved there.",
  outsideWait: "Needs the GoHighLevel connection with the Conversations permission, and this account's own approved texting campaign",
  billedBy: "Texts are billed by GoHighLevel to your GoHighLevel account.",
  afterDisconnect: "GoHighLevel texting is off. The GoHighLevel connection in Settings → GoHighLevel stays as it is.",
};

// The scopes the key needs (task-70-verify.md rows 9-11): sending needs conversations/message.write, reading replies and STOP needs
// conversations/message.readonly. GoHighLevel shows no screen name for them, so the words name the Conversations permissions.
const PERMISSIONS = "Add the Conversations permissions (send and read) to the GoHighLevel key";

// A texting connection GoHighLevel stopped, in words for the card (never the code).
export const GHL_INVALID_WORDS: Readonly<Record<string, string>> = {
  GHL_HTTP_401: `GoHighLevel did not accept the key for texting. ${PERMISSIONS}, then press Turn on again.`,
  GHL_HTTP_403: `GoHighLevel did not accept the key for texting. ${PERMISSIONS}, then press Turn on again.`,
  GHL_TEXTING_OFF: "The GoHighLevel connection stopped. Connect it again in Settings → GoHighLevel, then press Turn on again.",
  GHL_A2P_UNREGISTERED:
    "GoHighLevel refused a text from a number that is not registered. Check in GoHighLevel (Settings → Phone System → Trust Center) that the campaign is approved and the sending number shows A2P Verified, then press Turn on again.",
};

export const CONNECT_GHL_FIRST = "Connect GoHighLevel first, in Settings → GoHighLevel.";

/** The owner's tick (EN134): what they confirm, in one sentence. */
export const A2P_CONFIRM_WORDS =
  "Confirm this location shows its own approved texting campaign in GoHighLevel (Settings → Phone System → Trust Center) and that the sending number shows A2P Verified.";

/** Credit repair (Ruling EN962: the status-only pack that texts through GoHighLevel only): the only provider, and what for (F rule 14). */
export const STATUS_ONLY_TEXT_WORDS = "Credit repair texts go through GoHighLevel only, and only for status, document, stip and appointment messages.";
/** Funding (Ruling EN962: Twilio or GoHighLevel): what its texts are (F rule 14, Task F1-1; EN968: the team's own texts too). Funding is
 *  never offered by text. */
export const FUNDING_TEXT_WORDS =
  "Funding texts are your team's own texts to people who agreed to texts, status updates and appointment reminders. Offers and amounts go by email.";

export type GhlTextingFacts = {
  /** The core GHL connection (ghl_connections.status), "none" when the client has none. */
  ghl: string;
  /** The texting connection (connections provider 'ghl'), null when texting is off. */
  texting: { status: string; code: string | null } | null;
  /** Whether this client's own GoHighLevel campaign is confirmed (a2p approved through 'ghl'). */
  a2p: boolean;
};

/** What is still missing before texts can go through GoHighLevel, in one sentence; null when nothing is. */
export function ghlTextingMissing({ ghl, texting, a2p }: GhlTextingFacts): string | null {
  if (ghl !== "connected") return CONNECT_GHL_FIRST;
  if (!texting) return `${PERMISSIONS}, then turn texting on.`;
  if (texting.status !== "connected") return GHL_INVALID_WORDS[texting.code ?? ""] ?? "Turn GoHighLevel texting on again.";
  // a connected switch keeps the last reply poll's code (engine_poll_done): sends do not depend on it (review M4). Neither sentence hides
  // the other: the campaign step first.
  const missing = [
    ...(a2p ? [] : ["Confirm below that this client's own GoHighLevel account shows an approved texting campaign."]),
    ...(texting.code ? ["GoHighLevel did not return this client's replies; texts still go out."] : []),
  ];
  return missing.length ? missing.join(" ") : null;
}
