import { createAdminSupabase } from "@/lib/supabase/admin";
import { signingRoute } from "@/lib/signing/link";
import { pageSizes } from "@/lib/signing/pdf";
import { ownEntries, unfitEntries } from "@/lib/signing/steps";
import { readSealed } from "@/lib/signing/store";
import { linkNotFound, linkReply, smallBody } from "@/lib/vault/link";

export const maxDuration = 60; // the first check of a request reads and opens its document (up to 10 MB, I8)

const MAX_BODY = 32_768; // [A]: a name and a few fields of 500 characters, form-encoded
// Each request's page sizes, kept a while on this server instance so a check while typing reads the document once (bounded).
// ponytail: in memory per instance, like the limits; a request's pages never change once sent, so a kept size is never stale.
const sizes = new Map<number, Promise<{ across: number; down: number }[]>>();

// Task ES-2a (item 4): the signer page's script asks, a moment after the signer stops typing, whether what they typed prints in its box at
// 6 pt or more (the sign post refuses it otherwise, FIT and FIT_NAME). It posts the name and this signer's own fields (field-<id>), and gets
// back the ids of the fields that would not fit and whether the name is one of them. JSON only; it records nothing.
export async function POST(request: Request, { params }: RouteContext<"/s/[token]/fit">) {
  if (!smallBody(request, MAX_BODY)) return linkNotFound();
  const { token } = await params;
  const admin = createAdminSupabase();
  return signingRoute(
    admin,
    token,
    "check what fits",
    async (link, db) => {
      if (link.mode !== "open") return linkReply({ error: "SG005" }, 409);
      const form = await request.formData().catch(() => null);
      if (!form) return linkReply({ error: "RETRY" }, 400);
      const { data, error } = await db.select("signing_fields", "id, signer_position, kind, page, w, h, prefill").eq("request_id", link.requestId);
      if (error) throw Object.assign(new Error("Could not read the fields"), { code: error.code });
      const values = Object.fromEntries([...form.entries()].filter(([key]) => key.startsWith("field-")).map(([key, value]) => [key.slice(6), String(value).slice(0, 500)]));
      const name = String(form.get("name") ?? "").trim().slice(0, 200);
      const entries = ownEntries((data ?? []) as Parameters<typeof ownEntries>[0], link.position, values, { name, method: form.get("method") === "drawn" ? "drawn" : "typed" });
      if (entries.length === 0) return linkReply({ long: [], name: false });
      if (!sizes.has(link.requestId)) {
        if (sizes.size >= 500) sizes.clear();
        const read = readSealed(db, admin, link.originalDocumentId, null).then(pageSizes);
        read.catch(() => sizes.delete(link.requestId));
        sizes.set(link.requestId, read);
      }
      const bad = await unfitEntries(await sizes.get(link.requestId)!, entries);
      return linkReply({ long: bad.filter((e) => !e.byName).map((e) => e.id), name: bad.some((e) => e.byName) });
    },
    { request, bucket: "fit" },
  );
}
