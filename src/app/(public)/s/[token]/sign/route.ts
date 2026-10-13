import { createAdminSupabase } from "@/lib/supabase/admin";
import { DISCLOSURE_VERSION, disclosureSha256, disclosureText } from "@/lib/signing/disclosure";
import { caller, signerAnswer, signerCode, signingRoute } from "@/lib/signing/link";
import { businessEmail, sendSigningDone } from "@/lib/signing/mail";
import { type CertificateEvent, checkPng, stampSigned } from "@/lib/signing/pdf";
import { bytea, readSealed, removeSigned, sha256Hex, storeSigned } from "@/lib/signing/store";
import { linkNotFound, smallBody } from "@/lib/vault/link";

export const maxDuration = 60; // reading, stamping and sealing up to 10 MB (I8)

const MAX_BODY = 300_000; // [A]: a drawn signature as a PNG data URL
const DATA_URL = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/;
const CONTROL = /\p{Cc}/u; // every control character, as the database's [[:cntrl:]] may read them (review M2)
const MAX_EVENTS = 2000; // ponytail: the certificate counts at most this many events; a signer has a few dozen

type EventRow = { kind: string; at: string; ip: string | null; user_agent: string | null; email: string | null; detail: { disclosure_version?: number; disclosure_sha256?: string; dest?: string } };

// Whether the signer saw the document before signing (I14, review I3): opened it themselves (or fetched it some way not named), else saw it in
// the signing page's frame, else neither.
function seen(rows: EventRow[]): "opened" | "shown" | null {
  const opened = rows.filter((e) => e.kind === "opened");
  if (opened.some((e) => e.detail?.dest !== "iframe")) return "opened";
  return opened.length > 0 ? "shown" : null;
}

// One form post signs (I2): consent=on (unless already given), the typed name, method typed or drawn (with the drawing as a PNG data
// URL). In order: the link (open), the body, the view and the consent if missing (SG003 without consent), the original read again and
// checked against its hash (SG004), the drawing checked, the signed copy stamped and stored, signing_complete (it locks the signer, so a
// second post gets SG005, M9), then the email with the signed copy's link. A form gets a 303 back to the page; a script gets JSON.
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
        p_disclosure_version: DISCLOSURE_VERSION,
        p_disclosure_sha256: bytea(disclosureSha256(disclosureText({ name: link.business, replyTo }))),
        ...who,
      });
      if (error) return signerAnswer(request, token, { error: signerCode(error) ?? "RETRY" }, 409);
    }

    const original = await readSealed(db, admin, link.originalDocumentId, null);
    if (sha256Hex(original) !== link.originalSha256) return signerAnswer(request, token, { error: "SG004" }, 409);

    const { data, error } = await db.select("signing_events", "kind, at, ip, user_agent, email, detail").eq("signer_id", link.signerId).order("id").limit(MAX_EVENTS);
    if (error) throw Object.assign(new Error("Could not read the events"), { code: error.code });
    const rows = (data ?? []) as unknown as EventRow[];
    const consented = rows.findLast((e) => e.kind === "consented")?.detail ?? {};
    // one time for the signed copy and the record (review M4); the signing act itself is the last event the certificate lists
    const signedAt = new Date();
    const events: CertificateEvent[] = [
      ...rows.map((e) => ({ kind: e.kind, at: e.at, ip: e.ip, userAgent: e.user_agent, email: e.email })),
      { kind: "signed", at: signedAt.toISOString(), ip, userAgent, email: link.email },
    ];
    const signed = await stampSigned({
      original,
      title: link.title,
      business: link.business,
      signer: { name, email: link.email ?? "" },
      method,
      png,
      signedAt,
      timeZone: link.timeZone,
      originalSha256: link.originalSha256,
      opened: seen(rows),
      consent: { version: consented.disclosure_version ?? DISCLOSURE_VERSION, sha256: consented.disclosure_sha256 ?? "" },
      events,
      requestRef: String(link.requestId),
    });
    const stored = await storeSigned(db, admin, link.signerId, signed);
    const { error: completeError } = await db.rpc("signing_complete", {
      p_signer_id: link.signerId,
      p_method: method,
      p_signed_name: name,
      p_signed_document_id: stored.id,
      p_signed_sha256: bytea(stored.sha256),
      ...who,
      p_signed_at: signedAt.toISOString(),
    });
    if (completeError) {
      await removeSigned(db, admin, stored.id); // the copy of a signing that did not happen (review M2)
      return signerAnswer(request, token, { error: signerCode(completeError) ?? "RETRY" }, 409);
    }

    // the signing stands whatever happens to this email; its outcome is recorded on the request
    try {
      await sendSigningDone(db, { clientId: link.clientId, signerId: link.signerId, token, title: link.title, business: link.business, name: link.name, signedSha256: stored.sha256 });
    } catch (caught) {
      console.error("signing link: the signed-copy email failed", { code: (caught as { code?: unknown })?.code ?? "UNEXPECTED" });
    }
    return signerAnswer(request, token, { done: "signed" });
  });
}
