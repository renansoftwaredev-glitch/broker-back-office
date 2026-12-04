import { z } from "zod";
import { appUrl } from "@/lib/app-url";
import { composeApplication, shownHash } from "@/lib/funding/application-server";
import { type FeeAgreement, initialsProblem, isAgreementScope, stillApplying } from "@/lib/funding/fee-agreement";
import { getFeeAgreement } from "@/lib/funding/fee-agreement-server";
import { feeAgreementPdf } from "@/lib/funding/fee-agreement-pdf";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { LINK_MAX_ITEMS } from "@/lib/funding/thresholds";
import { newLinkToken, tokenHash } from "@/lib/proposals/token";
import { sessionFrom } from "@/lib/signing/identity";
import { caller, issueSigningHash, portalPostTooMany, resolveSigningLink, SIGNER_ERRORS } from "@/lib/signing/link";
import { dateSignedText } from "@/lib/signing/fields";
import { unprintable } from "@/lib/signing/fonts";
import { bytea, putSealed, removeSigned, sha256Hex } from "@/lib/signing/store";
import { type Caller, consentStep, portalDisclosure, signStep } from "@/lib/signing/steps";
import { createAdminSupabase } from "@/lib/supabase/admin";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { seal } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { describeScope, linkNotFound, linkReply, linkRoute, signedApplicationText, smallBody } from "@/lib/vault/link";
import { newWrappedKey } from "@/lib/vault/server";

export const maxDuration = 60; // composing, sealing, stamping and storing two PDFs, four with the fee agreement (F2-B: measured, under 30 s)

const DAY = 86_400_000;
const CONTROL = /\p{Cc}/u; // every control character, as the database's [[:cntrl:]] may read them
const HIDDEN = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/u; // fix round 2 (N5): an invisible format character, as /s/ refuses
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
  initials: z.array(z.string().max(100)).max(20).optional(), // F2-B: the fee agreement's, one per point, checked below (INITIALS)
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
  INITIALS: "Type your initials next to each of the 7 points.", // F2-B
  // ES-2a fix round 1 (item 1): the emailed code comes first (the code step above the Sign button)
  IDENTITY: "Confirm it is you first: ask for a code by email and type it above the Sign button.",
};
const refuse = (error: string, status: number) => linkReply({ error, message: WORDS[error] ?? WORDS.RETRY }, status);

type Box = { id: number; kind: string; status: string; authorization_kind: string | null; scope: unknown; authorization_texts: { title: string; body: string } | null };
// `signed` (EN901, M1): the agreement was signed and only its grant is still to write
type Signed = { request_id: number | null; signer_id?: number; email?: string; reused?: boolean; signed?: boolean };
// F2-B: the link's fee agreement request: the published agreement's text and its exact terms (the database holds the two together);
// before the broker publishes one (broker P0 Task 13) no box is the agreement
const isAgreement = (b: Box, published: FeeAgreement | null) =>
  published !== null && b.authorization_kind === "fee_terms" && isAgreementScope(b.scope, published.terms) && b.authorization_texts?.body === published.body;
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
// (the database's trigger). Answers { done: "signed" } or { error, message }. Task F2-B (funding F-2 spec §5.2 (c)): a link's fee agreement
// takes `initials` (one for each of its 7 points, INITIALS before any write) and is signed in the same press, as its own written document
// (purpose fee_agreement) before the application's signature; on a link that asks no application to sign, the press is the agreement's
// alone, its `shown` the hash of its points and the disclosure. Task F2-C2 (§6.3, §6.6): on an owner's own link the owner signs their own
// copy as its one signer, with their two permissions (the database never asks a fee there); C575: each new request keeps the answers' digest.
// ES-2a fix round 1 (item 1): both definers take this browser's pass of the emailed code (/d/<token>/code, its cookie) and refuse without it
// (IDENTITY) before anything is written; they record on the signer which check passed and when, and that it was signed in the portal.
export async function POST(request: Request, { params }: RouteContext<"/d/[token]/sign">) {
  if (!smallBody(request)) return linkNotFound(); // before anything is read or looked up
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== "null" && origin !== new URL(appUrl("/")).origin) return linkNotFound();
  const { token } = await params;
  const admin = createAdminSupabase();
  // ES-2a fix round 1 (item 1): this browser's pass of the emailed code (its cookie on the link's path), checked by the database
  const cookie = sessionFrom(request.headers.get("cookie"));
  const session = cookie ? tokenHash(cookie) : null;
  return linkRoute(admin, token, "sign an application", async (link, db) => {
    // fix round 3 (P1): the signer link's post limits [A], per token and per address, shared with the portal's code step
    if (portalPostTooMany(token, request)) {
      const slow = refuse("SLOW", 429);
      slow.headers.set("Retry-After", "60");
      return slow;
    }
    const parsed = input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return refuse("invalid", 400);
    if (parsed.data.eRecords !== true) return refuse("E_RECORDS", 400);
    const name = parsed.data.name.trim();
    if (!name || name.length > 200 || CONTROL.test(name)) return refuse("NAME", 400);
    if (HIDDEN.test(name)) return refuse("NAME_HIDDEN", 400);
    // ES-2a fix round 1 (item 11, review m5): a name the signed copy cannot print is refused here, before any write (signStep checks again)
    if ((await unprintable(name)).length > 0) return refuse("GLYPH", 400);
    if (link.opportunityId === null) return refuse("CLOSED", 409); // EN674 M7: a link with no deal has no application to sign

    const { data, error } = await db
      .select("document_requests", "id, kind, status, authorization_kind, scope, authorization_texts(title, body)")
      .eq("link_id", link.linkId)
      .in("kind", ["authorization", "application"])
      .order("position"); // step 5's order
    if (error) throw failure("read the link's boxes", error.code);
    const rows = (data ?? []) as Box[];
    const boxes = rows.filter((b) => b.kind === "authorization" && BOXES.includes(b.authorization_kind ?? ""));
    const ticked = new Set(parsed.data.requestIds);
    const needed = boxes.filter((b) => b.status === "needed");
    // F2-B (§5.2 (c)): the fee agreement is initialled point by point, then signed with the same name; on a link that asks no application
    // to sign (Ask Dana's, or after the application), the press is the agreement's alone
    const published = await getFeeAgreement();
    const agreement = needed.find((b) => isAgreement(b, published)) ?? null;
    const initials = parsed.data.initials ?? [];
    const initialled = published !== null && initials.length === published.clauses.length && !initials.some(initialsProblem);
    const who = caller(request);
    const app = rows.find((r) => r.kind === "application");
    const applying = stillApplying({ asked: app !== undefined, signed: app?.status === "done" }); // EN901 (M5): the page's own rule
    if (!applying && !agreement && boxes.some((b) => isAgreement(b, published))) return refuse("SIGNED", 409); // the agreement signed, and no application left
    if (agreement && !applying) {
      if (ticked.size !== 1 || !ticked.has(agreement.id)) return refuse("BOXES", 400);
      if (!initialled) return refuse("INITIALS", 400);
      const disclosure = await portalDisclosure(db, link.business);
      if (parsed.data.shown !== shownHash([...published!.clauses], disclosure.lines)) return refuse("CHANGED", 409);
      const refusal = await signAgreement(db, admin, token, link, agreement.id, { clauses: published!.clauses, name, initials, disclosure, who, alone: true, session });
      return refusal ?? linkReply({ done: "signed" });
    }
    // a box the page cannot say in full, or shows no words for (C441: its words are kept with the signature), is never signed with
    if (needed.some((b) => !ticked.has(b.id) || !describeScope(b.scope, b.authorization_kind) || !b.authorization_texts) || [...ticked].some((id) => !boxes.some((b) => b.id === id))) {
      return refuse("BOXES", 400);
    }
    if (agreement && !initialled) return refuse("INITIALS", 400);

    // EN674 M7: a deal or applicant no longer there is the same plain answer as the definer's own refusals, not a retry message
    // F2-C2: the link's own contact signs: the applicant's copy, or an owner's own on their link (link_application_check takes either)
    const doc = await composeApplication(db, link.opportunityId, link.business, link.contactId).catch((caught: unknown) => {
      if ((caught as { code?: unknown })?.code === "NOT_FOUND") return null;
      throw caught;
    });
    if (!doc) return refuse("CLOSED", 409);
    // C472: what the page showed is what is signed: the application's lines and the disclosure, built again here, before anything is written
    const disclosure = await portalDisclosure(db, link.business);
    if (parsed.data.shown !== shownHash(doc.text, disclosure.lines)) return refuse("CHANGED", 409);
    const sign = (documentId: number | null) =>
      db.rpc("link_application_sign", {
        p_token_hash: tokenHash(token),
        p_session_hash: session as string, // ES-2a fix round 1 (item 1): the browser that passed the emailed code
        p_document_id: documentId as number,
        p_sha256: bytea(doc.sha256),
        p_page_count: doc.pages,
        p_answers_sha256: bytea(doc.answersSha256), // C575: "changed since signed" reads the answers, not the words
      });
    let answer = await sign(null);
    if (answer.error) return refused(answer.error);
    let made = answer.data as Signed;
    if (made.request_id === null) {
      const documentId = await storeOriginal(db, admin, token, doc.bytes, "link_application_document_begin");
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
      // F2-B: the fee agreement under the title the page shows it by (its text's own, "Fee agreement", is staff's)
      boxes.flatMap((b) => (b.authorization_texts ? [{ ...b.authorization_texts, ...(isAgreement(b, published) && { title: LINK_COPY.agreementTitle }), scope: describeScope(b.scope, b.authorization_kind) }] : [])),
      disclosure.lines,
    );
    // fix round 2: another press on the link at the same moment got there first (it granted a box, signed or ended the request): this one
    // stops and is answered as the link stands now (SIGNED, CLOSED, else Try again), never with a server error
    const lost = async () => {
      const now = await sign(null);
      return now.error ? refused(now.error) : refuse("RETRY", 409);
    };
    // fix round 3 (P1): with this browser's pass, which the definer reads before any lock
    const { error: keptError } = await db.rpc("link_application_text", { p_token_hash: tokenHash(token), p_request_id: made.request_id!, p_lines: lines, p_session_hash: session as string });
    if (keptError?.code === "22023") return lost();
    if (keptError) throw failure("keep the text signed", keptError.code);

    for (const box of needed.filter((b) => b !== agreement)) {
      try {
        await authorize(db, token, box.id, who);
      } catch (caught) {
        if ((caught as { code?: unknown }).code === "22023") return lost(); // granted by the other press meanwhile
        throw caught;
      }
    }
    // F2-B: the fee agreement before the application's own signature, so a retry finds it done and signs the application alone
    if (agreement) {
      const refusal = await signAgreement(db, admin, token, link, agreement.id, { clauses: published!.clauses, name, initials, disclosure, who, alone: false, session });
      if (refusal) return refusal;
    }
    // the signer's token: made here, its hash the signer's one working link for a day, the token itself never leaving this request
    const signer = newLinkToken();
    try {
      await issueSigningHash(db, made.signer_id!, signer.hash, new Date(Date.now() + DAY + 60_000).toISOString(), made.email!);
    } catch (caught) {
      if ((caught as { code?: unknown }).code === "SG005") return lost();
      throw caught;
    }
    const signing = await resolveSigningLink(admin, signer.token);
    if (!signing || signing.mode !== "open") return lost();
    // C448: the portal's own disclosure, as step 5 shows it; recorded only once the name is accepted (ES-2a fix round 1, as /s/ since item 14)
    const before = () => consentStep(db, signing, who, disclosure);
    const signed = await signStep(db, admin, signing, signer.token, { name, method: "typed", field: () => null }, who, { portal: true, before });
    if ("error" in signed) return refuse(signed.error, signed.status);
    return linkReply({ done: "signed" });
  });
}

// The definer's refusal in words: a link that no longer opens is Not found, as on every /d/ route.
function refused(error: { code?: string; message?: string }): Response {
  if (error.code !== "22023" && error.code !== "SG001") throw failure("sign an application", error.code);
  if (error.message === "link not found") return linkNotFound();
  if (error.message === "identity not checked") return refuse("IDENTITY", 403); // ES-2a fix round 1 (item 1)
  return refuse(error.message === "already signed" ? "SIGNED" : "CLOSED", 409);
}

// The composed PDF into the vault: begun as a pending contract on the deal (its own data key, wrapped), sealed under its row's context, put.
async function storeOriginal(
  db: ScopedDb,
  admin: ReturnType<typeof createAdminSupabase>,
  token: string,
  bytes: Uint8Array,
  begin: "link_application_document_begin" | "link_fee_agreement_begin",
): Promise<number> {
  const { dataKey, wrapped, version } = await newWrappedKey();
  const { data, error } = await db.rpc(begin, { p_token_hash: tokenHash(token), p_size: bytes.length, p_wrapped_key: bytea(wrapped), p_kek_version: version });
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

// A permission the client gave with the signature, through link_authorize (bound to the token's hash), with the request's IP and user agent.
async function authorize(db: ScopedDb, token: string, requestId: number, who: Caller) {
  const { error } = await db.rpc("link_authorize", { p_token_hash: tokenHash(token), p_request_id: requestId, p_ip: who.ip as string, p_user_agent: who.userAgent as string });
  if (error) throw failure("record a permission", error.code);
}

/**
 * F2-B (funding F-2 spec §5.2 (c)): the fee agreement signed in the portal, as the application is: composed with the client's initials,
 * their name and the day, hash first (link_fee_agreement_sign reuses an unsigned request of the same bytes, else the document is begun,
 * sealed and stored as a contract on the deal, purpose fee_agreement), a signer token the server mints and never sends, signing's own
 * consent (the portal's disclosure) and sign steps; then the fee_terms grant through link_authorize, unchanged. A refusal, else null.
 * EN901: signed before but its grant never written (M1), only the grant is written now; with the client's agreement already in force (M2),
 * the press with the application goes on without it (`alone` false), and the agreement's own press is answered as already signed.
 */
async function signAgreement(
  db: ScopedDb,
  admin: ReturnType<typeof createAdminSupabase>,
  token: string,
  link: { business: string; timeZone: string },
  requestId: number,
  { clauses, name, initials, disclosure, who, alone, session }: { clauses: readonly string[]; name: string; initials: string[]; disclosure: { version: number; lines: string[] }; who: Caller; alone: boolean; session: string | null },
): Promise<Response | null> {
  const doc = await feeAgreementPdf({ clauses, business: link.business, name, initials, date: dateSignedText(new Date(), link.timeZone) });
  const sha256 = sha256Hex(doc.bytes);
  const sign = (documentId: number | null) =>
    db.rpc("link_fee_agreement_sign", { p_token_hash: tokenHash(token), p_document_id: documentId as number, p_sha256: bytea(sha256), p_page_count: doc.pages, p_session_hash: session as string });
  let answer = await sign(null);
  if (answer.error?.message === "already signed" && !alone) return null;
  if (answer.error) return refused(answer.error);
  let made = answer.data as Signed;
  if (made.signed) {
    await authorize(db, token, requestId, who);
    return null;
  }
  if (made.request_id === null) {
    const documentId = await storeOriginal(db, admin, token, doc.bytes, "link_fee_agreement_begin");
    answer = await sign(documentId);
    made = (answer.data ?? { request_id: null }) as Signed;
    if (answer.error || made.reused) await removeSigned(db, admin, documentId);
    if (answer.error) return refused(answer.error);
  }
  const signer = newLinkToken();
  await issueSigningHash(db, made.signer_id!, signer.hash, new Date(Date.now() + DAY + 60_000).toISOString(), made.email!);
  const signing = await resolveSigningLink(admin, signer.token);
  if (!signing || signing.mode !== "open") return refuse("RETRY", 409);
  const before = () => consentStep(db, signing, who, disclosure); // recorded only once the name is accepted (ES-2a fix round 1)
  const signed = await signStep(db, admin, signing, signer.token, { name, method: "typed", field: () => null }, who, { portal: true, before });
  if ("error" in signed) return refuse(signed.error, signed.status);
  await authorize(db, token, requestId, who);
  return null;
}
