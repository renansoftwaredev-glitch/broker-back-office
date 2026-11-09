// The online application's server side (Task F1-2a, funding spec §11): the page's facts (the business, the warnings' summary, the footer)
// and step 1's send. The applicant has no user: everything goes through the service role, and only through the intake definers, which take
// the page's booking slug and decide everything (funding_intake_view, funding_intake_take, funding_intake_submit). The same answer for
// every submit, and no token for the browser that submitted (EN662, I-1 option B: everyone continues from the emailed link, so only the
// inbox opens a file; C1). Nothing here logs an answer, an IP, an email or a token.
import "server-only";
import { createHash } from "node:crypto";
import { isIPv4, isIPv6 } from "node:net";
import type { Json } from "@/lib/database.types";
import { loadFundingContact } from "@/lib/funding/footer";
import { INTAKE_FORM_VERSION, type IntakeSummary, intakeFormText, step1Schema } from "@/lib/funding/intake";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const failure = (what: string, code: string | undefined) => Object.assign(new Error(`Could not ${what}`), { code });

// `phone`: the business's, as its footer shows it (the broker profile's, else the first location's), for "Too many tries" (§11.5, C450)
export type IntakePage = { business: string; summary: IntakeSummary; footer: string | null; phone: string | null };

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
  const { footer, phone } = await loadFundingContact(db, { name: view.business, locationPhone: (location.data as { phone: string | null } | null)?.phone ?? null });
  return { ...view, footer, phone };
}

/**
 * The key the per-IP limit counts (EN661 m-5): an IPv6 caller by its /64, since one household or server gets a whole /64 and can rotate
 * within it for free; an IPv4 address (an IPv4-mapped one too) as it is; anything else as given.
 */
export function ipLimitKey(ip: string): string {
  const v = ip.trim().toLowerCase();
  const mapped = v.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/)?.[1];
  if (mapped && isIPv4(mapped)) return mapped;
  if (!isIPv6(v) || v.includes(".")) return v;
  const [head, tail] = v.split("::") as [string, string | undefined];
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`;
}

/**
 * Step 1's answer: "email" (Check your email) for every submit that is saved or dropped, whatever the email: a new person (the continue
 * email to the typed address), an email already on file (C1: the continue email to the address on file), Save and finish later and a
 * filled honeypot; "busy" (too many tries), "gone" (no such page) or "invalid" with each field's message. The honeypot first: a filled one is
 * answered as "email" with nothing saved or counted (as booking's trap). Then the try is counted (a refused one too), then the answers are
 * checked.
 */
export type IntakeAnswer = { kind: "email" | "busy" | "gone" } | { kind: "invalid"; fieldErrors: Record<string, string> };

export async function submitIntake(slug: string, raw: Record<string, unknown>, caller: { ip: string; userAgent: string }): Promise<IntakeAnswer> {
  if (slug.length > 60 || !SLUG.test(slug)) return { kind: "gone" };
  if (typeof raw.trap === "string" && raw.trap !== "") return { kind: "email" }; // the honeypot: people never see it
  const admin = createAdminSupabase();
  const { data: limit, error: takeError } = await admin.rpc("funding_intake_take", { p_client: slug, p_ip: ipLimitKey(caller.ip) });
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
  const { data, error } = await admin.rpc("funding_intake_submit", {
    p_client: slug,
    p_answers: answers as Json,
    p_ip: caller.ip,
    p_user_agent: caller.userAgent,
    p_form_version: INTAKE_FORM_VERSION,
    p_form_sha256: `\\x${createHash("sha256").update(intakeFormText(), "utf8").digest("hex")}`,
  });
  if (error) throw failure("save the application", error.code);
  return data === "gone" ? { kind: "gone" } : { kind: "email" };
}
