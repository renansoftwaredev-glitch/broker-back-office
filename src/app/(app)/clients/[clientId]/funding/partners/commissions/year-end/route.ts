import { positiveInt } from "@/lib/ids";
import { yearEndCsv } from "@/lib/partners/commissions";
import { createServerSupabase } from "@/lib/supabase/server";

// The year-end payout report (Task 94d; spec §11.4): the total paid to each partner in ?year=YYYY (paid_on; voided payouts left out), the number of payouts, and
// whether a taxpayer ID is on file for the person who signs in now (never a digit of it). The member's own session: money holders only
// (the payouts' policy; anyone else gets 403), never cached.
const reply = (status: number, text: string) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function GET(request: Request, { params }: RouteContext<"/clients/[clientId]/funding/partners/commissions/year-end">) {
  const clientId = positiveInt((await params).clientId);
  if (!clientId) return reply(404, "Not found.");
  const raw = new URL(request.url).searchParams.get("year") ?? "";
  const year = /^\d{4}$/.test(raw) && Number(raw) >= 2000 && Number(raw) < 2200 ? Number(raw) : null;
  if (!year) return reply(400, "Choose a year.");
  const supabase = await createServerSupabase();
  const { data: powers, error: powersError } = await supabase.rpc("client_powers", { p_client_id: clientId });
  if (powersError) return reply(500, "Could not make the report. Please try again.");
  if (!powers?.[0]?.money) return reply(403, "Only owners, admins and staff with the money permission see partner payouts.");
  const [payoutRows, partnerRows, onFileRows] = await Promise.all([
    supabase.from("payouts").select("partner_id, total_cents").eq("client_id", clientId).is("voided_at", null).gte("paid_on", `${year}-01-01`).lte("paid_on", `${year}-12-31`).limit(10000),
    supabase.from("partners").select("id, name, code").eq("client_id", clientId),
    supabase.rpc("partner_documents_on_file", { p_client_id: clientId }),
  ]);
  const failed = payoutRows.error ?? partnerRows.error ?? onFileRows.error;
  if (failed) {
    console.error("could not make the year-end report", { code: failed.code });
    return reply(500, "Could not make the report. Please try again.");
  }
  const tin = new Map((onFileRows.data ?? []).map((f) => [f.partner_id, f.tin]));
  const totals = new Map<number, { paid_cents: number; payouts: number }>();
  for (const p of payoutRows.data ?? []) {
    const t = totals.get(p.partner_id) ?? { paid_cents: 0, payouts: 0 };
    totals.set(p.partner_id, { paid_cents: t.paid_cents + p.total_cents, payouts: t.payouts + 1 });
  }
  const partners = (partnerRows.data ?? []).flatMap((p) => {
    const t = totals.get(p.id);
    return t ? [{ name: p.name, code: p.code, ...t, tin: tin.get(p.id) === true }] : [];
  });
  return new Response(yearEndCsv(year, partners), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="partner-payouts-${year}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
