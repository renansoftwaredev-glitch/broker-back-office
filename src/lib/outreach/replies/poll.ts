// Task R6d-1 (lead engine spec rev 8 R6d "Reading"; Rulings EN426, EN463 (the R6c-4 contract); EN428 C13, C29; carry C227): reading one
// outreach mailbox. Its own token (Vault, one call) reads what reached its inbox since its Gmail history cursor (sender_mailboxes.history_id):
// users.history.list (messageAdded, INBOX, 100 records a page [A], at most 5 pages a run [A]; developers.google.com/workspace/gmail/api/
// reference/rest/v1/users.history/list, read 2026-10-27), then each message with users.messages.get (format full). Each message, in order:
//  * from Google itself about a suspension or a limit, or Gmail's own sending-limit notice: sender_mailboxes.google_warning_at (R6c-4's health
//    job then pauses the account's mailboxes and lowers its runs to by hand, once per warning);
//  * a delivery status notification: the bounce on the send it answers (outreach_bounce_record: bounced_at, GMAIL_BOUNCED or
//    GMAIL_BOUNCED_SOFT; the send's status never changes; a permanent one suppresses and blocks the address);
//  * else a reply: stored once with its mailbox (outreach_reply_record: the new text only; mail answering no send of this mailbox is not kept),
//    labelled by the stop words, else the model (labelReply), and settled (outreach_reply_settle: the label's blocks, the spam pause and
//    message.replied, which ends the sequence). Nothing is ever sent here (C227: answers get their own gate path, R6d-2).
// The cursor moves only past what was read: a failure (Gmail's 5xx, a 429 or 403 rate limit through asSlowDown) throws and keeps it, so the next
// run reads the same records again (every write above holds once); a run that runs out of time keeps the cursor at the last record it finished.
// An out-of-date cursor (404: Gmail keeps history about a week) reads again only the inbox's last 2 days, at most 100 messages [A], then starts
// from Gmail's profile cursor read before them. A revoked token or a 401 marks the mailbox unreadable (as sendFromMailbox does): Sending today
// says "Broken: reconnect", the gate holds its sends, and the poll waits for the reconnect, which keeps the cursor. Logs carry codes and ids.
import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { DbError, ProviderError } from "@/lib/automation/errors";
import type { Json } from "@/lib/database.types";
import { asSlowDown, gmailError } from "@/lib/connectors/google/gmail";
import { googleUrl } from "@/lib/connectors/google/oauth";
import { providerFetch } from "@/lib/connectors/http";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { mailboxToken, unreadableOn } from "../mailboxes";
import { type GmailMessage, googleWarning, type Mail, readDsn, readMail } from "./bounce";
import { labelReply, stopRule, replyText } from "./labels";

const GMAIL = "https://gmail.googleapis.com";
const PAGE = 100; // [A] history records a page
const PAGES = 5; // [A] pages a run: 500 messages at most, the rest the next run
const RESYNC = { q: "in:inbox newer_than:2d", max: 100 }; // [A] what an out-of-date cursor reads again

export type PollReport = { read: number; bounces: number; stops: number };
type Box = { address: string | null; status: string; readable: boolean; history_id: string | null };
type History = { history?: { id: string; messagesAdded?: { message: { id: string; labelIds?: string[] } }[] }[]; nextPageToken?: string; historyId?: string };

const must = <T>(result: { data: T; error: { code?: string } | null }, what: string): T => {
  if (result.error) throw new DbError(what, result.error.code);
  return result.data;
};

/**
 * Reads mailbox `mailboxId` of the client of `db` from its cursor: the replies it stored or read again, the bounces it recorded and the
 * stop or spam replies among the replies. `ai` is the model's client (tests); `deadline` (epoch ms) ends the run early, cursor kept.
 */
export async function pollMailbox(db: ScopedDb, mailboxId: number, options: { ai?: Anthropic; now?: Date; deadline?: number } = {}): Promise<PollReport> {
  const now = options.now ?? new Date();
  const report: PollReport = { read: 0, bounces: 0, stops: 0 };
  const box = must(await db.select("sender_mailboxes", "address, status, readable, history_id").eq("id", mailboxId).maybeSingle(), "read the mailbox") as Box | null;
  if (box?.status !== "connected" || !box.readable) return report;
  const unreadable = unreadableOn(db, mailboxId); // a revoked token or a 401 (sendFromMailbox's rule)
  const token = await mailboxToken(db, mailboxId);
  const get = async <T>(path: string, query: Record<string, string | number | undefined> = {}): Promise<T> => {
    const params = new URLSearchParams(Object.entries(query).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])));
    const response = await providerFetch(
      "gmail",
      `${googleUrl(GMAIL, path)}${params.size ? `?${params}` : ""}`,
      { method: "GET", headers: { authorization: `Bearer ${token}`, accept: "application/json" } },
      { mapError: gmailError },
    )
      .catch(unreadable)
      .catch(asSlowDown); // Gmail's rate and daily limits are a 429: the cursor stays, the next run reads again
    return (await response.json()) as T;
  };
  const late = () => options.deadline !== undefined && Date.now() >= options.deadline;
  const save = async (cursor: string) => {
    const { error } = await db.update("sender_mailboxes", { history_id: cursor, last_poll_at: now.toISOString() }).eq("id", mailboxId);
    if (error) throw new DbError("save the mailbox's cursor", error.code);
  };

  // one message, read and acted on (every write holds once, so a message read again changes nothing)
  const handle = async (id: string) => {
    let message: GmailMessage;
    try {
      message = await get<GmailMessage>(`/gmail/v1/users/me/messages/${encodeURIComponent(id)}`, { format: "full" });
    } catch (failure) {
      if (failure instanceof ProviderError && failure.status === 404) return; // gone since (deleted): nothing to read
      throw failure;
    }
    if (message.labelIds?.includes("SENT") || message.labelIds?.includes("DRAFT")) return;
    const mail = readMail(message);
    if (mail.from !== null && mail.from === box.address) return;
    await act(db, mailboxId, mail, now, report, options.ai);
  };

  let cursor = box.history_id;
  let pages = 0;
  let pageToken: string | undefined;
  while (cursor !== null) {
    let page: History;
    try {
      page = await get<History>("/gmail/v1/users/me/history", { startHistoryId: box.history_id!, historyTypes: "messageAdded", labelId: "INBOX", maxResults: PAGE, pageToken });
    } catch (failure) {
      if (failure instanceof ProviderError && failure.status === 404 && pageToken === undefined) {
        cursor = null; // out of date: read the recent inbox again below
        break;
      }
      throw failure;
    }
    for (const record of page.history ?? []) {
      if (late()) return await save(cursor).then(() => report);
      for (const added of record.messagesAdded ?? []) {
        if (added.message.labelIds && !added.message.labelIds.includes("INBOX")) continue;
        await handle(added.message.id);
      }
      cursor = record.id;
    }
    pages++;
    if (!page.nextPageToken) {
      await save(page.historyId ?? cursor);
      return report;
    }
    if (pages >= PAGES) {
      await save(cursor); // the rest the next run
      return report;
    }
    pageToken = page.nextPageToken;
  }

  // no cursor, or an out-of-date one: Gmail's cursor now, then the inbox's last 2 days again
  const profile = await get<{ historyId?: string }>("/gmail/v1/users/me/profile");
  const list = await get<{ messages?: { id: string }[] }>("/gmail/v1/users/me/messages", { q: RESYNC.q, maxResults: RESYNC.max });
  for (const { id } of [...(list.messages ?? [])].reverse()) {
    if (late()) return report; // the cursor stays out of date: the next run reads these again
    await handle(id);
  }
  if (typeof profile.historyId === "string" && /^[0-9]{1,20}$/.test(profile.historyId)) await save(profile.historyId);
  return report;
}

// What one message is and what it does.
async function act(db: ScopedDb, mailboxId: number, mail: Mail, now: Date, report: PollReport, ai: Anthropic | undefined) {
  const dsn = readDsn(mail);
  if (googleWarning(mail) || dsn === "limit") {
    // once per warning: a warning read again (its receipt not after the time it was recorded) changes nothing
    const { error } = await db.update("sender_mailboxes", { google_warning_at: now.toISOString() }).eq("id", mailboxId)
      .or(`google_warning_at.is.null,google_warning_at.lt."${mail.receivedAt.toISOString()}"`);
    if (error) throw new DbError("record Google's warning", error.code);
    return;
  }
  if (dsn) {
    const recorded = must(await db.rpc("outreach_bounce_record", { p_mailbox_id: mailboxId, p_bounce: { recipient: dsn.recipient, thread_id: mail.threadId, permanent: dsn.permanent } }), "record the bounce");
    if (recorded) report.bounces++;
    return;
  }
  const text = replyText(mail.text);
  const stored = must(
    await db.rpc("outreach_reply_record", {
      p_mailbox_id: mailboxId,
      p_reply: { provider_id: mail.id, thread_id: mail.threadId, from: mail.from, subject: mail.subject, body: text, received_at: mail.receivedAt.toISOString() } as Json,
    }),
    "store the reply",
  ) as { message_id: number; label: string | null } | null;
  if (!stored) return; // it answers no send of this mailbox
  // a reply read again keeps its label (no second model call); a new one: the stop words, else the model
  const label = stored.label === null ? await labelReply(db, text, ai) : null;
  const settled = must(
    await db.rpc("outreach_reply_settle", { p_message_id: stored.message_id, p_label: label as string, p_label_by: (label === null ? null : stopRule(text) ? "rule" : "model") as string }),
    "label the reply",
  );
  report.read++;
  if (settled === "stop" || settled === "spam") report.stops++;
}
