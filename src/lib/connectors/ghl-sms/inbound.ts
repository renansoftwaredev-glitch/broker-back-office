// Replies and STOP texts that come in through the client's own GoHighLevel account (engine Task 70, EN131). A private integration cannot
// receive GoHighLevel's webhooks and a workflow's webhook carries no message id (task-70-verify.md rows 29-36), so the engine's poll seam
// reads the location's texts every 5 minutes [A] (GET /conversations/messages/export, scope conversations/message.readonly, row 37) from
// the time in connections.poll_cursor, and each inbound one goes to handleInboundSms (Task 28): an opt-out is recorded, a reply ends or
// resumes runs. A text seen twice is a duplicate (GoHighLevel's message id is the provider id), so the poll re-reads a short overlap. The
// cost: a reply or a STOP arrives up to about 5 minutes late; the do-not-disturb read before every send (sms.ts) closes the gap for sends.
import "server-only";
import { ProviderError } from "@/lib/automation/errors";
import type { PollSpec } from "@/lib/automation/polls";
import { handleInboundSms } from "@/lib/connectors/sms-inbound";
import type { GhlMessagePage } from "@/lib/ghl/types";
import { countGhlRequests, ghlTexting, toProviderError } from "./sms";

export const GHL_POLL_EVERY_MS = 5 * 60_000; // [A] EN131
// [A] each poll reads again from 2 minutes before the cursor, so a text GoHighLevel lists a little late is still seen; repeats are duplicates
const OVERLAP_MS = 2 * 60_000;
const PAGE_SIZE = 100;
// [A] at most 10 pages (1,000 texts) a poll, and none started in its last 2 s: the next poll goes on from the newest text read
const MAX_PAGES = 10;
const STOP_BEFORE_DEADLINE_MS = 2_000;

// The cursor: the time of the newest text read, as ISO 8601, or {"at": that time, "more": true} when the poll stopped at its bound with
// pages left. The next poll reads from 2 minutes before a plain time (the overlap), and from the time itself after a stop at the bound, so
// a burst of more texts than one poll reads is never read again from its start.
type Cursor = { at: number; more: boolean };
function cursorOf(raw: string | null, now: number): Cursor {
  if (raw === null) return { at: now, more: false }; // a new switch starts with what comes after it
  let value: unknown = raw;
  if (raw.startsWith("{")) {
    try {
      value = JSON.parse(raw);
    } catch {
      value = null;
    }
  }
  const at = Date.parse(typeof value === "string" ? value : String((value as { at?: unknown } | null)?.at ?? ""));
  return Number.isFinite(at) ? { at, more: typeof value === "object" && (value as { more?: unknown }).more === true } : { at: now, more: false };
}

// Polls skip Deleted clients (EN100, EN104), so the client here is never in Deleted; a Deleted client's texts are read after a Restore,
// from where its cursor stopped.
export const ghlSmsInboundPoll: PollSpec = {
  provider: "ghl",
  everyMs: GHL_POLL_EVERY_MS,
  jitterMs: 60_000,
  async run({ db, connection, now, deadline, clientName }) {
    const since = cursorOf(connection.poll_cursor, now);
    const startDate = new Date(since.more ? since.at : since.at - OVERLAP_MS).toISOString();
    const client = { id: connection.client_id, name: await clientName(), deleted: false };
    const { ghl, count } = await ghlTexting(db, { deadline });
    let latest = since.at;
    let more = false;
    let pages = 0;
    // an answer the poll cannot go on from (review M3): kept out of the cursor, stored as the poll's code
    const unreadable = () => new ProviderError("GHL_ANSWER_INVALID", 200, true, null);
    try {
      let cursor: string | null = null;
      for (let page = 0; ; page++) {
        if (page >= MAX_PAGES || Date.now() >= deadline - STOP_BEFORE_DEADLINE_MS) {
          more = true;
          break;
        }
        const { messages, nextCursor }: GhlMessagePage = await ghl.exportMessages({ startDate, cursor, limit: PAGE_SIZE }).catch((error: unknown) => {
          throw toProviderError(error);
        });
        pages++;
        let timed = false;
        for (const message of messages) {
          if (message.direction === "inbound" && message.id && message.from) {
            await handleInboundSms(db, { provider: "ghl", from: message.from, body: message.body ?? "", providerId: message.id, receivedAt: message.dateAdded ?? "" }, client);
          }
          const at = Date.parse(message.dateAdded ?? "");
          if (Number.isFinite(at)) timed = true;
          if (Number.isFinite(at) && at > latest) latest = at; // oldest first, so this is how far the poll got
        }
        if (messages.length > 0 && !timed) throw unreadable();
        if (!nextCursor) break;
        cursor = nextCursor;
      }
    } finally {
      await countGhlRequests(db, count());
    }
    if (pages === 0) return { cursor: connection.poll_cursor }; // no time to read anything: the cursor stays as it was
    if (more && latest === since.at) {
      // a plain cursor's 2-minute overlap filled the bound with texts already read: drop the overlap once, read from the time itself next
      if (!since.more) return { cursor: JSON.stringify({ at: new Date(since.at).toISOString(), more: true }) };
      throw unreadable(); // a full bound of texts at one instant even without the overlap: going on would read them again forever
    }
    const at = new Date(latest).toISOString();
    return { cursor: more ? JSON.stringify({ at, more }) : at };
  },
};
