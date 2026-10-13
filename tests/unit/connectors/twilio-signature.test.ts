import { createHmac } from "node:crypto";
import { expect, test } from "vitest";
import { twilioSignature, twilioSignatureMatches } from "@/lib/connectors/twilio/signature";

// Twilio's own example (https://www.twilio.com/docs/usage/security, task-27-verify.md row 7): AuthToken 12345, this URL and these POST
// parameters sign to L/OH5YylLD5NRKLltdqwSvS0BnU= (the controller's research recomputed it).
const TOKEN = "12345";
const URL = "https://example.com/myapp.php?foo=1&bar=2";
const PARAMS = { Digits: "1234", To: "+18005551212", From: "+14158675310", Caller: "+14158675310", CallSid: "CA1234567890ABCDE" };
const SIGNED = "L/OH5YylLD5NRKLltdqwSvS0BnU=";

test("twilioSignature matches Twilio's documented example", () => {
  expect(twilioSignature(TOKEN, URL, PARAMS)).toBe(SIGNED);
  expect(twilioSignatureMatches(TOKEN, URL, PARAMS, SIGNED)).toBe(true);
});

test("a changed parameter or URL fails", () => {
  expect(twilioSignatureMatches(TOKEN, URL, { ...PARAMS, Digits: "1235" }, SIGNED)).toBe(false);
  expect(twilioSignatureMatches(TOKEN, URL, { ...PARAMS, Extra: "" }, SIGNED)).toBe(false); // every received parameter is signed (row 14)
  expect(twilioSignatureMatches(TOKEN, "https://example.com/myapp.php?foo=1&bar=3", PARAMS, SIGNED)).toBe(false);
  expect(twilioSignatureMatches("54321", URL, PARAMS, SIGNED)).toBe(false); // another account's token
  expect(twilioSignatureMatches(TOKEN, URL, PARAMS, null)).toBe(false);
  expect(twilioSignatureMatches(TOKEN, URL, PARAMS, "")).toBe(false);
  expect(twilioSignatureMatches(TOKEN, URL, PARAMS, `${SIGNED}x`)).toBe(false);
  expect(twilioSignatureMatches("", URL, PARAMS, SIGNED)).toBe(false); // no token: never a match
});

test("parameters are sorted case-sensitively, as Unix sorts them", () => {
  // "B" sorts before "a" in byte order; a locale sort would put "a" first
  const params = { a: "1", B: "2" };
  expect(twilioSignature("t", "https://x.test/", params)).toBe(twilioSignature("t", "https://x.test/", { B: "2", a: "1" }));
  const manual = createHmac("sha1", "t").update("https://x.test/B2a1").digest("base64");
  expect(twilioSignature("t", "https://x.test/", params)).toBe(manual);
});
