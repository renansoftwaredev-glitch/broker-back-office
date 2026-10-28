// The email senders (engine Task 21; spec 4.4). A step sends through the sender its client's sending settings name, on the client's own
// account (PR1): Gmail (Task 21), Resend (Task 58), Microsoft (Task 53) later, each one line in emailSenderFor and its key in
// EMAIL_SENDERS_BUILT (needs.ts).
import "server-only";
import type { Tables } from "@/lib/database.types";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { gmailSender } from "./google/gmail";
import { resendSender } from "./resend/client";

// "Sent" means the sender accepted the message, not that it arrived (verify row 33): with gmail.send alone, a bounce comes back to the
// connected inbox as an email this app cannot read.
// fromName and replyTo (Task 81): the display name beside the sender's own address, and a Reply-To; neither changes the address it sends from.
// idempotencyKey (Task 58): the same for every try of one step, so a sender that takes one (Resend) sends it once; the others ignore it.
export type EmailSender = {
  send(input: {
    clientId: number;
    to: string;
    subject: string;
    body: string;
    headers?: Record<string, string>;
    fromName?: string;
    replyTo?: string;
    idempotencyKey?: string;
    cc?: string[]; // Task R4a-2: the composer's CC and BCC, each address checked (checkEmailParts)
    bcc?: string[];
    // Task R6d-3 (EN477 M7): the contact this email goes to, given only by a send to a contact (a workflow's email step, a message from
    // Conversations); a sender that reads replies names them in the Reply-To. Staff mail never gives one.
    contactId?: number;
  }): Promise<{ providerId: string }>;
};

export { senderDetails } from "@/lib/automation/definition"; // pure: the test run reads it too

/** The sender the client's settings name, for the client of `db`; null when none is chosen or it is not built yet. */
export function emailSenderFor(db: ScopedDb, settings: Pick<Tables<"messaging_settings">, "email_provider"> | null): EmailSender | null {
  if (settings?.email_provider === "gmail") return gmailSender(db);
  if (settings?.email_provider === "resend") return resendSender(db);
  return null;
}
