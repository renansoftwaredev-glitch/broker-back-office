// The online application's server side (Task F1-2a, funding spec §11): the page's facts (the business, the warnings' summary, the footer)
// and step 1's send. The applicant has no user: everything goes through the service role, and only through the intake definers, which take
// the page's booking slug and decide everything (funding_intake_view, funding_intake_take, funding_intake_submit). C1: the same answer
// whether or not the email is on file, and no token for anyone but a new person. Nothing here logs an answer, an IP, an email or a token.
import "server-only";
import { createHash } from "node:crypto";
import type { Json } from "@/lib/database.types";
import { loadFundingFooter } from "@/lib/funding/footer";
import { INTAKE_FORM_VERSION, type IntakeSummary, intakeFormText, step1Schema } from "@/lib/funding/intake";
import { newLinkToken } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { documentLinkPath } from "@/lib/vault/link";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const failure = (what: string, code: string | undefined) => Object.assign(new Error(`Could not ${what}`), { code });

export type IntakePage = { business: string; summary: IntakeSummary; footer: string | null };

/** The page's facts, or null when /apply/<slug> is not a funding client's (the page is a 404). */
export async function intakePage(slug: string): Promise<IntakePage | null> {
  if (slug.length > 60 || !SLUG.test(slug)) return null;
  const admin = createAdminSupabase();
  const { data, error } = await admin.rpc("funding_intake_view", { p_client: slug });
  if (error) throw failure("read the application page", error.code);
  const view = data as { business: string; summary: IntakeSummary } | null;
  if (!view) return null;
  const { data: client, error: clientError } = await admin.from("clients").select("id").eq("booking_slug", slug).maybeSingle();
  if (clientError) throw failure("read the application page", clientError.code);
  if (!client) return null;
  const db = scopedDb(admin, client.id);
  const location = await db.select("locations", "phone").order("id").limit(1).maybeSingle();
  if (location.error) throw failure("read the business's phone", location.error.code);
  const footer = await loadFundingFooter(db, { name: view.business, locationPhone: (location.data as { phone: string | null } | null)?.phone ?? null });
  return { ...view, footer };
}

/**
 * Step 1's answer: "portal" (a new person: their portal's path, with the one token they get), "email" (Check your email: an email already
 * on file, Save and finish later, or a filled honeypot), "busy" (too many tries), "gone" (no such page) or "invalid" with each field's
 * message. The honeypot first: a filled one is answered as "email" with nothing saved or counted (as booking's trap). Then the try is counted
 * (a refused one too), then the answers are checked.
 */
export type IntakeAnswer =
  | { kind: "portal"; path: string }
  | { kind: "email" | "busy" | "gone" }
  | { kind: "invalid"; fieldErrors: Record<string, string> };

export async function submitIntake(slug: string, raw: Record<string, unknown>, caller: { ip: string; userAgent: string }): Promise<IntakeAnswer> {
  if (slug.length > 60 || !SLUG.test(slug)) return { kind: "gone" };
  if (typeof raw.trap === "string" && raw.trap !== "") return { kind: "email" }; // the honeypot: people never see it
  const admin = createAdminSupabase();
  const { data: limit, error: takeError } = await admin.rpc("funding_intake_take", { p_client: slug, p_ip: caller.ip });
  if (takeError) throw failure("count the try", takeError.code);
  if (limit === "gone") return { kind: "gone" };
  if (limit) return { kind: "busy" };
  const parsed = step1Schema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[issue.path.join(".")] ??= issue.message;
    return { kind: "invalid", fieldErrors };
  }
  const answers: Record<string, unknown> = { ...parsed.data };
  delete answers.trap;
  const { token, hash } = newLinkToken(); // EN153: the server makes the token; the database keeps only its hash
  const { data, error } = await admin.rpc("funding_intake_submit", {
    p_client: slug,
    p_answers: answers as Json,
    p_ip: caller.ip,
    p_user_agent: caller.userAgent,
    p_form_version: INTAKE_FORM_VERSION,
    p_form_sha256: `\\x${createHash("sha256").update(intakeFormText(), "utf8").digest("hex")}`,
    p_token_hash: hash,
  });
  if (error) throw failure("save the application", error.code);
  if (data === "portal") return { kind: "portal", path: documentLinkPath(token) };
  return data === "gone" ? { kind: "gone" } : { kind: "email" };
}
