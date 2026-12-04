import { z } from "zod";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { LINK_MAX_FILE_BYTES } from "@/lib/funding/thresholds";
import { cookieFrom, csrfMatches, isProgramCode, sameOrigin, SESSION_COOKIE } from "@/lib/partners/auth";
import { appOrigin, forbidden } from "@/lib/partners/portal";
import { tokenHash } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { toBase64 } from "@/lib/vault/crypto";
import { UPLOAD_TYPES } from "@/lib/vault/files";
import { linkNotFound, linkReply, smallBody } from "@/lib/vault/link";
import { newWrappedKey, signedUpload } from "@/lib/vault/server";

const begin = z.object({ requestId: z.int().positive().nullable(), mime: z.string().max(100), size: z.int() });
const TYPES: readonly string[] = Object.keys(UPLOAD_TYPES); // never plain text: that is a dispute letter's only
const bytea = (bytes: Uint8Array) => `\\x${Buffer.from(bytes).toString("hex")}`;

// Broker P1 Task 5 (spec 6.2): an agent starts uploading one document into their own file, as the owner's link does
// (src/app/(public)/d/[token]/files/route.ts): partner_upload_begin checks the session, the agreement and that the file is theirs, then a
// fresh data key wrapped by the KEK and a signed upload URL. The browser seals the file and PUTs it. A refused size, type or limit is
// answered in words (400); anything else, another agent's file included, is Not found. The Origin and the session's CSRF token (x-csrf).
export async function POST(request: Request, { params }: RouteContext<"/partners/[code]/files/[ref]/upload">) {
  const { code, ref } = await params;
  if (!sameOrigin(request, appOrigin())) return forbidden();
  const token = cookieFrom(request, SESSION_COOKIE) ?? "";
  if (!csrfMatches(token, request.headers.get("x-csrf"))) return forbidden();
  if (!isProgramCode(code) || !/^[1-9][0-9]{0,15}$/.test(ref) || !smallBody(request)) return linkNotFound();
  const input = begin.safeParse(await request.json().catch(() => null));
  if (!input.success) return linkNotFound();
  const { requestId, mime, size } = input.data;
  if (size < 1) return linkReply({ error: LINK_COPY.uploadEmpty }, 400);
  if (size > LINK_MAX_FILE_BYTES) return linkReply({ error: LINK_COPY.uploadSize }, 400);
  if (!TYPES.includes(mime)) return linkReply({ error: LINK_COPY.uploadType }, 400);

  const db = createAdminSupabase();
  const { dataKey, wrapped, version } = await newWrappedKey();
  const { data, error } = await db.rpc("partner_upload_begin", {
    p_code: code,
    p_session_hash: tokenHash(token),
    p_referral_id: Number(ref),
    p_request_id: requestId as number,
    p_mime: mime,
    p_size: size,
    p_wrapped_key: bytea(wrapped),
    p_kek_version: version,
  });
  if (error?.code === "22023" && error.message === "upload limit") return linkReply({ error: LINK_COPY.uploadLimit }, 400);
  if (error?.code === "PD012" || error?.code === "PD015") return linkReply({ error: error.message }, 400);
  const row = data?.[0];
  if (error || !row) return linkNotFound();
  const { data: program } = await db.from("partner_programs").select("client_id").eq("code", code).single();
  const { url } = await signedUpload(program!.client_id, row.storage_path);
  return linkReply({ documentId: row.id, class: row.class, url, key: toBase64(dataKey) });
}
