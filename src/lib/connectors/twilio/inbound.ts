// A text to one of the client's numbers, as Twilio posts it to the client's Messaging Service's inbound address (engine Task 28;
// task-28-verify.md rows 17-27). The route has found the client by MessagingServiceSid and checked its AccountSid; here the signature is
// checked with that client's own Auth Token (task-27-verify.md rows 1-7, 14) before anything is read from the text.
import "server-only";
import { ProviderError } from "@/lib/automation/errors";
import { appUrl } from "@/lib/app-url";
import { handleInboundSms, type InboundOutcome } from "@/lib/connectors/sms-inbound";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { twilioCredentials } from "./client";
import { twilioSignatureMatches } from "./signature";

/** The address every client's Messaging Service sends inbound texts to (set by Connect); the signature is made over exactly this. */
export const inboundUrl = () => appUrl("/api/hooks/twilio/inbound");

const MESSAGE_SID = /^(SM|MM)[0-9a-f]{32}$/;

/** "forged": a signature that does not match this client's Auth Token; "refused": no signature; "keyless": no token to check with (Task 92:
 *  the route answers as for a service no client owns); "ignored": signed, but not a text we can read. Only "forged" counts toward the
 *  health check's webhook problem (Task 89, review I2). */
export async function receiveTwilioText(
  db: ScopedDb,
  params: Record<string, string>,
  signature: string | null,
  client: { id: number; name: string; deleted: boolean },
): Promise<InboundOutcome | "forged" | "refused" | "keyless" | "ignored"> {
  let token: string;
  try {
    token = (await twilioCredentials(db, { connected: false })).auth.authToken; // an invalid connection still receives
  } catch (error) {
    if (error instanceof ProviderError && error.code === "TWILIO_NOT_CONNECTED") return "keyless";
    throw error;
  }
  if (!twilioSignatureMatches(token, inboundUrl(), params, signature)) return signature ? "forged" : "refused";
  if (!params.From || !MESSAGE_SID.test(params.MessageSid ?? "")) return "ignored";
  return handleInboundSms(
    db,
    { provider: "twilio", from: params.From, to: params.To, body: params.Body ?? "", providerId: params.MessageSid!, optOutType: params.OptOutType ?? null, receivedAt: new Date().toISOString() },
    client,
  );
}
