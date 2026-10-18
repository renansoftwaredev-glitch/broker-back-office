// The invoice list's rows on the contact and deal pages (engine Tasks 24, 34b, 35): its columns, and the plan rows a page's own query does
// not bring: the installments of a split invoice (a deal's query misses them: they carry no deal) and the repeating invoices behind the
// listed ones. Read with the member's own session, so the money rule (EN10) holds as for the list itself. Server code only.
import "server-only";
import type { InvoiceRecord, RecurringRecord } from "@/components/invoice-list";
import type { createServerSupabase } from "@/lib/supabase/server";

export const INVOICE_LIST_COLUMNS =
  "id, number, provider_number, description, status, provider, total_cents, amount_paid_cents, due_on, hosted_url, kind, title, terms, sent_at, provider_tried_at, provider_invoice_id, lines, discount, taxes, tax_inclusive, deal_fee_id, parent_invoice_id, split_plan, repeat_plan, installment_of, installment_seq, recurring_invoice_id, expires_on, decided_at, decline_reason, estimate_id, deposit, coupon:coupons!invoices_coupon_fkey(code, kind, value, duration, duration_months), payments(id, amount_cents, refunded_cents, method, status, provider, paid_at)";

type Supabase = Awaited<ReturnType<typeof createServerSupabase>>;

export async function withPlanRows(supabase: Supabase, invoices: InvoiceRecord[]): Promise<{ invoices: InvoiceRecord[]; recurring: RecurringRecord[] }> {
  const listed = new Set(invoices.map((invoice) => invoice.id));
  const split = invoices.filter((invoice) => invoice.split_plan).map((invoice) => invoice.id);
  const sources = invoices.filter((invoice) => invoice.repeat_plan).map((invoice) => invoice.id);
  const rules = [...new Set(invoices.flatMap((invoice) => (invoice.recurring_invoice_id ? [invoice.recurring_invoice_id] : [])))];
  const [parts, recurring] = await Promise.all([
    split.length ? supabase.from("invoices").select(INVOICE_LIST_COLUMNS).in("installment_of", split) : Promise.resolve({ data: [], error: null }),
    sources.length || rules.length
      ? supabase
          .from("recurring_invoices")
          .select("id, source_invoice_id, active, frequency, interval, next_issue_on")
          .or([sources.length ? `source_invoice_id.in.(${sources.join(",")})` : null, rules.length ? `id.in.(${rules.join(",")})` : null].filter(Boolean).join(","))
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (parts.error) throw new Error(`Could not load the payments of the invoices (${parts.error.code})`);
  if (recurring.error) throw new Error(`Could not load the repeating invoices (${recurring.error.code})`);
  const more = ((parts.data ?? []) as unknown as InvoiceRecord[]).filter((part) => !listed.has(part.id));
  return { invoices: [...invoices, ...more], recurring: (recurring.data ?? []) as RecurringRecord[] };
}
