// The text senders (engine Task 27; spec 4.4). A step texts through the sender its client's sending settings name, on the client's own
// account (FR66): Twilio, GoHighLevel (Task 70), and Telnyx (Task 59) later, each one line in smsSenderFor. The gate, not the sender,
// decides which provider a status-only client may use (gate 2a).
import "server-only";
import type { Tables } from "@/lib/database.types";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { ghlSmsSender } from "./ghl-sms/sms";
import { twilioSender } from "./twilio/sms";

// "Sent" means the provider accepted the text; its delivery comes later (Twilio's status callback, Task 27).
// from (Task R4a-2): one of the client's own numbers the composer chose; without it the provider picks (Twilio: the Messaging Service's sender pool)
export type SmsSender = { send(input: { clientId: number; to: string; body: string; messageId: number; from?: string }): Promise<{ providerId: string }> };

/** The sender the client's settings name, for the client of `db`; null when it is not built yet. */
export function smsSenderFor(db: ScopedDb, settings: Pick<Tables<"messaging_settings">, "sms_provider"> | null): SmsSender | null {
  const provider = settings?.sms_provider ?? "twilio";
  if (provider === "twilio") return twilioSender(db);
  if (provider === "ghl") return ghlSmsSender(db);
  return null;
}
