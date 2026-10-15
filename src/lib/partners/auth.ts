import { createHash, timingSafeEqual } from "node:crypto";

// The partner portal's sign-in checks (Task 94a; spec: ledger design/partner-portal-spec.md §4). Pure, so it is unit-tested; the routes
// pass APP_URL's origin in. The session cookie holds a random 256-bit token (newLinkToken); the database keeps only its SHA-256.

export const SESSION_COOKIE = "partner_session";
const SESSION_SECONDS = 7 * 86_400;

// The program's public code, as the database makes it (partner_programs.code)
export const isProgramCode = (text: unknown): text is string => typeof text === "string" && /^[a-z0-9]{8,32}$/.test(text);

export const partnerPath = (code: string, rest = "") => `/partners/${code}${rest}`;
/** "My referrals"' search, kept under the program's path (Task 92-7, C38): never in an address, where hosting logs keep names. */
export const SEARCH_COOKIE = "partner_search";
/** Clears the search words (fix round 1, m1): sent at sign-in and sign-out, so the next person on a shared computer starts clean. */
export function searchCookieCleared(code: string, appOrigin: string): string {
  const secure = appOrigin.startsWith("https:") ? "; Secure" : "";
  return `${SEARCH_COOKIE}=; Path=${partnerPath(code)}; Max-Age=0; HttpOnly; SameSite=Lax${secure}`;
}

/** Every partner POST: the Origin header must be the app's own origin. A missing one (or "null") is refused. */
export function sameOrigin(request: Request, appOrigin: string): boolean {
  return request.headers.get("origin") === appOrigin;
}

// The CSRF token of a session: derived from the cookie, so it is never stored and only the cookie's holder can compute it.
export const csrfFor = (sessionToken: string): string => createHash("sha256").update(`csrf:${sessionToken}`, "utf8").digest("base64url");

export function csrfMatches(sessionToken: string, given: unknown): boolean {
  if (typeof given !== "string") return false;
  const want = Buffer.from(csrfFor(sessionToken));
  const got = Buffer.from(given);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** The Set-Cookie value: HttpOnly, SameSite=Lax, only under this program's path, Secure on https. `maxAge` 0 clears it. */
export function sessionCookie(code: string, token: string, appOrigin: string, maxAge = SESSION_SECONDS): string {
  const secure = appOrigin.startsWith("https:") ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; Path=${partnerPath(code)}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}

// What the sign-in page says for each `?error=` (a fixed list: nothing from the address bar is echoed)
export const SIGN_IN_ERRORS: Record<string, string> = {
  expired: "That sign-in link has expired or was already used. Enter your email for a new one.",
  busy: "Too many tries. Wait 15 minutes and try again.",
  email: "Enter a valid email address.",
  retry: "Something went wrong. Please try again.",
};

export const PARTNER_KINDS = [
  ["iso", "ISO or broker"],
  ["accountant", "Accountant or bookkeeper"],
  ["agency", "Agency or consultant"],
  ["past_client", "Past client"],
  ["other", "Other"],
] as const;
export type PartnerKind = (typeof PARTNER_KINDS)[number][0];
export const kindWord = (kind: string) => PARTNER_KINDS.find(([k]) => k === kind)?.[1] ?? kind;

// Program types (EN182: funding only while credit repair is on hold; a setting so it can come back)
export const PROGRAM_KINDS = [["funding", "Business funding"]] as const;

/** The caller's address as the rate limit counts it: the first x-forwarded-for entry (the platform's own), or null. */
export const callerIp = (request: Request): string | null => request.headers.get("x-forwarded-for")?.split(",")[0]?.trim().slice(0, 100) || null;

/** One cookie of the request, or null. */
export function cookieFrom(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}
