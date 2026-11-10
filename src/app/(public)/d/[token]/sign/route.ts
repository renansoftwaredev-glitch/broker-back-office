import { z } from "zod";
import { appUrl } from "@/lib/app-url";
import { composeApplication, shownHash } from "@/lib/funding/application-server";
import { LINK_MAX_ITEMS } from "@/lib/funding/thresholds";
import { newLinkToken, tokenHash } from "@/lib/proposals/token";
import { caller, issueSigningHash, resolveSigningLink, SIGNER_ERRORS } from "@/lib/signing/link";
import { bytea, putSealed, removeSigned } from "@/lib/signing/store";
import { consentStep, portalDisclosure, signStep } from "@/lib/signing/steps";
import { createAdminSupabase } from "@/lib/supabase/admin";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { seal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { describeScope, linkNotFound, linkReply, linkRoute, signedApplicationText, smallBody } from "@/lib/vault/link";
import { newWrappedKey } from "@/lib/vault/server";

export const maxDuration = 60; // composing, sealing, stamping and storing two PDFs

const DAY = 86_400_000;
const CONTROL = /\p{Cc}/u; // every control character, as the database's [[:cntrl:]] may read them
// the boxes the applicant ticks with the signature (§12): data sharing (the class grant), the soft credit check, and Trifecta's fee once
// staff set it (FX-0's text); each is the link's own authorization request, recorded through link_authorize as the authorizations route does
const BOXES = ["data_sharing", "credit_pull", "fee_terms"];
// `shown` (C472): the hash of the lines the page showed (shownHash). Required (Task F1-2j, C478), but left optional here so that a post
// without it (a page loaded before the check) is told "This page changed" (CHANGED, below), never that its input was refused
const input = z.object({
  requestIds: z.array(z.int().positive()).max(LINK_MAX_ITEMS),
  eRecords: z.unknown().optional(),
  name: z.string().max(1000),
  shown: z.string().regex(/^[0-9a-f]{64}$/).optional(),
});

// What the page is told for each refusal, in plain words (§20); the codes are the page's to word again if it likes.
const WORDS: Record<string, string> = {
  ...SIGNER_ERRORS,
  invalid: "Tick each box and type your full name, then choose Sign and send.",
  E_RECORDS: "Tick the box to agree to use electronic records and signatures for this application.",
  NAME: "Type your full name, 200 characters or fewer.",
  BOXES: "Tick each box to sign and send. If a box is missing, open the page again.",
  CLOSED: "This application can no longer be signed here. Your funding specialist can help.",
  SIGNED: "You already signed this application.",
  CHANGED: "This page changed. Reload it and check the application again.", // C472
};
const refuse = (error: string, status: number) => linkReply({ error, message: WORDS[error] ?? WORDS.RETRY }, status);

type Box = { id: number; kind: string; status: string; authorization_kind: string | null; scope: unknown; authorization_texts: { title: string; body: string } | null };
type Signed = { request_id: number | null; signer_id?: number; email?: string; reused?: boolean };
const failure = (what: string, code: string | undefined) => Object.assign(new Error(`Could not ${what}`), { code });

// Sign and send (Task F1-2d, funding spec §12, §14.4, §19; I12, R2), from the portal's step 5: { requestIds (the ticked boxes), eRecords:
// true, name }. The body cap and the link as the other /d/ routes; an Origin of another site is refused (the page's own posts send
// "Origin: null" under its no-referrer policy, or none). Every check comes before any write, so a refusal changes nothing (no request, no
// document, no token): the boxes, the e-records box (signing's own consent to the portal's own disclosure, PORTAL_DISCLOSURE_VERSION since
// Task F1-2f's C448, the one e-records record), the name; then (C472) the hash of the lines the page showed: the
// application's and the disclosure's, built again here, or "This page changed" (also when the page posted none, C478); then
// link_application_sign without a document (hash first: an unsigned request of the same answers is reused, else the document is begun,
// sealed and stored, then the request made, with no invite email). Then the exact text step 5 showed, kept with the request (Task F1-2f,
// C441: link_application_text), then the permissions through link_authorize, a signer token the server
// mints and never sends, logs or stores in the clear (its hash, 1 day: signing_issue_token's shortest, R2), and signing's own consent and
// sign steps with it: the applicant never leaves the page, signing's done email sends the signed copy, and the link's application ends done
// (the database's trigger). Answers { done: "signed" } or { error, message }.
export async function POST(request: Request, { params }: RouteContext<"/d/[token]/sign">) {
  if (!smallBody(request)) return linkNotFound(); // before anything is read or looked up
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== "null" && origin !== new URL(appUrl("/")).origin) return linkNotFound();
  const { token } = await params;
  const admin = createAdminSupabase();
  return linkRoute(admin, token, "sign an application", async (link, db) => {
    const parsed = input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return refuse("invalid", 400);
    if (parsed.data.eRecords !== true) return refuse("E_RECORDS", 400);
    const name = parsed.data.name.trim();
    if (!name || name.length > 200 || CONTROL.test(name)) return refuse("NAME", 400);
    if (link.opportunityId === null) return refuse("CLOSED", 409); // EN674 M7: a link with no deal has no application to sign

    const { data, error } = await db
      .select("document_requests", "id, kind, status, authorization_kind, scope, authorization_texts(title, body)")
      .eq("link_id", link.linkId)
      .in("kind", ["authorization", "application"])
      .order("position"); // step 5's order
    if (error) throw failure("read the link's boxes", error.code);
    const boxes = ((data ?? []) as Box[]).filter((b) => b.kind === "authorization" && BOXES.includes(b.authorization_kind ?? ""));
    const ticked = new Set(parsed.data.requestIds);
    const needed = boxes.filter((b) => b.status === "needed");
    // a box the page cannot say in full, or shows no words for (C441: its words are kept with the signature), is never signed with
    if (needed.some((b) => !ticked.has(b.id) || !describeScope(b.scope, b.authorization_kind) || !b.authorization_texts) || [...ticked].some((id) => !boxes.some((b) => b.id === id))) {
      return refuse("BOXES", 400);
    }

    // EN674 M7: a deal or applicant no longer there is the same plain answer as the definer's own refusals, not a retry message
    const doc = await composeApplication(db, link.opportunityId, link.business).catch((caught: unknown) => {
      if ((caught as { code?: unknown })?.code === "NOT_FOUND") return null;
      throw caught;
    });
    if (!doc) return refuse("CLOSED", 409);
    // C472: what the page showed is what is signed: the application's lines and the disclosure, built again here, before anything is written
    const disclosure = await portalDisclosure(db, link.business);
    if (parsed.data.shown !== shownHash(doc.text, disclosure.lines)) return refuse("CHANGED", 409);
    const sign = (documentId: number | null) =>
      db.rpc("link_application_sign", { p_token_hash: tokenHash(token), p_document_id: documentId as number, p_sha256: bytea(doc.sha256), p_page_count: doc.pages });
    let answer = await sign(null);
    if (answer.error) return refused(answer.error);
    let made = answer.data as Signed;
    if (made.request_id === null) {
      const documentId = await storeOriginal(db, admin, token, doc.bytes);
      answer = await sign(documentId);
      made = (answer.data ?? { request_id: null }) as Signed;
      // a refusal, or a reuse found after the document was begun (two signs at once): the document is on no request, so it goes (bar a)
      if (answer.error || made.reused) await removeSigned(db, admin, documentId);
      if (answer.error) return refused(answer.error);
    }

    // C441: the exact text step 5 showed, kept for this request before any permission, consent or signature, so none stands without it;
    // fix round 1 (M1): every sign box the page shows, a box agreed on an earlier try (its permission recorded before a later step failed) too
    const lines = signedApplicationText(
      doc.text,
      boxes.flatMap((b) => (b.authorization_texts ? [{ ...b.authorization_texts, scope: describeScope(b.scope, b.authorization_kind) }] : [])),
      disclosure.lines,
    );
    const { error: keptError } = await db.rpc("link_application_text", { p_token_hash: tokenHash(token), p_request_id: made.request_id!, p_lines: lines });
    if (keptError) throw failure("keep the text signed", keptError.code);

    const who = caller(request);
    for (const box of needed) {
      const { error: grantError } = await db.rpc("link_authorize", { p_token_hash: tokenHash(token), p_request_id: box.id, p_ip: who.ip as string, p_user_agent: who.userAgent as string });
      if (grantError) throw failure("record a permission", grantError.code);
    }
    // the signer's token: made here, its hash the signer's one working link for a day, the token itself never leaving this request
    const signer = newLinkToken();
    await issueSigningHash(db, made.signer_id!, signer.hash, new Date(Date.now() + DAY + 60_000).toISOString(), made.email!);
    const signing = await resolveSigningLink(admin, signer.token);
    if (!signing || signing.mode !== "open") return refuse("RETRY", 409);
    const consentRefused = await consentStep(db, signing, who, disclosure); // C448: the portal's own disclosure, as step 5 shows it
    if (consentRefused) return refuse(consentRefused, 409);
    const signed = await signStep(db, admin, signing, signer.token, { name, method: "typed", field: () => null }, who, { portal: true });
    if ("error" in signed) return refuse(signed.error, signed.status);
    return linkReply({ done: "signed" });
  });
}

// The definer's refusal in words: a link that no longer opens is Not found, as on every /d/ route.
function refused(error: { code?: string; message?: string }): Response {
  if (error.code !== "22023" && error.code !== "SG001") throw failure("sign an application", error.code);
  if (error.message === "link not found") return linkNotFound();
  return refuse(error.message === "already signed" ? "SIGNED" : "CLOSED", 409);
}

// The composed PDF into the vault: begun as a pending contract on the deal (its own data key, wrapped), sealed under its row's context, put.
async function storeOriginal(db: ScopedDb, admin: ReturnType<typeof createAdminSupabase>, token: string, bytes: Uint8Array): Promise<number> {
  const { dataKey, wrapped, version } = await newWrappedKey();
  const { data, error } = await db.rpc("link_application_document_begin", { p_token_hash: tokenHash(token), p_size: bytes.length, p_wrapped_key: bytea(wrapped), p_kek_version: version });
  const row = data?.[0];
  if (error || !row) throw failure("start the application's file", error?.code);
  try {
    await putSealed(admin, row.storage_path, await seal(dataKey, bytes, documentContext(row.id, "contract")));
  } catch (caught) {
    await removeSigned(db, admin, row.id);
    throw caught;
  }
  return row.id;
}

