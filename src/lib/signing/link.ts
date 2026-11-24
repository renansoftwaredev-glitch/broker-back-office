import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { isLinkToken, newLinkToken, tokenHash } from "@/lib/proposals/token";
import { scopedDb, type ScopedDb } from "@/lib/sync/scoped-db";
import { perMinute } from "@/lib/rate-limit";
import { linkReply } from "@/lib/vault/link";
import { identityOpen, identityState, sessionFrom } from "./identity";

// The signer link, /s/<token> (Task 84a), copied from the document link (src/lib/vault/link.ts): a random 256-bit token of which only the
// SHA-256 is stored (Ruling EN148, an exception to Global Constraint §11, as /d/ and /p/), so expiry, a paper request, Send again and
// Task 85a's void and decline can kill it. The page and its routes check the token, then reach the database with the service role through
// scopedDb (ruling 53); nothing here logs the token, the signer's email or name.

export const signingLinkPath = (token: string): string => `/s/${token}`;

/**
 * A fresh link for the signer, made and seen only here (review C1): its SHA-256 replaces the signer's (signing_issue_token, the service role),
 * so any earlier link stops working (EN152: every send, re-send and reminder gets its own). Returns the token for the email; never logged.
 */
export async function issueSigningLink(db: ScopedDb, signerId: number, expiresAt: string, email: string): Promise<string> {
  const { token, hash } = newLinkToken();
  await issueSigningHash(db, signerId, hash, expiresAt, email);
  return token;
}

/**
 * Makes `hash` the signer's one working link (the earlier one stops working). The tick calls it only once the email may go (Task 84b).
 * `email`: the address the link goes to; SG005 when the place was handed to someone else in the meantime (Task 87 fix round 1, C1).
 */
export async function issueSigningHash(db: ScopedDb, signerId: number, hash: string, expiresAt: string, email: string): Promise<void> {
  const { error } = await db.rpc("signing_issue_token", { p_signer_id: signerId, p_email: email, p_token_hash: hash, p_expires_at: expiresAt });
  if (error) throw failure("issue a signing link", error.code);
}

/**
 * In-person signing (Task 85a): after the member's signing_in_person_start, the server issues the session's token (one use, 15 minutes [A])
 * and returns the address the host opens on their device. Never logged.
 */
export async function issueInPersonLink(db: ScopedDb, signerId: number, actor: string): Promise<string> {
  const { token, hash } = newLinkToken();
  // fix round 1 (M1): only to the member who started the session; when that fails, the session ends at once (the signer's own link then
  // works again) and the error carries the code only
  const { error } = await db.rpc("signing_in_person_issue", { p_signer_id: signerId, p_token_hash: hash, p_actor: actor });
  if (error) {
    const { error: cancelError } = await db.rpc("signing_in_person_cancel", { p_signer_id: signerId, p_actor: actor });
    if (cancelError) console.error("signing: an in-person session could not be ended", { code: cancelError.code });
    throw failure("issue an in-person link", error.code);
  }
  return signingLinkPath(token);
}

const OPEN = ["sent", "viewed", "consented"];

export type SigningLink = {
  signerId: number;
  // the link's own hash (PostgREST bytea): every step names the link it acts for, so a step that started before a hand-off or a Replace
  // never lands on the new person's place (Task 87 fix round 1, C1)
  hash: string;
  requestId: number;
  clientId: number;
  contactId: number | null;
  business: string;
  timeZone: string;
  title: string;
  name: string | null;
  email: string | null;
  role: string | null;
  status: string;
  // open: the document can be signed; between: this signer signed and waits for the others (the link serves the original, Task 85a);
  // copy: everyone signed, and the link serves the signed copy for 90 days [A] (I4)
  mode: "open" | "between" | "copy";
  position: number;
  group: number; // Task ES-2b: the signer's signing group (1 is the first; a later one gets the turn email)
  signerCount: number;
  signedCount: number;
  // signed in person on the host's device (Task 85a): the member hosting it; null on the signer's own emailed link
  inPerson: { host: string } | null;
  originalDocumentId: number;
  originalSha256: string; // hex
  signedDocumentId: number | null;
  signedSha256: string | null; // hex
  signedAt: string | null;
  // when this signer signed (fix round 1, I2: signedAt is when the last one did)
  signerSignedAt: string | null;
  method: string | null;
  signedName: string | null;
  pageCount: number;
};

const failure = (what: string, code: string | undefined) => Object.assign(new Error(`Could not ${what}`), { code });
// PostgREST returns a bytea as "\x" and hex
const hex = (bytea: string | null) => (bytea ? bytea.replace(/^\\x/, "") : null);

type Row = {
  id: number;
  name: string | null;
  email: string | null;
  role: string | null;
  status: string;
  position: number;
  signing_group: number;
  method: string | null;
  signed_name: string | null;
  signed_at: string | null;
  in_person_host: string | null;
  in_person_expires_at: string | null;
  signing_requests: {
    id: number;
    client_id: number;
    contact_id: number | null;
    title: string;
    status: string;
    original_document_id: number;
    original_sha256: string;
    signed_document_id: number | null;
    signed_sha256: string | null;
    signed_at: string | null;
    page_count: number;
    clients: { name: string; timezone: string };
    signing_signers: { status: string }[];
  };
};

const SELECT =
  "id, name, email, role, status, position, signing_group, method, signed_name, signed_at, in_person_host, in_person_expires_at, signing_requests!inner(id, client_id, contact_id, title, status, original_document_id, original_sha256, signed_document_id, signed_sha256, signed_at, page_count, clients!inner(name, timezone), signing_signers(status))";

// The live signer with this token: unknown, expired, stopped (voided, declined, paper) and a Deleted client's all read the same (null). The
// token is the signer's emailed link or, while an in-person session lasts, its one-use in-person link (Task 85a); meanwhile the emailed link
// waits (null), so every act in the session is the device in hand's. One query by the token's unique hash (a second for an in-person one);
// a malformed token is never hashed or looked up. A database failure throws.
export async function resolveSigningLink(admin: SupabaseClient<Database>, token: string): Promise<SigningLink | null> {
  if (!isLinkToken(token)) return null;
  const hash = tokenHash(token);
  const now = new Date().toISOString();
  const live = () => admin.from("signing_signers").select(SELECT).is("signing_requests.clients.deleted_at", null).gt("expires_at", now); // EN100
  let inPerson = false;
  let { data, error } = await live().eq("token_hash", hash).in("status", [...OPEN, "signed"]).maybeSingle();
  if (!error && !data) {
    ({ data, error } = await live().eq("in_person_token_hash", hash).in("status", OPEN).gt("in_person_expires_at", now).maybeSingle());
    inPerson = !!data;
  }
  if (error) throw failure("read a signing link", error.code);
  if (!data) return null;
  const row = data as unknown as Row;
  const hosted = row.in_person_host !== null && row.in_person_expires_at !== null && Date.parse(row.in_person_expires_at) > Date.now();
  if (!inPerson && OPEN.includes(row.status) && hosted) return null;
  const r = row.signing_requests;
  return {
    signerId: row.id,
    hash,
    requestId: r.id,
    clientId: r.client_id,
    contactId: r.contact_id,
    business: r.clients.name,
    timeZone: r.clients.timezone,
    title: r.title,
    name: row.name,
    email: row.email,
    role: row.role,
    status: row.status,
    mode: row.status !== "signed" ? "open" : r.status === "signed" ? "copy" : "between",
    position: row.position,
    group: row.signing_group,
    signerCount: r.signing_signers.length,
    signedCount: r.signing_signers.filter((s) => s.status === "signed").length,
    inPerson: inPerson && row.in_person_host ? { host: row.in_person_host } : null,
    originalDocumentId: r.original_document_id,
    originalSha256: hex(r.original_sha256)!,
    signedDocumentId: r.signed_document_id,
    signedSha256: hex(r.signed_sha256),
    signedAt: r.signed_at,
    signerSignedAt: row.signed_at,
    method: row.method,
    signedName: row.signed_name,
    pageCount: r.page_count,
  };
}

// The caller as the events record them (UTF-16 lengths are cut again by the database): the first x-forwarded-for entry and the user agent.
export function caller(request: Request): { ip: string | null; userAgent: string | null } {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
  return { ip: ip ? ip.slice(0, 100) : null, userAgent: request.headers.get("user-agent")?.slice(0, 400) || null };
}

// Task ES-2a (item 5): the link's posts, at most POSTS_PER_MINUTE a minute per link and IP_POSTS_PER_MINUTE per address [A], counted once
// the token is accepted (rate-limit.ts: made-up tokens never enter the map); the fit check, which runs while the signer types, has its own.
export const POSTS_PER_MINUTE = 30;
export const IP_POSTS_PER_MINUTE = 60;
const LIMITS = {
  post: { link: perMinute(POSTS_PER_MINUTE), address: perMinute(IP_POSTS_PER_MINUTE) },
  fit: { link: perMinute(POSTS_PER_MINUTE * 2), address: perMinute(IP_POSTS_PER_MINUTE * 2) },
};

// ES-2a fix round 2 (N1) and 3 (P1): the portal link's posts (/d/<token>/code and /d/<token>/sign) get the same limits, per token and per
// address, counted once the token is accepted. Per token, not per link (F1): the holder of an old, locked token must not use up the
// applicant's fresh token; guesses are capped per link in the database. True when this post is one too many (and then it is not counted).
const PORTAL_POSTS = { link: perMinute(POSTS_PER_MINUTE), address: perMinute(IP_POSTS_PER_MINUTE) };
export function portalPostTooMany(token: string, request: Request): boolean {
  const key = tokenHash(token);
  const address = `ip:${caller(request).ip ?? "unknown"}`;
  if (PORTAL_POSTS.link.full(key) || PORTAL_POSTS.address.full(address)) return true;
  PORTAL_POSTS.link.add(key);
  PORTAL_POSTS.address.add(address);
  return false;
}

// The answer to a post past its limit: JSON 429 to a script, the page with the words to a form.
function tooMany(request: Request, token: string): Response {
  const answer = signerAnswer(request, token, { error: "SLOW" }, 429);
  answer.headers.set("Retry-After", "60");
  return answer;
}

// Runs one of the link's routes: the token first (a dead or malformed one is Not found, the same for every case), then, for a post, the
// limits, then (Task ES-2a, item 8) the signer's identity check: until this browser passed it (its cookie), every route answers IDENTITY
// (LOCKED once 5 wrong codes locked the link), a 403 to a script and the page's code step to a form or a plain GET; the code route itself
// passes `identity: false`. Then `run` with the link and the client's scopedDb. A failure `run` does not answer itself gets a retry
// message; the log gets the error's code only.
export async function signingRoute(
  admin: SupabaseClient<Database>,
  token: string,
  what: string,
  run: (link: SigningLink, db: ScopedDb) => Promise<Response>,
  options?: { request: Request; bucket?: keyof typeof LIMITS; identity?: false },
) {
  try {
    const link = await resolveSigningLink(admin, token);
    if (!link) return linkReply({ error: "Not found" }, 404);
    if (options?.request.method === "POST") {
      const limits = LIMITS[options.bucket ?? "post"];
      const address = `ip:${caller(options.request).ip ?? "unknown"}`;
      if (limits.link.full(link.hash) || limits.address.full(address)) return tooMany(options.request, token);
      limits.link.add(link.hash);
      limits.address.add(address);
    }
    const db = scopedDb(admin, link.clientId);
    if (options?.identity !== false && !link.inPerson) {
      const state = await identityState(db, link, sessionFrom(options?.request.headers.get("cookie") ?? null));
      if (!identityOpen(state, link)) {
        const refusal = { error: state.locked ? "LOCKED" : "IDENTITY" };
        return options ? signerAnswer(options.request, token, refusal, 403) : linkReply(refusal, 403);
      }
    }
    return await run(link, db);
  } catch (error) {
    console.error(`signing link: could not ${what}`, { code: (error as { code?: unknown })?.code ?? "UNEXPECTED" });
    return linkReply({ error: "Try again" }, 500);
  }
}

// What the signer page says for a refused step (the codes' words, as CODE_MESSAGES has them for staff, plus the page's own).
export const SIGNER_ERRORS: Record<string, string> = {
  SG003: "Tick the box to agree to sign electronically first.",
  SG004: "This document changed after it was sent. Ask the sender for a new link.",
  SG005: "This document can no longer be signed.",
  SG008: "Fill every required field first.", // Task 85b
  FIELDS: "This document's fields do not fit its pages. Ask the sender for a new link.", // Task 85b fix round 1 (M8)
  SG009: "It is not your turn to sign yet. You will get an email when it is.",
  // Task 87: handing it to someone else
  SG011: "That address belongs to someone on the business's team. Ask the sender to add them instead.",
  SG014: "This is your own partner document, so it cannot be handed to someone else.",
  SG015: "That person is already on this document. Choose someone else.",
  SG016: "This document was handed on too many times. Ask the sender for help.",
  SG020: "This is your own funding application, so you sign it yourself. It cannot be handed to someone else.", // Task F1-2d fix round 1 (I1)
  SG021: "Someone else signed at the same moment. Press Sign and agree again.", // Task ES-2b: the page signs again on its own first
  HAND: "Type their full name, their email address and why you are handing it on (500 characters or fewer).",
  NAME: "Type your full name, 200 characters or fewer.",
  REASON: "Use 500 characters or fewer for the reason, with no special characters.",
  DRAWING: "Draw your signature again, or type your name instead.",
  RETRY: "Something went wrong. Please try again.",
  // Task ES-2a
  SLOW: "Too many tries in a minute. Wait a minute, then try again.",
  FIT: "An entry is too long to print in its box on the document. Shorten it, then sign again.",
  // fix round 2 (N5): a direction mark, a zero-width space or another invisible format character in the typed name
  NAME_HIDDEN: "Your name has a hidden character in it, such as a direction mark or a zero-width space. Type your name again, then sign.",
  // ES-2a fix round 1 (item 11)
  GLYPH: "Your name or an entry has a character the document cannot print, such as an emoji or Hebrew or Arabic letters. Type it without that character, for example in Latin letters, then sign again.",
  DEMO: "This is a typed demo client, so no calls or messages go out.", // SEC-1: DEMO_WORDS.refused, the hand-off of a demo client's signer
  // Task ES-2a (item 10)
  NUMBER: "Type a number in each number field, such as 1250 or 12.5, with no commas or spaces.",
  CHOICE: "Choose one of the options in each list.",
  // Task ES-2a (item 8): the identity check
  IDENTITY: "Confirm it is you first. Type your code, then you can open the document.",
  CODE_WRONG: "That code is not right. Check it and try again.",
  CODE_EXPIRED: "That code has expired or was already used. Ask for a new code.",
  LOCKED: "Too many wrong codes, so this link is locked. Ask the sender for a new link.",
  CODE_SOON: "We just emailed you a code. Wait a minute before you ask for another.",
  CODE_MANY: "We emailed the most codes this link allows. Ask the sender for a new link.",
  CODE_NOT_SENT: "We could not email you a code just now. Try again later, or contact the sender.",
};

/**
 * A step's answer: JSON to a page script (it asks for JSON), else a 303 back to the signer page with `?done=` or `?error=` (a form post
 * without JavaScript, I2). The Location is a path: the browser resolves it on the link's own origin.
 */
export function signerAnswer(request: Request, token: string, outcome: { done: string } | { error: string }, status = 200): Response {
  if (request.headers.get("accept")?.includes("application/json")) return linkReply(outcome, "error" in outcome ? status : 200);
  const query = "done" in outcome ? `done=${outcome.done}` : `error=${outcome.error}`;
  return new Response(null, { status: 303, headers: { Location: `${signingLinkPath(token)}?${query}`, "Cache-Control": "no-store" } });
}

/** The code of a database refusal the page has words for, else null. */
export const signerCode = (error: { code?: string } | null): string | null =>
  error?.code && Object.hasOwn(SIGNER_ERRORS, error.code) ? error.code : null;

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The short page a step answers with when the link no longer opens after it (a paper request, a decline, an in-person signing: Task 84a's
 * paper page, shared by Task 85a). Plain HTML with one h1 and the outcome in a status region.
 */
export function endPage(heading: string, status: string): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${escape(heading)}</title><style>body{font:16px/1.5 system-ui,sans-serif;color:#111;background:#fff;margin:0}main{max-width:72ch;margin:0 auto;padding:64px 16px}h1{font-size:1.5rem}</style></head><body><main><h1>${escape(heading)}</h1><p role="status">${escape(status)}</p></main></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

/** How many times a place may be handed on (Task 87; the database refuses the 4th, SG016). */
export const MAX_HANDOFFS = 3; // [A]

/**
 * Whether the signer may hand their place to someone else (Task 87): never in person (the business's device), never on a partner's own
 * document (Task 94c: the newest agreement or W-9 a partner points at, or one made from the program's partner templates), and at most
 * MAX_HANDOFFS times per place; never on a funding application, whose signer is always the applicant (C429; the database refuses, SG020).
 * The database checks each again (signing_hand_off).
 */
export async function handOffAllowed(db: ScopedDb, link: SigningLink): Promise<"ok" | "partner" | "used" | "in_person" | "application"> {
  if (link.inPerson) return "in_person";
  const [partners, request, program, handed] = await Promise.all([
    db.select("partners", "id").or(`agreement_request_id.eq.${link.requestId},w9_request_id.eq.${link.requestId}`).limit(1),
    db.select("signing_requests", "template_id, purpose").eq("id", link.requestId).maybeSingle(),
    db.select("partner_programs", "agreement_template_id, w9_template_id, unpaid_agreement_template_id").maybeSingle(),
    db.select("signing_events", "id").eq("signer_id", link.signerId).eq("kind", "handed_off"),
  ]);
  const failed = [partners, request, program, handed].find((r) => r.error)?.error;
  if (failed) throw failure("read whether the document can be handed on", failed.code);
  if ((request.data as { purpose: string | null } | null)?.purpose === "funding_application") return "application";
  const template = (request.data as { template_id: number | null } | null)?.template_id ?? null;
  const ids = program.data as { agreement_template_id: number | null; w9_template_id: number | null; unpaid_agreement_template_id: number | null } | null;
  if ((partners.data ?? []).length > 0 || (template !== null && ids && [ids.agreement_template_id, ids.w9_template_id, ids.unpaid_agreement_template_id].includes(template))) return "partner";
  return (handed.data ?? []).length >= MAX_HANDOFFS ? "used" : "ok";
}
