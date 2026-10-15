import { createAdminSupabase } from "@/lib/supabase/admin";
import { DISCLOSURE_VERSION, disclosureSha256, disclosureText } from "@/lib/signing/disclosure";
import { caller, endPage, type SigningLink, signerAnswer, signerCode, signingRoute } from "@/lib/signing/link";
import { businessEmail, sendSigningDone, sendSigningTurn } from "@/lib/signing/mail";
import { dateSignedText, type FieldKind, initialsOf, SIGNED_KINDS } from "@/lib/signing/fields";
import { type CertificateEvent, checkPng, type StampSigner, stampSigned } from "@/lib/signing/pdf";
import { bytea, readSealed, removeSigned, sha256Hex, storeSignature, storeSigned } from "@/lib/signing/store";
import { newLinkToken } from "@/lib/proposals/token";
import { emailsById } from "@/lib/team/users";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { linkNotFound, linkReply, smallBody } from "@/lib/vault/link";

export const maxDuration = 60; // reading, stamping and sealing up to 10 MB (I8)

const MAX_BODY = 300_000; // [A]: a drawn signature as a PNG data URL
const DATA_URL = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/;
const CONTROL = /\p{Cc}/u; // every control character, as the database's [[:cntrl:]] may read them (review M2)
const MAX_EVENTS = 2000; // ponytail: the certificate counts at most this many events of a request; a signer has a few dozen

type EventRow = {
  signer_id: number;
  kind: string;
  at: string;
  ip: string | null;
  user_agent: string | null;
  email: string | null;
  detail: {
    disclosure_version?: number;
    disclosure_sha256?: string;
    dest?: string;
    host?: string;
    // a hand-off (Task 87)
    from_name?: string | null;
    from_email?: string | null;
    to_name?: string;
    to_email?: string;
    by_name?: string;
    reason?: string;
  };
};
type SignerRow = {
  id: number;
  position: number;
  role: string | null;
  name: string | null;
  email: string | null;
  signed_name: string | null;
  method: string | null;
  signed_at: string | null;
  signature_document_id: number | null;
  expires_at: string | null;
};

// Task 85b: the request's fields (numeric columns come back as numbers or strings)
const FIELD_COLUMNS = "id, signer_position, kind, page, x, y, w, h, required, label, prefill, value, filled_at";
type FieldRow = {
  id: number;
  signer_position: number;
  kind: FieldKind;
  page: number;
  x: number | string;
  y: number | string;
  w: number | string;
  h: number | string;
  required: boolean;
  label: string | null;
  prefill: string | null;
  value: string | null;
  filled_at: string | null;
};

// Whether the signer saw the document before signing (I14, review I3): opened it themselves (or fetched it some way not named), else saw it in
// the signing page's frame, else neither.
function seen(rows: EventRow[]): "opened" | "shown" | null {
  const opened = rows.filter((e) => e.kind === "opened");
  if (opened.some((e) => e.detail?.dest !== "iframe")) return "opened";
  return opened.length > 0 ? "shown" : null;
}

const failure = (what: string, code: string | undefined) => Object.assign(new Error(`Could not ${what}`), { code });

// One form post signs (I2): consent=on (unless already given), the typed name, method typed or drawn (with the drawing as a PNG data
// URL). In order: the link (open), the body, the view and the consent if missing (SG003 without consent), the original read again and
// checked against its hash (SG004), the drawing checked and kept (Task 85a, C3), then signing_complete (it locks the signer, so a second
// post gets SG005, M9). A signer who is not last passes the next signer's link (made here, EN148), and the next signer gets their turn
// email; the last stamps the signed copy with every signer, stores it, and everyone gets it by email. A form gets a 303 back to the page
// (an in-person session, whose link is one use, gets its own short page); a script gets JSON.
export async function POST(request: Request, { params }: RouteContext<"/s/[token]/sign">) {
  if (!smallBody(request, MAX_BODY)) return linkNotFound();
  const { token } = await params;
  const admin = createAdminSupabase();
  return signingRoute(admin, token, "sign", async (link, db) => {
    if (link.mode !== "open") return signerAnswer(request, token, { error: "SG005" }, 409);
    const form = await request.formData().catch(() => null);
    if (!form) return signerAnswer(request, token, { error: "RETRY" }, 400);
    const consent = form.get("consent") === "on";
    const name = String(form.get("name") ?? "").trim();
    const method = form.get("method") === "drawn" ? "drawn" : "typed";
    if (!name || name.length > 200 || CONTROL.test(name)) return signerAnswer(request, token, { error: "NAME" }, 400);
    let png: Uint8Array | undefined;
    if (method === "drawn") {
      const match = DATA_URL.exec(String(form.get("signature") ?? ""));
      png = match ? Uint8Array.from(Buffer.from(match[1]!, "base64")) : undefined;
      if (!png || !checkPng(png)) return signerAnswer(request, token, { error: "DRAWING" }, 400);
    }
    if (!consent && link.status !== "consented") return signerAnswer(request, token, { error: "SG003" }, 400);

    const { ip, userAgent } = caller(request);
    const who = { p_ip: ip as string, p_user_agent: userAgent as string };
    if (consent && link.status !== "consented") {
      const { replyTo } = await businessEmail(db);
      const { error } = await db.rpc("signing_consent", {
        p_signer_id: link.signerId,
        p_token_hash: link.hash,
        p_disclosure_version: DISCLOSURE_VERSION,
        p_disclosure_sha256: bytea(disclosureSha256(disclosureText({ name: link.business, replyTo }))),
        ...who,
      });
      if (error) return signerAnswer(request, token, { error: signerCode(error) ?? "RETRY" }, 409);
    }

    // Task 85b: the signer's own text and checkbox fields come with the same post (field-<id>; an unticked box is absent), filled first;
    // a required one left empty refuses the signing (SG008)
    const { data: fieldData, error: fieldsError } = await db.select("signing_fields", FIELD_COLUMNS).eq("request_id", link.requestId).order("id");
    if (fieldsError) throw failure("read the fields", fieldsError.code);
    const fields = (fieldData ?? []) as unknown as FieldRow[];
    const typed = fields.filter((f) => f.signer_position === link.position && (f.kind === "text" || f.kind === "checkbox") && !f.prefill);
    if (typed.length > 0) {
      const values = Object.fromEntries(typed.map((f) => [String(f.id), f.kind === "checkbox" ? form.get(`field-${f.id}`) !== null : String(form.get(`field-${f.id}`) ?? "").slice(0, 500)]));
      const { error } = await db.rpc("signing_field_fill", { p_signer_id: link.signerId, p_token_hash: link.hash, p_values: values });
      if (error) return signerAnswer(request, token, { error: signerCode(error) ?? "RETRY" }, error.code === "SG008" ? 400 : 409);
    }

    const original = await readSealed(db, admin, link.originalDocumentId, null);
    if (sha256Hex(original) !== link.originalSha256) return signerAnswer(request, token, { error: "SG004" }, 409);

    const { data: signerData, error: signersError } = await db
      .select("signing_signers", "id, position, role, name, email, signed_name, method, signed_at, signature_document_id, expires_at")
      .eq("request_id", link.requestId)
      .order("position");
    if (signersError) throw failure("read the signers", signersError.code);
    const signers = (signerData ?? []) as unknown as SignerRow[];
    const next = signers.find((s) => s.position > link.position);
    // one time for the signed copy and the record (review M4)
    const signedAt = new Date();
    // fix round 1 (M1): the initials and the date the signed copy shows, made once here and stored as they are
    const initials = initialsOf(name) || Array.from(name).slice(0, 1).join(""); // by code points (EN155 N2)
    const dateSigned = dateSignedText(signedAt, link.timeZone);
    const drawing = png ? await storeSignature(db, admin, link, png) : undefined;
    const complete = (extra: { p_signed_document_id?: number; p_signed_sha256?: string; p_next_token_hash?: string }) =>
      db.rpc("signing_complete", {
        p_signer_id: link.signerId,
        p_token_hash: link.hash,
        p_method: method,
        p_signed_name: name,
        p_signed_document_id: (extra.p_signed_document_id ?? null) as number,
        p_signed_sha256: (extra.p_signed_sha256 ?? null) as string,
        ...who,
        p_signed_at: signedAt.toISOString(),
        p_initials: initials,
        p_date_signed: dateSigned,
        ...(drawing !== undefined && { p_signature_document_id: drawing }),
        ...(extra.p_next_token_hash && { p_next_token_hash: extra.p_next_token_hash }),
      });

    if (next) {
      // not the last signer: the next one's link, made here and seen only in their email (EN148)
      const { token: nextToken, hash } = newLinkToken();
      const { error } = await complete({ p_next_token_hash: hash });
      if (error) {
        await removeSigned(db, admin, drawing);
        return signerAnswer(request, token, { error: signerCode(error) ?? "RETRY" }, 409);
      }
      try {
        const { data: turn } = await db.select("signing_signers", "expires_at").eq("id", next.id).maybeSingle();
        await sendSigningTurn(db, {
          clientId: link.clientId,
          signerId: next.id,
          token: nextToken,
          title: link.title,
          business: link.business,
          name: next.name,
          expiresAt: (turn as { expires_at: string } | null)?.expires_at ?? new Date().toISOString(),
          timeZone: link.timeZone,
        });
      } catch (caught) {
        console.error("signing link: the next signer's email failed", { code: (caught as { code?: unknown })?.code ?? "UNEXPECTED" });
      }
      return answered(request, token, link);
    }

    // the last signer: the signed copy carries every signer in order, each with their drawing or typed name and their own events. If it
    // cannot be made, this signer's drawing goes again (fix round 1, M6)
    let stored: { id: number; sha256: string };
    try {
      stored = await storeSigned(db, admin, link, await stampLast(db, admin, link, signers, original, { name, method, png, signedAt, ip, userAgent, initials, dateSigned }));
    } catch (caught) {
      await removeSigned(db, admin, drawing);
      // fix round 1 (M8): a field on a page the document does not have is never left out of the copy; the signing waits for a new link
      if (caught instanceof Error && caught.message === "FIELD_PAGE") return signerAnswer(request, token, { error: "FIELDS" }, 409);
      throw caught;
    }
    const { error: completeError } = await complete({ p_signed_document_id: stored.id, p_signed_sha256: bytea(stored.sha256) });
    if (completeError) {
      await removeSigned(db, admin, stored.id, drawing); // the files of a signing that did not happen (review M2)
      return signerAnswer(request, token, { error: signerCode(completeError) ?? "RETRY" }, 409);
    }

    // the signing stands whatever happens to these emails; each outcome is recorded on its signer. This signer's own emailed link is the
    // one in use; anyone else (and a signer in person) gets a fresh link to the copy (EN152), issued only once their email may go.
    for (const s of signers) {
      try {
        const own = s.id === link.signerId && !link.inPerson;
        const fresh = own ? null : newLinkToken();
        await sendSigningDone(db, {
          clientId: link.clientId,
          signerId: s.id,
          token: fresh?.token ?? token,
          title: link.title,
          business: link.business,
          name: s.name,
          signedSha256: stored.sha256,
          ...(fresh && {
            replaces: true,
            issue: async () => {
              const { error } = await db.rpc("signing_issue_copy_token", { p_signer_id: s.id, p_token_hash: fresh.hash });
              if (error) throw failure("issue a link to the signed copy", error.code);
            },
          }),
        });
      } catch (caught) {
        console.error("signing link: a signed-copy email failed", { code: (caught as { code?: unknown })?.code ?? "UNEXPECTED" });
      }
    }
    return answered(request, token, link);
  });
}

type Current = { name: string; method: "typed" | "drawn"; png?: Uint8Array; signedAt: Date; ip: string | null; userAgent: string | null; initials: string; dateSigned: string };

// The signed copy the last signer's route stores: every signer in order, each with their drawing (read again from the vault) or typed name,
// their consent, whether they saw the document, their own events and, when hosted, the host's email; and every field (Task 85b). `current`
// is the signer signing now.
async function stampLast(db: ScopedDb, admin: ReturnType<typeof createAdminSupabase>, link: SigningLink, signers: SignerRow[], original: Uint8Array, current: Current) {
  const { name, method, png, signedAt, ip, userAgent, initials, dateSigned } = current;
  // the fields as they are now: this signer's own typed values were filled a moment ago (Task 85b)
  const { data: fieldData, error: fieldsError } = await db.select("signing_fields", FIELD_COLUMNS).eq("request_id", link.requestId).order("id");
  if (fieldsError) throw failure("read the fields", fieldsError.code);
  const fields = (fieldData ?? []) as unknown as FieldRow[];
  const { data: eventData, error: eventsError } = await db
    .select("signing_events", "signer_id, kind, at, ip, user_agent, email, detail")
    .in("signer_id", signers.map((s) => s.id))
    .order("id")
    .limit(MAX_EVENTS);
  if (eventsError) throw failure("read the events", eventsError.code);
  const rows = (eventData ?? []) as unknown as EventRow[];
  const hosts = [...new Set([...rows.filter((e) => e.kind === "signed" && e.detail?.host).map((e) => e.detail.host!), ...(link.inPerson ? [link.inPerson.host] : [])])];
  const hostEmails = hosts.length > 0 ? await emailsById(admin, hosts) : new Map<string, string>();
  const host = (id: string | undefined) => (id ? (hostEmails.get(id) ?? "a team member") : undefined);
  const stampSigners: StampSigner[] = [];
  for (const s of signers) {
    const own = rows.filter((e) => e.signer_id === s.id);
    // Task 87: after a hand-off the place is another person's: only what they did counts for their consent and for having seen the document
    const current = own.slice(own.findLastIndex((e) => e.kind === "handed_off") + 1);
    const mine = s.id === link.signerId;
    const events: CertificateEvent[] = own.map((e) => ({ kind: e.kind, at: e.at, ip: e.ip, userAgent: e.user_agent, email: e.email }));
    // the signing act itself is the last event the certificate lists
    if (mine) events.push({ kind: "signed", at: signedAt.toISOString(), ip, userAgent, email: link.email });
    const consented = current.findLast((e) => e.kind === "consented")?.detail ?? {};
    stampSigners.push({
      position: s.position,
      role: s.role ?? "Signer",
      name: mine ? name : (s.signed_name ?? s.name ?? ""),
      email: s.email ?? "",
      method: mine ? method : s.method === "drawn" ? "drawn" : "typed",
      png: mine ? png : s.method === "drawn" && s.signature_document_id ? await readSealed(db, admin, s.signature_document_id, null) : undefined,
      signedAt: mine ? signedAt : new Date(s.signed_at!),
      opened: seen(current),
      consent: { version: consented.disclosure_version ?? DISCLOSURE_VERSION, sha256: consented.disclosure_sha256 ?? "" },
      events,
      inPersonHost: mine ? host(link.inPerson?.host) : host(own.findLast((e) => e.kind === "signed")?.detail?.host),
      handoffs: own
        .filter((e) => e.kind === "handed_off")
        .map((e) => ({
          at: new Date(e.at),
          fromName: e.detail.from_name ?? e.detail.from_email ?? "",
          fromEmail: e.detail.from_email ?? e.email ?? "",
          toName: e.detail.to_name ?? "",
          toEmail: e.detail.to_email ?? "",
          byName: e.detail.by_name ?? "",
          reason: e.detail.reason ?? "",
        })),
    });
  }
  return stampSigned({
    original,
    title: link.title,
    business: link.business,
    timeZone: link.timeZone,
    originalSha256: link.originalSha256,
    requestRef: String(link.requestId),
    signers: stampSigners,
    // Task 85b: every field in its box; this signer's own signing fields take what signing_complete stores for them in a moment
    fields: fields.map((f) => {
      const own = f.signer_position === link.position && (SIGNED_KINDS as readonly string[]).includes(f.kind);
      const value = !own ? f.value : f.kind === "initials" ? initials : f.kind === "date_signed" ? dateSigned : name;
      return {
        page: f.page,
        x: Number(f.x),
        y: Number(f.y),
        w: Number(f.w),
        h: Number(f.h),
        kind: f.kind,
        value,
        signerPosition: f.signer_position,
        filledAt: own ? signedAt : f.filled_at ? new Date(f.filled_at) : null,
        label: f.label,
        prefill: f.prefill, // fix round 1 (I3)
      };
    }),
  });
}

// Signed: back to the page (it now shows how far the document got), or, in person, a page asking for the device back (the link was one use).
function answered(request: Request, token: string, link: SigningLink): Response {
  if (!link.inPerson) return signerAnswer(request, token, { done: "signed" });
  if (request.headers.get("accept")?.includes("application/json")) return linkReply({ done: "signed" });
  return endPage("Thank you for signing", `You signed "${link.title}". Please hand the device back.`);
}
