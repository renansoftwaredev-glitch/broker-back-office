import { createAdminSupabase } from "@/lib/supabase/admin";
import { resolveCopyLink } from "@/lib/signing/copies";
import { caller, signingRoute } from "@/lib/signing/link";
import { scopedDb } from "@/lib/sync/scoped-db";
import { linkReply } from "@/lib/vault/link";
import { readSealed, sha256Hex } from "@/lib/signing/store";
import { VaultCryptoError } from "@/lib/vault/crypto";

export const maxDuration = 60; // reading and unsealing up to 10 MB (I8)

const pdf = (bytes: Uint8Array) =>
  new Response(Buffer.from(bytes), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": 'inline; filename="document.pdf"', "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });

// The document behind the signer link: the original while the link is open (the first fetch of each hour is recorded as opened, I14, with
// how it was fetched: Sec-Fetch-Dest iframe is the signing page's own frame, document the signer opening it, review I3) and to a signer
// who signed while others still have to (Task 85a); the signed copy once everyone signed (copy mode, 90 days [A]): read again from the
// vault and checked against the hash stored at signing. A copy that no longer matches is refused with words, recorded and audited (I5);
// each download is recorded at most once an hour [A].
export async function GET(request: Request, { params }: RouteContext<"/s/[token]/document">) {
  const { token } = await params;
  const admin = createAdminSupabase();
  // Task ES-2a (item 10): a copy-only recipient's link serves the sealed signed copy only, checked against its stored hash as a signer's
  // (nothing is recorded: a copy recipient has no events of their own)
  try {
    const copy = await resolveCopyLink(admin, token);
    if (copy) {
      let bytes: Uint8Array | null = null;
      try {
        bytes = await readSealed(scopedDb(admin, copy.clientId), admin, copy.signedDocumentId, null);
      } catch (error) {
        if (!(error instanceof VaultCryptoError)) throw error;
      }
      if (!bytes || sha256Hex(bytes) !== copy.signedSha256) {
        return new Response(`This file has changed since it was signed. Contact ${copy.business}.`, {
          status: 409,
          headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
        });
      }
      return pdf(bytes);
    }
  } catch (error) {
    console.error("signing link: could not open a copy", { code: (error as { code?: unknown })?.code ?? "UNEXPECTED" });
    return linkReply({ error: "Try again" }, 500);
  }
  return signingRoute(admin, token, "open the document", async (link, db) => {
    const { ip, userAgent } = caller(request);
    // Task 85b: the signer page's own drawing of the pages (?in=page, a script's fetch) is the document shown on the signing page, as its frame
    const dest = new URL(request.url).searchParams.get("in") === "page" ? "iframe" : request.headers.get("sec-fetch-dest");
    const note = async (kind: "opened" | "downloaded" | "tamper_detected") => {
      const { error } = await db.rpc("signing_event_note", {
        p_signer_id: link.signerId,
        p_token_hash: link.hash,
        p_kind: kind,
        p_ip: ip as string,
        p_user_agent: userAgent as string,
        p_dest: (dest === "iframe" || dest === "document" ? dest : null) as string,
      });
      if (error) throw Object.assign(new Error("Could not record a document read"), { code: error.code });
    };
    if (link.mode !== "copy") {
      const bytes = await readSealed(db, admin, link.originalDocumentId, null);
      if (link.mode === "open") await note("opened"); // between turns (Task 85a) a signer who signed reads the original again; nothing to note
      return pdf(bytes);
    }
    let bytes: Uint8Array | null = null;
    try {
      bytes = await readSealed(db, admin, link.signedDocumentId!, null);
    } catch (error) {
      if (!(error instanceof VaultCryptoError)) throw error; // a sealed file that no longer opens has changed too
    }
    if (!bytes || sha256Hex(bytes) !== link.signedSha256) {
      await note("tamper_detected");
      return new Response(`This file has changed since it was signed. Contact ${link.business}.`, {
        status: 409,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
    await note("downloaded");
    return pdf(bytes);
  }, { request }); // Task ES-2a (item 8): the identity check reads the cookie
}
