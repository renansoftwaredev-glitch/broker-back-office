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
//    Task R6d-2: then what the label starts (src/lib/outreach/answers.ts afterReplyLabel: a positive reply's deal, full audit and drafted
//    answer, in Needs you within the poll; a "not now" or out-of-office reply's wait).
// The cursor moves only past what was read: a failure (Gmail's 5xx, a 429 or 403 rate limit through asSlowDown) throws and keeps it, so the next
// run reads the same records again (every write above holds once); a run that runs out of time keeps the cursor at the last record it finished.
// Fix round 1 (Ruling EN468 Y1): a message that fails 3 polls in a row is passed over and recorded (its Gmail id and code), and the rest are
// read. Fix round 2 (EN470 Z4): only a failure that comes back on every read counts (Gmail refusing the request for it, our reading of it, the
// database refusing its data); Gmail's 5xx, a network failure and any other database failure fail the poll, so the next run reads it again.
// A failed poll counts toward the 30 minutes after which the send gate holds the mailbox (EN470 Z6: it stays readable, and a poll that works
// lets it send again). An out-of-date cursor (404: Gmail keeps history about a week) starts from Gmail's profile cursor at once and reads the
// inbox and Spam again from a day before the mailbox was last read, at most 30 days back (review Y10), page by page [A], each finished page
// saved so a re-read resumes across runs (EN470 Z5); the mailbox sends nothing until it is read (backlog_pending: the gate's OB052). A
// revoked token or a 401 marks the mailbox unreadable (as sendFromMailbox does): Sending today says "Broken: reconnect", the gate holds its
// sends, and the poll waits for the reconnect, which keeps the cursor. Logs carry codes and ids, never content.
import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { DbError, ProviderError } from "@/lib/automation/errors";
import type { Json } from "@/lib/database.types";
import { asSlowDown, gmailError } from "@/lib/connectors/google/gmail";
import { googleUrl } from "@/lib/connectors/google/oauth";
import { providerFetch } from "@/lib/connectors/http";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { afterReplyLabel } from "../answers";
import { mailboxToken, unreadableOn } from "../mailboxes";
import { type GmailMessage, googleWarning, type Mail, readDsn, readMail } from "./bounce";
import { labelReply, stopRule, replyText } from "./labels";

const GMAIL = "https://gmail.googleapis.com";
const DAY = 86_400_000;
const PAGE = 100; // [A] history records a page
const PAGES = 5; // [A] pages a run: 500 messages at most, the rest the next run
// [A] an out-of-date cursor reads the inbox and Spam again from a day before the mailbox was last read, at most 30 days back, in pages of 100
// (fix round 1, review Y10), as many runs as it takes (fix round 2, EN470 Z5)
const RESYNC = { margin: DAY, maxDays: 30, page: 100 };
// Fix round 1 (EN468 Q4): replies Gmail files in Spam are read too
const READ_LABELS = ["INBOX", "SPAM"];

export type PollReport = { read: number; bounces: number; stops: number };
type Box = {
  address: string | null; status: string; readable: boolean; history_id: string | null; last_poll_at: string | null; resync_after: string | null; resync_page: string | null;
};
type List = { messages?: { id: string }[]; nextPageToken?: string };
type History = { history?: { id: string; messagesAdded?: { message: { id: string; labelIds?: string[] } }[] }[]; nextPageToken?: string; historyId?: string };

const must = <T>(result: { data: T; error: { code?: string } | null }, what: string): T => {
  if (result.error) throw new DbError(what, result.error.code);
  return result.data;
};
const codeOf = (failure: unknown) => (failure instanceof ProviderError ? failure.code : failure instanceof DbError ? `DB_${failure.code ?? "unknown"}` : failureCode(failure));
// a failure that is the mailbox's, never one message's: a rate limit (asSlowDown's 429), Google refusing the token (it is unreadable now) or
// the mailbox's access (403)
const mailboxWide = (failure: unknown) =>
  failure instanceof ProviderError && (failure.status === 429 || failure.status === 401 || failure.status === 403 || failure.code === "GOOGLE_AUTH_REVOKED");
// Fix round 2 (EN470 Z4): a message's failure that comes back on every read, so it counts toward the 3: Gmail refusing the request for it (a
// 4xx), the database refusing its data (22xxx), or our reading of it (any other error); never Gmail's 5xx, a network failure (no status) or
// another database failure, which pass
const strikes = (failure: unknown) =>
  failure instanceof ProviderError ? failure.status !== null && failure.status >= 400 && failure.status < 500
    : failure instanceof DbError ? (failure.code ?? "").startsWith("22")
      : true;

/** Fix round 1 (EN468 Y1): the control characters Postgres or a person's screen cannot take (NUL is refused in text and jsonb, 22P05), out. */
export const clean = (text: string) => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");

/**
 * Reads mailbox `mailboxId` of the client of `db` from its cursor: the replies it stored or read again, the bounces it recorded and the
 * stop or spam replies among the replies. `ai` is the model's client (tests); `deadline` (epoch ms) ends the run early, cursor kept. A poll
 * that fails lets its claim go and counts toward the 30 minutes after which the gate holds the mailbox's sends (outreach_poll_failed).
 */
export async function pollMailbox(db: ScopedDb, mailboxId: number, options: { ai?: Anthropic; now?: Date; deadline?: number } = {}): Promise<PollReport> {
  const box = must(await db.select("sender_mailboxes", "address, status, readable, history_id, last_poll_at, resync_after, resync_page").eq("id", mailboxId).maybeSingle(),
    "read the mailbox") as Box | null;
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
  // what was read (the history cursor, the re-read's page, the backlog), with the time of the read; the claim and the failure clock let go
  const save = async (fields: { history_id?: string; resync_after?: string | null; resync_page?: string | null; backlog_pending?: boolean }) => {
    const { error } = await db.update("sender_mailboxes", { ...fields, last_poll_at: now.toISOString(), poll_failing_since: null, poll_leased_until: null }).eq("id", mailboxId);
    if (error) throw new DbError("save the mailbox's cursor", error.code);
  };

  // One message, read and acted on (every write holds once, so a message read again changes nothing). A failure keeps the cursor; one that
  // comes back on every read (EN470 Z4) passes the message over on its third poll in a row, recorded (EN468 Y1), so one bad message never
  // stops the rest.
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
      if (mailboxWide(failure) || !strikes(failure)) throw failure;
      const code = codeOf(failure);
      console.error("mailbox poll: a message could not be read", { code, mailboxId, gmailId: id });
      if (!must(await db.rpc("outreach_poll_message_failed", { p_mailbox_id: mailboxId, p_gmail_id: id, p_reason: code }), "record the message's failure")) throw failure;
    }
  };

  let cursor = box.history_id;
  let resync = box.resync_after === null ? null : { after: box.resync_after, page: box.resync_page };

  // No cursor, or an out-of-date one: Gmail's cursor now, kept at once (what arrives from here on is read through the history), and a
  // re-read of the inbox and Spam from a day before the mailbox was last read (at most 30 days back), or, when one was under way, its window
  // again from its first page (what came since the lost cursor is the newest); sending waits for it (EN470 Z5)
  const restart = async () => {
    const profile = await get<{ historyId?: string }>("/gmail/v1/users/me/profile");
    if (typeof profile.historyId !== "string" || !/^[0-9]{1,20}$/.test(profile.historyId)) throw new ProviderError("GMAIL_NO_HISTORY_ID", null, true, null);
    const lastRead = box.last_poll_at === null ? Number.NaN : Date.parse(box.last_poll_at);
    const since = Math.max(Number.isFinite(lastRead) ? lastRead - RESYNC.margin : 0, now.getTime() - RESYNC.maxDays * DAY);
    cursor = profile.historyId;
    resync = { after: resync?.after ?? new Date(since).toISOString(), page: null };
    await save({ history_id: cursor, resync_after: resync.after, resync_page: null, backlog_pending: true });
  };

  // What reached the inbox or Spam since the cursor, page by page: true once read to its end (the cursor saved; the backlog read unless a
  // re-read is pending), false when the run stops first (the cursor saved at the last record it finished), null when Gmail no longer has it
  const history = async (): Promise<boolean | null> => {
    const start = cursor!;
    let pageToken: string | undefined;
    for (let pages = 1; ; pages++) {
      let page: History;
      try {
        page = await get<History>("/gmail/v1/users/me/history", { startHistoryId: start, historyTypes: "messageAdded", maxResults: PAGE, pageToken });
      } catch (failure) {
        if (failure instanceof ProviderError && failure.status === 404 && pageToken === undefined) return null;
        throw failure;
      }
      for (const record of page.history ?? []) {
        if (late()) return save({ history_id: cursor! }).then(() => false);
        for (const added of record.messagesAdded ?? []) {
          if (added.message.labelIds && !added.message.labelIds.some((label) => READ_LABELS.includes(label))) continue;
          await handle(added.message.id);
        }
        cursor = record.id;
      }
      if (!page.nextPageToken) return save({ history_id: page.historyId ?? cursor!, ...(resync === null && { backlog_pending: false }) }).then(() => true);
      if (pages >= PAGES) return save({ history_id: cursor! }).then(() => false); // the rest the next run
      pageToken = page.nextPageToken;
    }
  };

  // The re-read, from the page the last run stopped at: each finished page is saved (a page left halfway is read again: every write holds
  // once); a saved page Gmail no longer takes (400) starts the window again. True once the window is read: the re-read and the hold end.
  const reread = async (): Promise<boolean> => {
    const q = `(in:inbox OR in:spam) after:${Math.floor(Date.parse(resync!.after) / 1000)}`;
    let token = resync!.page;
    for (;;) {
      let list: List;
      try {
        list = await get<List>("/gmail/v1/users/me/messages", { q, maxResults: RESYNC.page, includeSpamTrash: "true", pageToken: token ?? undefined });
      } catch (failure) {
        if (failure instanceof ProviderError && failure.status === 400 && token !== null) {
          token = null;
          continue;
        }
        throw failure;
      }
      for (const message of list.messages ?? []) {
        if (late()) return false;
        await handle(message.id);
      }
      token = list.nextPageToken ?? null;
      if (token === null) return save({ resync_after: null, resync_page: null, backlog_pending: false }).then(() => true);
      await save({ resync_page: token });
    }
  };

  if (cursor === null) await restart();
  let read = await history();
  if (read === null) {
    await restart();
    read = await history();
  }
  if (read && resync !== null) await reread();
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
  // Task R6d-2: what the label starts (a positive reply's deal, full audit and drafted answer; a "not now" or out-of-office wait), after the
  // reply is stored and settled, so a failure here never loses the reply: it is logged by code, and the Replies board offers "Draft the answer"
  try {
    await afterReplyLabel(db, stored.message_id, typeof settled === "string" ? settled : null, { client: ai, now });
  } catch (failure) {
    console.error("mailbox poll: what the reply's label starts did not run", { code: codeOf(failure), mailboxId, messageId: stored.message_id });
  }
}
