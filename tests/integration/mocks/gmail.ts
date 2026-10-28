// A stand-in for Gmail's users.messages.send (engine Task 21), on the Google mock's own server: the app reads GOOGLE_BASE_URL at call time
// and puts Google's own paths after it (src/lib/connectors/google/oauth.ts googleUrl), so one server answers the sign-in page, the token
// endpoint and Gmail. Path and body are Google's, as https://developers.google.com/workspace/gmail/api/guides/sending documents them
// (task-21-verify.md rows 1-2): POST /gmail/v1/users/me/messages/send, Authorization: Bearer <access token>, JSON {"raw": "<base64url
// RFC 2822 message>"}; the answer is a Message resource {id, threadId, labelIds}. An access token the token endpoint never gave is 401, as
// Gmail answers it (row 31); anything else is the Google mock's 404, so a wrong path fails a test. Port 0, GOOGLE_BASE_URL set until closed.
// Task R6c-2: users.getProfile too (an outreach mailbox is read once when it connects): GET /gmail/v1/users/me/profile with an access token
// the token endpoint gave answers {emailAddress, messagesTotal, threadsTotal, historyId} (developers.google.com/workspace/gmail/api/reference/
// rest/v1/users/getProfile, read 2026-10-26), the address being the signed-in account's (the Google mock's accountEmail).
// Task R6d-1: the mailbox's inbox as the outreach poll reads it (developers.google.com/workspace/gmail/api/reference/rest/v1/users.history/list
// and users.messages, read 2026-10-27). deliver() puts a message in the inbox as one new history record (the cursor moves on by one);
//   GET /gmail/v1/users/me/history?startHistoryId=&maxResults=&pageToken= answers the records after the start, {history: [{id, messages,
//       messagesAdded: [{message: {id, threadId, labelIds}}]}], nextPageToken, historyId}, with no history field when there is none; a start
//       below expiredBefore (out of date) answers 404, as Gmail does;
//   GET /gmail/v1/users/me/messages/<id> answers the message ({id, threadId, labelIds, internalDate, payload}), else 404;
//   GET /gmail/v1/users/me/messages?q=&maxResults= answers the newest inbox messages first, {messages: [{id, threadId}], resultSizeEstimate}.
// failReadNext answers the next of these reads (any of the three, or the kind it names) with a status and Gmail's error body instead.
import type { IncomingMessage, ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { type GoogleMock, startGoogleMock } from "./google";

export type SentMail = {
  token: string;
  raw: string;
  from: string;
  to: string;
  subject: string;
  /** Every header line, unfolded, by its name as written. */
  headers: [string, string][];
  /** The body decoded from its base64, line ends as written (CRLF). */
  body: string;
  /** Task R6d-2: the thread the send named (an answer goes in its reply's thread), or null. */
  threadId: string | null;
};

export type GmailMock = GoogleMock & {
  /** Every message Gmail accepted, in order. */
  sent: SentMail[];
  /** Every send request, accepted or not. */
  requests: number;
  /** The next answers to give instead of accepting (status and Gmail's error body), one per send, in order. */
  failNext: { status: number; body: unknown }[];
  /** Every profile read's access token, in order (Task R6c-2). */
  profileReads: string[];
  /** The next profile reads' answers instead of the profile (status and Gmail's error body), in order. */
  failProfileNext: { status: number; body: unknown }[];
  /** The history cursor the profile answers (deliver() moves it on by one). */
  historyId: string;
  /** Task R6d-1: the inbox's messages by id, and its history records (each one message added), oldest first. */
  inbox: Map<string, InboxMessage>;
  history: { id: number; messageId: string }[];
  /** A history.list start below this is out of date: 404. */
  expiredBefore: number;
  /** The next inbox reads' answers instead, in order: any read, or only the reads `on` names (history, a message, the list), after letting
   * `skip` of those reads through (R6d-1 fix round 2). */
  failReadNext: { status: number; body: unknown; on?: "history" | "message" | "list"; skip?: number }[];
  /** Every history.list's startHistoryId, messages.get's id and messages.list's q, in order. */
  historyReads: string[];
  messageReads: string[];
  listReads: string[];
  /** R6d-1 fix round 2: each messages.list's pageToken ("" for the first page), in order. */
  listTokens: string[];
  /** Puts a message in the inbox as a new history record; its id. */
  deliver(message: Delivery): string;
  /** R6d-1 fix round 1: the thread the next sends go in (null: each its own, its id); the list's page size (null: maxResults). */
  sendThreadId: string | null;
  listPageSize: number | null;
};

/** A message part as users.messages.get with format full answers it. */
export type MockPart = { mimeType?: string; filename?: string; headers?: { name: string; value: string }[]; body?: { data?: string; size?: number }; parts?: MockPart[] };
export type InboxMessage = { id: string; threadId: string; labelIds: string[]; internalDate: string; payload: MockPart };
/** A message for deliver(): its From, Subject and plain text, or a whole payload (a DSN, say); its thread and labels when they matter. */
export type Delivery = { from?: string; subject?: string; text?: string; payload?: MockPart; threadId?: string; labelIds?: string[]; receivedAt?: Date };

// RFC 2047 "B" words back to text, as a mail reader does.
const decodeWords = (value: string) =>
  value.replace(/(=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=\s*)+/g, (run) =>
    Buffer.concat([...run.matchAll(/=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/g)].map((m) => Buffer.from(m[1]!, "base64"))).toString("utf8"));

/** The message Gmail would read from `raw`. */
export function readRaw(raw: string): Omit<SentMail, "token" | "raw" | "threadId"> {
  const text = Buffer.from(raw, "base64url").toString("utf8");
  const split = text.indexOf("\r\n\r\n");
  const headers = text
    .slice(0, split)
    .replace(/\r\n[ \t]/g, " ")
    .split("\r\n")
    .map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()] as [string, string]);
  const one = (name: string) => headers.find(([key]) => key.toLowerCase() === name)?.[1] ?? "";
  return { from: one("from"), to: one("to"), subject: decodeWords(one("subject")), headers, body: Buffer.from(text.slice(split + 4).replace(/\r\n/g, ""), "base64").toString("utf8") };
}

export async function startGmailMock(options: { port?: number; clientId: string; clientSecret: string }): Promise<GmailMock> {
  const holder: { mock?: GmailMock } = {}; // set before the server answers anything
  const route = async (request: IncomingMessage, response: ServerResponse, path: string): Promise<boolean> => {
    const profile = request.method === "GET" && path === "/gmail/v1/users/me/profile";
    const read = request.method === "GET" && (path === "/gmail/v1/users/me/history" || path.startsWith("/gmail/v1/users/me/messages"));
    if (!profile && !read && (request.method !== "POST" || path !== "/gmail/v1/users/me/messages/send")) return false;
    const mock = holder.mock!;
    const json = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json; charset=UTF-8" });
      response.end(JSON.stringify(body));
    };
    const token = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "")?.[1] ?? "";
    if (read) {
      readInbox(mock, request, path, token, json);
      return true;
    }
    if (profile) mock.profileReads.push(token);
    else mock.requests += 1;
    if (!mock.accessTokens.includes(token)) {
      json(401, { error: { code: 401, message: "Request had invalid authentication credentials.", errors: [{ reason: "authError" }], status: "UNAUTHENTICATED" } });
      return true;
    }
    if (profile) {
      const fail = mock.failProfileNext.shift();
      if (fail) json(fail.status, fail.body);
      else json(200, { emailAddress: mock.accountEmail, messagesTotal: 12, threadsTotal: 9, historyId: mock.historyId });
      return true;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const sent = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { raw?: unknown; threadId?: unknown };
    const raw = sent.raw;
    const threadId = typeof sent.threadId === "string" ? sent.threadId : null;
    if (!/^application\/json/.test(request.headers["content-type"] ?? "") || typeof raw !== "string" || !/^[A-Za-z0-9_-]+=*$/.test(raw)) {
      json(400, { error: { code: 400, message: "Invalid value for ByteString", errors: [{ reason: "invalidArgument" }], status: "INVALID_ARGUMENT" } });
      return true;
    }
    const fail = mock.failNext.shift();
    if (fail) {
      json(fail.status, fail.body);
      return true;
    }
    mock.sent.push({ token, raw, ...readRaw(raw), threadId });
    const id = randomBytes(8).toString("hex");
    json(200, { id, threadId: threadId ?? mock.sendThreadId ?? id, labelIds: ["SENT"] });
    return true;
  };
  holder.mock = Object.assign(await startGoogleMock({ ...options, route }), {
    sent: [] as SentMail[],
    requests: 0,
    failNext: [] as { status: number; body: unknown }[],
    profileReads: [] as string[],
    failProfileNext: [] as { status: number; body: unknown }[],
    historyId: "4242",
    inbox: new Map<string, InboxMessage>(),
    history: [] as { id: number; messageId: string }[],
    expiredBefore: 0,
    failReadNext: [] as { status: number; body: unknown; on?: "history" | "message" | "list"; skip?: number }[],
    historyReads: [] as string[],
    messageReads: [] as string[],
    listReads: [] as string[],
    listTokens: [] as string[],
    sendThreadId: null as string | null,
    listPageSize: null as number | null,
    deliver(message: Delivery): string {
      const mock = holder.mock!;
      const id = randomBytes(8).toString("hex");
      const text = message.text ?? "";
      const payload = message.payload ?? { mimeType: "text/plain", body: { data: Buffer.from(text, "utf8").toString("base64url"), size: text.length } };
      payload.headers = [
        ...(payload.headers ?? []),
        ...(message.from ? [{ name: "From", value: message.from }] : []),
        ...(message.subject ? [{ name: "Subject", value: message.subject }] : []),
        { name: "Message-ID", value: `<${id}@mail.example.test>` }, // Task R6d-2: an answer's In-Reply-To
      ];
      mock.inbox.set(id, { id, threadId: message.threadId ?? id, labelIds: message.labelIds ?? ["INBOX", "UNREAD"], internalDate: String((message.receivedAt ?? new Date()).getTime()), payload });
      mock.historyId = String(Number(mock.historyId) + 1);
      mock.history.push({ id: Number(mock.historyId), messageId: id });
      return id;
    },
  });
  return holder.mock;
}

// Task R6d-1: history.list, messages.get (format full) and messages.list on the mailbox's inbox, as Gmail answers them
function readInbox(mock: GmailMock, request: IncomingMessage, path: string, token: string, json: (status: number, body: unknown) => void): void {
  if (!mock.accessTokens.includes(token)) {
    json(401, { error: { code: 401, message: "Request had invalid authentication credentials.", errors: [{ reason: "authError" }], status: "UNAUTHENTICATED" } });
    return;
  }
  const query = new URL(request.url ?? "/", "http://gmail.mock").searchParams;
  const notFound = () => json(404, { error: { code: 404, message: "Requested entity was not found.", errors: [{ reason: "notFound" }], status: "NOT_FOUND" } });
  const messagePath = "/gmail/v1/users/me/messages/";
  if (path === "/gmail/v1/users/me/history") mock.historyReads.push(query.get("startHistoryId") ?? "");
  else if (path === "/gmail/v1/users/me/messages") {
    mock.listReads.push(query.get("q") ?? "");
    mock.listTokens.push(query.get("pageToken") ?? "");
  } else mock.messageReads.push(path.slice(messagePath.length));
  const kind = path === "/gmail/v1/users/me/history" ? "history" : path === "/gmail/v1/users/me/messages" ? "list" : "message";
  const at = mock.failReadNext.findIndex((f) => f.on === undefined || f.on === kind);
  const skipped = at !== -1 && (mock.failReadNext[at]!.skip ?? 0) > 0;
  if (skipped) mock.failReadNext[at]!.skip! -= 1;
  const fail = at === -1 || skipped ? undefined : mock.failReadNext.splice(at, 1)[0];
  if (fail) return json(fail.status, fail.body);
  const max = Number(query.get("maxResults") ?? 100);
  if (path === "/gmail/v1/users/me/history") {
    const start = Number(query.get("startHistoryId"));
    if (!Number.isInteger(start) || start < mock.expiredBefore) return notFound();
    const after = mock.history.filter((h) => h.id > start);
    const from = Number(query.get("pageToken") ?? 0);
    const page = after.slice(from, from + max);
    return json(200, {
      ...(page.length > 0 && {
        history: page.map((h) => {
          const m = mock.inbox.get(h.messageId)!;
          return { id: String(h.id), messages: [{ id: m.id, threadId: m.threadId }], messagesAdded: [{ message: { id: m.id, threadId: m.threadId, labelIds: m.labelIds } }] };
        }),
      }),
      ...(from + max < after.length && { nextPageToken: String(from + max) }),
      historyId: mock.historyId,
    });
  }
  if (path === "/gmail/v1/users/me/messages") {
    // R6d-1 fix round 1: the query's in:inbox / in:spam and after:<epoch seconds>, newest first, in pages of listPageSize (Gmail may answer
    // fewer than maxResults, with a nextPageToken); Spam only with includeSpamTrash
    const q = query.get("q") ?? "";
    const after = Number(/after:(\d+)/.exec(q)?.[1] ?? 0) * 1000;
    const labels = [...q.matchAll(/in:(inbox|spam)/g)].map((m) => m[1]!.toUpperCase());
    const spam = query.get("includeSpamTrash") === "true";
    const matching = [...mock.inbox.values()].reverse().filter((m) => Number(m.internalDate) >= after
      && (labels.length === 0 || labels.some((l) => m.labelIds.includes(l))) && (spam || !m.labelIds.includes("SPAM")));
    const token = query.get("pageToken");
    // a page token this list never gave is Gmail's 400
    if (token !== null && !/^[0-9]+$/.test(token)) return json(400, { error: { code: 400, message: "Invalid pageToken", errors: [{ reason: "invalidArgument" }], status: "INVALID_ARGUMENT" } });
    const from = Number(token ?? 0);
    const size = Math.min(max, mock.listPageSize ?? max);
    const page = matching.slice(from, from + size);
    return json(200, {
      ...(page.length > 0 && { messages: page.map((m) => ({ id: m.id, threadId: m.threadId })) }),
      resultSizeEstimate: matching.length,
      ...(from + size < matching.length && { nextPageToken: String(from + size) }),
    });
  }
  const message = mock.inbox.get(path.slice(messagePath.length));
  if (!message) return notFound();
  json(200, message);
}
