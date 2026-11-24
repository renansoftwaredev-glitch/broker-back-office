import { createAdminSupabase } from "@/lib/supabase/admin";
import { caller, endPage, type SigningLink, signerAnswer, signingRoute } from "@/lib/signing/link";
import { checkPng } from "@/lib/signing/pdf";
import { consentStep, signStep } from "@/lib/signing/steps";
import { linkNotFound, linkReply, smallBody } from "@/lib/vault/link";

export const maxDuration = 60; // reading, stamping and sealing up to 10 MB (I8)

const MAX_BODY = 300_000; // [A]: a drawn signature as a PNG data URL
const DATA_URL = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/;
const CONTROL = /\p{Cc}/u; // every control character, as the database's [[:cntrl:]] may read them (review M2)
// fix round 2 (N5): an invisible format character (a direction mark or override, a zero-width space, a soft hyphen), as the hand-off refuses
const HIDDEN = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/u;

// One form post signs (I2): consent=on (unless already given), the typed name, method typed or drawn (with the drawing as a PNG data
// URL). In order: the link (open), the body, then signing's sign step (src/lib/signing/steps.ts, Task F1-2d: what was typed checked, the
// original checked against its hash, then the consent if missing (SG003 without consent; ES-2a fix round 1, item 14: only once nothing
// typed is refused), the fields, the drawing, signing_complete, the signed copy and the emails). A form gets a 303 back to the page (an in-person session, whose link is one use, gets its own short page); a script
// gets JSON.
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
    if (HIDDEN.test(name)) return signerAnswer(request, token, { error: "NAME_HIDDEN" }, 400);
    let png: Uint8Array | undefined;
    if (method === "drawn") {
      const match = DATA_URL.exec(String(form.get("signature") ?? ""));
      png = match ? Uint8Array.from(Buffer.from(match[1]!, "base64")) : undefined;
      if (!png || !checkPng(png)) return signerAnswer(request, token, { error: "DRAWING" }, 400);
    }
    if (!consent && link.status !== "consented") return signerAnswer(request, token, { error: "SG003" }, 400);

    const who = caller(request);
    // ES-2a fix round 1 (item 14): the consent is recorded only once what was typed is accepted, so a refusal records nothing
    const before = consent && link.status !== "consented" ? () => consentStep(db, link, who) : undefined;
    const signed = await signStep(db, admin, link, token, { name, method, png, field: (key) => form.get(key) }, who, { before });
    if ("error" in signed) return signerAnswer(request, token, { error: signed.error }, signed.status);
    return answered(request, token, link);
  }, { request });
}

// Signed: back to the page (it now shows how far the document got), or, in person, a page asking for the device back (the link was one use).
function answered(request: Request, token: string, link: SigningLink): Response {
  if (!link.inPerson) return signerAnswer(request, token, { done: "signed" });
  if (request.headers.get("accept")?.includes("application/json")) return linkReply({ done: "signed" });
  return endPage("Thank you for signing", `You signed "${link.title}". Please hand the device back.`);
}
