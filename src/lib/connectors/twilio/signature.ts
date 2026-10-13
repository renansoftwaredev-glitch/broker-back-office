// Twilio's request signature (https://www.twilio.com/docs/usage/security; task-27-verify.md rows 3-7, 14): the full URL Twilio called,
// then every POST parameter's name and value with no delimiters, sorted by name in case-sensitive byte order; HMAC-SHA1 with the Auth
// Token of the account that owns the resource as the key; base64. Twilio sends it as X-Twilio-Signature. Pure: no server imports.
import { createHmac, timingSafeEqual } from "node:crypto";

export function twilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  // JavaScript's default sort compares UTF-16 code units: byte order for the ASCII names Twilio sends ("Unix-style case-sensitive")
  const data = url + Object.keys(params).sort().map((name) => name + params[name]).join("");
  return createHmac("sha1", authToken).update(data, "utf8").digest("base64");
}

/** Whether `header` is the signature of this request under `authToken`, compared in constant time. No token or no header: never. */
export function twilioSignatureMatches(authToken: string, url: string, params: Record<string, string>, header: string | null): boolean {
  if (!authToken || !header) return false;
  const expected = Buffer.from(twilioSignature(authToken, url, params));
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
