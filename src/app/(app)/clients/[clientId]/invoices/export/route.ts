import { isStatusOnly } from "@/lib/automation/content";
import { contactName } from "@/lib/contacts/phone";
import { loadInvoices } from "@/lib/data/invoices";
import { dollarsText } from "@/lib/money";
import { csvText, invoiceStateWords, readInvoiceFilters } from "@/lib/payments/invoice-list";
import { positiveInt } from "@/lib/ids";
import { createServerSupabase } from "@/lib/supabase/server";
import { localDate } from "@/lib/time";

// The Invoices page's list as CSV (engine Task 34a, ghl-gaps #4): the same filters, the member's own session (row-level security; a funding
// client's money only for the money power, EN10), at most 9,990 rows [A] (ten pages), never cached. Amounts are dollars with cents; dates are the
// client's local days.
const MAX_ROWS = 9_990;
const PAGE = 999;
const reply = (status: number, text: string) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function GET(request: Request, { params }: RouteContext<"/clients/[clientId]/invoices/export">) {
  const clientId = positiveInt((await params).clientId);
  if (!clientId) return reply(404, "Not found.");
  const supabase = await createServerSupabase();
  const [{ data: client, error: clientError }, { data: powers, error: powersError }] = await Promise.all([
    supabase.from("clients").select("timezone, pack_key").eq("id", clientId).maybeSingle(),
    supabase.rpc("client_powers", { p_client_id: clientId }),
  ]);
  if (clientError || powersError) return reply(500, "Could not export the invoices. Please try again.");
  if (!client) return reply(404, "Not found.");
  if (isStatusOnly(client.pack_key) && !powers?.[0]?.money) return reply(403, "Only owners, admins and staff with the money permission see this client's invoices.");
  const filters = readInvoiceFilters(Object.fromEntries(new URL(request.url).searchParams));
  const today = localDate(new Date(), client.timezone);
  const list: Awaited<ReturnType<typeof loadInvoices>> = { rows: [], more: true };
  try {
    // pages of 999 (the API answers at most 1,000 rows a request), at most MAX_ROWS in all
    for (let offset = 0; list.more && offset < MAX_ROWS; offset += PAGE) {
      const page = await loadInvoices(supabase, clientId, client.timezone, today, filters, { offset, limit: PAGE });
      list.rows.push(...page.rows);
      list.more = page.more;
    }
  } catch (error) {
    console.error("could not export the invoices", { code: (error as { code?: string }).code });
    return reply(500, "Could not export the invoices. Please try again.");
  }
  const local = (iso: string) => localDate(new Date(iso), client.timezone);
  const rows = [
    ["Number", "Type", "Customer", "What it is for", "Issued", "Due", "Total", "Paid", "Amount due", "Status"],
    ...list.rows.map((i) => [
      i.number,
      i.kind === "payment_link" ? "Payment link" : "Invoice",
      i.contacts ? contactName(i.contacts) : "",
      i.description ?? "",
      i.status === "draft" ? "" : local(i.sent_at ?? i.created_at),
      i.due_on ?? "",
      dollarsText(i.total_cents),
      dollarsText(i.amount_paid_cents),
      dollarsText(["void", "uncollectible"].includes(i.status) ? 0 : Math.max(i.total_cents - i.amount_paid_cents, 0)),
      invoiceStateWords(i, today),
    ]),
  ];
  // review M3: an export cut at the cap says so on its last line
  if (list.more) rows.push([`The export stopped at ${MAX_ROWS.toLocaleString("en-US")} invoices. Choose dates to export the rest.`]);
  return new Response(csvText(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="invoices-${today}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
