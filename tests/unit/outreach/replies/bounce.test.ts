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
  // fix round 1 (EN468 Y2, Y3, Q1): the status class decides, never Action alone. Hard: 5.1.x and 5.2.1 (the address is gone or disabled);
  // rejected: 5.7.x (policy, reputation, authentication: about our mail); soft: every other 4.x.x or 5.x.x, and a DSN with no status
  test("Gmail's Address not found (5.1.1) and a disabled mailbox (5.2.1): hard", () => {
    expect(readDsn(readMail(dsn({ action: "failed", status: "5.1.1" })))).toEqual({ recipient: "maria@harbor.example", class: "hard" });
    expect(readDsn(readMail(dsn({ action: "failed", status: "5.1.10" })))).toMatchObject({ class: "hard" });
    expect(readDsn(readMail(dsn({ action: "failed", status: "5.2.1" })))).toMatchObject({ class: "hard" });
  });
  test("a policy, reputation or authentication rejection (5.7.x): rejected, never the address's fault", () => {
    expect(readDsn(readMail(dsn({ action: "failed", status: "5.7.1" })))).toEqual({ recipient: "maria@harbor.example", class: "rejected" });
    expect(readDsn(readMail(dsn({ action: "failed", status: "5.7.26" })))).toMatchObject({ class: "rejected" });
  });
  test("every other 5.x.x and every 4.x.x is soft, whatever Action says", () => {
    for (const status of ["5.2.2", "5.3.0", "5.4.1", "5.6.0", "4.4.7", "4.2.2", "4.4.1"]) {
      expect(readDsn(readMail(dsn({ action: "failed", status }))), status).toMatchObject({ class: "soft" });
    }
    expect(readDsn(readMail(dsn({ action: "delayed", status: "4.4.1", subject: "Delivery Status Notification (Delay)" })))).toEqual({ recipient: "maria@harbor.example", class: "soft" });
  });
  test("a report with no status anywhere is soft, whatever Action says", () => {
    expect(readDsn(readMail(dsn({ action: "failed", notice: "Your message was not delivered." })))).toMatchObject({ class: "soft" });
    expect(readDsn(readMail(dsn({ action: "delayed", subject: "Delivery Status Notification", notice: "Still trying." })))).toMatchObject({ class: "soft" });
  });
  test("delivered, relayed or expanded is a notice that it went, never a bounce and never a reply", () => {
    expect(readDsn(readMail(dsn({ action: "delivered", status: "2.0.0" })))).toBe("delivered");
    expect(readDsn(readMail(dsn({ action: "relayed", status: "2.0.0" })))).toBe("delivered");
    expect(readDsn(readMail(dsn({ action: "expanded", status: "2.0.0" })))).toBe("delivered");
  });
  test("no delivery-status part: X-Failed-Recipients and the status in the notice", () => {
    const plain = message({ From: "MAILER-DAEMON@mail.example", Subject: "Undelivered Mail Returned to Sender", "X-Failed-Recipients": "Jo@Gone.example, x@y.example" },
      { mimeType: "text/plain", body: { data: b64("Delivery to jo@gone.example failed permanently. 550 5.1.1 user unknown") } });
    expect(readDsn(readMail(plain))).toEqual({ recipient: "jo@gone.example", class: "hard" });
  });
  test("a postmaster's own words, with no report and no status, are a reply, not a bounce", () => {
    const words = message({ From: "postmaster@prospect.example", Subject: "Re: About your website" },
      { mimeType: "text/plain", body: { data: b64("This is unsolicited. Do not email our staff again.") } });
    expect(readDsn(readMail(words))).toBeNull();
  });
  test("no recipient anywhere: still a bounce, matched by its thread", () => {
    expect(readDsn(readMail(dsn({ recipient: null, action: "failed", status: "5.1.1" })))).toEqual({ recipient: null, class: "hard" });
  });
  test("Gmail's sending limit is a warning about the mailbox, never an address's bounce", () => {
    expect(readDsn(readMail(dsn({ action: "failed", status: "5.4.5", notice: "You have reached a limit for sending mail. Your message was not sent." })))).toBe("limit");
    expect(readDsn(readMail(dsn({ notice: "You have reached a limit for sending mail." })))).toBe("limit");
  });
  test("an ordinary reply, even one that quotes a status code, is no DSN", () => {
    const reply = message({ From: "maria@harbor.example", Subject: "Re: x", "Content-Type": "text/plain" }, { mimeType: "text/plain", body: { data: b64("We got a 550 5.1.1 error last week too.") } });
    expect(readDsn(readMail(reply))).toBeNull();
  });
  test("a reply with a bounce forwarded inside it is the prospect's reply, never a bounce (EN468 minor, review Y8)", () => {
    const forwarded = message({ From: "maria@harbor.example", Subject: "Re: About the website", "Content-Type": 'multipart/mixed; boundary="m"' }, {
      mimeType: "multipart/mixed",
      parts: [
        leaf("text/plain", "Yes interested! FYI my old address bounced, see attached."),
        { mimeType: "message/rfc822", parts: [{ mimeType: "multipart/report", parts: [leaf("text/plain", "Address not found"),
          leaf("message/delivery-status", "Reporting-MTA: dns; googlemail.com\n\nFinal-Recipient: rfc822; old@harbor.example\nAction: failed\nStatus: 5.1.1\n")] }] },
      ],
    });
    const mail = readMail(forwarded);
    expect(readDsn(mail)).toBeNull();
    expect(mail.text).toBe("Yes interested! FYI my old address bounced, see attached.");
  });
  // fix round 2 (EN470 Z8)
  test("a delivery-report header whose report part is not inline (an attachment) is still a bounce, never a reply", () => {
    // an Exchange notice: from the server's own address (no mailer-daemon or postmaster), its report an attachment (Gmail's attachmentId, no data)
    const exchange = (o: Parameters<typeof dsn>[0]) => {
      const m = dsn(o);
      m.payload!.headers = m.payload!.headers!.map((h) => (h.name === "From" ? { name: "From", value: "Microsoft Outlook <MicrosoftExchange329e71ec88ae4615bbc36ab6ce41109e@harbor.example>" } : h));
      m.payload!.parts![1] = { mimeType: "message/delivery-status", filename: "details.txt", body: { size: 300 } };
      return readMail(m);
    };
    expect(readDsn(exchange({ notice: "Delivery has failed to these recipients: maria@harbor.example. 550 5.1.1 RESOLVER.ADR.RecipNotFound" }))).toEqual({ recipient: null, class: "hard" });
    expect(readDsn(exchange({ notice: "Delivery has failed." }))).toEqual({ recipient: null, class: "soft" });
  });
  test("a daemon notice without a report: its last status decides", () => {
    const transcript = message({ From: "MAILER-DAEMON@mail.example", Subject: "Undelivered Mail Returned to Sender" }, { mimeType: "text/plain", body: {
      data: b64("This is the mail system at host mail.example.\n\nMAIL FROM: 250 2.1.0 Sender OK\nRCPT TO:<jo@gone.example>: 550 5.1.1 <jo@gone.example>: Recipient address rejected: User unknown") } });
    expect(readDsn(readMail(transcript))).toEqual({ recipient: null, class: "hard" });
    const delivered = message({ From: "MAILER-DAEMON@mail.example", Subject: "Delivery report" }, { mimeType: "text/plain", body: {
      data: b64("First try: 451 4.4.1 no answer. Second try: 250 2.0.0 OK, delivered.") } });
    expect(readDsn(readMail(delivered))).toBe("delivered");
  });
  test("Microsoft 365's 5.4.1 Recipient address rejected (the recipient does not exist) is hard; another 5.4.1 stays soft", () => {
    const microsoft = dsn({ action: "failed", status: "5.4.1", notice: "550 5.4.1 Recipient address rejected: Access denied. AS(201806281) [BN8NAM12FT004.eop-nam12.prod.protection.outlook.com]" });
    expect(readDsn(readMail(microsoft))).toEqual({ recipient: "maria@harbor.example", class: "hard" });
    expect(readDsn(readMail(dsn({ action: "failed", status: "5.4.1", notice: "No answer from host." })))).toMatchObject({ class: "soft" });
  });
  test("a bounce notice reads its own report, never one inside the original message it carries", () => {
    const own = dsn({ action: "failed", status: "5.1.1" });
    const nested: GmailPart = { mimeType: "message/rfc822", parts: [{ mimeType: "multipart/report", parts: [
      leaf("message/delivery-status", "Reporting-MTA: dns; other.example\n\nFinal-Recipient: rfc822; old@harbor.example\nAction: delayed\nStatus: 4.4.7\n")] }] };
    own.payload!.parts!.unshift(nested); // the carried message first, the notice's own report after it
    expect(readDsn(readMail(own))).toEqual({ recipient: "maria@harbor.example", class: "hard" });
  });
});

describe("googleWarning", () => {
  const from = (address: string, subject: string, text = "") => readMail(message({ From: address, Subject: subject }, { mimeType: "text/plain", body: { data: b64(text) } }));
  // fix round 1 (EN468 minor, review Y9): only a suspension or a sending limit; never a sign-in or security notice
  test("google.com about a suspension or a sending limit", () => {
    expect(googleWarning(from("Google Workspace <workspace-noreply@google.com>", "Your Google Workspace account has been suspended"))).toBe(true);
    expect(googleWarning(from("The Gmail Team <mail-noreply@google.com>", "Notice", "dana@t1.example reached the Gmail sending limit."))).toBe(true);
    expect(googleWarning(from("no-reply@accounts.google.com", "Account disabled"))).toBe(true);
    expect(googleWarning(from("mail-noreply@google.com", "Notice", "You have reached a limit for sending mail."))).toBe(true);
  });
  test("google.com about anything else, or a lookalike domain, is not one", () => {
    expect(googleWarning(from("no-reply@accounts.google.com", "Security alert", "A new sign-in on Windows"))).toBe(false);
    expect(googleWarning(from("no-reply@accounts.google.com", "Security alert", "Google blocked someone from signing in to your account. If this was not you, your account may be restricted."))).toBe(false);
    expect(googleWarning(from("no-reply@accounts.google.com", "Critical security alert", "Sign-in attempt was blocked"))).toBe(false);
    expect(googleWarning(from("no-reply@accounts.google.com", "Security alert", "After a sign-in from a new device, your account has been disabled for your safety."))).toBe(false);
    expect(googleWarning(from("workspace-noreply@google.com", "Storage limit", "Your storage is almost full: 90% of the limit used."))).toBe(false);
    expect(googleWarning(from("alerts@notgoogle.com", "Your account has been suspended"))).toBe(false);
    expect(googleWarning(from("support@google.com.evil.example", "Account suspended"))).toBe(false);
    expect(googleWarning(from("maria@harbor.example", "Re: your Google limit"))).toBe(false);
  });
});
