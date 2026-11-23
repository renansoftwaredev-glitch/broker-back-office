import { createAdminSupabase } from "@/lib/supabase/admin";
import { caller, endPage, signerAnswer, signerCode, signingRoute } from "@/lib/signing/link";
import { sendSigningRequest, sendSigningTurn } from "@/lib/signing/mail";
import { newLinkToken } from "@/lib/proposals/token";
import { linkNotFound, linkReply, smallBody } from "@/lib/vault/link";

const MAX_BODY = 4096; // [A]: a name, an address and a reason of 500 characters, form-encoded
// control characters, and invisible format characters (bidi overrides, zero-width) a name could hide behind (fix round 1, Minor 2)
const CONTROL = /[\p{Cc}\p{Cf}]/u;
const CONTROL_BUT_LINES = /(?![\t\n\r])\p{Cc}/u; // a reason keeps its line breaks
// as the database checks it: ASCII-printable only, so no address only looks like another one
const EMAIL = /^[!-~]{1,320}$/;
const EMAIL_SHAPE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
// the name opens the email the business sends to the new person ("Hello <name>,"): a person's name, never a link or an address
const NOT_A_NAME = /:\/\/|www\.|@|</i;

// "Someone else should sign this" (Task 87, EN175): the signer whose turn it is hands their place to another person, with why. The
// database checks the turn, the person (not already on the document, not on the business's team), a partner's own document and the 3 [A]
// hand-offs a place allows, then puts the server's new link in place of this one in the same statement: this link dies at once. The new
// person gets the request email (or the turn email after the first signer) through the send gate as every signing email; the hand-off
// stands whatever happens to it (a held email is tried again by the tick). A form post gets its own short page (this link no longer
// opens), a script JSON. Nothing here logs the name, the address, the reason or a link.
export async function POST(request: Request, { params }: RouteContext<"/s/[token]/hand-off">) {
  if (!smallBody(request, MAX_BODY)) return linkNotFound();
  const { token } = await params;
  return signingRoute(createAdminSupabase(), token, "hand a document on", async (link, db) => {
    const json = request.headers.get("accept")?.includes("application/json");
    if (link.mode !== "open" || link.inPerson) return signerAnswer(request, token, { error: "SG005" }, 409);
    // SEC-1: a typed demo client sends nothing, so nothing is handed on (refuseDemo's rule, read with the service role)
    const { data: demo, error: demoError } = await db.rpc("client_is_demo", {});
    if (demoError || demo) return signerAnswer(request, token, { error: demoError ? "RETRY" : "DEMO" }, 409);
    const form = await request.formData().catch(() => null);
    if (!form) return signerAnswer(request, token, { error: "RETRY" }, 400);
    const name = String(form.get("name") ?? "").trim();
    const email = String(form.get("email") ?? "").trim();
    const reason = String(form.get("reason") ?? "").trim();
    if (!name || name.length > 200 || CONTROL.test(name) || NOT_A_NAME.test(name) || !EMAIL.test(email) || !EMAIL_SHAPE.test(email) || !reason || reason.length > 500 || CONTROL_BUT_LINES.test(reason)) {
      return signerAnswer(request, token, { error: "HAND" }, 400);
    }
    const next = newLinkToken();
    const { ip, userAgent } = caller(request);
    const { data: until, error } = await db.rpc("signing_hand_off", {
      p_signer_id: link.signerId,
      p_held_hash: link.hash, // the link this hand-off is made from (fix round 1, C1)
      p_name: name,
      p_email: email,
      p_reason: reason,
      p_token_hash: next.hash,
      p_ip: ip as string,
      p_user_agent: userAgent as string,
    });
    if (error) return signerAnswer(request, token, { error: signerCode(error) ?? (error.code === "22023" ? "HAND" : "RETRY") }, 409);
    let emailed = false;
    try {
      const mail = {
        clientId: link.clientId,
        signerId: link.signerId,
        token: next.token,
        title: link.title,
        business: link.business,
        name,
        expiresAt: until ?? new Date().toISOString(),
        timeZone: link.timeZone,
        handedBy: link.name ?? link.email ?? undefined,
      };
      emailed = (link.position > 1 ? await sendSigningTurn(db, mail) : await sendSigningRequest(db, mail)).sent;
    } catch (caught) {
      console.error("signing link: the handed-on email failed", { code: (caught as { code?: unknown })?.code ?? "UNEXPECTED" });
    }
    if (json) return linkReply({ done: "handed_off", emailed });
    return endPage(
      `Handed to ${name}`,
      `${emailed ? `We emailed ${name} a link to sign "${link.title}".` : `${name} will get a link to sign "${link.title}" by email.`} ${link.business} has been told. This link no longer works.`,
    );
  }, { request });
}
