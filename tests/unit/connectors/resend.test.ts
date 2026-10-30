import { expect, test } from "vitest";
import { verifyStandardWebhook } from "@/lib/automation/webhooks";
import { resendError } from "@/lib/connectors/resend/client";
import { readReceived } from "@/lib/connectors/resend/inbound";
import { replyAddress, replyContactOf, replyShaped } from "@/lib/connectors/resend/reply-address";
import { domainState, keyWords, RECORD_STATUS_WORDS, REPLIES_ELSEWHERE, REPLIES_REFUSED, repliesLine, replyDomainOf, replyState } from "@/lib/connectors/resend/spec";

// The client's own Resend account (engine Task 58): the Svix (Standard Webhooks) signature with the official test vector, the key errors
// in words (EN137), the domain statuses in words (EN138) and Resend's errors by name (verify rows 5, 22, 42).

// docs.svix.com "Example signatures" (task-58-verify.md row 39), recomputed there with Node; the clock is the vector's own (EN140).
const VECTOR = {
  secret: "whsec_plJ3nmyCDGBKInavdOK15jsl",
  id: "msg_loFOjxBNrRLzqYUf",
  timestamp: 1731705121,
  body: '{"event_type":"ping","data":{"success":true}}',
  signature: "v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=",
};
const svix = (overrides: Record<string, string> = {}) =>
  new Headers({ "svix-id": VECTOR.id, "svix-timestamp": String(VECTOR.timestamp), "svix-signature": VECTOR.signature, ...overrides });

test("the official Svix test vector verifies with its own clock, and nothing else does", () => {
  expect(verifyStandardWebhook(VECTOR.secret, svix(), VECTOR.body, VECTOR.timestamp)).toEqual({ ok: true, id: VECTOR.id });
  // any of several listed signatures; a v2 entry is not ours
  expect(verifyStandardWebhook(VECTOR.secret, svix({ "svix-signature": `v2,abc v1,bm90IGl0 ${VECTOR.signature}` }), VECTOR.body, VECTOR.timestamp).ok).toBe(true);
  // 5 minutes either way is our own tolerance [A] (row 38: no official number)
  expect(verifyStandardWebhook(VECTOR.secret, svix(), VECTOR.body, VECTOR.timestamp + 300).ok).toBe(true);
  expect(verifyStandardWebhook(VECTOR.secret, svix(), VECTOR.body, VECTOR.timestamp + 301)).toEqual({ ok: false, code: "STALE" });
  expect(verifyStandardWebhook(VECTOR.secret, svix(), VECTOR.body, VECTOR.timestamp - 301)).toEqual({ ok: false, code: "STALE" });
  // a changed body, id or secret; a missing header
  expect(verifyStandardWebhook(VECTOR.secret, svix(), VECTOR.body.replace("true", "false"), VECTOR.timestamp)).toEqual({ ok: false, code: "BAD_SIGNATURE" });
  expect(verifyStandardWebhook(VECTOR.secret, svix({ "svix-id": "msg_other" }), VECTOR.body, VECTOR.timestamp)).toEqual({ ok: false, code: "BAD_SIGNATURE" });
  expect(verifyStandardWebhook("whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", svix(), VECTOR.body, VECTOR.timestamp)).toEqual({ ok: false, code: "BAD_SIGNATURE" });
  const missing = svix();
  missing.delete("svix-signature");
  expect(verifyStandardWebhook(VECTOR.secret, missing, VECTOR.body, VECTOR.timestamp)).toEqual({ ok: false, code: "MISSING_HEADERS" });
  // the Standard Webhooks names still work (Task 11's own senders)
  const standard = new Headers({ "webhook-id": VECTOR.id, "webhook-timestamp": String(VECTOR.timestamp), "webhook-signature": VECTOR.signature });
  expect(verifyStandardWebhook(VECTOR.secret, standard, VECTOR.body, VECTOR.timestamp).ok).toBe(true);
});

test("a key Resend refuses is said in words, never with Resend's own text (EN137)", () => {
  const words = (status: number, body: unknown) => keyWords(resendError(status, body) ?? `RESEND_HTTP_${status}`, status);
  expect(words(401, { name: "restricted_api_key", message: "This API key is restricted to only send emails" })).toBe("This key can only send. Make a Full access key.");
  expect(words(401, { name: "missing_api_key" })).toBe("Resend did not accept this key.");
  expect(words(401, null)).toBe("Resend did not accept this key.");
  expect(words(403, { name: "restricted_api_key", message: "API key is not active" })).toBe("This key is turned off in Resend.");
  expect(words(403, { name: "suspended_api_key" })).toBe("This key is turned off in Resend.");
  // review M2: any other 403 on a key (EN137), never "did not answer"
  expect(words(403, { name: "invalid_api_key" })).toBe("This key is turned off in Resend.");
  expect(words(403, null)).toBe("This key is turned off in Resend.");
  expect(words(500, null)).toBeNull();
});

test("a domain's status reads in plain words, and only a domain that can send counts as connected (EN138)", () => {
  expect(domainState({ status: "not_started" })).toEqual({ sendable: false, words: "Waiting for your DNS records" });
  expect(domainState({ status: "pending" })).toEqual({ sendable: false, words: "Waiting for your DNS records" });
  expect(domainState({ status: "verified" })).toEqual({ sendable: true, words: "Verified" });
  expect(domainState({ status: "partially_verified", capabilities: { sending: "verified" } })).toEqual({ sendable: true, words: "Verified for sending" });
  expect(domainState({ status: "partially_verified", capabilities: { sending: "pending" } })).toEqual({ sendable: false, words: "Almost there: some records are not found yet" });
  expect(domainState({ status: "failed" })).toEqual({ sendable: false, words: "Resend could not find the records; check them and press Check again" });
  expect(domainState({ status: "partially_failed" })).toEqual({ sendable: false, words: "Resend could not find the records; check them and press Check again" });
  expect(domainState({ status: "temporary_failure" })).toEqual({ sendable: false, words: "Resend could not check right now; press Check again later" });
  // a word Resend adds later is shown as it is (verify row 16), never as sendable
  expect(domainState({ status: "something_new" })).toEqual({ sendable: false, words: "Resend says: something new" });
  expect(RECORD_STATUS_WORDS.verified).toBe("Found");
  expect(RECORD_STATUS_WORDS.not_started).toBe("Not found yet");
});

test("Resend's errors by name: limits wait, quotas hold, a reused key is never sent again (verify rows 22, 42)", () => {
  expect(resendError(429, { name: "rate_limit_exceeded" })).toBe("RESEND_RATE_LIMIT");
  expect(resendError(429, { name: "daily_quota_exceeded" })).toBe("RESEND_DAILY_QUOTA");
  expect(resendError(429, { name: "monthly_quota_exceeded" })).toBe("RESEND_MONTHLY_QUOTA");
  expect(resendError(429, null)).toBe("RESEND_RATE_LIMIT");
  expect(resendError(409, { name: "invalid_idempotent_request" })).toBe("RESEND_KEY_REUSED");
  expect(resendError(409, { name: "concurrent_idempotent_requests" })).toBe("RESEND_IN_FLIGHT");
  expect(resendError(403, { name: "validation_error", message: "The example.com domain is not verified." })).toBe("RESEND_DOMAIN_NOT_VERIFIED");
  expect(resendError(401, { name: "restricted_api_key" })).toBe("RESEND_SEND_ONLY_KEY");
  expect(resendError(401, { name: "missing_api_key" })).toBeNull(); // RESEND_HTTP_401: auth, the connection waits for the owner
  expect(resendError(422, { name: "validation_error" })).toBeNull(); // RESEND_HTTP_422 from providerFetch
  expect(resendError(500, "<html>")).toBeNull();
});

// Task R6d-3: the reply address names the contact a reply belongs to, signed for the client; only the app's own secret makes or reads one.
test("a reply address names the contact, signed for its client; any other tag, client, domain or secret reads as nobody", () => {
  const secret = "unit-reply-secret-0123456789abcdefghij";
  const address = replyAddress(7, 1234, "reply.mail.acme.test", secret)!;
  expect(address).toMatch(/^r-ya-[0-9a-f]{20}@reply\.mail\.acme\.test$/); // 1234 in base 36, then an 80-bit tag, all lower case
  expect(address.length).toBeLessThanOrEqual(64 + 1 + "reply.mail.acme.test".length);
  expect(replyContactOf(address, 7, "reply.mail.acme.test", secret)).toBe(1234);
  expect(replyContactOf(address.toUpperCase(), 7, "reply.mail.acme.test", secret)).toBe(1234); // a server that changes the case
  expect(replyContactOf(address, 8, "reply.mail.acme.test", secret)).toBeNull(); // another client
  expect(replyContactOf(address, 7, "reply.other.test", secret)).toBeNull(); // another domain
  expect(replyContactOf(address, 7, "reply.mail.acme.test", `${secret}x`)).toBeNull(); // another secret
  const tag = /-([0-9a-f]{20})@/.exec(address)![1]!;
  expect(replyContactOf(address.replace(tag, `${tag.slice(0, 19)}${tag.at(-1) === "0" ? "1" : "0"}`), 7, "reply.mail.acme.test", secret)).toBeNull();
  expect(replyContactOf(address.replace("r-ya-", "r-yb-"), 7, "reply.mail.acme.test", secret)).toBeNull(); // another contact, same tag
  expect(replyContactOf("reply@reply.mail.acme.test", 7, "reply.mail.acme.test", secret)).toBeNull();
  // without a usable secret nothing is made or read
  expect(replyAddress(7, 1234, "reply.mail.acme.test", "short")).toBeNull();
  expect(replyAddress(7, 1234, "reply.mail.acme.test", undefined)).toBeNull();
  expect(replyContactOf(address, 7, "reply.mail.acme.test", undefined)).toBeNull();
  expect(replyDomainOf("Mail.Acme.test")).toBe("reply.mail.acme.test");
  // EN478 R1: the shape alone (whoever's tag): a reply address of any client or a forged one is shaped so; a typed address is not
  expect(replyShaped(address, "reply.mail.acme.test")).toBe(true);
  expect(replyShaped(replyAddress(8, 99, "reply.mail.acme.test", secret)!.toUpperCase(), "reply.mail.acme.test")).toBe(true);
  expect(replyShaped(address.replace(tag, "0".repeat(20)), "REPLY.mail.acme.test")).toBe(true);
  for (const other of ["reply@reply.mail.acme.test", "r-ya-123@reply.mail.acme.test", `r-ya-${tag}x@reply.mail.acme.test`, address.replace("@reply.mail", "@reply2.mail"), "r-ya"]) {
    expect(replyShaped(other, "reply.mail.acme.test"), other).toBe(false);
  }
});

// EN478 R2: pending (a verify in progress) and temporary_failure say nothing lasting: receiving null keeps what is stored
test("the reply subdomain's status in plain words: only a verified one receives; pending and temporary_failure keep what is stored", () => {
  expect(replyState({ status: "verified" })).toEqual({ receiving: true, words: "Replies arrive in Conversations" });
  expect(replyState({ status: "not_started" })).toEqual({ receiving: false, words: "Waiting for your DNS record" });
  expect(replyState({ status: "pending" })).toEqual({ receiving: null, words: "Waiting for your DNS record" });
  expect(replyState({ status: "failed" })).toEqual({ receiving: false, words: "Resend could not find the record; check it and press Check again" });
  // EN483 M-c: a status we do not know (one Resend adds later) says nothing lasting either: it keeps what is stored
  expect(replyState({ status: "partially_verified" })).toEqual({ receiving: null, words: "Resend says: partially verified" });
  expect(replyState({ status: "some_new_status" })).toEqual({ receiving: null, words: "Resend says: some new status" });
  expect(replyState({ status: "temporary_failure" })).toEqual({ receiving: null, words: "Resend could not check right now; press Check again later" });
});

test("a received email reads as its sender, name, subject and text; HTML only becomes text; an automatic answer says so", () => {
  const base = { from: "Ana@Example.test", subject: "Re: Hi", text: "Yes please.\r\n", html: null, headers: { from: '"Ana Lopez" <ana@example.test>' } };
  expect(readReceived(base)).toEqual({ from: "ana@example.test", first: "Ana", last: "Lopez", subject: "Re: Hi", body: "Yes please.", automatic: false, verified: false });
  expect(readReceived({ ...base, headers: { from: "ana@example.test" } })).toMatchObject({ first: null, last: null });
  expect(readReceived({ ...base, from: "Ana <Ana@Example.test>" })).toMatchObject({ from: "ana@example.test" });
  expect(readReceived({ ...base, headers: { from: "Cher <ana@example.test>" } })).toMatchObject({ first: "Cher", last: null });
  // no text part: the HTML as text (tags, styles and scripts out, entities read, a line per paragraph or break)
  const html = "<html><head><style>p{color:red}</style></head><body><p>Yes &amp; thanks</p><div>Call me<br>at 3</div><script>x()</script></body></html>";
  expect(readReceived({ ...base, text: null, html })!.body).toBe("Yes & thanks\nCall me\nat 3");
  expect(readReceived({ ...base, text: null, html: `data:text/html;base64,${Buffer.from("<p>Hi there</p>").toString("base64")}` })!.body).toBe("Hi there");
  // Auto-Submitted other than "no" (RFC 3834) is an automatic answer
  expect(readReceived({ ...base, headers: { ...base.headers, "auto-submitted": "auto-replied" } })!.automatic).toBe(true);
  expect(readReceived({ ...base, headers: { ...base.headers, "auto-submitted": "no" } })!.automatic).toBe(false);
  // only the reply's own words: the quoted thread (our email, already in the thread) is cut, as R6d-1's replies are (replyText); a reply
  // that is all quote keeps its text
  const quoted = "Yes, Friday works.\n\nOn Mon, Oct 26, 2026 at 9:00 AM Acme <hello@mail.acme.test> wrote:\n> We miss you. Come back soon.";
  expect(readReceived({ ...base, text: quoted })!.body).toBe("Yes, Friday works.");
  expect(readReceived({ ...base, text: "> We miss you." })!.body).toBe("> We miss you.");
  // a body and a subject past their caps are cut (4,000 characters of the reply's own words, R6d-1's bound); no sender reads as nothing
  expect(readReceived({ ...base, text: "a".repeat(30_000), subject: "s".repeat(400) })).toMatchObject({ body: "a".repeat(4_000), subject: "s".repeat(300) });
  expect(readReceived({ ...base, from: "not an address" })).toBeNull();
  expect(readReceived(null)).toBeNull();
});

// Task R6d-3c (C239): whether the sender is the one its From address names, from the Receiving API's `authentication` (computed by
// Resend's receiving server, not read from headers, so a sender cannot forge it; null for older emails) [R]: DMARC passes, or the From
// domain has no DMARC policy (dmarc "gray": SPF or DKIM passed) and DKIM passes (dkim is "gray" when the signing domain is not the From
// domain [R], so "pass" is signed by it). SPF alone is not enough there: its pass names the envelope's domain, not the From's [A].
test("a received email is verified only when DMARC passes, or DKIM passes for the From domain where it has no DMARC policy", () => {
  const base = { from: "ana@example.test", subject: "Re: Hi", text: "Yes.", html: null, headers: {} };
  const verified = (authentication: unknown) => readReceived({ ...base, authentication })!.verified;
  expect(verified({ spf: "pass", dkim: "pass", dmarc: "pass" })).toBe(true);
  expect(verified({ spf: "gray", dkim: "pass", dmarc: "pass" })).toBe(true);
  expect(verified({ spf: "gray", dkim: "pass", dmarc: "gray" })).toBe(true);
  expect(verified({ spf: "pass", dkim: "gray", dmarc: "gray" })).toBe(false);
  expect(verified({ spf: "pass", dkim: "pass", dmarc: "fail" })).toBe(false);
  for (const dmarc of ["fail", "processing_failed", "unknown", "PASS", ""]) expect(verified({ spf: "pass", dkim: "gray", dmarc }), dmarc).toBe(false);
  for (const dkim of ["fail", "gray", "processing_failed", "unknown"]) expect(verified({ spf: "pass", dkim, dmarc: "gray" }), dkim).toBe(false);
  for (const authentication of [null, undefined, "pass", ["pass"], {}]) expect(verified(authentication), JSON.stringify(authentication)).toBe(false);
});

// EN477 M5: mail that says it is automatic without Auto-Submitted is automatic too (Precedence auto_reply, bulk, junk or list; X-Autoreply,
// X-Autorespond or X-Auto-Response-Suppress there at all). M8: the Receiving API gives headers as an object [R]; a list of name/value pairs
// reads the same.
test("an automatic answer is read from Precedence and the X-Autoreply family; headers read as an object or a list of name/value pairs", () => {
  const base = { from: "ana@example.test", subject: "Re: Hi", text: "Away until Monday.", html: null };
  const automatic = [["Precedence", "auto_reply"], ["precedence", "Bulk"], ["Precedence", " junk "], ["Precedence", "list"], ["X-Autoreply", "yes"], ["X-Autorespond", "1"], ["X-Auto-Response-Suppress", "All"]];
  for (const [name, value] of automatic) {
    expect(readReceived({ ...base, headers: { [name!]: value } })!.automatic, `${name}: ${value}`).toBe(true);
    expect(readReceived({ ...base, headers: [{ name, value }] })!.automatic, `[${name}: ${value}]`).toBe(true);
  }
  for (const headers of [{ precedence: "first-class" }, { "x-mailer": "Phone" }, {}, [{ name: "Precedence", value: "normal" }]]) {
    expect(readReceived({ ...base, headers })!.automatic, JSON.stringify(headers)).toBe(false);
  }
  // the list shape reads the From display name and Auto-Submitted as the object shape does; entries that are not name/value pairs are skipped
  expect(readReceived({ ...base, headers: [{ name: "From", value: '"Ana Lopez" <ana@example.test>' }, { name: "Auto-Submitted", value: "auto-replied" }] })).toMatchObject({
    first: "Ana",
    last: "Lopez",
    automatic: true,
  });
  expect(readReceived({ ...base, headers: [null, { name: 5, value: "x" }, "From: x", { name: "From", value: "Bo Ray <bo@example.test>" }] })).toMatchObject({ first: "Bo", automatic: false });
});

// EN477 I1: the card at rest says whether replies arrive here, are read by another client on the same domain, or wait for the record
test("the card at rest says where replies go", () => {
  expect(repliesLine({ scopes: ["receiving"], last_error_code: null })).toBe("Replies to this business's email arrive in Conversations.");
  // EN478 R6: in a business owner's words, naming no other client
  expect(repliesLine({ scopes: [], last_error_code: "RESEND_REPLIES_ELSEWHERE" })).toBe(
    "Replies to this domain are read in another business's account in your agency, which sends from the same domain. This business's email goes out with no reply address, so replies go to its From address.",
  );
  expect(REPLIES_ELSEWHERE).toBe(
    "Replies to this domain are read in another business's account in your agency, which sends from the same domain. This business's email goes out with no reply address, so replies go to its From address. To read replies here, connect a sending domain only this business uses.",
  );
  // EN477 M10: a subdomain Resend did not add has no record to add; any other wait sends the owner to Check again for the record
  // EN478 R6: the step to remove a domain only for the domain-limit case
  expect(repliesLine({ scopes: [], last_error_code: "RESEND_REPLY_DOMAIN_REFUSED" })).toBe(
    "Replies are not read yet: Resend did not set the reply subdomain up (the account may be at its plan's domain limit, another Resend account may hold the name, or this account may use it for sending). If the account is at its domain limit, remove a domain you no longer use in Resend, then press Check again.",
  );
  expect(REPLIES_REFUSED).toBe(
    "Resend did not set this subdomain up for replies: the account may be at its plan's domain limit, another Resend account may hold the name, or this account may use it for sending. If the account is at its domain limit, remove a domain you no longer use in Resend, then press Check again.",
  );
  expect(repliesLine({ scopes: [], last_error_code: null })).toBe("Replies are not read yet. Press Check again to see the record for replies to add at your domain host.");
  expect(repliesLine({ scopes: [], last_error_code: "RESEND_REPLY_RECORD_GONE" })).toBe("Replies are not read yet. Press Check again to see the record for replies to add at your domain host."); // R6f-3 (M2): the re-check's code says the default
});
