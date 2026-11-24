import "server-only";
import { appUrl } from "@/lib/app-url";
import { classify } from "@/lib/automation/errors";
import { connectionProviders } from "@/lib/automation/needs";
import { type EmailSender, emailSenderFor } from "@/lib/connectors/email";
import { footedPlain, tellFooterMissing } from "@/lib/funding/footer";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { newLinkToken, tokenHash } from "@/lib/proposals/token";
import { randomBytes } from "node:crypto";
import { codeHash, emailCode } from "./identity";
import { issueSigningHash, signingLinkPath } from "./link";
import { bytea } from "./store";

// The signing emails (Task 84a; Task 85a adds the next signer's turn and the cancelled email), plain text, through the client's own email
// sender: each goes through signing_message_begin (the send gate; the stored copy has the link masked) and signing_message_finish. Every
// one with a link says how to ask for paper. Nothing here logs an address, a name or the link.

// shown: a typed demo client's code, which goes to no one and is shown on the page instead (fix round 2, I1)
export type SigningMail = { sent: boolean; code?: string; shown?: string };
type Kind = "signing_request" | "signing_reminder" | "signing_done" | "signing_turn" | "signing_cancelled";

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

// Task F1-1 (funding spec §9): a funding client's signing email ends with its footer, in the stored copy and the email alike (footedPlain,
// shared with the partner emails); with no address on its broker profile it still goes (signing email is transactional), and the owners
// and admins are told once it went (fix round 1, EN652 m1). Any other client's is as it was, and its broker profile is never read.
// Task ES-2a (item 10): a copy-only recipient's email too (`from`: the copy's row)
async function footed(db: ScopedDb, id: number, body: string, from: "signing_signers" | "signing_copies" | "document_links" = "signing_signers"): Promise<{ body: string; warn: boolean }> {
  const { data, error } = await db.select(from, "clients!inner(name, pack_key)").eq("id", id).maybeSingle();
  if (error) throw failure("read the signer's business", error.code);
  return footedPlain(db, (data as { clients: { name: string; pack_key: string | null } } | null)?.clients, body);
}

// `issue`: makes the email's link the working one, called only once the gate let the email go (a reminder the gate holds leaves the link
// already sent working, Task 84b); if it fails the email is recorded as not sent (LINK_FAILED) and nothing goes. A provider's refusal that
// never succeeds on a retry (a refused or suppressed address) is recorded as a block, any other as a hold (Task 84b re-review).
async function send(db: ScopedDb, clientId: number, signerId: number, kind: Kind, subject: string, body: string, sender?: EmailSender, issue?: Issue): Promise<SigningMail> {
  const from = sender ? { sender, replyTo: "" } : await businessEmail(db);
  if (!from.sender) return { sent: false, code: "NO_EMAIL_SENDER" };
  const footer = await footed(db, signerId, body);
  body = footer.body;
  const { data, error } = await db.rpc("signing_message_begin", { p_signer_id: signerId, p_kind: kind, p_subject: subject, p_body: body });
  if (error) throw failure("start a signing email", error.code);
  const begun = data as { go: boolean; reason?: string; message_id?: number; to?: string };
  if (!begun.go || !begun.message_id || !begun.to) return { sent: false, code: begun.reason ?? "BLOCKED" };
  let providerId: string | null = null;
  let code: string | null = null;
  let permanent = false;
  try {
    await issue?.(begun.to);
    try {
      providerId = (await from.sender.send({ clientId, to: begun.to, subject, body, ...(from.replyTo && { replyTo: from.replyTo }) })).providerId;
    } catch (caught) {
      // a timeout, a 5xx or a thrown error may still have sent it: unknown, never sent again (review I4); a refusal is a failure
      const kind = classify(caught, "at_most_once");
      code = kind === "unknown" ? "OUTCOME_UNKNOWN" : String((caught as { code?: unknown })?.code ?? "SEND_FAILED").slice(0, 64);
      permanent = kind === "permanent";
    }
  } catch {
    code = "LINK_FAILED"; // the link was not issued, so nothing went
  }
  if (providerId !== null && !code && footer.warn) await tellFooterMissing(db, clientId, Date.now()); // it went without the footer
  const { error: finishError } = await db.rpc("signing_message_finish", {
    p_message_id: begun.message_id,
    p_provider_id: providerId as string,
    p_error_code: code as string,
    p_permanent: permanent,
  });
  if (finishError) throw failure("record a signing email", finishError.code);
  return code ? { sent: false, code } : { sent: true };
}

// `issue` gets the address the email goes to (signing_message_begin's `to`): the link is issued only for that person (Task 87 fix round 1)
type Issue = (to: string) => Promise<void>;
type Common = { clientId: number; signerId: number; token: string; title: string; business: string; name: string | null; issue?: Issue };
const hello = (name: string | null) => `Hello ${name?.trim() || "there"},`;
const PAPER = 'Prefer paper? Open the link and choose "Ask for paper instead", or reply to this email. There is no fee.';
const DECLINE = 'Do not want to sign? Open the link and choose "Decline to sign".';
// EN152: each re-send and reminder carries a fresh link, and the one before it stops working
const REPLACES = "This link replaces the one we sent before.";
const until = (iso: string, timeZone: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone }).format(new Date(iso));

// Task 87: a hand-off says who passed it on (never their reason: free text from outside the business)
const handed = (by?: string) => (by ? [`${by} passed it on to you to sign.`, ""] : []);
type Handed = { handedBy?: string };

/** The request email: the link, how long it works, and the paper option; `replaces` for Send again (its link replaces the earlier one). */
export function sendSigningRequest(db: ScopedDb, m: Common & Handed & { expiresAt: string; timeZone: string; replaces?: boolean }, sender?: EmailSender) {
  const body = [
    hello(m.name),
    "",
    `${m.business} sent you "${m.title}" to sign.`,
    "",
    ...handed(m.handedBy),
    `Read and sign it here: ${appUrl(signingLinkPath(m.token))}`,
    ...(m.replaces ? [REPLACES] : []),
    "",
    `The link works until ${until(m.expiresAt, m.timeZone)}. You can read the whole document before you agree to anything.`,
    "",
    PAPER,
    DECLINE,
    "",
    m.business,
  ].join("\n");
  return send(db, m.clientId, m.signerId, "signing_request", `Please sign: ${m.title}`, body, sender, m.issue);
}

/** The next signer's email once the one before has signed (Task 85a): their own link, for the request's link length. */
export function sendSigningTurn(db: ScopedDb, m: Common & Handed & { expiresAt: string; timeZone: string; replaces?: boolean }, sender?: EmailSender) {
  const body = [
    hello(m.name),
    "",
    `${m.business} sent you "${m.title}" to sign. The people before you have signed it, so it is your turn now.`,
    "",
    ...handed(m.handedBy),
    `Read and sign it here: ${appUrl(signingLinkPath(m.token))}`,
    ...(m.replaces ? [REPLACES] : []),
    "",
    `The link works until ${until(m.expiresAt, m.timeZone)}. You can read the whole document before you agree to anything.`,
    "",
    PAPER,
    DECLINE,
    "",
    m.business,
  ].join("\n");
  return send(db, m.clientId, m.signerId, "signing_turn", `Your turn to sign: ${m.title}`, body, sender, m.issue);
}

/** A reminder (the tick, Task 84b), with the fresh link issued for it (EN152). */
export function sendSigningReminder(db: ScopedDb, m: Common, sender?: EmailSender) {
  const body = [hello(m.name), "", `"${m.title}" from ${m.business} is still waiting for your signature.`, "", `Read and sign it here: ${appUrl(signingLinkPath(m.token))}`, REPLACES, "", PAPER, DECLINE, "", m.business].join("\n");
  return send(db, m.clientId, m.signerId, "signing_reminder", `Reminder: please sign "${m.title}"`, body, sender, m.issue);
}

/**
 * Once everyone has signed, to each signer: the signed copy's link (in copy mode, for 90 days [A]) and the file's SHA-256 (M11). `replaces`
 * when the link is a fresh one (an earlier signer, Task 85a; EN152).
 */
export function sendSigningDone(db: ScopedDb, m: Common & { signedSha256: string; replaces?: boolean }, sender?: EmailSender) {
  const body = [
    hello(m.name),
    "",
    `Thank you for signing "${m.title}". Everyone who needed to sign it has signed.`,
    "",
    `Download your signed copy here for the next 90 days: ${appUrl(signingLinkPath(m.token))}`,
    ...(m.replaces ? [REPLACES] : []),
    "",
    `The signed file's SHA-256 fingerprint is ${m.signedSha256}. Any change to the file would change it. To check a copy, drop it on ${appUrl("/verify")}.`, // Task ES-2a
    "",
    `To ask for paper instead, reply to this email and ${m.business} will send you a paper copy of the signed document free of charge.`,
    "",
    m.business,
  ].join("\n");
  return send(db, m.clientId, m.signerId, "signing_done", `Signed: ${m.title}`, body, sender, m.issue);
}

/**
 * Task ES-2a (item 10): once everyone has signed, a copy-only recipient's email: a link to the sealed copy for 90 days [A] (their own token,
 * made the working one by signing_copy_message_begin only when the send gate lets the email go; a demo client sends nothing) and the file's
 * SHA-256. Each copy goes at most once; a hold or block is recorded on the request (copy_not_sent) and not tried again.
 */
// ES-2a fix round 1 (item 7): a copy that did not go (held, refused, failed, or no email sender: recorded as copy_not_sent too) goes again
// with staff's "Send the copy again" (sendCopiesAgain); nothing resends it on its own
export async function sendSigningCopy(db: ScopedDb, m: { clientId: number; copyId: number; title: string; business: string; name: string | null; signedSha256: string }, sender?: EmailSender): Promise<SigningMail> {
  const from = sender ? { sender, replyTo: "" } : await businessEmail(db);
  if (!from.sender) {
    const { error } = await db.rpc("signing_copy_unsent", { p_copy_id: m.copyId, p_code: "NO_EMAIL_SENDER" });
    if (error) throw failure("record a copy email", error.code);
    return { sent: false, code: "NO_EMAIL_SENDER" };
  }
  const { token, hash } = newLinkToken();
  const subject = `Signed copy: ${m.title}`;
  const footer = await footed(
    db,
    m.copyId,
    [
      hello(m.name),
      "",
      `${m.business} asked us to send you a copy of "${m.title}". Everyone who needed to sign it has signed. You do not need to sign anything.`,
      "",
      `Download the signed copy here for the next 90 days: ${appUrl(signingLinkPath(token))}`,
      "",
      `The signed file's SHA-256 fingerprint is ${m.signedSha256}. Any change to the file would change it. To check a copy, drop it on ${appUrl("/verify")}.`,
      "",
      m.business,
    ].join("\n"),
    "signing_copies",
  );
  const { data: begun, error: beginError } = await db.rpc("signing_copy_message_begin", { p_copy_id: m.copyId, p_token_hash: hash, p_subject: subject, p_body: footer.body });
  if (beginError) throw failure("start a copy email", beginError.code);
  const gate = begun as { go: boolean; reason?: string; to?: string };
  if (!gate.go || !gate.to) return { sent: false, code: gate.reason ?? "BLOCKED" };
  let providerId: string | null = null;
  let code: string | null = null;
  let permanent = false;
  try {
    providerId = (await from.sender.send({ clientId: m.clientId, to: gate.to, subject, body: footer.body, ...(from.replyTo && { replyTo: from.replyTo }) })).providerId;
  } catch (caught) {
    const kind = classify(caught, "at_most_once"); // as a signer's: unknown is never sent again
    code = kind === "unknown" ? "OUTCOME_UNKNOWN" : String((caught as { code?: unknown })?.code ?? "SEND_FAILED").slice(0, 64);
    permanent = kind === "permanent";
  }
  if (providerId !== null && !code && footer.warn) await tellFooterMissing(db, m.clientId, Date.now());
  const { error: finishError } = await db.rpc("signing_copy_message_finish", { p_copy_id: m.copyId, p_provider_id: providerId as string, p_error_code: code as string, p_permanent: permanent });
  if (finishError) throw failure("record a copy email", finishError.code);
  return code ? { sent: false, code } : { sent: true };
}

/** Every copy-only recipient of a signed request gets their copy email (Task ES-2a, item 10); one that fails is logged by code. How many went. */
export async function tellCopies(db: ScopedDb, requestId: number, m: { clientId: number; title: string; business: string; signedSha256: string }): Promise<number> {
  const { data, error } = await db.select("signing_copies", "id, name").eq("request_id", requestId).is("sent_at", null).order("position");
  if (error) throw failure("read the copy recipients", error.code);
  const copies = (data ?? []) as { id: number; name: string | null }[];
  if (copies.length === 0) return 0;
  const from = await businessEmail(db);
  let sent = 0;
  for (const c of copies) {
    try {
      const mail = await sendSigningCopy(db, { ...m, copyId: c.id, name: c.name }, from.sender ?? undefined);
      if (mail.sent) sent += 1;
      else console.error("signing: a copy email did not go", { code: mail.code });
    } catch (caught) {
      console.error("signing: a copy email failed", { code: (caught as { code?: unknown })?.code ?? "UNEXPECTED" });
    }
  }
  return sent;
}

/**
 * Task ES-2a (item 8): the signer's one-time code, when they ask for it on the signer page (never by the page itself): 6 digits for 10
 * minutes, made and hashed here, sent through the send gate as every signing email (signing_code_message_begin; a typed demo client sends
 * nothing). The stored copy says "[code]" where the email has the digits, so no copy keeps the code. TOO_SOON, TOO_MANY and LOCKED come back
 * as the code when no email may go.
 */
const CODE_MARK = "[code]";
export async function sendSigningCode(db: ScopedDb, m: { clientId: number; signerId: number; linkHash: string; title: string; business: string; name: string | null }): Promise<SigningMail> {
  return sendCode(db, m.clientId, {
    subject: `Your code for "${m.title}"`,
    lines: [hello(m.name), "", `Your code to open "${m.title}" from ${m.business} is ${CODE_MARK}`, "", "Type it on the signing page. It works for 10 minutes, once."],
    business: m.business,
    from: ["signing_signers", m.signerId],
    begin: (salt, hash, subject, body) =>
      db.rpc("signing_code_message_begin", { p_signer_id: m.signerId, p_token_hash: m.linkHash, p_code_salt: salt, p_code_hash: hash, p_subject: subject, p_body: body }),
    finish: (finished) => db.rpc("signing_code_message_finish", { p_signer_id: m.signerId, ...finished }),
  });
}

/**
 * ES-2a fix round 1 (item 1): the portal's one-time code, when the client asks for it before signing their application or fee agreement
 * (never by the page itself), to the link's contact, as a signer's code (link_code_message_begin: the send gate, one a minute, 5 a token).
 */
export async function sendLinkCode(db: ScopedDb, m: { clientId: number; linkId: number; token: string; business: string }): Promise<SigningMail> {
  return sendCode(db, m.clientId, {
    subject: `Your code to sign with ${m.business}`,
    lines: [hello(null), "", `Your code to sign your documents with ${m.business} is ${CODE_MARK}`, "", "Type it on your secure page, above the Sign button. It works for 10 minutes, once."],
    business: m.business,
    from: ["document_links", m.linkId],
    begin: (salt, hash, subject, body) =>
      db.rpc("link_code_message_begin", { p_token_hash: tokenHash(m.token), p_code_salt: salt, p_code_hash: hash, p_subject: subject, p_body: body }),
    finish: (finished) => db.rpc("link_code_message_finish", finished),
  });
}

type Finished = { p_message_id: number; p_provider_id: string; p_error_code: string; p_permanent: boolean };
type Rpc = PromiseLike<{ data: unknown; error: { code?: string } | null }>;

// A code email, a signer's or the portal's: the code made and hashed here, the stored copy saying "[code]" where the email has the digits,
// `begin` (the send gate; TOO_SOON, TOO_MANY and LOCKED come back as the code when no email may go), the send, then `finish`.
async function sendCode(
  db: ScopedDb,
  clientId: number,
  m: { subject: string; lines: string[]; business: string; from: ["signing_signers" | "document_links", number]; begin: (salt: string, hash: string, subject: string, body: string) => Rpc; finish: (f: Finished) => Rpc },
): Promise<SigningMail> {
  const from = await businessEmail(db);
  // fix round 2 (I1), fix 4b: a demo client needs no sender, as its code is shown, not emailed (the database decides again in begin)
  if (!from.sender && !(await codeShown(db))) return { sent: false, code: "NO_EMAIL_SENDER" };
  const code = emailCode();
  const salt = randomBytes(16);
  const footer = await footed(
    db,
    m.from[1],
    [...m.lines, "", "If you did not ask for a code, you can ignore this email. Nobody can sign or open the document without it.", "", m.business].join("\n"),
    m.from[0],
  );
  const { data, error } = await m.begin(bytea(salt), bytea(await codeHash(code, salt)), m.subject, footer.body);
  if (error) throw failure("start a code email", error.code);
  const begun = data as { go: boolean; demo?: boolean; reason?: string; message_id?: number; to?: string };
  if (begun.demo) return { sent: false, code: "DEMO_CLIENT", shown: code };
  if (!begun.go || !begun.message_id || !begun.to) return { sent: false, code: begun.reason ?? "BLOCKED" };
  if (!from.sender) {
    // the client stopped being a demo between the two reads: the email cannot go, so the code is taken back
    const { error: finishError } = await m.finish({ p_message_id: begun.message_id, p_provider_id: null as unknown as string, p_error_code: "NO_EMAIL_SENDER", p_permanent: false });
    if (finishError) throw failure("record a code email", finishError.code);
    return { sent: false, code: "NO_EMAIL_SENDER" };
  }
  let providerId: string | null = null;
  let failed: string | null = null;
  let permanent = false;
  try {
    const body = footer.body.replace(CODE_MARK, () => code);
    providerId = (await from.sender.send({ clientId, to: begun.to, subject: m.subject, body, ...(from.replyTo && { replyTo: from.replyTo }) })).providerId;
  } catch (caught) {
    const kind = classify(caught, "at_most_once"); // as a signer's: unknown is never sent again
    failed = kind === "unknown" ? "OUTCOME_UNKNOWN" : String((caught as { code?: unknown })?.code ?? "SEND_FAILED").slice(0, 64);
    permanent = kind === "permanent";
  }
  if (providerId !== null && !failed && footer.warn) await tellFooterMissing(db, clientId, Date.now());
  const { error: finishError } = await m.finish({ p_message_id: begun.message_id, p_provider_id: providerId as string, p_error_code: failed as string, p_permanent: permanent });
  if (finishError) throw failure("record a code email", finishError.code);
  return failed ? { sent: false, code: failed } : { sent: true };
}

// Whether the client's code is shown on the page, not emailed: a typed demo client or the demo agency's (fix 4b, EN1003; the code-begin
// definers' own test, public.client_code_shown), read with the service role.
async function codeShown(db: ScopedDb): Promise<boolean> {
  const { data, error } = await db.rpc("client_code_shown", {});
  if (error) throw failure("read the client", error.code);
  return data === true;
}

export type Stopped = "voided" | "declined" | "paper_requested";
const WHY: Record<Stopped, string> = {
  voided: "The request was cancelled.",
  declined: "One of the signers declined to sign it.",
  paper_requested: "One of the signers asked to sign it on paper instead.",
};

/** The request was stopped (Task 85a): a signer who had a link is told, with no link, that it no longer works. */
export function sendSigningCancelled(db: ScopedDb, m: Omit<Common, "token" | "issue"> & { why: Stopped }, sender?: EmailSender) {
  const body = [
    hello(m.name),
    "",
    `${m.business} stopped the signing of "${m.title}". ${WHY[m.why]}`,
    "",
    "The link we sent you no longer works. You do not need to do anything.",
    "",
    m.business,
  ].join("\n");
  return send(db, m.clientId, m.signerId, "signing_cancelled", `Cancelled: ${m.title}`, body, sender);
}

/**
 * The cancelled email to every signer of a stopped request who had a link (Task 85a), but `except` (the one who declined or asked for
 * paper). Each goes on its own: one that fails is logged by code and the rest still go. How many went.
 */
export async function tellStopped(db: ScopedDb, requestId: number, client: { id: number; name: string }, why: Stopped, except: number | null): Promise<number> {
  const { data, error } = await db.select("signing_signers", "id, name, signing_requests!inner(title)").eq("request_id", requestId).order("position");
  if (error) throw failure("read the signers", error.code);
  const signers = (data ?? []) as unknown as { id: number; name: string | null; signing_requests: { title: string } }[];
  const { data: linked, error: linkedError } = await db
    .select("signing_events", "signer_id")
    .in("signer_id", signers.map((s) => s.id))
    .in("kind", ["sent", "link_sent"]);
  if (linkedError) throw failure("read the signers' links", linkedError.code);
  const had = new Set(((linked ?? []) as { signer_id: number }[]).map((e) => e.signer_id));
  const from = await businessEmail(db);
  let told = 0;
  for (const signer of signers) {
    if (signer.id === except || !had.has(signer.id)) continue;
    try {
      const mail = await sendSigningCancelled(db, { clientId: client.id, signerId: signer.id, title: signer.signing_requests.title, business: client.name, name: signer.name, why }, from.sender ?? undefined);
      if (mail.sent) told += 1;
      else console.error("signing: a cancelled email did not go", { code: mail.code });
    } catch (caught) {
      console.error("signing: a cancelled email failed", { code: (caught as { code?: unknown })?.code ?? "UNEXPECTED" });
    }
  }
  return told;
}

const DAY = 86_400_000;

/**
 * The tick's email to one signer signing_due_reminders claimed (Task 84b): a reminder when the email of the signer's latest link went
 * out, else that email again (it was held or blocked, M2): the request email, or the turn email for a later signer (Task 85a). Each carries
 * a fresh link (EN152), made the working one only once the gate lets the email go; it lasts as long as the link before it, and at least a
 * day (signing_issue_token's floor).
 */
export async function remindSigner(db: ScopedDb, signerId: number, client: { id: number; name: string; timezone: string }, sender?: EmailSender): Promise<SigningMail> {
  const [signer, link] = await Promise.all([
    db.select("signing_signers", "name, signing_group, expires_at, signing_requests!inner(title)").eq("id", signerId).maybeSingle(),
    db.select("signing_events", "at").eq("signer_id", signerId).in("kind", ["sent", "link_sent"]).order("at", { ascending: false }).limit(1),
  ]);
  if (signer.error || !signer.data) throw failure("read the signer", signer.error?.code ?? "NOT_FOUND");
  if (link.error) throw failure("read the signer's link", link.error.code);
  // whether the latest link's email went (a held one after a Send again is sent again as such, never as a reminder)
  const since = ((link.data ?? []) as { at: string }[])[0]?.at ?? "-infinity";
  const sent = await db.select("signing_events", "id").eq("signer_id", signerId).eq("kind", "email_sent").gte("at", since).limit(1);
  if (sent.error) throw failure("read the signer's emails", sent.error.code);
  const row = signer.data as unknown as { name: string | null; signing_group: number; expires_at: string; signing_requests: { title: string } };
  const expiresAt = new Date(Math.max(Date.parse(row.expires_at), Date.now() + DAY + 60_000)).toISOString();
  const { token, hash } = newLinkToken();
  const common = { clientId: client.id, signerId, token, title: row.signing_requests.title, business: client.name, name: row.name, issue: (to: string) => issueSigningHash(db, signerId, hash, expiresAt, to) };
  if ((sent.data ?? []).length > 0) return sendSigningReminder(db, common, sender);
  const again = { ...common, expiresAt, timeZone: client.timezone };
  // Task ES-2b: the turn email for a later group (the first group, one person or several, gets the request email)
  return row.signing_group > 1 ? sendSigningTurn(db, again, sender) : sendSigningRequest(db, again, sender);
}

type TurnRow = { id: number; name: string | null; status: string; position: number; signing_group: number; expires_at: string | null };

/**
 * Task ES-2b (item 3): each signer of the group whose turn it is gets their email with a link of their own, made the working one only once the
 * gate lets the email go (as a reminder's; a held one goes again with the reminders sweep): the request email in group 1, the turn email in a
 * later group. `except`: signers the caller emailed already (the engine's first link, the next link a signer brought); `only`: one signer
 * (a replaced one); `expiresAt`: the links' end (else each signer's own). Whether every one went (true when none was left to email).
 */
export async function emailTurn(
  db: ScopedDb,
  m: { requestId: number; title: string; client: { id: number; name: string; timezone: string }; except?: number[]; only?: number; expiresAt?: string; replaces?: boolean },
  sender?: EmailSender,
): Promise<boolean> {
  const { data, error } = await db.select("signing_signers", "id, name, status, position, signing_group, expires_at").eq("request_id", m.requestId).order("position");
  if (error) throw failure("read the signers", error.code);
  const signers = (data ?? []) as unknown as TurnRow[];
  const group = Math.min(...signers.filter((s) => s.status !== "signed").map((s) => s.signing_group));
  let all = true;
  for (const s of signers) {
    if (s.signing_group !== group || !["sent", "viewed", "consented"].includes(s.status) || m.except?.includes(s.id) || (m.only !== undefined && s.id !== m.only)) continue;
    const expiresAt = m.expiresAt ?? s.expires_at;
    if (!expiresAt) continue;
    const { token, hash } = newLinkToken();
    const mail = {
      clientId: m.client.id, signerId: s.id, token, title: m.title, business: m.client.name, name: s.name, expiresAt, timeZone: m.client.timezone,
      ...(m.replaces && { replaces: true }),
      issue: (to: string) => issueSigningHash(db, s.id, hash, expiresAt, to),
    };
    all = (group > 1 ? await sendSigningTurn(db, mail, sender) : await sendSigningRequest(db, mail, sender)).sent && all;
  }
  return all;
}

/**
 * A signed-copy or cancelled email the gate held, sent again by the tick (Task 92 C118; signing_held_due claimed it): the signed copy with a
 * fresh link to it (EN152: it replaces the one before, issued only once the gate lets the email go), or the cancelled email saying why the
 * request stopped.
 */
export async function resendHeld(db: ScopedDb, signerId: number, kind: "signing_done" | "signing_cancelled", client: { id: number; name: string }, sender?: EmailSender): Promise<SigningMail> {
  const { data, error } = await db.select("signing_signers", "name, signing_requests!inner(title, status, signed_sha256)").eq("id", signerId).maybeSingle();
  if (error || !data) throw failure("read the signer", error?.code ?? "NOT_FOUND");
  const row = data as unknown as { name: string | null; signing_requests: { title: string; status: string; signed_sha256: string | null } };
  const common = { clientId: client.id, signerId, title: row.signing_requests.title, business: client.name, name: row.name };
  if (kind === "signing_cancelled") {
    const why = row.signing_requests.status as Stopped;
    if (!Object.hasOwn(WHY, why)) return { sent: false, code: "NOT_STOPPED" };
    return sendSigningCancelled(db, { ...common, why }, sender);
  }
  const sha = row.signing_requests.signed_sha256?.replace(/^\\x/, "");
  if (!sha) return { sent: false, code: "NOT_SIGNED" };
  const { token, hash } = newLinkToken();
  const issue = async () => {
    const issued = await db.rpc("signing_issue_copy_token", { p_signer_id: signerId, p_token_hash: hash });
    if (issued.error) throw failure("issue a link to the signed copy", issued.error.code);
  };
  return sendSigningDone(db, { ...common, token, signedSha256: sha, replaces: true, issue }, sender);
}

/**
 * One bulk-send item the tick holds the lease of (Task 87): signing_bulk_send makes its request with the server's first link, or holds,
 * skips or fails it with a reason (null then: nothing to email). A made request's first signer gets the request email, through the send
 * gate as every signing email; a held one is tried again by the reminders sweep.
 */
export async function sendBulkItem(db: ScopedDb, itemId: number, lock: string, client: { id: number; name: string; timezone: string }, sender?: EmailSender): Promise<SigningMail | null> {
  const { token, hash } = newLinkToken();
  const { data, error } = await db.rpc("signing_bulk_send", { p_item_id: itemId, p_lock: lock, p_token_hash: hash });
  if (error) throw failure("send a bulk item", error.code);
  const out = data as { outcome: string; signer_id?: number; expires_at?: string };
  if (out.outcome !== "made" || !out.signer_id || !out.expires_at) return null;
  const { data: signer, error: signerError } = await db.select("signing_signers", "name, request_id, signing_requests!inner(title)").eq("id", out.signer_id).maybeSingle();
  if (signerError || !signer) throw failure("read the signer", signerError?.code ?? "NOT_FOUND");
  const row = signer as unknown as { name: string | null; request_id: number; signing_requests: { title: string } };
  const first = await sendSigningRequest(
    db,
    { clientId: client.id, signerId: out.signer_id, token, title: row.signing_requests.title, business: client.name, name: row.name, expiresAt: out.expires_at, timeZone: client.timezone },
    sender,
  );
  // Task ES-2b: a template whose first group has several signers: the others get theirs (a held one goes again with the reminders sweep)
  await emailTurn(db, { requestId: row.request_id, title: row.signing_requests.title, client, except: [out.signer_id] }, sender);
  return first;
}
