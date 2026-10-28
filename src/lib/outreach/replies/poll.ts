// Task R6d-1 (lead engine spec rev 8 R6d "Reading"; Rulings EN426, EN463 (the R6c-4 contract) as EN468 amends it; EN428 C13, C29; carry
// C227): reading one outreach mailbox. Its own token (Vault, one call) reads what reached its inbox or its Spam since its Gmail history cursor
// (sender_mailboxes.history_id): users.history.list (messageAdded, 100 records a page [A], at most 5 pages a run [A]; developers.google.com/
// workspace/gmail/api/reference/rest/v1/users.history/list, read 2026-10-27), then each message with users.messages.get (format full). Each
// message, in order:
//  * from Google itself about a suspension or a sending limit, or Gmail's own sending-limit notice: sender_mailboxes.google_warning_at (R6c-4's
//    health job then pauses the account's mailboxes and lowers its runs to by hand, once per warning);
//  * a delivery status notification: the bounce on the send it answers, by its class (outreach_bounce_record: bounced_at, GMAIL_BOUNCED,
//    GMAIL_REJECTED or GMAIL_BOUNCED_SOFT; the send's status never changes; a hard one suppresses and blocks the address); one that says the
//    mail went is nothing;
//  * else a reply: stored once with its mailbox, without control characters (outreach_reply_record: the new text only; mail answering no send
//    of this mailbox is not kept), labelled by the stop words, else the model (labelReply), and settled (outreach_reply_settle: the label's
//    blocks, the spam pause and message.replied, which ends the sequence). Nothing is ever sent here (C227: answers get their own gate path).
// The cursor moves only past what was read: a failure (Gmail's 5xx, a 429 or 403 rate limit through asSlowDown) throws and keeps it, so the next
// run reads the same records again (every write above holds once); a run that runs out of time keeps the cursor at the last record it finished.
// Fix round 1 (Ruling EN468 Y1): a message that fails 3 polls in a row is passed over and recorded (its Gmail id and code), and the rest are
// read; a failed poll counts toward the 30 minutes after which the mailbox is made unreadable, so a mailbox sends only while it is read.
// An out-of-date cursor (404: Gmail keeps history about a week) reads the inbox and Spam again from a day before the mailbox was last read,
// at most 30 days back, page by page [A], then starts from Gmail's profile cursor read before them (review Y10). A revoked token or a 401 marks
// the mailbox unreadable (as sendFromMailbox does): Sending today says "Broken: reconnect", the gate holds its sends, and the poll waits for the
// reconnect, which keeps the cursor. Logs carry codes and ids, never content.
import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { DbError, ProviderError } from "@/lib/automation/errors";
import type { Json } from "@/lib/database.types";
import { asSlowDown, gmailError } from "@/lib/connectors/google/gmail";
import { googleUrl } from "@/lib/connectors/google/oauth";
import { providerFetch } from "@/lib/connectors/http";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { mailboxToken, unreadableOn } from "../mailboxes";
import { type GmailMessage, googleWarning, type Mail, readDsn, readMail } from "./bounce";
import { labelReply, stopRule, replyText } from "./labels";

const GMAIL = "https://gmail.googleapis.com";
const DAY = 86_400_000;
const PAGE = 100; // [A] history records a page
const PAGES = 5; // [A] pages a run: 500 messages at most, the rest the next run
// [A] an out-of-date cursor reads the inbox and Spam again from a day before the mailbox was last read, at most 30 days back, in pages of 100,
// at most 20 pages (fix round 1, review Y10)
const RESYNC = { margin: DAY, maxDays: 30, page: 100, pages: 20 };
// Fix round 1 (EN468 Q4): replies Gmail files in Spam are read too
const READ_LABELS = ["INBOX", "SPAM"];

export type PollReport = { read: number; bounces: number; stops: number };
type Box = { address: string | null; status: string; readable: boolean; history_id: string | null; last_poll_at: string | null };
type History = { history?: { id: string; messagesAdded?: { message: { id: string; labelIds?: string[] } }[] }[]; nextPageToken?: string; historyId?: string };

const must = <T>(result: { data: T; error: { code?: string } | null }, what: string): T => {
  if (result.error) throw new DbError(what, result.error.code);
  return result.data;
};
const codeOf = (failure: unknown) => (failure instanceof ProviderError ? failure.code : failure instanceof DbError ? `DB_${failure.code ?? "unknown"}` : failureCode(failure));
// a failure that is the mailbox's, never one message's: a rate limit (asSlowDown's 429) or Google refusing the token (it is unreadable now)
const mailboxWide = (failure: unknown) =>
  failure instanceof ProviderError && (failure.status === 429 || failure.status === 401 || failure.code === "GOOGLE_AUTH_REVOKED");

/** Fix round 1 (EN468 Y1): the control characters Postgres or a person's screen cannot take (NUL is refused in text and jsonb, 22P05), out. */
export const clean = (text: string) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");

/**
 * Reads mailbox `mailboxId` of the client of `db` from its cursor: the replies it stored or read again, the bounces it recorded and the
 * stop or spam replies among the replies. `ai` is the model's client (tests); `deadline` (epoch ms) ends the run early, cursor kept. A poll
 * that fails lets its claim go and counts toward the 30 minutes after which the mailbox is made unreadable (outreach_poll_failed).
 */
export async function pollMailbox(db: ScopedDb, mailboxId: number, options: { ai?: Anthropic; now?: Date; deadline?: number } = {}): Promise<PollReport> {
  const box = must(await db.select("sender_mailboxes", "address, status, readable, history_id, last_poll_at").eq("id", mailboxId).maybeSingle(), "read the mailbox") as Box | null;
  if (box?.status !== "connected" || !box.readable) return { read: 0, bounces: 0, stops: 0 };
  try {
    return await read(db, mailboxId, box, options);
  } catch (failure) {
    const { error } = await db.rpc("outreach_poll_failed", { p_mailbox_id: mailboxId, p_reason: codeOf(failure) });
    if (error) console.error("mailbox poll: its failure not recorded", { code: `DB_${error.code}`, mailboxId });
    throw failure;
  }
}

async function read(db: ScopedDb, mailboxId: number, box: Box, options: { ai?: Anthropic; now?: Date; deadline?: number }): Promise<PollReport> {
  const now = options.now ?? new Date();
  const report: PollReport = { read: 0, bounces: 0, stops: 0 };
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
  // the cursor, the time of the read, the claim and the failure clock let go; `caughtUp`: the backlog a reconnect left is read
  const save = async (cursor: string, caughtUp: boolean) => {
    const { error } = await db.update("sender_mailboxes", {
      history_id: cursor, last_poll_at: now.toISOString(), poll_failing_since: null, poll_leased_until: null, ...(caughtUp && { backlog_pending: false }),
    }).eq("id", mailboxId);
    if (error) throw new DbError("save the mailbox's cursor", error.code);
  };

  // One message, read and acted on (every write holds once, so a message read again changes nothing). A failure that is the message's own
  // keeps the cursor; on its third poll in a row the message is passed over and recorded (EN468 Y1), so one bad message never stops the rest.
  const handle = async (id: string) => {
    try {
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
    } catch (failure) {
      if (mailboxWide(failure)) throw failure;
      const code = codeOf(failure);
      console.error("mailbox poll: a message could not be read", { code, mailboxId, gmailId: id });
      if (!must(await db.rpc("outreach_poll_message_failed", { p_mailbox_id: mailboxId, p_gmail_id: id, p_reason: code }), "record the message's failure")) throw failure;
    }
  };

  let cursor = box.history_id;
  let pages = 0;
  let pageToken: string | undefined;
  while (cursor !== null) {
    let page: History;
    try {
      page = await get<History>("/gmail/v1/users/me/history", { startHistoryId: box.history_id!, historyTypes: "messageAdded", maxResults: PAGE, pageToken });
    } catch (failure) {
      if (failure instanceof ProviderError && failure.status === 404 && pageToken === undefined) {
        cursor = null; // out of date: read the recent mail again below
        break;
      }
      throw failure;
    }
    for (const record of page.history ?? []) {
      if (late()) return await save(cursor, false).then(() => report);
      for (const added of record.messagesAdded ?? []) {
        if (added.message.labelIds && !added.message.labelIds.some((label) => READ_LABELS.includes(label))) continue;
        await handle(added.message.id);
      }
      cursor = record.id;
    }
    pages++;
    if (!page.nextPageToken) {
      await save(page.historyId ?? cursor, true);
      return report;
    }
    if (pages >= PAGES) {
      await save(cursor, false); // the rest the next run
      return report;
    }
    pageToken = page.nextPageToken;
  }

  // no cursor, or an out-of-date one: Gmail's cursor now, then the inbox and Spam again from a day before the mailbox was last read (at most
  // 30 days back), page by page; the cursor is saved only once the window is read (a run out of time reads it again next time)
  const profile = await get<{ historyId?: string }>("/gmail/v1/users/me/profile");
  const lastRead = box.last_poll_at === null ? Number.NaN : Date.parse(box.last_poll_at);
  const since = Math.max(Number.isFinite(lastRead) ? lastRead - RESYNC.margin : 0, now.getTime() - RESYNC.maxDays * DAY);
  const q = `(in:inbox OR in:spam) after:${Math.floor(since / 1000)}`;
  const ids: string[] = [];
  let listToken: string | undefined;
  for (let p = 0; p < RESYNC.pages; p++) {
    const list = await get<{ messages?: { id: string }[]; nextPageToken?: string }>("/gmail/v1/users/me/messages",
      { q, maxResults: RESYNC.page, includeSpamTrash: "true", pageToken: listToken });
    ids.push(...(list.messages ?? []).map((m) => m.id));
    listToken = list.nextPageToken;
    if (!listToken) break;
  }
  if (listToken) console.error("mailbox poll: more mail than the re-read window holds", { code: "RESYNC_CAPPED", mailboxId });
  for (const id of ids.reverse()) {
    if (late()) return report; // the cursor stays out of date: the next run reads these again
    await handle(id);
  }
  if (typeof profile.historyId === "string" && /^[0-9]{1,20}$/.test(profile.historyId)) await save(profile.historyId, true);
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
  if (dsn === "delivered") return; // it says the mail went: neither a bounce nor a reply (review Y7)
  if (dsn) {
    const bounce = { recipient: dsn.recipient, thread_id: mail.threadId, class: dsn.class, received_at: mail.receivedAt.toISOString() };
    if (must(await db.rpc("outreach_bounce_record", { p_mailbox_id: mailboxId, p_bounce: bounce }), "record the bounce")) report.bounces++;
    return;
  }
  const text = clean(replyText(mail.text));
  const stored = must(
    await db.rpc("outreach_reply_record", {
      p_mailbox_id: mailboxId,
      p_reply: { provider_id: mail.id, thread_id: mail.threadId, from: mail.from, subject: clean(mail.subject), body: text, received_at: mail.receivedAt.toISOString() } as Json,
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
