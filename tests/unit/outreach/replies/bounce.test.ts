// Task R6d-1 (spec R6d "Reading"; Ruling EN463 D2): reading a Gmail message (users.messages.get, format full): its sender, text and parts; a
// delivery status notification (RFC 3464) as a permanent or temporary bounce of one recipient, Gmail's sending limit as a warning, and a
// warning from Google about a suspension or a limit.
import { describe, expect, test } from "vitest";
import { type GmailMessage, type GmailPart, googleWarning, readDsn, readMail } from "@/lib/outreach/replies/bounce";

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");
const leaf = (mimeType: string, text: string): GmailPart => ({ mimeType, body: { data: b64(text), size: text.length } });
const headers = (h: Record<string, string>) => Object.entries(h).map(([name, value]) => ({ name, value }));
const message = (h: Record<string, string>, payload: Omit<GmailPart, "headers">, extra: Partial<GmailMessage> = {}): GmailMessage => ({
  id: "m1", threadId: "t1", labelIds: ["INBOX"], internalDate: String(Date.parse("2026-10-27T14:00:00Z")), payload: { ...payload, headers: headers(h) }, ...extra,
});

// Gmail's own "Address not found": multipart/report with the notice, the machine-readable status and the original message
function dsn(o: { action?: string; status?: string; notice?: string; subject?: string; recipient?: string | null; failedHeader?: string }): GmailMessage {
  const recipient = o.recipient === undefined ? "Maria@Harbor.example" : o.recipient;
  const status = [
    "Reporting-MTA: dns; googlemail.com",
    "Arrival-Date: Tue, 27 Oct 2026 07:00:00 -0700",
    "",
    ...(recipient ? [`Final-Recipient: rfc822;\r\n ${recipient}`] : []),
    ...(o.action ? [`Action: ${o.action}`] : []),
    ...(o.status ? [`Status: ${o.status}`] : []),
    "Diagnostic-Code: smtp; 550 the account does not exist",
  ].join("\r\n");
  return message(
    {
      From: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>",
      Subject: o.subject ?? "Delivery Status Notification (Failure)",
      "Content-Type": 'multipart/report; boundary="b1"; report-type=delivery-status',
      ...(o.failedHeader && { "X-Failed-Recipients": o.failedHeader }),
    },
    {
      mimeType: "multipart/report",
      parts: [
        { mimeType: "multipart/related", parts: [{ mimeType: "multipart/alternative", parts: [leaf("text/plain", o.notice ?? "Address not found. Your message wasn't delivered."), leaf("text/html", "<b>Address not found</b>")] }] },
        leaf("message/delivery-status", status),
        { mimeType: "message/rfc822", parts: [leaf("text/plain", "Hi Maria, I'm Dana at Trifecta.")] },
      ],
    },
  );
}

describe("readMail", () => {
  test("the sender's address, the subject, when Gmail received it, and the first plain text", () => {
    const mail = readMail(message({ From: '"Dee Cole" <Dee@CopperlineMech.example>', Subject: "Re: About your website", Date: "Mon, 26 Oct 2026 10:00:00 -0400" }, {
      mimeType: "multipart/alternative", parts: [leaf("text/plain", "Sure, what did you find?\r\n"), leaf("text/html", "<p>Sure, what did <b>you</b> find?</p>")],
    }));
    expect(mail).toMatchObject({ id: "m1", threadId: "t1", from: "dee@copperlinemech.example", subject: "Re: About your website", text: "Sure, what did you find?\n" });
    expect(mail.receivedAt.toISOString()).toBe("2026-10-27T14:00:00.000Z"); // internalDate, not the Date header
    expect(mail.parts.map((p) => p.type)).toEqual(["text/plain", "text/html"]);
  });
  test("a bare From address; an HTML-only message's text without tags or entities", () => {
    const mail = readMail(message({ From: "owner@gulfside.example", Subject: "x" }, { mimeType: "text/html", body: { data: b64("<div>Yes,&nbsp;send it.<br>We lose calls &amp; jobs.</div><style>p{}</style>") } }));
    expect(mail.from).toBe("owner@gulfside.example");
    expect(mail.text).toBe("Yes, send it.\nWe lose calls & jobs.");
  });
  test("no internalDate: the Date header; neither: now; no From: null", () => {
    expect(readMail(message({ Date: "Mon, 26 Oct 2026 10:00:00 -0400" }, { mimeType: "text/plain" }, { internalDate: undefined })).receivedAt.toISOString()).toBe("2026-10-26T14:00:00.000Z");
    const before = Date.now();
    const mail = readMail({ id: "m2" });
    expect(mail.receivedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect([mail.from, mail.threadId, mail.text, mail.subject]).toEqual([null, null, "", ""]);
  });
});

describe("readDsn", () => {
  test("Gmail's Address not found: a permanent bounce of its final recipient", () => {
    expect(readDsn(readMail(dsn({ action: "failed", status: "5.1.1" })))).toEqual({ recipient: "maria@harbor.example", permanent: true });
  });
  test("a delay: temporary", () => {
    expect(readDsn(readMail(dsn({ action: "delayed", status: "4.4.1", subject: "Delivery Status Notification (Delay)" })))).toEqual({ recipient: "maria@harbor.example", permanent: false });
  });
  test("delayed decides alone, with no status and a plain subject", () => {
    expect(readDsn(readMail(dsn({ action: "delayed", subject: "Delivery Status Notification" })))).toEqual({ recipient: "maria@harbor.example", permanent: false });
  });
  test("a status alone decides: 4.x.x temporary, 5.x.x permanent", () => {
    expect(readDsn(readMail(dsn({ status: "4.2.2" })))).toMatchObject({ permanent: false });
    expect(readDsn(readMail(dsn({ status: "5.2.1" })))).toMatchObject({ permanent: true });
  });
  test("delivered or relayed is no bounce", () => {
    expect(readDsn(readMail(dsn({ action: "delivered", status: "2.0.0" })))).toBeNull();
    expect(readDsn(readMail(dsn({ action: "relayed", status: "2.0.0" })))).toBeNull();
  });
  test("no delivery-status part: X-Failed-Recipients and the status in the notice", () => {
    const plain = message({ From: "MAILER-DAEMON@mail.example", Subject: "Undelivered Mail Returned to Sender", "X-Failed-Recipients": "Jo@Gone.example, x@y.example" },
      { mimeType: "text/plain", body: { data: b64("Delivery to jo@gone.example failed permanently. 550 5.1.1 user unknown") } });
    expect(readDsn(readMail(plain))).toEqual({ recipient: "jo@gone.example", permanent: true });
  });
  test("no recipient anywhere: still a bounce, matched by its thread", () => {
    expect(readDsn(readMail(dsn({ recipient: null, action: "failed", status: "5.1.1" })))).toEqual({ recipient: null, permanent: true });
  });
  test("Gmail's sending limit is a warning about the mailbox, never an address's bounce", () => {
    expect(readDsn(readMail(dsn({ action: "failed", status: "5.4.5", notice: "You have reached a limit for sending mail. Your message was not sent." })))).toBe("limit");
    expect(readDsn(readMail(dsn({ notice: "You have reached a limit for sending mail." })))).toBe("limit");
  });
  test("an ordinary reply, even one that quotes a status code, is no DSN", () => {
    const reply = message({ From: "maria@harbor.example", Subject: "Re: x", "Content-Type": "text/plain" }, { mimeType: "text/plain", body: { data: b64("We got a 550 5.1.1 error last week too.") } });
    expect(readDsn(readMail(reply))).toBeNull();
  });
});

describe("googleWarning", () => {
  const from = (address: string, subject: string, text = "") => readMail(message({ From: address, Subject: subject }, { mimeType: "text/plain", body: { data: b64(text) } }));
  test("google.com about a suspension or a limit", () => {
    expect(googleWarning(from("Google Workspace <workspace-noreply@google.com>", "Your Google Workspace account has been suspended"))).toBe(true);
    expect(googleWarning(from("The Gmail Team <mail-noreply@google.com>", "Notice", "dana@t1.example reached the Gmail sending limit."))).toBe(true);
    expect(googleWarning(from("no-reply@accounts.google.com", "Account disabled"))).toBe(true);
  });
  test("google.com about anything else, or a lookalike domain, is not one", () => {
    expect(googleWarning(from("no-reply@accounts.google.com", "Security alert", "A new sign-in on Windows"))).toBe(false);
    expect(googleWarning(from("alerts@notgoogle.com", "Your account has been suspended"))).toBe(false);
    expect(googleWarning(from("support@google.com.evil.example", "Account suspended"))).toBe(false);
    expect(googleWarning(from("maria@harbor.example", "Re: your Google limit"))).toBe(false);
  });
});
