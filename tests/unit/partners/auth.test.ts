import { describe, expect, it } from "vitest";
import { callerIp, cookieFrom, csrfFor, csrfMatches, isProgramCode, sameOrigin, sessionCookie, SIGN_IN_ERRORS } from "@/lib/partners/auth";

// The partner portal's sign-in checks (Task 94a): the Origin check every POST passes, the CSRF token derived from the session cookie, the
// program code's shape, and the session cookie's attributes.
const post = (origin: string | null) => new Request("http://localhost:3200/partners/abc/sign-out", { method: "POST", headers: origin ? { origin } : {} });

describe("sameOrigin", () => {
  it("passes only the app's own origin", () => {
    expect(sameOrigin(post("http://localhost:3200"), "http://localhost:3200")).toBe(true);
    expect(sameOrigin(post("https://evil.example"), "http://localhost:3200")).toBe(false);
    expect(sameOrigin(post("null"), "http://localhost:3200")).toBe(false);
    expect(sameOrigin(post(null), "http://localhost:3200")).toBe(false); // a POST without Origin is refused
  });
});

describe("csrf", () => {
  it("is derived from the session token and compared exactly", () => {
    const token = "a".repeat(43);
    const csrf = csrfFor(token);
    expect(csrf).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(csrf).not.toContain(token);
    expect(csrfMatches(token, csrf)).toBe(true);
    expect(csrfMatches("b".repeat(43), csrf)).toBe(false);
    expect(csrfMatches(token, csrf.slice(1))).toBe(false);
    expect(csrfMatches(token, null)).toBe(false);
  });
});

describe("isProgramCode", () => {
  it("takes the database's shape only", () => {
    expect(isProgramCode("k3x9q2m7a1bz")).toBe(true);
    for (const bad of ["", "ABCDEFGHIJKL", "abc", "a/b/c/d/e/f/g", "x".repeat(33)]) expect(isProgramCode(bad)).toBe(false);
  });
});

describe("sessionCookie", () => {
  it("is HttpOnly, SameSite=Lax, scoped to the program, Secure on https", () => {
    expect(sessionCookie("abc12345", "tok", "https://app.example")).toBe(
      "partner_session=tok; Path=/partners/abc12345; Max-Age=604800; HttpOnly; SameSite=Lax; Secure",
    );
    expect(sessionCookie("abc12345", "", "http://localhost:3200", 0)).toBe("partner_session=; Path=/partners/abc12345; Max-Age=0; HttpOnly; SameSite=Lax");
  });
});

it("has words for every sign-in error the page shows", () => {
  expect(Object.keys(SIGN_IN_ERRORS).sort()).toEqual(["busy", "email", "expired", "retry"]);
});

describe("request reading", () => {
  it("takes the first forwarded address and the named cookie", () => {
    const request = new Request("http://localhost/x", { headers: { "x-forwarded-for": " 203.0.113.9 , 10.0.0.1", cookie: "theme=dark; partner_session=abc; other=1" } });
    expect(callerIp(request)).toBe("203.0.113.9");
    expect(cookieFrom(request, "partner_session")).toBe("abc");
    expect(cookieFrom(request, "missing")).toBeNull();
    expect(callerIp(new Request("http://localhost/x"))).toBeNull();
  });
});
