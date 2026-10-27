// A stand-in for Gmail's users.messages.send (engine Task 21), on the Google mock's own server: the app reads GOOGLE_BASE_URL at call time
// and puts Google's own paths after it (src/lib/connectors/google/oauth.ts googleUrl), so one server answers the sign-in page, the token
// endpoint and Gmail. Path and body are Google's, as https://developers.google.com/workspace/gmail/api/guides/sending documents them
// (task-21-verify.md rows 1-2): POST /gmail/v1/users/me/messages/send, Authorization: Bearer <access token>, JSON {"raw": "<base64url
// RFC 2822 message>"}; the answer is a Message resource {id, threadId, labelIds}. An access token the token endpoint never gave is 401, as
// Gmail answers it (row 31); anything else is the Google mock's 404, so a wrong path fails a test. Port 0, GOOGLE_BASE_URL set until closed.
// Task R6c-2: users.getProfile too (an outreach mailbox is read once when it connects): GET /gmail/v1/users/me/profile with an access token
// the token endpoint gave answers {emailAddress, messagesTotal, threadsTotal, historyId} (developers.google.com/workspace/gmail/api/reference/
// rest/v1/users/getProfile, read 2026-10-26), the address being the signed-in account's (the Google mock's accountEmail).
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
  /** The history cursor the profile answers. */
  historyId: string;
};

// RFC 2047 "B" words back to text, as a mail reader does.
const decodeWords = (value: string) =>
  value.replace(/(=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=\s*)+/g, (run) =>
    Buffer.concat([...run.matchAll(/=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/g)].map((m) => Buffer.from(m[1]!, "base64"))).toString("utf8"));

/** The message Gmail would read from `raw`. */
export function readRaw(raw: string): Omit<SentMail, "token" | "raw"> {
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
    if (!profile && (request.method !== "POST" || path !== "/gmail/v1/users/me/messages/send")) return false;
    const mock = holder.mock!;
    const json = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json; charset=UTF-8" });
      response.end(JSON.stringify(body));
    };
    const token = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "")?.[1] ?? "";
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
    const raw = (JSON.parse(Buffer.concat(chunks).toString("utf8")) as { raw?: unknown }).raw;
    if (!/^application\/json/.test(request.headers["content-type"] ?? "") || typeof raw !== "string" || !/^[A-Za-z0-9_-]+=*$/.test(raw)) {
      json(400, { error: { code: 400, message: "Invalid value for ByteString", errors: [{ reason: "invalidArgument" }], status: "INVALID_ARGUMENT" } });
      return true;
    }
    const fail = mock.failNext.shift();
    if (fail) {
      json(fail.status, fail.body);
      return true;
    }
    mock.sent.push({ token, raw, ...readRaw(raw) });
    const id = randomBytes(8).toString("hex");
    json(200, { id, threadId: id, labelIds: ["SENT"] });
    return true;
  };
  holder.mock = Object.assign(await startGoogleMock({ ...options, route }), {
    sent: [] as SentMail[],
    requests: 0,
    failNext: [] as { status: number; body: unknown }[],
    profileReads: [] as string[],
    failProfileNext: [] as { status: number; body: unknown }[],
    historyId: "4242",
  });
  return holder.mock;
}
