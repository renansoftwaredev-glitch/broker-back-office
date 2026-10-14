import "server-only";
import { addDays, wallClockToIso } from "@/lib/time";
import type { InvoiceFilters } from "@/lib/payments/invoice-list";
import type { createServerSupabase } from "@/lib/supabase/server";

// The client's Invoices page and its export (engine Task 34a, ghl-gaps #4), read with the member's own session: row-level security keeps a
// funding client's invoices and payments from staff without the money power (EN10). Days are the client's local days.

type Supabase = Awaited<ReturnType<typeof createServerSupabase>>;
type Person = { first_name: string | null; last_name: string | null; email: string | null; phone: string | null } | null;
export type InvoiceListRow = {
  id: number;
  number: string;
  kind: string;
  status: string;
  description: string | null;
  total_cents: number;
  amount_paid_cents: number;
  due_on: string | null;
  sent_at: string | null;
  created_at: string;
  contact_id: number | null;
  contacts: Person;
};
export type TransactionRow = {
  id: number;
  amount_cents: number;
  refunded_cents: number;
  method: string | null;
  status: string;
  provider: string;
  failure_code: string | null;
  paid_at: string | null;
  created_at: string;
  contact_id: number | null;
  invoices: { number: string } | null;
  contacts: Person;
};

// The instant a local day starts.
const dayStart = (day: string, zone: string) => wallClockToIso(`${day}T00:00`, zone)!;

/** Invoices and payment links (estimates are Task 36's), newest first; `limit` + 1 are read so the page knows there are more. */
export async function loadInvoices(supabase: Supabase, clientId: number, zone: string, today: string, f: InvoiceFilters, { offset = 0, limit = 100 } = {}) {
  let query = supabase
    .from("invoices")
    .select("id, number, kind, status, description, total_cents, amount_paid_cents, due_on, sent_at, created_at, contact_id, contacts(first_name, last_name, email, phone)")
    .eq("client_id", clientId)
    .in("kind", ["invoice", "payment_link"]);
  if (f.from) query = query.gte("created_at", dayStart(f.from, zone));
  if (f.to) query = query.lt("created_at", dayStart(addDays(f.to, 1), zone));
  if (f.status === "draft") query = query.eq("status", "draft");
  if (f.status === "paid") query = query.eq("status", "paid");
  if (f.status === "void") query = query.in("status", ["void", "uncollectible"]);
  if (f.status === "due") query = query.in("status", ["open", "partially_paid"]).or(`due_on.is.null,due_on.gte.${today}`);
  if (f.status === "overdue") query = query.in("status", ["open", "partially_paid"]).lt("due_on", today);
  if (f.q) query = query.or(`number.ilike.*${f.q}*,description.ilike.*${f.q}*`); // readInvoiceFilters left letters, digits, spaces and dashes only
  const { data, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + limit);
  if (error) throw Object.assign(new Error("could not load the invoices"), { code: error.code });
  const found = (data ?? []) as unknown as InvoiceListRow[];
  return { rows: found.slice(0, limit), more: found.length > limit };
}

/** The payments in the date range (refunds and removed ones too), newest first, at most `limit`. */
export async function loadTransactions(supabase: Supabase, clientId: number, zone: string, f: InvoiceFilters, limit = 50) {
  let query = supabase
    .from("payments")
    .select("id, amount_cents, refunded_cents, method, status, provider, failure_code, paid_at, created_at, contact_id, invoices(number), contacts(first_name, last_name, email, phone)")
    .eq("client_id", clientId);
  if (f.from) query = query.gte("created_at", dayStart(f.from, zone));
  if (f.to) query = query.lt("created_at", dayStart(addDays(f.to, 1), zone));
  const { data, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limit);
  if (error) throw Object.assign(new Error("could not load the payments"), { code: error.code });
  return (data ?? []) as unknown as TransactionRow[];
}

/** The four totals (invoice_totals: Draft, Due, Overdue, Received), each a count and an amount. */
export async function loadInvoiceTotals(supabase: Supabase, clientId: number, f: InvoiceFilters) {
  const { data, error } = await supabase.rpc("invoice_totals", { p_client_id: clientId, p_from: f.from as string, p_to: f.to as string });
  if (error) throw Object.assign(new Error("could not load the totals"), { code: error.code });
  const by = new Map((data ?? []).map((t) => [t.status, { count: Number(t.invoices), cents: Number(t.cents) }]));
  return (["draft", "due", "overdue", "received"] as const).map((key) => ({ key, ...(by.get(key) ?? { count: 0, cents: 0 }) }));
}
