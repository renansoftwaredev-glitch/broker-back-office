import "server-only";
import { appUrl } from "@/lib/app-url";
import { classify } from "@/lib/automation/errors";
import { connectionProviders } from "@/lib/automation/needs";
import { type EmailSender, emailSenderFor } from "@/lib/connectors/email";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { newLinkToken } from "@/lib/proposals/token";
import { issueSigningHash, signingLinkPath } from "./link";

// The signing emails (Task 84a), plain text, through the client's own email sender: each goes through signing_message_begin (the send
// gate; the stored copy has the link masked) and signing_message_finish. Every one says how to ask for paper. Nothing here logs an
// address, a name or the link.

export type SigningMail = { sent: boolean; code?: string };

const failure = (what: string, code: string | undefined) => Object.assign(new Error(`Could not ${what}`), { code });

/** The client's email sender and its own address (replies reach the business there); null sender when none is connected. */
export async function businessEmail(db: ScopedDb): Promise<{ sender: EmailSender | null; replyTo: string }> {
  const { data, error } = await db.select("messaging_settings", "email_provider").maybeSingle();
  if (error) throw failure("read the sending settings", error.code);
  const settings = data as { email_provider: string | null } | null;
  if (!settings?.email_provider) return { sender: null, replyTo: "" };
  const provider = connectionProviders(["email_provider"], settings as never)[0]!;
  const { data: connection, error: connectionError } = await db.select("connections", "status, account_ref").eq("provider", provider).maybeSingle();
  if (connectionError) throw failure("read the email connection", connectionError.code);
  const row = connection as { status: string; account_ref: string | null } | null;
  if (row?.status !== "connected" || !row.account_ref) return { sender: null, replyTo: "" };
  return { sender: emailSenderFor(db, settings as never), replyTo: row.account_ref };
}

// `issue`: makes the email's link the working one, called only once the gate let the email go (a reminder the gate holds leaves the link
// already sent working, Task 84b); if it fails the email is recorded as not sent (LINK_FAILED) and nothing goes.
async function send(db: ScopedDb, clientId: number, signerId: number, kind: "signing_request" | "signing_reminder" | "signing_done", subject: string, body: string, sender?: EmailSender, issue?: () => Promise<void>): Promise<SigningMail> {
  const from = sender ? { sender, replyTo: "" } : await businessEmail(db);
  if (!from.sender) return { sent: false, code: "NO_EMAIL_SENDER" };
  const { data, error } = await db.rpc("signing_message_begin", { p_signer_id: signerId, p_kind: kind, p_subject: subject, p_body: body });
  if (error) throw failure("start a signing email", error.code);
  const begun = data as { go: boolean; reason?: string; message_id?: number; to?: string };
  if (!begun.go || !begun.message_id || !begun.to) return { sent: false, code: begun.reason ?? "BLOCKED" };
  let providerId: string | null = null;
  let code: string | null = null;
  try {
    await issue?.();
    try {
      providerId = (await from.sender.send({ clientId, to: begun.to, subject, body, ...(from.replyTo && { replyTo: from.replyTo }) })).providerId;
    } catch (caught) {
      // a timeout, a 5xx or a thrown error may still have sent it: unknown, never sent again (review I4); a refusal is a failure
      code = classify(caught, "at_most_once") === "unknown" ? "OUTCOME_UNKNOWN" : String((caught as { code?: unknown })?.code ?? "SEND_FAILED").slice(0, 64);
    }
  } catch {
    code = "LINK_FAILED"; // the link was not issued, so nothing went
  }
  const { error: finishError } = await db.rpc("signing_message_finish", { p_message_id: begun.message_id, p_provider_id: providerId as string, p_error_code: code as string });
  if (finishError) throw failure("record a signing email", finishError.code);
  return code ? { sent: false, code } : { sent: true };
}

type Common = { clientId: number; signerId: number; token: string; title: string; business: string; name: string | null; issue?: () => Promise<void> };
const hello = (name: string | null) => `Hello ${name?.trim() || "there"},`;
const PAPER = 'Prefer paper? Open the link and choose "Ask for paper instead", or reply to this email. There is no fee.';
// EN152: each re-send and reminder carries a fresh link, and the one before it stops working
const REPLACES = "This link replaces the one we sent before.";
const until = (iso: string, timeZone: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone }).format(new Date(iso));

/** The request email: the link, how long it works, and the paper option; `replaces` for Send again (its link replaces the earlier one). */
export function sendSigningRequest(db: ScopedDb, m: Common & { expiresAt: string; timeZone: string; replaces?: boolean }, sender?: EmailSender) {
  const body = [
    hello(m.name),
    "",
    `${m.business} sent you "${m.title}" to sign.`,
    "",
    `Read and sign it here: ${appUrl(signingLinkPath(m.token))}`,
    ...(m.replaces ? [REPLACES] : []),
    "",
    `The link works until ${until(m.expiresAt, m.timeZone)}. You can read the whole document before you agree to anything.`,
    "",
    PAPER,
    "",
    m.business,
  ].join("\n");
  return send(db, m.clientId, m.signerId, "signing_request", `Please sign: ${m.title}`, body, sender, m.issue);
}

/** A reminder (the tick, Task 84b), with the fresh link issued for it (EN152). */
export function sendSigningReminder(db: ScopedDb, m: Common, sender?: EmailSender) {
  const body = [hello(m.name), "", `"${m.title}" from ${m.business} is still waiting for your signature.`, "", `Read and sign it here: ${appUrl(signingLinkPath(m.token))}`, REPLACES, "", PAPER, "", m.business].join("\n");
  return send(db, m.clientId, m.signerId, "signing_reminder", `Reminder: please sign "${m.title}"`, body, sender, m.issue);
}

/** After signing: the signed copy's link (the same link, in copy mode, for 90 days [A]) and the file's SHA-256 (M11). */
export function sendSigningDone(db: ScopedDb, m: Common & { signedSha256: string }, sender?: EmailSender) {
  const body = [
    hello(m.name),
    "",
    `Thank you for signing "${m.title}".`,
    "",
    `Download your signed copy here for the next 90 days: ${appUrl(signingLinkPath(m.token))}`,
    "",
    `The signed file's SHA-256 fingerprint is ${m.signedSha256}. Any change to the file would change it.`,
    "",
    `To ask for paper instead, reply to this email and ${m.business} will send you a paper copy of the signed document free of charge.`,
    "",
    m.business,
  ].join("\n");
  return send(db, m.clientId, m.signerId, "signing_done", `Signed: ${m.title}`, body, sender);
}

const DAY = 86_400_000;

/**
 * The tick's email to one signer signing_due_reminders claimed (Task 84b): a reminder when the request email went out, else the request
 * email again (it was held or blocked, M2). Each carries a fresh link (EN152), made the working one only once the gate lets the email go;
 * it lasts as long as the link before it, and at least a day (signing_issue_token's floor).
 */
export async function remindSigner(db: ScopedDb, signerId: number, client: { id: number; name: string; timezone: string }, sender?: EmailSender): Promise<SigningMail> {
  const [signer, sent] = await Promise.all([
    db.select("signing_signers", "name, expires_at, signing_requests!inner(title)").eq("id", signerId).maybeSingle(),
    db.select("signing_events", "id").eq("signer_id", signerId).eq("kind", "email_sent").limit(1),
  ]);
  if (signer.error || !signer.data) throw failure("read the signer", signer.error?.code ?? "NOT_FOUND");
  if (sent.error) throw failure("read the signer's emails", sent.error.code);
  const row = signer.data as unknown as { name: string | null; expires_at: string; signing_requests: { title: string } };
  const expiresAt = new Date(Math.max(Date.parse(row.expires_at), Date.now() + DAY + 60_000)).toISOString();
  const { token, hash } = newLinkToken();
  const common = { clientId: client.id, signerId, token, title: row.signing_requests.title, business: client.name, name: row.name, issue: () => issueSigningHash(db, signerId, hash, expiresAt) };
  return (sent.data ?? []).length > 0
    ? sendSigningReminder(db, common, sender)
    : sendSigningRequest(db, { ...common, expiresAt, timeZone: client.timezone }, sender);
}
