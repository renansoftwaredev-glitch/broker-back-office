import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { isLinkToken, newLinkToken, tokenHash } from "@/lib/proposals/token";
import { scopedDb, type ScopedDb } from "@/lib/sync/scoped-db";
import { linkReply } from "@/lib/vault/link";

// The signer link, /s/<token> (Task 84a), copied from the document link (src/lib/vault/link.ts): a random 256-bit token of which only the
// SHA-256 is stored (Ruling EN148, an exception to Global Constraint §11, as /d/ and /p/), so expiry, a paper request, Send again and
// Task 85a's void can kill it. The page and its routes check the token, then reach the database with the service role through scopedDb
// (ruling 53); nothing here logs the token, the signer's email or name.

export const signingLinkPath = (token: string): string => `/s/${token}`;

/**
 * A fresh link for the signer, made and seen only here (review C1): its SHA-256 replaces the signer's (signing_issue_token, the service role),
 * so any earlier link stops working (EN152: every send, re-send and reminder gets its own). Returns the token for the email; never logged.
 */
export async function issueSigningLink(db: ScopedDb, signerId: number, expiresAt: string): Promise<string> {
  const { token, hash } = newLinkToken();
  await issueSigningHash(db, signerId, hash, expiresAt);
  return token;
}

/** Makes `hash` the signer's one working link (the earlier one stops working). The tick calls it only once the email may go (Task 84b). */
export async function issueSigningHash(db: ScopedDb, signerId: number, hash: string, expiresAt: string): Promise<void> {
  const { error } = await db.rpc("signing_issue_token", { p_signer_id: signerId, p_token_hash: hash, p_expires_at: expiresAt });
  if (error) throw failure("issue a signing link", error.code);
}

const OPEN = ["sent", "viewed", "consented"];

export type SigningLink = {
  signerId: number;
  requestId: number;
  clientId: number;
  contactId: number | null;
  business: string;
  timeZone: string;
  title: string;
  name: string | null;
  email: string | null;
  status: string;
  // open: the document can be signed; copy: it was signed, and the link serves the signed copy for 90 days [A] (I4)
  mode: "open" | "copy";
  originalDocumentId: number;
  originalSha256: string; // hex
  signedDocumentId: number | null;
  signedSha256: string | null; // hex
  signedAt: string | null;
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
  status: string;
  method: string | null;
  signed_name: string | null;
  signing_requests: {
    id: number;
    client_id: number;
    contact_id: number | null;
    title: string;
    original_document_id: number;
    original_sha256: string;
    signed_document_id: number | null;
    signed_sha256: string | null;
    signed_at: string | null;
    page_count: number;
    clients: { name: string; timezone: string };
  };
};

// The live signer with this token: unknown, expired, turned to paper and a Deleted client's all read the same (null). One query by the
// token's unique hash; a malformed token is never hashed or looked up. A database failure throws.
export async function resolveSigningLink(admin: SupabaseClient<Database>, token: string): Promise<SigningLink | null> {
  if (!isLinkToken(token)) return null;
  const { data, error } = await admin
    .from("signing_signers")
    .select(
      "id, name, email, status, method, signed_name, signing_requests!inner(id, client_id, contact_id, title, original_document_id, original_sha256, signed_document_id, signed_sha256, signed_at, page_count, clients!inner(name, timezone))",
    )
    .eq("token_hash", tokenHash(token))
    .in("status", [...OPEN, "signed"])
    .is("signing_requests.clients.deleted_at", null) // EN100: a link of a client in Deleted is as dead as an unknown one
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error) throw failure("read a signing link", error.code);
  if (!data) return null;
  const row = data as unknown as Row;
  const r = row.signing_requests;
  return {
    signerId: row.id,
    requestId: r.id,
    clientId: r.client_id,
    contactId: r.contact_id,
    business: r.clients.name,
    timeZone: r.clients.timezone,
    title: r.title,
    name: row.name,
    email: row.email,
    status: row.status,
    mode: row.status === "signed" ? "copy" : "open",
    originalDocumentId: r.original_document_id,
    originalSha256: hex(r.original_sha256)!,
    signedDocumentId: r.signed_document_id,
    signedSha256: hex(r.signed_sha256),
    signedAt: r.signed_at,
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

// Runs one of the link's routes: the token first (a dead or malformed one is Not found, the same for every case), then `run` with the
// link and the client's scopedDb. A failure `run` does not answer itself gets a retry message; the log gets the error's code only.
export async function signingRoute(admin: SupabaseClient<Database>, token: string, what: string, run: (link: SigningLink, db: ScopedDb) => Promise<Response>) {
  try {
    const link = await resolveSigningLink(admin, token);
    return link ? await run(link, scopedDb(admin, link.clientId)) : linkReply({ error: "Not found" }, 404);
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
  NAME: "Type your full name, 200 characters or fewer.",
  DRAWING: "Draw your signature again, or type your name instead.",
  RETRY: "Something went wrong. Please try again.",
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
