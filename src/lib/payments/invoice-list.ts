// The client's Invoices page (engine Task 34a, ghl-gaps #4): its filters as the address carries them, each invoice's state in words, and
// the CSV export's text. Pure, so the page, the export route and the tests share it.

// A real calendar day as YYYY-MM-DD.
const isDay = (text: string) => {
  const at = Date.parse(`${text}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === text;
};

export const INVOICE_FILTERS = ["draft", "due", "overdue", "paid", "void"] as const;
export type InvoiceFilter = (typeof INVOICE_FILTERS)[number];
export const FILTER_WORDS: Record<InvoiceFilter, string> = { draft: "Draft", due: "Due", overdue: "Overdue", paid: "Paid", void: "Void" };

// The search looks at the invoice number and what it is for only, never a customer's name, so no personal data sits in the address.
// Letters, digits, spaces and dashes, at most 40: nothing that could change the query.
export type InvoiceFilters = { from: string | null; to: string | null; status: InvoiceFilter | null; q: string };
export function readInvoiceFilters(query: Record<string, string | string[] | undefined>): InvoiceFilters {
  const one = (key: string) => {
    const value = query[key];
    return (Array.isArray(value) ? value[0] : value) ?? "";
  };
  const day = (key: string) => (isDay(one(key)) && one(key) < "2200-01-01" ? one(key) : null);
  const status = one("status");
  return {
    from: day("from"),
    to: day("to"),
    status: (INVOICE_FILTERS as readonly string[]).includes(status) ? (status as InvoiceFilter) : null,
    q: one("q").replace(/[^A-Za-z0-9 -]/g, "").trim().slice(0, 40),
  };
}

/** The filters as an address's query (only the ones set), for the page's links and the export. */
export function filterQuery(f: InvoiceFilters, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams();
  if (f.from) params.set("from", f.from);
  if (f.to) params.set("to", f.to);
  if (f.status) params.set("status", f.status);
  if (f.q) params.set("q", f.q);
  for (const [key, value] of Object.entries(extra)) params.set(key, value);
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** An invoice's state in words on `today` (the client's local day): a due date passed makes an open one Overdue. */
export function invoiceStateWords(i: { status: string; kind: string; due_on: string | null }, today: string): string {
  if ((i.status === "open" || i.status === "partially_paid") && i.due_on !== null && i.due_on < today) return "Overdue";
  return (
    { draft: "Draft", open: i.kind === "payment_link" ? "Open" : "Due", partially_paid: "Partly paid", paid: "Paid", void: "Void", uncollectible: "Closed" }[i.status] ?? i.status
  );
}

// Task 98-2 (audit S4): the chip tone of an invoice's or an estimate's state, by its words (invoiceStateWords, INVOICE_WORDS and the
// estimate words): what is owed is warning, overdue or declined is danger, paid or accepted is success, a draft is info, the rest quiet.
const TONES: Record<string, "info" | "warning" | "danger" | "success" | "neutral"> = {
  Draft: "info", Due: "warning", Open: "warning", "Partly paid": "warning", Overdue: "danger", Paid: "success",
  Accepted: "success", Declined: "danger", Expired: "neutral", Withdrawn: "neutral", Void: "neutral", Closed: "neutral",
};
export const stateTone = (words: string) => TONES[words] ?? "neutral";

/** A payment's state in words: a manual payment removed as a mistake (failed, VOIDED) reads Removed. */
export function paymentStateWords(p: { status: string; failure_code: string | null }): string {
  if (p.status === "failed" && p.failure_code === "VOIDED") return "Removed";
  return { pending: "Pending", succeeded: "Received", failed: "Failed", refunded: "Refunded", partially_refunded: "Partly refunded" }[p.status] ?? p.status;
}

// One CSV cell: quoted when it holds a comma, quote or line break; a cell a spreadsheet would read as a formula (=, +, -, @, tab, return)
// starts with ' so it stays text.
export const csvCell = (value: string | number | null): string => {
  let text = value === null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
export const csvText = (rows: (string | number | null)[][]): string => rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
