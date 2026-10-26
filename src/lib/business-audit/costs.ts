// The audit cost panel (Audit Task 15; spec §12; plan refresh §2 V1, §4): what the audits cost this calendar month (UTC, as the cap, the
// Google meter and the AI use count it), for the agency's owners and admins. Read with the member's own session (row-level security):
// staff read none of it. Every price and free amount is Google's, read on its pricing page on the date it carries [R]; nothing is a guess.
import type { Supabase } from "@/lib/actions/common";
import { AUDIT_MONTHLY_CAP } from "./thresholds";

// [R 2026-10-22] https://developers.google.com/maps/billing-and-pricing/pricing (page updated 2026-10-21; refresh §2 V1)
export const GOOGLE_PRICES = {
  url: "https://developers.google.com/maps/billing-and-pricing/pricing",
  checked: "2026-10-22",
  skus: [
    { sku: "places_text_search_pro", name: "Finding the listing (Text Search Pro)", free: 5_000, cents_per_1000: 3_200 },
    { sku: "places_details_enterprise", name: "Listing details (Place Details Enterprise)", free: 1_000, cents_per_1000: 2_000 },
    { sku: "places_text_search_enterprise", name: "Nearby places (Text Search Enterprise)", free: 1_000, cents_per_1000: 3_500 },
  ],
} as const;
// One "Show Google data" (or a printed report) asks for the listing's details and the nearby places once each (google.ts liveGoogle).
const VIEW_SKUS: readonly string[] = ["places_details_enterprise", "places_text_search_enterprise"];

export type AuditCosts = {
  audits: { started: number; cap: number };
  answers: { samples: number; average_microcents: number | null };
  ai: { used_microcents: number; cap_cents: number | null };
  google: { sku: string; name: string; calls: number; free: number; cents_per_1000: number; over: boolean }[];
  // what one view of Google data now costs, in hundredths of a cent, once a SKU it uses is past its free amount; null inside them all
  view_cost_centicents: number | null;
};

/** The panel's figures from this month's counts. Pure. */
export function auditCosts(counts: {
  started: number; deleted: number; answers: number[]; ai_used_microcents: number; ai_cap_cents: number | null; usage: Record<string, number>;
}): AuditCosts {
  const google = GOOGLE_PRICES.skus.map((s) => {
    const calls = counts.usage[s.sku] ?? 0;
    return { sku: s.sku, name: s.name, calls, free: s.free, cents_per_1000: s.cents_per_1000, over: calls >= s.free };
  });
  const viewOver = google.filter((g) => VIEW_SKUS.includes(g.sku) && g.over);
  const spent = counts.answers.filter((c) => c > 0);
  return {
    // as BA003 counts them: audits started this month, the deleted ones too
    audits: { started: counts.started + counts.deleted, cap: AUDIT_MONTHLY_CAP },
    answers: { samples: spent.length, average_microcents: spent.length === 0 ? null : Math.round(spent.reduce((a, b) => a + b, 0) / spent.length) },
    ai: { used_microcents: counts.ai_used_microcents, cap_cents: counts.ai_cap_cents },
    google,
    // a price per 1,000 calls in cents is a price per call in hundredths of a cent, one call of each SKU a view
    view_cost_centicents: viewOver.length === 0 ? null : viewOver.reduce((sum, g) => sum + g.cents_per_1000 / 10, 0),
  };
}

const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
const fail = (what: string, error: { code?: string }) => new Error(`could not load ${what} (database error ${error.code ?? "unknown"})`);

/** This month's counts for the agency of the own account `clientId`, read with the member's own session. */
export async function loadAuditCosts(supabase: Supabase, clientId: number, agencyId: number, now = new Date()): Promise<AuditCosts> {
  const start = monthStart(now);
  const since = start.toISOString();
  const month = since.slice(0, 10);
  const [audits, deleted, answers, ai, settings, usage] = await Promise.all([
    supabase.from("business_audits").select("id, clients!inner(agency_id)", { count: "exact", head: true }).eq("clients.agency_id", agencyId).eq("mode", "full").gte("started_at", since),
    supabase.from("audit_log").select("before").eq("agency_id", agencyId).eq("action", "business_audit.deleted").gte("created_at", since),
    supabase.from("business_audit_checks").select("cost_microcents").eq("client_id", clientId).eq("check_key", "answers").gt("cost_microcents", 0).gte("updated_at", since),
    supabase.from("ai_usage").select("cost_microcents").eq("client_id", clientId).eq("month", month).maybeSingle(),
    supabase.from("messaging_settings").select("ai_monthly_cap_cents").eq("client_id", clientId).maybeSingle(),
    supabase.from("business_audit_usage").select("sku, calls").eq("agency_id", agencyId).eq("month", month),
  ]);
  for (const [what, read] of [["the audits", audits], ["the deleted audits", deleted], ["the answer samples", answers], ["the AI use", ai],
    ["the AI limit", settings], ["the Google use", usage]] as const) {
    if (read.error) throw fail(what, read.error);
  }
  // a deleted full audit counts in the month it started (BA003's rule); a light one has its own cap (a row logged before the mode was
  // recorded is a full audit's)
  const deletedThisMonth = (deleted.data ?? []).filter((row) => {
    const before = row.before as { started_at?: unknown; mode?: unknown } | null;
    return typeof before?.started_at === "string" && Date.parse(before.started_at) >= start.getTime() && before.mode !== "light";
  }).length;
  return auditCosts({
    started: audits.count ?? 0,
    deleted: deletedThisMonth,
    answers: (answers.data ?? []).map((c) => Number(c.cost_microcents)),
    ai_used_microcents: Number(ai.data?.cost_microcents ?? 0),
    ai_cap_cents: settings.data?.ai_monthly_cap_cents ?? null,
    usage: Object.fromEntries((usage.data ?? []).map((u) => [u.sku, u.calls])),
  });
}
