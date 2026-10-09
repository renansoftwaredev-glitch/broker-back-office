import { z } from "zod";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { LINK_MAX_FILE_BYTES } from "@/lib/funding/thresholds";
import { tokenHash } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { toBase64 } from "@/lib/vault/crypto";
import { UPLOAD_TYPES } from "@/lib/vault/files";
import { linkNotFound, linkReply, linkRoute, smallBody } from "@/lib/vault/link";
import { newWrappedKey, signedUpload } from "@/lib/vault/server";

const begin = z.object({ requestId: z.int().positive(), mime: z.string().max(100), size: z.int() });
// the type the browser read from the file's first bytes (sniffType), never its name; plain text is a dispute letter's only (FC49)
const TYPES: readonly string[] = [...Object.keys(UPLOAD_TYPES), "text/plain"];
const bytea = (bytes: Uint8Array) => `\\x${Buffer.from(bytes).toString("hex")}`;

// Starts the upload of one requested document: a pending vault row with a fresh data key wrapped by the KEK (link_document_begin, bound
// to the token's hash, counts it against the link's 50), then a signed upload URL for its path. The browser seals the file with the key
// under documentContext(documentId, class) and PUTs it straight to that URL. A refused size, type or limit is answered in the page's
// words (400); anything else is Not found.
export async function POST(request: Request, { params }: RouteContext<"/d/[token]/files">) {
  if (!smallBody(request)) return linkNotFound(); // before anything is read or looked up
  const { token } = await params;
  return linkRoute(createAdminSupabase(), token, "start an upload", async (link, db) => {
    const input = begin.safeParse(await request.json().catch(() => null));
    if (!input.success) return linkNotFound();
    const { requestId, mime, size } = input.data;
    if (size < 1) return linkReply({ error: LINK_COPY.uploadEmpty }, 400);
    if (size > LINK_MAX_FILE_BYTES) return linkReply({ error: LINK_COPY.uploadSize }, 400);
    if (!TYPES.includes(mime)) return linkReply({ error: LINK_COPY.uploadType }, 400);

    const { dataKey, wrapped, version } = await newWrappedKey();
    const { data, error } = await db.rpc("link_document_begin", {
      p_token_hash: tokenHash(token),
      p_request_id: requestId,
      p_mime: mime,
      p_size: size,
      p_wrapped_key: bytea(wrapped),
      p_kek_version: version,
    });
    if (error?.code === "22023" && error.message === "upload limit") return linkReply({ error: LINK_COPY.uploadLimit }, 400);
    if (error?.code === "23514") return linkReply({ error: LINK_COPY.uploadType }, 400); // plain text for anything but a letter
    const row = data?.[0];
    if (error || !row) return linkNotFound();
    const { url } = await signedUpload(link.clientId, row.storage_path);
    return linkReply({ documentId: row.id, class: row.class, url, key: toBase64(dataKey) });
  });
}
