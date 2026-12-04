import { createHmac } from "node:crypto";
import { describe, expect, it, test } from "vitest";
import { HOOK_LIMIT, hookBlocked, hookRefused, keyMatches, type Mapping, mappingSchema, mapPayload, PRESETS, readPath, sentKey, signStandardWebhook, verifyStandardWebhook } from "@/lib/automation/webhooks";
import { SENSITIVE_REMOVED } from "@/lib/funding/sensitive";

// Webhooks in (Task 11): Standard Webhooks signatures, the key modes, paths into a payload, and the mapping to an import row.

const secret = "whsec_" + Buffer.alloc(32, 7).toString("base64");
const body = '{"email":"ana@example.com"}';
const signed = (id: string, ts: number, signature: string) => new Headers({ "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": signature });

describe("Standard Webhooks", () => {
  test("sign and verify round trip", () => {
    const headers = signed("msg_1", 1760000000, signStandardWebhook(secret, "msg_1", 1760000000, body));
    expect(verifyStandardWebhook(secret, headers, body, 1760000000)).toEqual({ ok: true, id: "msg_1" });
  });

  test("the signature is the spec's: v1, then base64 HMAC-SHA256 of id.timestamp.body under the decoded secret", () => {
    // computed independently with the key bytes (32 × 0x07)
    const expected = createHmac("sha256", Buffer.alloc(32, 7)).update(`msg_1.1760000000.${body}`).digest("base64");
    expect(signStandardWebhook(secret, "msg_1", 1760000000, body)).toBe(`v1,${expected}`);
  });

  test("a wrong secret is BAD_SIGNATURE", () => {
    const other = "whsec_" + Buffer.alloc(32, 8).toString("base64");
    const headers = signed("msg_1", 1760000000, signStandardWebhook(other, "msg_1", 1760000000, body));
    expect(verifyStandardWebhook(secret, headers, body, 1760000000)).toEqual({ ok: false, code: "BAD_SIGNATURE" });
  });

  test("a changed body, id or timestamp is BAD_SIGNATURE", () => {
    const signature = signStandardWebhook(secret, "msg_1", 1760000000, body);
    expect(verifyStandardWebhook(secret, signed("msg_1", 1760000000, signature), body + " ", 1760000000)).toEqual({ ok: false, code: "BAD_SIGNATURE" });
    expect(verifyStandardWebhook(secret, signed("msg_2", 1760000000, signature), body, 1760000000)).toEqual({ ok: false, code: "BAD_SIGNATURE" });
    expect(verifyStandardWebhook(secret, signed("msg_1", 1760000001, signature), body, 1760000001)).toEqual({ ok: false, code: "BAD_SIGNATURE" });
  });

  test("a timestamp 301 s old or 301 s ahead is STALE; 300 s either way passes", () => {
    for (const ts of [1760000000 - 301, 1760000000 + 301]) {
      const headers = signed("msg_1", ts, signStandardWebhook(secret, "msg_1", ts, body));
      expect(verifyStandardWebhook(secret, headers, body, 1760000000)).toEqual({ ok: false, code: "STALE" });
    }
    for (const ts of [1760000000 - 300, 1760000000 + 300]) {
      const headers = signed("msg_1", ts, signStandardWebhook(secret, "msg_1", ts, body));
      expect(verifyStandardWebhook(secret, headers, body, 1760000000)).toEqual({ ok: true, id: "msg_1" });
    }
  });

  test("one valid signature among several passes", () => {
    const good = signStandardWebhook(secret, "msg_1", 1760000000, body);
    expect(verifyStandardWebhook(secret, signed("msg_1", 1760000000, `v1,bad ${good}`), body, 1760000000)).toEqual({ ok: true, id: "msg_1" });
    expect(verifyStandardWebhook(secret, signed("msg_1", 1760000000, `v1a,xyz ${good} v2,zzz`), body, 1760000000)).toEqual({ ok: true, id: "msg_1" });
  });

  test("only v1 signatures count", () => {
    const good = signStandardWebhook(secret, "msg_1", 1760000000, body).slice(3);
    expect(verifyStandardWebhook(secret, signed("msg_1", 1760000000, `v2,${good}`), body, 1760000000)).toEqual({ ok: false, code: "BAD_SIGNATURE" });
    expect(verifyStandardWebhook(secret, signed("msg_1", 1760000000, good), body, 1760000000)).toEqual({ ok: false, code: "BAD_SIGNATURE" });
  });

  test("a missing header, or a timestamp that is not whole seconds, is MISSING_HEADERS", () => {
    const signature = signStandardWebhook(secret, "msg_1", 1760000000, body);
    for (const drop of ["webhook-id", "webhook-timestamp", "webhook-signature"]) {
      const headers = signed("msg_1", 1760000000, signature);
      headers.delete(drop);
      expect(verifyStandardWebhook(secret, headers, body, 1760000000), drop).toEqual({ ok: false, code: "MISSING_HEADERS" });
    }
    for (const ts of ["1760000000.5", "soon", "", "-1"]) {
      const headers = new Headers({ "webhook-id": "msg_1", "webhook-timestamp": ts, "webhook-signature": signature });
      expect(verifyStandardWebhook(secret, headers, body, 1760000000), ts).toEqual({ ok: false, code: "MISSING_HEADERS" });
    }
  });
});

describe("keyMatches", () => {
  test("the same key matches; another, an empty or a missing one does not", () => {
    expect(keyMatches("key-123", "key-123")).toBe(true);
    expect(keyMatches("key-123", "key-124")).toBe(false);
    expect(keyMatches("key-123", "key-1234")).toBe(false);
    expect(keyMatches("key-123", "")).toBe(false);
    expect(keyMatches("key-123", null)).toBe(false);
    expect(keyMatches("", "")).toBe(false);
  });
});

describe("readPath", () => {
  test("readPath picks array elements by key", () =>
    expect(readPath({ user_column_data: [{ column_id: "EMAIL", string_value: "a@b.co" }] }, "user_column_data[column_id=EMAIL].string_value")).toBe("a@b.co"));

  test("dots go into objects and array positions; a missing step is undefined", () => {
    const payload = { lead: { name: { first: "Ana" }, phones: ["+12125550123"] }, user_column_data: [{ column_id: "PHONE", string_value: "1" }] };
    expect(readPath(payload, "lead.name.first")).toBe("Ana");
    expect(readPath(payload, "lead.phones.0")).toBe("+12125550123");
    expect(readPath(payload, "lead.missing.first")).toBeUndefined();
    expect(readPath(payload, "user_column_data[column_id=EMAIL].string_value")).toBeUndefined();
    expect(readPath("text", "a")).toBeUndefined();
    expect(readPath(null, "a")).toBeUndefined();
  });

  test("only the payload's own keys are read", () => {
    expect(readPath({}, "constructor")).toBeUndefined();
    expect(readPath({}, "__proto__")).toBeUndefined();
    expect(readPath({ a: {} }, "a.toString")).toBeUndefined();
  });
});

describe("mapPayload", () => {
  const mapping = mappingSchema.parse({
    fields: { first_name: "first", last_name: "last", email: "contact.email", phone: "contact.phone", source: { const: "Website form" }, tags: ["interest"], custom: { budget: "budget" } },
    consent: { sms: "marketing", email: "transactional", evidence_path: "consent_text" },
  });

  test("mapPayload builds the import row, normalizes the phone and records consent evidence", () => {
    const result = mapPayload(mapping, {
      first: "Ana",
      last: "Lima",
      contact: { email: "ana@example.com", phone: "(212) 555-0123" },
      interest: "roofing",
      budget: 5000,
      consent_text: " Checked ",
    });
    expect(result.row).toEqual({ first_name: "Ana", last_name: "Lima", email: "ana@example.com", phone: "+12125550123", source: "Website form", tags: ["roofing"], custom: { budget: 5000 } });
    expect(result.consent).toEqual([
      { channel: "sms", purpose: "marketing", evidence: " Checked " },
      { channel: "email", purpose: "transactional", evidence: " Checked " },
    ]);
    expect(result.warnings).toEqual([]);
  });

  test("an invalid phone is dropped with a warning that holds no value", () => {
    const result = mapPayload(mapping, { first: "Ana", contact: { phone: "555-0199-0000-1" } });
    expect(result.row.phone).toBeUndefined();
    expect(result.warnings).toEqual(["Phone not valid", "Consent not given"]); // no consent_text in this payload (EN49)
    expect(JSON.stringify(result)).not.toContain("555-0199");
  });

  test("a source path, tags from a list (numbers read as text), and values that are neither text nor a number are left out", () => {
    const byPath = mappingSchema.parse({ fields: { source: "utm.source", tags: ["tags"], first_name: "first", last_name: "last" } });
    expect(mapPayload(byPath, { utm: { source: "google" }, tags: ["a", "b", 3, { c: 1 }, true], first: { nested: true }, last: true }).row).toEqual({
      source: "google",
      tags: ["a", "b", "3"],
    });
  });

  test("a sensitive number anywhere in a mapped value is removed, with a warning that holds no value (EF19)", () => {
    const result = mapPayload(mapping, {
      first: "Ana 123-45-6789",
      contact: { email: "ana@example.com" },
      interest: "card 4111 1111 1111 1111",
      budget: "SSN 123-45-6789",
      consent_text: "agreed, ssn 123456789",
    });
    expect(JSON.stringify(result)).not.toMatch(/123-45-6789|4111 1111|123456789/);
    expect(result.row.first_name).toBe("Ana [removed]");
    expect(result.row.custom).toEqual({ budget: "SSN [removed]" });
    expect(result.warnings).toContain(SENSITIVE_REMOVED);
  });

  test("a number holding a card number is dropped like text holding one (EF19)", () => {
    const budget = mappingSchema.parse({ fields: { email: "email", custom: { budget: "budget", rooms: "rooms" } } });
    const result = mapPayload(budget, { budget: 4111111111111111, rooms: 4 });
    expect(result.row.custom).toEqual({ rooms: 4 });
    expect(result.warnings).toEqual([SENSITIVE_REMOVED]);
    expect(JSON.stringify(result)).not.toContain("4111111111111111");
  });

  test("with an evidence path, consent counts only on a positive answer there, and the evidence is the value sent (EN49, EN52b, EN58)", () => {
    const asked = mappingSchema.parse({ fields: { email: "email" }, consent: { sms: "marketing", email: "transactional", evidence_path: "agree" } });
    // a no-break space (or any space the database's btrim does not take) around a yes makes it not a yes, in both places
    const notGiven = [undefined, null, "", "  ", false, "false", "No", "off", "0", 0, "unchecked", "n", "declined", "Yes, text me about my quote", "I agree", 2, {}, "\u00a0yes", "yes\u2003"];
    for (const agree of notGiven) {
      const result = mapPayload(asked, { email: "a@b.co", agree });
      expect(result.consent, String(agree)).toEqual([]);
      expect(result.warnings, String(agree)).toEqual(["Consent not given"]);
    }
    const given = [[true, "true"], ["true", "true"], ["YES", "YES"], [" on ", " on "], ["yes\t", "yes\t"], ["1", "1"], [1, "1"], ["Checked", "Checked"], ["agree", "agree"], ["Agreed\n", "Agreed\n"]] as const;
    for (const [agree, evidence] of given) {
      expect(mapPayload(asked, { agree }).consent, String(agree)).toEqual([
        { channel: "sms", purpose: "marketing", evidence },
        { channel: "email", purpose: "transactional", evidence },
      ]);
    }
  });

  test("marketing consent needs an evidence path; transactional consent may go without one, with empty evidence (EN52)", () => {
    const issues = mappingSchema.safeParse({ fields: { email: "email" }, consent: { sms: "marketing" } }).error?.issues;
    expect(issues?.map((issue) => [issue.path.join("."), issue.message])).toEqual([["consent.evidence_path", "Marketing consent needs the field that shows they agreed"]]);
    expect(mappingSchema.safeParse({ fields: { email: "email" }, consent: { email: "transactional" } }).success).toBe(true);
    // a mapping that skipped the schema (one stored before EN52) still records no marketing consent without proof
    const stored: Mapping = { fields: { email: "email" }, consent: { sms: "marketing", email: "transactional" } };
    expect(mapPayload(stored, { email: "a@b.co" })).toMatchObject({
      consent: [{ channel: "email", purpose: "transactional", evidence: "" }],
      warnings: ["Marketing consent not recorded: no field shows it was given"],
    });
  });

  test("the schema refuses a mapping that is not one", () => {
    expect(mappingSchema.safeParse({}).success).toBe(false);
    expect(mappingSchema.safeParse({ fields: { email: "" } }).success).toBe(false);
    expect(mappingSchema.safeParse({ fields: {}, consent: { sms: "always" } }).success).toBe(false);
    expect(mappingSchema.safeParse({ fields: { nickname: "n" } }).success).toBe(false);
    // a lead is a person: a mapping with no name, email or phone is refused
    expect(mappingSchema.safeParse({ fields: { source: "utm.source", tags: ["tags"] } }).error?.issues.map((issue) => [issue.path.join("."), issue.message])).toEqual([
      ["fields", "Map at least a first name, last name, email or phone"],
    ]);
    expect(mappingSchema.safeParse({ fields: {}, deal: { name: "Web lead" } }).success).toBe(false); // EN50: deals come from a workflow's create_deal
  });

  test("the generic preset maps the usual names and is checked with the Standard Webhooks signature", () => {
    expect(PRESETS.generic?.auth_mode).toBe("standard");
    expect(mappingSchema.safeParse(PRESETS.generic?.mapping).success).toBe(true);
    expect(mapPayload(PRESETS.generic!.mapping, { first_name: "Ana", email: "ana@example.com", phone: "2125550123", source: "Website form" }).row).toEqual({
      first_name: "Ana",
      email: "ana@example.com",
      phone: "+12125550123",
      source: "Website form",
    });
  });
});

describe("first-touch source and full names (Tasks 45, 47)", () => {
  const mapping: Mapping = { fields: { first_name: "first_name", last_name: "last_name", full_name: "name", email: "email", source: "source" } };

  test("with no source sent, the UTM tags name it; a source sent wins", () => {
    expect(mapPayload(mapping, { email: "a@b.co", utm_source: "facebook", utm_medium: "paid_social", utm_campaign: "fall" }).row.source).toBe("facebook / paid_social / fall");
    expect(mapPayload(mapping, { email: "a@b.co", utm_source: "google", utm_campaign: " " }).row.source).toBe("google");
    expect(mapPayload(mapping, { email: "a@b.co", source: "Website form", utm_source: "google" }).row.source).toBe("Website form");
    expect(mapPayload(mapping, { email: "a@b.co", source: "", utm_source: "google" }).row.source).toBe("google");
    expect(mapPayload(mapping, { email: "a@b.co", utm_source: { nested: true } }).row.source).toBeUndefined();
    expect(mapPayload(mapping, { utm_source: "google" }).row, "UTM tags alone are not a lead").toEqual({});
    // a fixed source (Google Ads) is never replaced
    expect(mapPayload({ fields: { email: "email", source: { const: "Google Ads" } } }, { email: "a@b.co", utm_source: "x" }).row.source).toBe("Google Ads");
  });

  test("the UTM tags are cleaned like any other text", () => {
    const { row, warnings } = mapPayload(mapping, { email: "a@b.co", utm_campaign: "card 4111 1111 1111 1111" });
    expect(row.source).not.toContain("4111");
    expect(warnings).toContain(SENSITIVE_REMOVED);
  });

  test("a full name fills the first and last name only when neither was sent", () => {
    expect(mapPayload(mapping, { name: "  Ana  Maria Lima " }).row).toEqual({ first_name: "Ana", last_name: "Maria Lima" });
    expect(mapPayload(mapping, { name: "Cher" }).row).toEqual({ first_name: "Cher" });
    expect(mapPayload(mapping, { name: "Ana Lima", first_name: "Ann" }).row).toEqual({ first_name: "Ann" });
    expect(mappingSchema.safeParse({ fields: { full_name: "name" } }).success).toBe(true); // a full name alone is a person
  });

  test("a person's value may name several paths: the first one with a value wins (fix round 1, I2)", () => {
    const listed: Mapping = { fields: { email: ["email", "work_email"], phone: ["phone", "verified", "work_phone"] } };
    expect(mappingSchema.safeParse(listed).success).toBe(true);
    expect(mapPayload(listed, { email: "", work_email: "ann@acme.co", verified: "2125550123", work_phone: "2125550999" }).row).toEqual({
      email: "ann@acme.co",
      phone: "+12125550123",
    });
    expect(mapPayload(listed, { email: "a@b.co", work_email: "w@b.co" }).row).toEqual({ email: "a@b.co" });
    expect(mappingSchema.safeParse({ fields: { email: [] } }).success, "an empty list is no path").toBe(false);
    expect(mappingSchema.safeParse({ fields: { email: ["a", "b", "c", "d", "e", "f"] } }).success, "at most 5").toBe(false);
    // the cap says so under the path's own key (the form reads mapping.fields.email), not "Invalid input" (zod 4.6.7, EN385)
    expect(mappingSchema.safeParse({ fields: { email: ["a", "b", "c", "d", "e", "f"] } }).error?.issues.map((issue) => [issue.path.join("."), issue.message])).toEqual([
      ["fields.email", "Use 5 paths or fewer"],
    ]);
    expect(mappingSchema.safeParse({ fields: { email: ["a", ""] } }).error?.issues.map((issue) => [issue.path.join("."), issue.message])).toEqual([["fields.email.1", "Enter a path"]]);
  });
});

describe("hookBlocked and hookRefused (fix round 1, I1)", () => {
  test(`an address is blocked only after ${HOOK_LIMIT} refused posts in a minute, until the minute is over`, () => {
    const t = 1_000_000;
    expect(hookBlocked("addr-a", t)).toBe(false);
    for (let i = 0; i < HOOK_LIMIT - 1; i++) hookRefused("addr-a", t + i);
    expect(hookBlocked("addr-a", t + 200), "one short of the limit").toBe(false);
    hookRefused("addr-a", t + 300);
    expect(hookBlocked("addr-a", t + 59_999)).toBe(true);
    expect(hookBlocked("addr-b", t + 59_999), "another address has its own count").toBe(false);
    expect(hookBlocked("addr-a", t + 60_000), "a new minute starts clean").toBe(false);
    hookRefused("addr-a", t + 60_000);
    expect(hookBlocked("addr-a", t + 60_001)).toBe(false);
  });
});

// Broker P0 Task 10: the tool presets send the key in x-webhook-key; a sender set up with the old x-trifecta-key header still gets in.
describe("sentKey", () => {
  it("reads the endpoint's own header", () => {
    expect(sentKey(new Headers({ "x-webhook-key": "k1" }), "x-webhook-key")).toBe("k1");
    expect(sentKey(new Headers({ "x-api-key": "k2" }), "X-Api-Key")).toBe("k2");
  });
  it("takes the old x-trifecta-key for an x-webhook-key endpoint only", () => {
    expect(sentKey(new Headers({ "x-trifecta-key": "old" }), "x-webhook-key")).toBe("old");
    expect(sentKey(new Headers({ "x-trifecta-key": "old" }), "x-api-key")).toBeNull();
    expect(sentKey(new Headers({ "x-webhook-key": "new", "x-trifecta-key": "old" }), "x-webhook-key")).toBe("new");
  });
});
