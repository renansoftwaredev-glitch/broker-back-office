// The email senders (engine Task 21; spec 4.4). A step sends through the sender its client's sending settings name, on the client's own
// account (PR1): Gmail here, Microsoft (Task 53) and Resend (Task 58) later, each one line in emailSenderFor and its key in
// EMAIL_SENDERS_BUILT (needs.ts).
import "server-only";
import type { Tables } from "@/lib/database.types";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { gmailSender } from "./google/gmail";

// "Sent" means the sender accepted the message, not that it arrived (verify row 33): with gmail.send alone, a bounce comes back to the
// connected inbox as an email this app cannot read.
// fromName and replyTo (Task 81): the display name beside the sender's own address, and a Reply-To; neither changes the address it sends from.
export type EmailSender = {
  send(input: { clientId: number; to: string; subject: string; body: string; headers?: Record<string, string>; fromName?: string; replyTo?: string }): Promise<{ providerId: string }>;
};

/** An email's from-name and reply-to (Task 81): the step's own (from_name, reply_to params) where it has one, else the workflow's sender. */
export function senderDetails(workflow: { from_name?: string; reply_to?: string } | undefined, step: Record<string, unknown>): { fromName?: string; replyTo?: string } {
  const fromName = typeof step.from_name === "string" ? step.from_name : workflow?.from_name;
  const replyTo = typeof step.reply_to === "string" ? step.reply_to : workflow?.reply_to;
  return { ...(fromName !== undefined && { fromName }), ...(replyTo !== undefined && { replyTo }) };
}

/** The sender the client's settings name, for the client of `db`; null when none is chosen or it is not built yet. */
export function emailSenderFor(db: ScopedDb, settings: Pick<Tables<"messaging_settings">, "email_provider"> | null): EmailSender | null {
  if (settings?.email_provider === "gmail") return gmailSender(db);
  return null;
}
