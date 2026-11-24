import "server-only";
import { randomInt, scrypt } from "node:crypto";
import { isLinkToken, newLinkToken, tokenHash } from "@/lib/proposals/token";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { bytea } from "./store";
import type { SigningLink } from "./link";

// Task ES-2a (item 8): the signer's identity check before the document opens (the database's private.signing_identities, through its
// definers). An access code the sender gives the signer themselves, or a 6-digit code emailed when the signer asks for one. Codes are
// hashed here with scrypt and a random salt per code (16 bytes; the salt is stored, never the code), so a stolen table does not give the
// codes back cheaply. A browser that passes gets a cookie scoped to the link's own path, holding a random value whose SHA-256 the signer's
// row keeps for 12 hours [A]; a new link (Send again, a reminder, a hand-off) is checked again. Nothing here logs a code or a cookie.

export type IdentityCheck = "none" | "access_code" | "email_code";
export const IDENTITY_CHECKS: readonly IdentityCheck[] = ["none", "access_code", "email_code"];

/** A code as it is hashed: no spaces or dashes, upper case (an access code is read out by phone; case and spacing do not matter). */
export const normalCode = (code: string) => code.replace(/[\s-]/g, "").toUpperCase();
/** An access code the sender may give: 4 to 20 letters (A to Z) or numbers once spaces and dashes are left out [A]. */
export const isAccessCode = (code: string) => /^[A-Z0-9]{4,20}$/.test(normalCode(code));
export const ACCESS_CODE_WORDS = "Use 4 to 20 letters or numbers for each access code.";
/** The emailed one-time code: 6 random digits. */
export const emailCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");

/** The code's scrypt hash (32 bytes) with `salt` (16 bytes). */
export const codeHash = (code: string, salt: Uint8Array): Promise<Buffer> =>
  new Promise((resolve, reject) => scrypt(normalCode(code), salt, 32, (error, key) => (error ? reject(error) : resolve(key))));

// ---------------------------------------------------------------- the browser that passed

export const IDENTITY_COOKIE = "signer_check";
const PASS_SECONDS = 12 * 60 * 60; // as signing_identity_try's 12 hours

/**
 * The Set-Cookie of a browser that passed: only this link's path sends it back (a signer link's /s/<token>, or the portal's /d/<token>,
 * ES-2a fix round 1); Secure in production (local dev runs on http).
 */
export const sessionCookie = (token: string, value: string, base: "/s" | "/d" = "/s") =>
  `${IDENTITY_COOKIE}=${value}; Path=${base}/${token}; Max-Age=${PASS_SECONDS}; HttpOnly; SameSite=Lax${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;

/** The pass cookie's value from a Cookie header, when it has the shape of one (a link-token-like 43 characters), else null. */
export function sessionFrom(header: string | null): string | null {
  for (const part of header?.split(";") ?? []) {
    const [name, value] = part.trim().split("=");
    if (name === IDENTITY_COOKIE && isLinkToken(value)) return value;
  }
  return null;
}

// ES-2a fix round 2 (I1): a typed demo client emails no one, so the code a signer asks for is shown on the page instead: the code route
// hands it to this browser alone, in a cookie for the link's path that lasts as long as the code; the page shows it only while the database
// says the live code is a demo one (never on a browser's word, never for a real client).
export const DEMO_COOKIE = "signer_demo_code";
export const demoCookie = (token: string, code: string, base: "/s" | "/d") =>
  `${DEMO_COOKIE}=${code}; Path=${base}/${token}; Max-Age=600; HttpOnly; SameSite=Lax${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;
export const demoCodeWords = (code: string) => `This is a demo client, so no email goes out. Your code is ${code}. A real client gets it by email.`;
/** The demo code this browser was shown, when the database says the live code is a demo one, else null. */
export const demoCode = (state: { demo: boolean }, cookie: string | undefined): string | null => (state.demo && /^\d{6}$/.test(cookie ?? "") ? cookie! : null);

/** "r****@example.com": the page says where a code goes without showing the whole address to whoever holds the link. */
export function maskEmail(email: string | null): string {
  const at = email?.indexOf("@") ?? -1;
  if (!email || at < 1) return "your email address";
  return `${email[0]}${"*".repeat(Math.max(1, Math.min(at - 1, 8)))}${email.slice(at)}`;
}

// ---------------------------------------------------------------- the check's state and a try

// demo: the live code was shown on screen, a typed demo client's (fix round 2, I1)
export type IdentityState = { check: IdentityCheck; passed: boolean; locked: boolean; codeLive: boolean; demo: boolean; salt: string | null; triesLeft: number };
const failure = (what: string, code: string | undefined) => Object.assign(new Error(`Could not ${what}`), { code });

/** Where the signer's check stands for this link and this browser's cookie value (`session`). Reads only. */
export async function identityState(db: ScopedDb, link: SigningLink, session: string | null): Promise<IdentityState> {
  const { data, error } = await db.rpc("signing_identity_state", {
    p_signer_id: link.signerId,
    p_token_hash: link.hash,
    p_session_hash: (session ? tokenHash(session) : null) as string,
  });
  if (error) throw failure("read the identity check", error.code);
  const d = (data ?? {}) as { check?: IdentityCheck; passed?: boolean; locked?: boolean; code_live?: boolean; demo?: boolean; salt?: string | null; tries_left?: number };
  return { check: d.check ?? "none", passed: !!d.passed, locked: !!d.locked, codeLive: !!d.code_live, demo: !!d.demo, salt: d.salt ?? null, triesLeft: d.tries_left ?? 5 };
}

/** Whether the document may open: no check, the host's device (the host is present), or this browser passed. */
export const identityOpen = (state: IdentityState, link: SigningLink) => !!link.inPerson || state.check === "none" || state.passed;

/**
 * A typed code: hashed with the check's salt and tried by the database (which counts it, and locks the link at the 5th wrong one). On a
 * pass, the new cookie's value for this browser.
 */
export async function tryCode(db: ScopedDb, link: SigningLink, code: string, who: { ip: string | null; userAgent: string | null }) {
  const state = await identityState(db, link, null);
  if (state.locked) return { outcome: "locked" as const };
  if (!state.salt) return { outcome: "no_code" as const };
  const session = newLinkToken();
  const { data, error } = await db.rpc("signing_identity_try", {
    p_signer_id: link.signerId,
    p_token_hash: link.hash,
    p_hash: bytea(await codeHash(code, Buffer.from(state.salt, "hex"))),
    p_session_hash: session.hash,
    p_ip: who.ip as string,
    p_user_agent: who.userAgent as string,
  });
  if (error) throw failure("check a code", error.code);
  const outcome = data as "passed" | "wrong" | "locked" | "no_code";
  return outcome === "passed" ? { outcome, session: session.token } : { outcome };
}

// ---------------------------------------------------------------- the portal's check (ES-2a fix round 1, item 1)

// The portal (/d/<token>) asks the emailed code before it signs a funding application or a fee agreement, with the signer link's rules:
// a code to the link's contact, 10 minutes, one a minute and 5 a link; 5 wrong codes lock the code step until staff or the system issue the
// link a new token; a pass is this browser's for 12 hours. The database keeps the tries, the lock and the codes count per link and the live
// code and the pass per token (link_identity_*; fix round 2, N1), and its sign definers refuse without a pass.

// passedDemo: this browser passed with a demo code shown on the page (C607)
export type LinkIdentityState = Omit<IdentityState, "check"> & { email: string | null; passedDemo?: boolean };

/** Where the portal's check stands for this link token and this browser's cookie value (`session`). Reads only. */
export async function linkIdentityState(db: ScopedDb, token: string, session: string | null): Promise<LinkIdentityState> {
  const { data, error } = await db.rpc("link_identity_state", { p_token_hash: tokenHash(token), p_session_hash: (session ? tokenHash(session) : null) as string });
  if (error) throw failure("read the portal's identity check", error.code);
  const d = (data ?? {}) as { passed?: boolean; locked?: boolean; code_live?: boolean; demo?: boolean; passed_demo?: boolean; salt?: string | null; tries_left?: number; email?: string | null };
  return { passed: !!d.passed, locked: !!d.locked, codeLive: !!d.code_live, demo: !!d.demo, passedDemo: !!d.passed_demo, salt: d.salt ?? null, triesLeft: d.tries_left ?? 5, email: d.email ?? null };
}

/** A code typed on the portal, tried by the database as tryCode does; on a pass, the new cookie's value for this browser. */
export async function tryLinkCode(db: ScopedDb, token: string, code: string, who: { ip: string | null; userAgent: string | null }) {
  const state = await linkIdentityState(db, token, null);
  if (state.locked) return { outcome: "locked" as const };
  if (!state.salt) return { outcome: "no_code" as const };
  const session = newLinkToken();
  const { data, error } = await db.rpc("link_identity_try", {
    p_token_hash: tokenHash(token),
    p_hash: bytea(await codeHash(code, Buffer.from(state.salt, "hex"))),
    p_session_hash: session.hash,
    p_ip: who.ip as string,
    p_user_agent: who.userAgent as string,
  });
  if (error) throw failure("check a code", error.code);
  const outcome = data as "passed" | "wrong" | "locked" | "no_code";
  return outcome === "passed" ? { outcome, session: session.token } : { outcome };
}
