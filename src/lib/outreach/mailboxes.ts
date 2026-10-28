// Task R6c-2 (spec "Sending setup", the tenancy decision; EN426; EN428 C9, C32): the outreach mailboxes. Each is a real person's mailbox in the
// separate outreach workspace, connected through that workspace's own Internal app with both gmail.send and gmail.readonly (the Settings →
// Sending page's "Connect a mailbox"); its refresh token is the Vault secret mbx_<client>_<id>, read for one call and never logged. It may
// send only while connected and readable (bounces and stop replies arrive there; R6d-1's poll keeps `readable`), and never while paused.
// Gmail's profile, read once at connect, proves the app can read it and gives the history cursor: GET /gmail/v1/users/me/profile
// ({emailAddress, messagesTotal, threadsTotal, historyId}; gmail.readonly is one of its scopes; developers.google.com/workspace/gmail/api/
// reference/rest/v1/users/getProfile, read 2026-10-26). Every send carries the one-click unsubscribe pair of RFC 8058 3.1 ("List-Unsubscribe"
// with one HTTPS URI, "List-Unsubscribe-Post: List-Unsubscribe=One-Click"); Gmail signs them with the domain's DKIM key (section 4).
// Failures leave as codes; no token, address or Google's words reach an error or a log.
import "server-only";
import { randomUUID } from "node:crypto";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { asSlowDown, buildMime, GMAIL_MAX_RAW, gmailError } from "@/lib/connectors/google/gmail";
import { accessFromRefresh, exchangeGoogleCode, googleAuthUrl, googleRedirectUri, googleUrl } from "@/lib/connectors/google/oauth";
import { providerFetch } from "@/lib/connectors/http";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { bannedWordIn } from "./words";

const GMAIL = "https://gmail.googleapis.com";
/** The OAuth state's provider key for a mailbox connect (private.oauth_states.provider). */
export const OUTREACH_PROVIDER = "outreach";
/** The Internal app's two scopes: send, and read (bounces, stops and replies arrive in the mailbox). */
export const OUTREACH_SCOPES = { send: "https://www.googleapis.com/auth/gmail.send", read: "https://www.googleapis.com/auth/gmail.readonly" } as const;

// The state's one scope key names the mailbox it connects (oauth_states keeps the app's keys; "mailbox_<id>" fits their pattern).
export const mailboxStateKey = (mailboxId: number): string => `mailbox_${mailboxId}`;
const mailboxOfState = (keys: readonly string[]): number | null => {
  const match = keys.length === 1 ? /^mailbox_([1-9][0-9]{0,17})$/.exec(keys[0]!) : null;
  return match ? Number(match[1]) : null;
};

/** The word of OB_WORDS_FL a sender's name holds (EN424: the name is in every email's intro and footer), without its "*", or null. */
export function senderNameWord(name: string): string | null {
  return bannedWordIn(name)?.replace(/\*$/, "") ?? null;
}
/** The refusal of a sender's name with such a word: its code (sendFromMailbox's) and its words (Connect a mailbox's), one rule for both. */
export const MAILBOX_NAME_RESTRICTED = "MAILBOX_NAME_RESTRICTED";
export const senderNameRefusal = (word: string): string => `Prospecting email never uses the word "${word}", so it cannot be in the sender's name.`;
/** A mailbox paused for its name (Task R6c-3, carry C223): the pause's reason, in the words Settings → Sending shows. */
export const NAME_PAUSED = "The sender's name holds a word prospecting email never uses. Connect the mailbox again under another name.";

/** The outreach workspace's sign-in page for this state, asking for both scopes (the address comes with the token answer). */
export const mailboxAuthUrl = (state: string): string => googleAuthUrl(state, [OUTREACH_SCOPES.send, OUTREACH_SCOPES.read], googleRedirectUri(), "outreach");

/** How a mailbox connect ended: the callback's ?connected=mailbox or ?error=<kind> on Settings → Sending. */
export type MailboxConnectOutcome = "connected" | "state" | "denied" | "no_refresh_token" | "admin" | "scopes" | "domain" | "address" | "in_use" | "unreadable" | "google";

const codeOf = (error: unknown): string => (error instanceof ProviderError ? error.code : error instanceof DbError ? `DB_${error.code ?? "unknown"}` : "UNEXPECTED");
const lower = (address: string) => address.trim().toLowerCase();

// Gmail's profile with an access token: the mailbox's address and its history cursor; null when Gmail did not answer with them.
async function readProfile(token: string): Promise<{ address: string; historyId: string } | null> {
  const response = await providerFetch("gmail", googleUrl(GMAIL, "/gmail/v1/users/me/profile"), { method: "GET", headers: { authorization: `Bearer ${token}`, accept: "application/json" } });
  const profile = (await response.json().catch(() => null)) as { emailAddress?: unknown; historyId?: unknown } | null;
  return typeof profile?.emailAddress === "string" && typeof profile.historyId === "string" && /^[0-9]{1,20}$/.test(profile.historyId)
    ? { address: lower(profile.emailAddress), historyId: profile.historyId }
    : null;
}

/**
 * The callback's half of a mailbox connect (GET /api/oauth/google/callback, a state with provider "outreach"), for the client of `db` (the
 * service role through scopedDb, after the member's own state was taken): Google's answer, the code for a refresh token of the outreach
 * app, both scopes granted, a verified address on the mailbox's own domain (a connected mailbox reconnects as its own address only), one
 * read of Gmail's profile as that address; then the mailbox marked connected and readable and its token into Vault, in one call (an address
 * already another mailbox refuses it and keeps nothing: fix round 1, EN456 M1). Nothing is kept on any failure. Logs carry a code and the
 * client id only.
 */
export async function finishMailboxConnect(
  db: ScopedDb,
  clientId: number,
  input: { keys: readonly string[]; code: string | null; denied: boolean; userId: string },
): Promise<MailboxConnectOutcome> {
  const mailboxId = mailboxOfState(input.keys);
  if (mailboxId === null) return "state";
  if (input.denied) return "denied";
  if (!input.code) return "google";
  const fail = (outcome: MailboxConnectOutcome, error: unknown): MailboxConnectOutcome => {
    console.error("mailbox connect: not connected", { code: codeOf(error), clientId });
    return outcome;
  };

  const { data: row, error: readError } = await db.select("sender_mailboxes", "address, sender_domains(domain)").eq("id", mailboxId).maybeSingle();
  if (readError) return fail("google", new DbError("read the mailbox", readError.code));
  const box = row as { address: string | null; sender_domains: { domain: string } | null } | null;
  if (!box?.sender_domains) return "state";

  let exchanged: Awaited<ReturnType<typeof exchangeGoogleCode>>;
  try {
    exchanged = await exchangeGoogleCode(input.code, googleRedirectUri(), "outreach");
  } catch (error) {
    const code = codeOf(error);
    return fail(code === "GOOGLE_NO_REFRESH_TOKEN" ? "no_refresh_token" : code === "GOOGLE_ADMIN_BLOCKED" ? "admin" : "google", error);
  }
  if (!exchanged.scopes.includes(OUTREACH_SCOPES.send) || !exchanged.scopes.includes(OUTREACH_SCOPES.read)) return "scopes";
  const address = exchanged.email ? lower(exchanged.email) : null;
  if (!address) return "google";
  if (address.slice(address.lastIndexOf("@") + 1) !== box.sender_domains.domain) return "domain";
  if (box.address !== null && box.address !== address) return "address";

  let profile: { address: string; historyId: string } | null;
  try {
    profile = await readProfile(exchanged.accessToken);
  } catch (error) {
    return fail("unreadable", error);
  }
  if (profile?.address !== address) return "unreadable";

  const connected = await db.rpc("sender_mailbox_connected", {
    p_mailbox_id: mailboxId, p_address: address, p_history_id: profile.historyId, p_user: input.userId, p_secret: exchanged.refreshToken,
  });
  if (connected.error?.code === "23505") return "in_use";
  if (connected.error) return fail("google", new DbError("mark the mailbox connected", connected.error.code));
  return "connected";
}

/**
 * fix round 1 (EN456 M3): a failure that says Google stopped the mailbox's token, or Gmail refused it, means the app can no longer read the
 * mailbox either, so it is marked unreadable at once (Settings → Sending says "Broken: reconnect"; the gate holds it; the poll waits for the
 * reconnect); then the failure goes on to the caller. Task R6d-1: the send and the poll share it.
 */
export const unreadableOn = (db: ScopedDb, mailboxId: number) => async (failure: unknown): Promise<never> => {
  if (failure instanceof ProviderError && (failure.code === "GOOGLE_AUTH_REVOKED" || failure.status === 401)) {
    const { error } = await db.update("sender_mailboxes", { readable: false }).eq("id", mailboxId);
    if (error) console.error("outreach mailbox: not marked unreadable", { code: `DB_${error.code}`, mailboxId });
  }
  throw failure;
};

/** The mailbox's access token, from its refresh token (the Vault secret, read for this one call); MAILBOX_NOT_CONNECTED without one. */
export async function mailboxToken(db: ScopedDb, mailboxId: number): Promise<string> {
  const { data: secret, error } = await db.rpc("sender_mailbox_secret_read", { p_mailbox_id: mailboxId });
  if (error) throw new DbError("read the mailbox's token", error.code);
  if (!secret) throw new ProviderError("MAILBOX_NOT_CONNECTED", 401, false, null);
  return accessFromRefresh(secret, "outreach").catch(unreadableOn(db, mailboxId));
}

/**
 * An outreach email: one recipient, plain text (the footer is the body's last paragraph), and the lead's one-click unsubscribe address.
 * Task R6d-2 (carry C227): an answer names the Gmail thread it goes in and the reply it answers (its Gmail id).
 */
export type OutgoingEmail = { to: string; subject: string; body: string; unsubscribeUrl: string; thread?: { id: string; replyTo: string | null } };

const MESSAGE_ID = /^<[^<>\s]{1,250}>$/;
// Task R6d-2: the Message-ID (and References) of the reply an answer answers, so the prospect's mail program shows it in the thread. Best
// effort: Gmail keeps it in the thread by the thread's id either way, so a failure here never stops the answer.
async function answeringHeaders(token: string, replyTo: string): Promise<Record<string, string>> {
  try {
    const response = await providerFetch(
      "gmail",
      `${googleUrl(GMAIL, `/gmail/v1/users/me/messages/${encodeURIComponent(replyTo)}`)}?format=metadata&metadataHeaders=Message-ID&metadataHeaders=References`,
      { method: "GET", headers: { authorization: `Bearer ${token}`, accept: "application/json" } },
      { mapError: gmailError },
    );
    const message = (await response.json()) as { payload?: { headers?: { name?: unknown; value?: unknown }[] } };
    const header = (name: string) => {
      const value = message.payload?.headers?.find((h) => typeof h.name === "string" && h.name.toLowerCase() === name)?.value;
      return typeof value === "string" ? value.trim() : "";
    };
    const id = header("message-id");
    if (!MESSAGE_ID.test(id)) return {};
    // the thread's earlier ids, newest last, as many as fit one header line
    let references = id;
    for (const ref of header("references").split(/\s+/).filter((r) => MESSAGE_ID.test(r) && r !== id).reverse()) {
      if (ref.length + 1 + references.length > 900) break;
      references = `${ref} ${references}`;
    }
    return { "In-Reply-To": id, References: references };
  } catch {
    return {};
  }
}

/**
 * Sends `email` from the mailbox `mailboxId` of the client of `db`, with that mailbox's own token (read from Vault for this call), From its
 * person's name and its address, and the two unsubscribe headers. Refused before anything leaves: a mailbox that is not this client's or not
 * connected (MAILBOX_NOT_CONNECTED, 401), one the app cannot read (MAILBOX_UNREADABLE, 401), a paused one (MAILBOX_PAUSED), an unsubscribe
 * address that is not one https address (MAILBOX_BAD_MESSAGE, 400). The caps, the window and the content rules are the gate's (R6c-3).
 */
export async function sendFromMailbox(db: ScopedDb, mailboxId: number, email: OutgoingEmail): Promise<{ providerId: string }> {
  const { data, error } = await db.select("sender_mailboxes", "address, first_name, last_name, status, readable, paused_reason").eq("id", mailboxId).maybeSingle();
  if (error) throw new DbError("read the mailbox", error.code);
  const box = data as { address: string | null; first_name: string; last_name: string; status: string; readable: boolean; paused_reason: string | null } | null;
  if (box?.status !== "connected" || !box.address) throw new ProviderError("MAILBOX_NOT_CONNECTED", 401, false, null);
  if (!box.readable) throw new ProviderError("MAILBOX_UNREADABLE", 401, false, null);
  if (box.paused_reason !== null) throw new ProviderError("MAILBOX_PAUSED", null, false, null);
  // fix round 1 (EN456 I2): the name in From is checked here, whatever wrote the row (Connect a mailbox checks it first, for its words).
  // Task R6c-3 (carry C223): the refusal is this mailbox's: it is paused with the reason (a person renames or replaces it and resumes)
  if (senderNameWord(box.first_name) !== null || senderNameWord(box.last_name) !== null) {
    const { error: pauseError } = await db.update("sender_mailboxes", { paused_reason: NAME_PAUSED }).eq("id", mailboxId).is("paused_reason", null);
    if (pauseError) console.error("mailbox send: not paused", { code: `DB_${pauseError.code}`, mailboxId });
    throw new ProviderError(MAILBOX_NAME_RESTRICTED, null, false, null);
  }
  const link = URL.canParse(email.unsubscribeUrl) ? new URL(email.unsubscribeUrl) : null;
  if (link?.protocol !== "https:" || link.href !== email.unsubscribeUrl) throw new ProviderError("MAILBOX_BAD_MESSAGE", 400, false, null);
  if (email.thread && !/^[A-Za-z0-9_-]{1,100}$/.test(email.thread.id)) throw new ProviderError("MAILBOX_BAD_MESSAGE", 400, false, null);

  const mime = (extra: Record<string, string> = {}) => {
    let raw: string;
    try {
      raw = buildMime({
        from: box.address!,
        fromName: `${box.first_name} ${box.last_name}`,
        to: email.to,
        subject: email.subject,
        body: email.body,
        headers: { "List-Unsubscribe": `<${email.unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click", ...extra },
      });
    } catch {
      throw new ProviderError("MAILBOX_BAD_MESSAGE", 400, false, null);
    }
    if (raw.length > GMAIL_MAX_RAW) throw new ProviderError("MESSAGE_TOO_LARGE", 400, false, null);
    return raw;
  };
  let raw = mime(); // checked before the mailbox's token is read

  const token = await mailboxToken(db, mailboxId);
  if (email.thread?.replyTo) raw = mime(await answeringHeaders(token, email.thread.replyTo));
  const unreadable = unreadableOn(db, mailboxId);
  const response = await providerFetch(
    "gmail",
    googleUrl(GMAIL, "/gmail/v1/users/me/messages/send"),
    {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ raw, ...(email.thread && { threadId: email.thread.id }) }),
    },
    { mapError: gmailError },
  )
    .catch(unreadable)
    // Task R6c-3 fix round 1 (EN457 M9): Gmail's rate and daily limits (403 rateLimitExceeded, dailyLimitExceeded) and 429 are being told to
    // slow down, as the client's own Gmail sender reads them: the engine waits (the next day for the daily one); the mailbox is not broken
    .catch(asSlowDown);
  const answer = (await response.json().catch(() => null)) as { id?: unknown; threadId?: unknown } | null;
  // Task R6d-1 fix round 1 (review Y13): the Gmail thread it went in, on its link (by its unsubscribe token), so the poll matches replies and
  // bounces in that thread to it. Best effort: the email went, so a failure here is logged by code and never fails the send
  const linkToken = link.pathname.split("/").at(-1) ?? "";
  if (typeof answer?.threadId === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(answer.threadId) && /^[A-Za-z0-9_-]{43}$/.test(linkToken)) {
    const { error: threadError } = await db.rpc("outreach_link_thread", { p_token: linkToken, p_thread: answer.threadId });
    if (threadError) console.error("mailbox send: its thread not recorded", { code: `DB_${threadError.code}`, mailboxId });
  }
  // accepted; an answer without an id still went, so it is recorded under an id of ours (as the client's own Gmail sender does)
  return { providerId: typeof answer?.id === "string" && answer.id ? answer.id : `gmail-${randomUUID()}` };
}
