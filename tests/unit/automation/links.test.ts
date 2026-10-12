// Signed link tokens for the public /u/ (unsubscribe), /r/ (review) and /e/ (estimate) links (engine Task 21): ids only, an HMAC-SHA256
// tag, a secret read when called, and a stored copy that never keeps a live token (EN95).
import { createHmac } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import { linkToken, readLinkToken } from "@/lib/automation/links";
import { redact } from "@/lib/automation/redact";

const S = "unit-link-secret-0123456789-abcdefghij"; // 38 bytes, test only
const OTHER = "another-unit-link-secret-0123456789-xyz";

afterEach(() => vi.unstubAllEnvs());

test("a token round-trips and carries ids only", () => {
  vi.stubEnv("LINK_TOKEN_SECRET", S);
  expect(readLinkToken(linkToken("u", { c: 7, k: 42 }, S), "u")).toEqual({ c: 7, k: 42 });
  expect(readLinkToken(linkToken("r", { c: 7, k: 42, m: 9 }, S), "r")).toEqual({ c: 7, k: 42, m: 9 });
  const token = linkToken("u", { c: 7, k: 42 }, S);
  // base64url JSON of the ids, a dot, a 43-character tag; nothing else in it
  expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
  expect(JSON.parse(Buffer.from(token.split(".")[0]!, "base64url").toString("utf8"))).toEqual({ c: 7, k: 42 });
  // the same ids give the same token (a click is counted once a day per link, EN /r/)
  expect(linkToken("u", { c: 7, k: 42 }, S)).toBe(token);
});

test("a tampered tag, a wrong kind or a wrong secret is null", () => {
  vi.stubEnv("LINK_TOKEN_SECRET", S);
  const token = linkToken("u", { c: 7, k: 42 }, S);
  const [payload, tag] = token.split(".") as [string, string];
  const flipped = `${payload}.${tag.slice(0, -1)}${tag.endsWith("A") ? "B" : "A"}`;
  expect(readLinkToken(flipped, "u")).toBeNull();
  expect(readLinkToken(token, "r")).toBeNull(); // an unsubscribe token never works as a review link
  expect(readLinkToken(token, "e")).toBeNull();
  // another contact's ids with this tag
  const forged = `${Buffer.from(JSON.stringify({ c: 7, k: 43 })).toString("base64url")}.${tag}`;
  expect(readLinkToken(forged, "u")).toBeNull();
  vi.stubEnv("LINK_TOKEN_SECRET", OTHER);
  expect(readLinkToken(token, "u")).toBeNull();
  for (const junk of ["", ".", "abc", `${payload}.`, `.${tag}`, `${payload}.${tag}.x`, `${payload}.${tag}x`, "%2e%2e", "a".repeat(5000)]) {
    expect(readLinkToken(junk, "u"), junk.slice(0, 20)).toBeNull();
  }
});

test("a payload that is not ids only is null, even with a good tag", () => {
  vi.stubEnv("LINK_TOKEN_SECRET", S);
  // signed by hand: HMAC-SHA256 over "<kind>.<payload>", both base64url; the shape is checked after the tag
  const sign = (value: unknown) => {
    const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
    return `${payload}.${createHmac("sha256", S).update(`u.${payload}`).digest("base64url")}`;
  };
  expect(sign({ c: 7, k: 42 })).toBe(linkToken("u", { c: 7, k: 42 }, S)); // the algorithm, pinned
  for (const bad of [{ c: 7 }, { c: 7, k: "42" }, { c: 7, k: 42, email: "ana@example.test" }, { c: -1, k: 42 }, { c: 1.5, k: 2 }, [7, 42], "x"]) {
    expect(readLinkToken(sign(bad), "u"), JSON.stringify(bad)).toBeNull();
  }
  expect(() => linkToken("u", { c: 7, k: 42, email: "x" } as never, S)).toThrow(); // never signs anything but ids
});

test("the secret is read when called and must be 32 bytes or more (LINK_SECRET_MISSING)", () => {
  vi.stubEnv("LINK_TOKEN_SECRET", "");
  expect(() => linkToken("u", { c: 1, k: 2 })).toThrow("LINK_SECRET_MISSING");
  vi.stubEnv("LINK_TOKEN_SECRET", "x".repeat(31));
  expect(() => linkToken("u", { c: 1, k: 2 })).toThrow("LINK_SECRET_MISSING");
  expect(readLinkToken(linkToken("u", { c: 1, k: 2 }, S), "u")).toBeNull(); // reading needs the secret too: a short one reads nothing
  vi.stubEnv("LINK_TOKEN_SECRET", S);
  const token = linkToken("u", { c: 1, k: 2 });
  expect(readLinkToken(token, "u")).toEqual({ c: 1, k: 2 });
  vi.unstubAllEnvs();
  vi.stubEnv("LINK_TOKEN_SECRET", undefined as unknown as string);
  expect(readLinkToken(token, "u")).toBeNull();
});

test("a stored copy keeps no unsubscribe or review link (EN95)", () => {
  const u = linkToken("u", { c: 7, k: 42 }, S);
  const r = linkToken("r", { c: 7, k: 42 }, S);
  expect(redact(`Unsubscribe: https://app.example.test/u/${u}`)).toBe("Unsubscribe: [unsubscribe link]");
  expect(redact(`Leave us a review: http://localhost:3100/r/${r} thanks`)).toBe("Leave us a review: [review link] thanks");
  expect(redact(`app.example.test/u/${u} and app.example.test%2Fr%2F${r}`)).toBe("[unsubscribe link] and [review link]");
  // a path that only looks like one stays
  expect(redact("see https://example.test/u/profile")).toBe("see https://example.test/u/profile");
});
