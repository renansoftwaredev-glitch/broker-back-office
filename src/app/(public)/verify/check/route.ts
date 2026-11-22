import { caller, endPage } from "@/lib/signing/link";
import { perMinute } from "@/lib/rate-limit";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { linkNotFound, linkReply, smallBody } from "@/lib/vault/link";

// The Verify page's lookup (Task ES-2a, item 2): a file's SHA-256 in (the page's script hashes the file in the browser and sends only the
// hash; without JavaScript a form posts a fingerprint typed or pasted from the email), and whether it is a signed copy made here: its
// title, its status and how many signed, never a name, an email or the business. At most LOOKUPS_PER_MINUTE a minute per address [A].
// Nothing is recorded and nothing is logged but a failure's code.
const LOOKUPS_PER_MINUTE = 10;
const lookups = perMinute(LOOKUPS_PER_MINUTE);
const HEX = /^[0-9a-f]{64}$/;

type VerifyAnswer = { match: false } | { match: true; title: string; status: string; signers: number };

async function lookup(sha256: string): Promise<VerifyAnswer> {
  const { data, error } = await createAdminSupabase().rpc("signing_verify", { p_sha256: `\\x${sha256}` });
  if (error) throw Object.assign(new Error("Could not check a file"), { code: error.code });
  const found = data as { title: string; status: string; signers: number } | null;
  return found ? { match: true, title: found.title, status: found.status, signers: Number(found.signers) } : { match: false };
}

export async function POST(request: Request) {
  if (!smallBody(request, 1024)) return linkNotFound();
  const json = request.headers.get("accept")?.includes("application/json") ?? false;
  const address = caller(request).ip ?? "unknown";
  if (lookups.full(address)) {
    const answer = json ? linkReply({ error: "Too many checks" }, 429) : endPage("Too many checks", "Wait a minute, then check the file again.");
    answer.headers.set("Retry-After", "60");
    return answer;
  }
  lookups.add(address);
  const form = json ? null : await request.formData().catch(() => null);
  const body = json ? ((await request.json().catch(() => null)) as { sha256?: unknown } | null) : null;
  const sha256 = String((json ? body?.sha256 : form?.get("sha256")) ?? "").trim().toLowerCase();
  if (!HEX.test(sha256)) return json ? linkReply({ error: "Send the file's SHA-256 fingerprint: 64 characters, 0-9 and a-f." }, 400) : endPage("Not a fingerprint", "A SHA-256 fingerprint is 64 characters, each 0-9 or a-f. Go back and paste it again.");
  try {
    const answer = await lookup(sha256);
    if (json) return linkReply(answer);
    return answer.match
      ? endPage("This file matches", `It is the signed copy of "${answer.title}" (${answer.status === "signed" ? "signed" : answer.status}, ${answer.signers} ${answer.signers === 1 ? "signer" : "signers"}), exactly as it was sealed.`)
      : endPage("No match", "This fingerprint is not a signed copy made here. The file may have been changed after it was signed, or it was signed somewhere else.");
  } catch (error) {
    console.error("verify: could not check a file", { code: (error as { code?: unknown })?.code ?? "UNEXPECTED" });
    return json ? linkReply({ error: "The file could not be checked right now. Try again." }, 500) : endPage("Try again", "The file could not be checked right now. Try again.");
  }
}
