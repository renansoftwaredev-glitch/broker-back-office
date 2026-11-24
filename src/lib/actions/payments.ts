"use server";

// Invoices and payments by hand (engine Tasks 24, 34a). Every check runs with the member's own session first (row-level security, aal2, the
// money rule EN10: an invoice the member's session cannot read is "not found"); only then is an invoice written with the service role,
// through scopedDb (ruling 53, EF13): members write no invoice row themselves. Payments go through the database's own functions
// (payment_record_manual, payment_void_manual) in the member's name; a fee line through fee_invoice (the money power).
import { z } from "zod";
import { isStatusOnly, ownFunding } from "@/lib/automation/content";
import { DbError, logCode, ProviderError } from "@/lib/automation/errors";
import { getOwnAgencyClient } from "@/lib/clients/own-agency";
import { oneOffAction, oneOffProblem, recipientOf } from "@/lib/automation/one-off";
import type { Json, TablesUpdate } from "@/lib/database.types";
import { MAX_VALUE_CENTS, formatMoney, toCents } from "@/lib/money";
import { isState } from "@/lib/funding/rules";
import { isPaymentProvider, PAYMENT_PROVIDERS, PROVIDER_NAMES } from "@/lib/payments/capabilities";
import { issueInvoiceLink } from "@/lib/payments/invoice-link";
import { rekeyPayLink } from "@/lib/payments/providers/authorizenet";
import { type Coupon, couponApplies, couponCode, couponDiscount, type Discount, invoiceTotals, type LateFeePolicy, type Line, type TaxRate } from "@/lib/payments/invoice-math";
import { paymentProvider, paymentProvidersFor, paymentRegistry } from "@/lib/payments/provider";
import { issueDate, MAX_INSTALLMENTS, periodDays, type RepeatRule, splitInstallments, splitProblem } from "@/lib/payments/schedule";
import { estimateMessage, estimateValues, issueEstimateLink } from "@/lib/payments/estimates";
import { BEING_SENT, CHANGED_MEANWHILE, changedWords, claimDraft, hostInvoice, invoiceMessage, messageValues, planWords } from "@/lib/payments/send";
import { cancelAtProvider, SUBSCRIPTION_COLUMNS } from "@/lib/payments/subscriptions";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { addDays, localDate } from "@/lib/time";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, invalid, isDay, optionalDay, optionalText, recordId, refuseDemo, requireClientAdmin, requiredText, type Supabase } from "./common";
import type { ActionResult } from "./result";

const CREDIT_REPAIR_HOLD = "Credit repair billing is not available yet."; // EN7
const NO_MONEY = "Only owners, admins and staff with the money permission can see and change this client's invoices.";
const NOT_CONNECTED = "The default payment provider is not connected. An owner or admin can choose one in Settings → Payments.";
const NO_LINKS = "Connect a payment provider to send a payment link."; // EF35: Manual makes no link
const NOT_FOUND = "Invoice not found.";
const PART_OF_PLAN = "This is one payment of an invoice paid in parts. Change, send or void that invoice instead."; // Task 35
// re-review N-2: a repeat draft sent after its first due date would bill the periods gone by (the sweep counts from that date)
const FIRST_DUE_PASSED = "The first due date has passed. Change it, then send.";
const staleRepeat = (invoice: InvoiceRow, timezone: string) => !!invoice.repeat_plan && invoice.status === "draft" && !!invoice.due_on && invoice.due_on < localDate(new Date(), timezone);
const STAND_IN_LINK = `https://pay.example.test/${"x".repeat(60)}`; // [A] longer than a provider's hosted link (Stripe's is about 45 characters)
const STAND_IN_INVOICE_LINK = `https://app.example.test/i/${"x".repeat(43)}`; // as long as an /i/ link on a short app address

type Db = ReturnType<typeof scopedDb>;
type Provider = NonNullable<Awaited<ReturnType<typeof paymentRegistry.forClient>>>;

// Dollars as typed ("1,250.50", "$500") to cents above zero.
const dollars = z
  .string("Enter an amount")
  .trim()
  .transform((text, ctx) => {
    const cents = toCents(text.replace(/^\$/, "").replaceAll(",", ""));
    if (cents === null || cents <= 0 || cents > MAX_VALUE_CENTS) ctx.issues.push({ code: "custom", message: "Enter an amount like 500 or 500.50", input: text });
    return cents ?? 0;
  });

// The client as the member's session reads it (null: not theirs, or no MFA).
async function clientRow(supabase: Supabase, clientId: number): Promise<{ pack_key: string | null; timezone: string }> {
  const { data, error } = await supabase.from("clients").select("pack_key, timezone").eq("id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "check the client");
  if (!data) throw fail("Client not found.");
  return data;
}
const clientPack = async (supabase: Supabase, clientId: number) => (await clientRow(supabase, clientId)).pack_key;
// EN10: a status-only client's stored copy says [amount] (staff without the money power read its messages). Ruling EN970 (F2-P): our own
// agency's funding client's keeps the real amount.
const amountHidden = async (clientId: number, pack: string | null) => isStatusOnly(pack) && !ownFunding(pack, pack === "funding" && (await getOwnAgencyClient(clientId)));

// A funding client's invoices need the money power (EN10); credit repair is on hold (EN7).
async function requireMoney(supabase: Supabase, clientId: number, pack: string | null) {
  if (pack === "credit-repair") throw fail(CREDIT_REPAIR_HOLD);
  if (!isStatusOnly(pack)) return;
  const { data: powers, error } = await supabase.rpc("client_powers", { p_client_id: clientId });
  if (error) throw dbFailure(error, "check your access");
  if (!powers?.[0]?.money) throw fail(NO_MONEY);
}

async function defaultProvider(db: Db, pack: string | null): Promise<Provider | null> {
  try {
    return await paymentRegistry.forClient(db, pack);
  } catch (error) {
    throw dbFailure({ code: error instanceof DbError ? error.code : undefined }, "read the payment settings");
  }
}

// Why the client's default provider cannot be used, in words (Task 92-5, C88: the hourly job drafts a late fee on the default provider even
// when it is not connected, so sending it names the provider and what to do). Fix round 1 (M-3): the words say who can do it (Settings →
// Payments and the Connections page are for owners and admins).
async function notConnected(db: Db, pack: string | null): Promise<string> {
  const { data } = await db.select("payment_settings", "default_provider").maybeSingle();
  const key = (data as { default_provider: string } | null)?.default_provider ?? "manual";
  if (!isPaymentProvider(key) || key === "manual") return NOT_CONNECTED;
  if (key === "stripe" && isStatusOnly(pack)) return `${CODE_MESSAGES.PY001} An owner or admin can choose another default in Settings → Payments.`;
  if (!paymentProvider(key)) return `${PROVIDER_NAMES[key]} cannot be used here yet. An owner or admin can choose another default in Settings → Payments.`;
  return `${PROVIDER_NAMES[key]}, this client's default payment provider, is not connected, so nothing can be made or sent through it. An owner or admin can connect it on the Connections page, or choose another default in Settings → Payments.`;
}

// A draft tried at its provider is no longer changed (the provider may hold it with these values). Task 92-5 fix round 1: a Manual draft is
// claimed the same way while it is being sent; Task C134: an estimate too (it never goes to a provider).
const triedWords = (invoice: { provider: string; kind: string }) =>
  invoice.provider === "manual" || invoice.kind === "estimate"
    ? `This ${invoice.kind === "estimate" ? "estimate" : "invoice"} is being sent, so it cannot be changed. Send it again to finish it.`
    : `${PROVIDER_NAMES[invoice.provider as keyof typeof PROVIDER_NAMES] ?? "The provider"} may already have this invoice, so it cannot be changed. Remove it and make a new one.`;

// The invoice as the member's own session reads it: row-level security applies the money rule (EN10), so one the member may not see is
// "not found".
const INVOICE_COLUMNS =
  "id, client_id, contact_id, opportunity_id, number, kind, status, provider, provider_invoice_id, provider_tried_at, total_cents, amount_paid_cents, description, due_on, title, terms, hosted_url, sent_at, deal_fee_id, lines, discount, discount_cents, coupon_id, coupon_code, coupon_cents, taxes, tax_inclusive, parent_invoice_id, split_plan, repeat_plan, installment_of, recurring_invoice_id, expires_on";
type InvoiceRow = {
  deal_fee_id: number | null; // the funding fee line it bills (EN191)
  id: number;
  client_id: number;
  contact_id: number | null;
  opportunity_id: number | null;
  number: string | null;
  kind: string;
  status: string;
  provider: string;
  provider_invoice_id: string | null;
  provider_tried_at: string | null;
  total_cents: number;
  amount_paid_cents: number;
  description: string | null;
  due_on: string | null;
  title: string | null;
  terms: string | null;
  hosted_url: string | null;
  sent_at: string | null;
  lines: Line[]; // Task 34b: empty for an invoice that is one total
  discount: Discount | null;
  discount_cents: number;
  coupon_id: number | null;
  coupon_code: string | null;
  coupon_cents: number;
  taxes: (TaxRate & { cents: number })[];
  tax_inclusive: boolean;
  parent_invoice_id: number | null; // a late fee's own invoice (Task 34b)
  split_plan: SplitPlanRow | null; // Task 35: paid in parts (its installments are invoices with installment_of = its id)
  repeat_plan: RepeatPlanRow | null; // Task 35: repeats once sent (a recurring_invoices rule)
  installment_of: number | null; // Task 35: one payment of that invoice
  recurring_invoice_id: number | null; // Task 35: made by a repeating invoice
  expires_on: string | null; // Task 36: an estimate's last valid day
};
// The plans as the database keeps them (private.invoices_plan_guard checks their shape)
export type SplitPlanRow = { deposit_bp?: number; count: number; first_due: string; every_days: number };
export type RepeatPlanRow = { frequency: RepeatRule["frequency"]; interval: number; send_days_before: number; max_count?: number; ends_on?: string };
const splitOf = (plan: SplitPlanRow) => ({ ...(plan.deposit_bp && { deposit: { percent_bp: plan.deposit_bp } }), count: plan.count, firstDue: plan.first_due, everyDays: plan.every_days });
async function readInvoice(supabase: Supabase, id: number): Promise<InvoiceRow> {
  const { data, error } = await supabase.from("invoices").select(INVOICE_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "read the invoice");
  if (!data) throw fail(NOT_FOUND);
  return data as InvoiceRow;
}

// The client's invoice defaults (payment_settings), with the column defaults when it has no row yet.
async function invoiceDefaults(supabase: Supabase, clientId: number) {
  const { data, error } = await supabase.from("payment_settings").select("invoice_due_days, invoice_title, invoice_terms, estimate_expiry_days").eq("client_id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the invoice settings");
  return { dueDays: data?.invoice_due_days ?? 30, title: data?.invoice_title ?? "Invoice", terms: data?.invoice_terms ?? null, estimateDays: data?.estimate_expiry_days ?? 30 };
}

// ---------------------------------------------------------------- invoices

const invoiceSchema = z.object({
  client_id: recordId(),
  contact_id: recordId("Choose a contact"),
  opportunity_id: recordId().nullish(),
  description: requiredText("Enter what it is for", 200),
  amount: dollars,
  due_on: optionalDay,
});

/** A draft invoice (Task 34a: nothing is sent and no provider is called until "Send"), its title and terms from the client's defaults and
 *  its due date the one typed, else today plus the default due-after days. A credit-repair client is refused (EN7); a funding client's
 *  needs the money power (EN10). The provider is the default's at the time of sending. */
export async function createInvoice(input: {
  client_id: number;
  contact_id: number;
  opportunity_id?: number | null;
  description: string;
  amount: string;
  due_on: string;
}): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(invoiceSchema, input);
    const client = await clientRow(supabase, data.client_id);
    await requireMoney(supabase, data.client_id, client.pack_key);
    const defaults = await invoiceDefaults(supabase, data.client_id);
    const db = scopedDb(createAdminSupabase(), data.client_id);
    const provider = await defaultProvider(db, client.pack_key);
    if (!provider) throw fail(await notConnected(db, client.pack_key)); // fail closed: never Manual in a provider's place
    const { data: row, error } = await db
      .insert("invoices", {
        contact_id: data.contact_id,
        opportunity_id: data.opportunity_id ?? null,
        provider: provider.key,
        status: "draft",
        kind: "invoice",
        total_cents: data.amount,
        due_on: data.due_on ?? addDays(localDate(new Date(), client.timezone), defaults.dueDays),
        description: data.description,
        title: defaults.title,
        terms: defaults.terms,
        created_by: userId,
      })
      .select("id")
      .single();
    if (error) throw dbFailure(error, "make the invoice");
    return { ok: true, data: { id: (row as { id: number }).id } };
  });
}

const editSchema = z.object({
  invoice_id: recordId(),
  description: requiredText("Enter what it is for", 200),
  amount: dollars,
  due_on: optionalDay,
  title: requiredText("Enter a title", 60),
  terms: optionalText(2000),
});

/** A draft changed (#5): only while nothing was sent to a provider for it (Stripe may hold one with these values otherwise). */
export async function editInvoice(input: { invoice_id: number; description: string; amount: string; due_on: string; title: string; terms?: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(editSchema, input);
    const invoice = await readInvoice(supabase, data.invoice_id);
    await requireMoney(supabase, invoice.client_id, await clientPack(supabase, invoice.client_id));
    if (invoice.installment_of) throw fail(PART_OF_PLAN); // C146, first as in saveInvoiceDraft and sendInvoice (C164 review m2)
    if (invoice.status !== "draft") throw fail("Only a draft can be changed. Copy this invoice to make a new draft.");
    if (invoice.provider_invoice_id || invoice.provider_tried_at)
      throw fail(triedWords(invoice));
    if (invoice.lines.length > 0) throw fail("Change it in the invoice editor."); // Task 34b review M-7: its lines are kept there
    const { data: rows, error } = await scopedDb(createAdminSupabase(), invoice.client_id)
      .update("invoices", { description: data.description, total_cents: data.amount, due_on: data.due_on, title: data.title, terms: data.terms ?? null })
      .eq("id", invoice.id)
      .eq("status", "draft")
      .is("provider_tried_at", null)
      .select("id");
    if (error) throw dbFailure(error, "save the invoice");
    if (!rows?.length) throw fail(CHANGED_MEANWHILE);
    return { ok: true, data: { id: invoice.id } };
  });
}

// ---------------------------------------------------------------- the invoice editor (Task 34b)

// Dollars as typed, $0 allowed (a free line), up to the largest total.
const price = z
  .string("Enter a price")
  .trim()
  .transform((text, ctx) => {
    const cents = toCents(text.replace(/^\$/, "").replaceAll(",", ""));
    if (cents === null || cents > MAX_VALUE_CENTS) ctx.issues.push({ code: "custom", message: "Enter a price like 150 or 150.50", input: text });
    return cents ?? 0;
  });
const lineSchema = z.object({
  description: requiredText("Enter what it is", 200),
  quantity: z.coerce.number("Enter a quantity").int("Enter a whole number").min(1, "Enter 1 to 9,999").max(9999, "Enter 1 to 9,999"),
  price,
  taxable: z.boolean(),
});
// Task 35: how it is paid. One payment; split into payments (an optional deposit percent, then a number of payments, the first due date
// and the days between); or repeat (every N weeks, months, years or days, an end by count or date, sent N days before each due date).
const whole = (min: number, max: number, message: string) =>
  z.union([z.string(), z.number()]).transform((value, ctx) => {
    const text = String(value).trim();
    if (!/^\d{1,4}$/.test(text) || Number(text) < min || Number(text) > max) ctx.issues.push({ code: "custom", message, input: value });
    return Number(text);
  });
const planSchema = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("one") }),
    z.object({
      kind: z.literal("split"),
      deposit: z.string().trim().max(10), // a percent, or blank for no deposit
      count: whole(1, MAX_INSTALLMENTS - 1, `Enter 1 to ${MAX_INSTALLMENTS - 1} payments`),
      first_due: z.string().trim().refine((t) => isDay(t), "Choose the first due date"),
      every_days: whole(1, 365, "Enter 1 to 365 days"),
    }),
    z.object({
      kind: z.literal("repeat"),
      frequency: z.enum(["weekly", "monthly", "yearly", "every_n_days"], "Choose how often"),
      interval: whole(1, 365, "Enter 1 to 365"),
      ends: z.enum(["never", "after", "on"], "Choose when it ends"),
      max_count: z.string().trim().max(5),
      ends_on: z.string().trim().max(10),
      send_days_before: whole(0, 60, "Enter 0 to 60 days"),
    }),
  ],
  "Choose how it is paid",
);
export type PlanInput =
  | { kind: "one" }
  | { kind: "split"; deposit: string; count: string; first_due: string; every_days: string }
  | { kind: "repeat"; frequency: RepeatRule["frequency"]; interval: string; ends: "never" | "after" | "on"; max_count: string; ends_on: string; send_days_before: string };

const draftSchema = z
  .object({
    client_id: recordId(),
    invoice_id: recordId().nullish(),
    contact_id: recordId("Choose a contact"),
    opportunity_id: recordId().nullish(),
    lines: z.array(lineSchema, "Add a line").min(1, "Add a line").max(100, "Use 100 lines or fewer"),
    discount_kind: z.enum(["none", "percent", "fixed"], "Choose a discount"),
    discount_value: z.string().trim().max(20),
    coupon_code: z.string().trim().max(40),
    tax_labels: z.array(z.string().max(40)).max(10),
    tax_inclusive: z.boolean(),
    due_on: optionalDay,
    title: requiredText("Enter a title", 60),
    terms: optionalText(2000),
    plan: planSchema.optional(),
    kind: z.enum(["invoice", "estimate"], "Choose an invoice or an estimate").default("invoice"), // Task 36
    expires_on: optionalDay.optional(), // Task 36: an estimate's last valid day (left out: blank)
    deposit: z.boolean().default(false), // Task 101: a deposit taken as its own invoice (one payment, never an estimate)
  })
  .transform((data, ctx) => {
    // "10" or "12.5" percent is 1000 or 1250 basis points (two decimals at most, read as cents are); an amount is dollars
    const typed = toCents(data.discount_value.replace(/^\$/, "").replace(/%$/, "").replaceAll(",", "").trim());
    let discount: Discount | null = null;
    if (data.discount_kind === "percent") {
      if (typed === null || typed < 1 || typed > 10_000) ctx.issues.push({ code: "custom", path: ["discount_value"], message: "Enter a percent from 0.01 to 100", input: data.discount_value });
      else discount = { kind: "percent", bp: typed };
    } else if (data.discount_kind === "fixed") {
      if (typed === null || typed < 1 || typed > MAX_VALUE_CENTS) ctx.issues.push({ code: "custom", path: ["discount_value"], message: "Enter an amount like 20 or 20.50", input: data.discount_value });
      else discount = { kind: "fixed", cents: typed };
    }
    return { ...data, discount };
  });
export type InvoiceDraftInput = {
  client_id: number;
  invoice_id?: number | null;
  contact_id: number;
  opportunity_id?: number | null;
  lines: { description: string; quantity: string | number; price: string; taxable: boolean }[];
  discount_kind: "none" | "percent" | "fixed";
  discount_value: string;
  coupon_code: string;
  tax_labels: string[];
  tax_inclusive: boolean;
  due_on: string;
  title: string;
  terms?: string;
  plan?: PlanInput;
  kind?: "invoice" | "estimate"; // Task 36: an estimate (blank: an invoice)
  expires_on?: string; // Task 36: an estimate's last valid day (blank: today plus the client's default days)
  deposit?: boolean; // Task 101: a deposit taken as its own invoice
};

const COUPON_COLUMNS = "id, code, kind, value, active, starts_on, ends_on, max_redemptions, limit_per_contact, duration, duration_months";
type CouponRow = Coupon & { id: number; code: string; duration: "once" | "forever" | "months"; duration_months: number | null };
const COUPON_NOT_FOUND = "No coupon has that code.";
const COUPON_CANNOT = "This coupon cannot be used now: it is off, out of date, or used up.";

// The coupon by its typed code, as the member's session reads it (the money rule: a funding client's coupons only with the money power).
async function findCoupon(supabase: Supabase, clientId: number, typed: string): Promise<CouponRow> {
  const code = couponCode(typed);
  if (!code) throw invalid({ coupon_code: COUPON_NOT_FOUND });
  const { data, error } = await supabase.from("coupons").select(COUPON_COLUMNS).eq("client_id", clientId).eq("code", code).maybeSingle();
  if (error) throw dbFailure(error, "read the coupon");
  if (!data) throw invalid({ coupon_code: COUPON_NOT_FOUND });
  return data as CouponRow;
}

// Its uses that count (not on a void invoice, nor on a declined or expired estimate, Task 36 review I-3), in all and by this contact, for the
// editor's check before saving; coupon_redeem decides.
async function couponUses(supabase: Supabase, couponId: number, contactId: number, invoiceId: number | null) {
  const count = async (contact: boolean) => {
    let query = supabase.from("coupon_redemptions").select("id, invoices!inner(status)", { count: "exact", head: true }).eq("coupon_id", couponId).not("invoices.status", "in", "(void,declined,expired)");
    if (contact) query = query.eq("contact_id", contactId);
    if (invoiceId) query = query.neq("invoice_id", invoiceId);
    const { count: n, error } = await query;
    if (error) throw dbFailure(error, "read the coupon's uses");
    return n ?? 0;
  };
  return { redemptions: await count(false), contactRedemptions: await count(true) };
}

/** A coupon as the editor shows it; duration: how long it lasts on a repeating invoice (Task 35). */
export type CouponFacts = { id: number; code: string; kind: "percent" | "fixed"; value: number; duration: "once" | "forever" | "months"; duration_months: number | null };

/** "Apply" in the editor: the coupon behind a typed code, when it can be used for this contact today (the client's local day). */
export async function checkCoupon(input: { client_id: number; contact_id: number; code: string; invoice_id?: number | null }): Promise<ActionResult<CouponFacts>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ client_id: recordId(), contact_id: recordId(), code: z.string().max(40), invoice_id: recordId().nullish() }), input);
    const client = await clientRow(supabase, data.client_id);
    await requireMoney(supabase, data.client_id, client.pack_key);
    const coupon = await findCoupon(supabase, data.client_id, data.code);
    const uses = await couponUses(supabase, coupon.id, data.contact_id, data.invoice_id ?? null);
    if (!couponApplies(coupon, { today: localDate(new Date(), client.timezone), ...uses })) throw invalid({ coupon_code: COUPON_CANNOT });
    return { ok: true, data: { id: coupon.id, code: coupon.code, kind: coupon.kind, value: coupon.value, duration: coupon.duration, duration_months: coupon.duration_months } };
  });
}

export type EditorOptions = {
  taxRates: TaxRate[];
  items: { id: number; name: string; unit_cents: number; taxable: boolean }[];
  dueDays: number;
  title: string;
  terms: string | null;
  lateFee: LateFeePolicy | null; // Task 35 (34b carry): the policy the editor says the customer is told
  timezone: string; // the client's, for the plan's dates
  estimateDays: number; // Task 36: how long an estimate is valid by default
};

/** What the invoice editor offers when it opens: the client's tax rates, saved items and invoice defaults (members who reach the
 *  client's invoices). */
export async function invoiceEditorOptions(input: { client_id: number }): Promise<ActionResult<EditorOptions>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ client_id: recordId() }), input);
    const client = await clientRow(supabase, data.client_id);
    await requireMoney(supabase, data.client_id, client.pack_key);
    const [settings, items] = await Promise.all([
      supabase.from("payment_settings").select("tax_rates, invoice_due_days, invoice_title, invoice_terms, late_fee, estimate_expiry_days").eq("client_id", data.client_id).maybeSingle(),
      supabase.from("invoice_items").select("id, name, unit_cents, taxable").eq("client_id", data.client_id).order("name").limit(500),
    ]);
    if (settings.error) throw dbFailure(settings.error, "read the payment settings");
    if (items.error) throw dbFailure(items.error, "read the saved items");
    return {
      ok: true,
      data: {
        taxRates: (settings.data?.tax_rates ?? []) as TaxRate[],
        items: items.data ?? [],
        dueDays: settings.data?.invoice_due_days ?? 30,
        title: settings.data?.invoice_title ?? "Invoice",
        terms: settings.data?.invoice_terms ?? null,
        lateFee: (settings.data?.late_fee as LateFeePolicy | null) ?? null,
        timezone: client.timezone,
        estimateDays: settings.data?.estimate_expiry_days ?? 30,
      },
    };
  });
}

// One line as the database keeps it.
const keptLine = (line: { description: string; quantity: number; price: number; taxable: boolean }): Line => ({ description: line.description, quantity: line.quantity, unit_cents: line.price, taxable: line.taxable });
// What the invoice is for, in the messages and the lists: its first line, and how many more.
const forWords = (lines: Line[]) => {
  const more = lines.length > 1 ? ` and ${lines.length - 1} more` : "";
  return `${lines[0]!.description.slice(0, 200 - more.length)}${more}`;
};

// The money columns of an invoice from its parts (private.invoices_money_guard checks they add up).
function moneyColumns(lines: Line[], discount: Discount | null, coupon: CouponRow | null, taxes: TaxRate[], taxInclusive: boolean) {
  const totals = invoiceTotals({ lines, discount, coupon: coupon ? couponDiscount(coupon) : null, taxes, taxInclusive });
  return {
    totals,
    columns: {
      lines,
      subtotal_cents: totals.subtotal,
      discount: discount as Json | null,
      discount_cents: totals.discount,
      coupon_id: coupon?.id ?? null,
      coupon_code: coupon?.code ?? null,
      coupon_cents: totals.coupon,
      taxes: totals.taxes,
      tax_cents: totals.tax,
      tax_inclusive: taxInclusive,
      total_cents: totals.total,
      description: forWords(lines),
    },
  };
}

/**
 * The invoice editor's Save (Task 34b): a new draft for the contact, or a draft changed while nothing reached a provider for it. Lines
 * (what, quantity, price, taxed), the invoice discount, a coupon by its code, the client's tax rates chosen by name, prices that include
 * tax, the due date (blank: today plus the default days), title and terms. The totals are worked out here with invoice-math (the editor
 * shows the same while typing) and the database refuses parts that do not add up. A coupon new to the invoice is used through
 * coupon_redeem in the member's name (the coupon row locked, so two uses at the limit make one); when it was used up meanwhile, the draft
 * is saved without it and couponDropped says so. A coupon taken off frees its use. Members who reach the client's invoices (the money rule
 * EN10); a credit-repair client is refused (EN7).
 */
export async function saveInvoiceDraft(input: InvoiceDraftInput): Promise<ActionResult<{ id: number; number: string; total_cents: number; couponDropped: boolean }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(draftSchema, input);
    const client = await clientRow(supabase, data.client_id);
    await requireMoney(supabase, data.client_id, client.pack_key);
    const before = data.invoice_id ? await readInvoice(supabase, data.invoice_id) : null;
    if (before) {
      if (before.client_id !== data.client_id || before.contact_id !== data.contact_id || before.kind !== data.kind) throw fail(NOT_FOUND);
      if (before.installment_of) throw fail(PART_OF_PLAN);
      if (before.status !== "draft") throw fail("Only a draft can be changed. Copy this invoice to make a new draft.");
      if (before.provider_invoice_id || before.provider_tried_at)
        throw fail(triedWords(before));
    } else {
      const { data: contact, error } = await supabase.from("contacts").select("client_id").eq("id", data.contact_id).maybeSingle();
      if (error) throw dbFailure(error, "read the contact");
      if (!contact || contact.client_id !== data.client_id) throw invalid({ contact_id: "Choose a contact" });
      if (data.opportunity_id) {
        const { data: deal, error: dealError } = await supabase.from("opportunities").select("contact_id").eq("id", data.opportunity_id).maybeSingle();
        if (dealError) throw dbFailure(dealError, "read the deal");
        if (!deal || deal.contact_id !== data.contact_id) throw invalid({ opportunity_id: "Choose one of this contact's deals" });
      }
    }

    const { data: settings, error: settingsError } = await supabase.from("payment_settings").select("tax_rates, invoice_due_days, estimate_expiry_days").eq("client_id", data.client_id).maybeSingle();
    if (settingsError) throw dbFailure(settingsError, "read the payment settings");
    const rates = ((settings?.tax_rates ?? []) as TaxRate[]).filter((rate) => data.tax_labels.includes(rate.label));
    if (before?.deal_fee_id && data.tax_labels.length > 0) throw invalid({ tax_labels: "A fee invoice is not taxed." }); // review I-4
    if (rates.length !== new Set(data.tax_labels).size) throw invalid({ tax_labels: "Choose from this client's tax rates. Reload the page to see them." });

    const held = await heldCoupons(supabase, before);
    let coupon: CouponRow | null = null;
    if (data.coupon_code) {
      coupon = await findCoupon(supabase, data.client_id, data.coupon_code);
      if (!held.includes(coupon.id)) {
        const uses = await couponUses(supabase, coupon.id, data.contact_id, before?.id ?? null);
        if (!couponApplies(coupon, { today: localDate(new Date(), client.timezone), ...uses })) throw invalid({ coupon_code: COUPON_CANNOT });
      }
    }

    const lines = data.lines.map(keptLine);
    if (money0(lines, data.discount, coupon, rates, data.tax_inclusive) > MAX_VALUE_CENTS) throw invalid({ lines: "The total is more than $1,000,000,000.00. Split it into two invoices." });
    // review I-3: a coupon new to this invoice is written only once its use is recorded (coupon_redeem, below); one it already holds stays
    const kept = coupon && held.includes(coupon.id) ? coupon : null;
    let money = moneyColumns(lines, data.discount, kept, rates, data.tax_inclusive);
    const db = scopedDb(createAdminSupabase(), data.client_id);
    const today = localDate(new Date(), client.timezone);
    const typedDue = data.due_on ?? addDays(today, settings?.invoice_due_days ?? 30);
    // Task 36: an estimate has no due date, but a last valid day; it is paid in one payment or the split it names (counted from the day
    // it is accepted), never repeated
    const estimate = data.kind === "estimate";
    if (estimate && data.plan?.kind === "repeat") throw invalid({ plan: "An estimate is paid in one payment or split into payments." });
    const expires = estimate ? (data.expires_on ?? addDays(today, settings?.estimate_expiry_days ?? 30)) : null;
    if (expires && expires < today) throw invalid({ expires_on: "Choose a day from today on." });
    // Task 35: how it is paid (a split invoice has no due date of its own: each payment has one)
    const plans = planColumns(data.plan, money0(lines, data.discount, coupon, rates, data.tax_inclusive), before, typedDue, today);
    const due = plans.split_plan || estimate ? null : typedDue;
    // Task 101: only an invoice paid in one payment is a deposit of its own (a split invoice's parts are read as part payments)
    const deposit = data.deposit && !estimate && !plans.split_plan && !plans.repeat_plan;
    let id: number;
    let number: string;
    if (before) {
      const { data: rows, error } = await db
        .update("invoices", { ...money.columns, ...plans, due_on: due, expires_on: expires, title: data.title, terms: data.terms ?? null, deposit })
        .eq("id", before.id)
        .eq("status", "draft")
        .is("provider_tried_at", null)
        .select("id, number");
      if (error) throw dbFailure(error, "save the invoice");
      if (!rows?.length) throw fail(changedWords(data.kind)); // an estimate says so (C142 i)
      ({ id, number } = rows[0] as { id: number; number: string });
      // a coupon taken off or changed frees its use on this invoice
      const freed = held.filter((couponId) => couponId !== kept?.id);
      if (freed.length) {
        const { error: freeError } = await db.delete("coupon_redemptions").eq("invoice_id", id).in("coupon_id", freed);
        if (freeError) throw dbFailure(freeError, "take off the coupon");
      }
    } else {
      const provider = await defaultProvider(db, client.pack_key);
      if (!provider) throw fail(await notConnected(db, client.pack_key)); // fail closed: never Manual in a provider's place
      const { data: row, error } = await db
        .insert("invoices", {
          ...money.columns,
          ...plans,
          contact_id: data.contact_id,
          opportunity_id: data.opportunity_id ?? null,
          provider: provider.key,
          status: "draft",
          kind: data.kind,
          due_on: due,
          expires_on: expires,
          deposit,
          title: data.title,
          terms: data.terms ?? null,
          created_by: userId,
        })
        .select("id, number")
        .single();
      if (error) throw dbFailure(error, "make the invoice");
      ({ id, number } = row as { id: number; number: string });
    }

    // the draft is saved; now the coupon's use, and only once it is recorded, the coupon on the invoice. Used up meanwhile, or the call
    // failed: the draft stays without it (couponDropped), and saving it again tries again (the use is then found and kept)
    let couponDropped = false;
    if (coupon && !kept) {
      let used = false;
      try {
        const { data: answer, error } = await supabase.rpc("coupon_redeem", { p_coupon_id: coupon.id, p_contact_id: data.contact_id, p_invoice_id: id });
        if (error) console.error("invoice: coupon not used", { code: error.code, clientId: data.client_id });
        used = !error && answer === true;
      } catch {
        console.error("invoice: coupon not used", { code: "UNREACHABLE", clientId: data.client_id });
      }
      // Task 92-5 (C91): an answer lost after the use was recorded: the use is found, so the coupon goes on. Fix round 2 (re-review R-4): a
      // failed check leaves the coupon off (couponDropped, which the editor says) and returns the draft's id, so the next Save changes this
      // same draft and finds the use; a send frees a use the draft does not carry (claimDraft)
      if (!used) {
        const { data: use, error } = await supabase.from("coupon_redemptions").select("id").eq("invoice_id", id).eq("coupon_id", coupon.id).maybeSingle();
        if (error) console.error("invoice: coupon use not checked", { code: error.code, clientId: data.client_id });
        used = !error && !!use;
      }
      if (used) {
        money = moneyColumns(lines, data.discount, coupon, rates, data.tax_inclusive);
        const { data: rows, error } = await db.update("invoices", money.columns).eq("id", id).eq("status", "draft").is("provider_tried_at", null).select("id");
        if (error) throw dbFailure(error, "put the coupon on the invoice");
        if (!rows?.length) {
          // sent (or started at the provider) meanwhile from another tab. Fix round 1 (I-1): the use is freed only when the invoice went
          // without this coupon; another save of the same draft may have put it on (coupon_redeem answers true for a use already recorded),
          // and then the use is that invoice's. The coupon on it no longer changes: only a draft not yet tried at a provider is saved.
          const { data: went, error: readError } = await db.select("invoices", "coupon_id").eq("id", id).maybeSingle();
          if (readError) throw dbFailure(readError, "take off the coupon");
          if ((went as { coupon_id: number | null } | null)?.coupon_id !== coupon.id) {
            const { error: freeError } = await db.delete("coupon_redemptions").eq("invoice_id", id).eq("coupon_id", coupon.id);
            if (freeError) throw dbFailure(freeError, "take off the coupon");
          }
          throw fail(changedWords(data.kind));
        }
      } else couponDropped = true;
    }
    return { ok: true, data: { id, number, total_cents: money.totals.total, couponDropped } };
  });
}

// The plan columns from the editor's "How it is paid" (Task 35), checked: a split into 2 to 24 payments of at least $0.01 each; a repeat
// whose end is after its second invoice. A late fee or a repeating invoice's own invoice is one payment; a fee invoice is never repeated.
function planColumns(plan: z.output<typeof planSchema> | undefined, totalCents: number, before: InvoiceRow | null, dueOn: string, today: string): { split_plan: SplitPlanRow | null; repeat_plan: RepeatPlanRow | null } {
  if (!plan || plan.kind === "one") return { split_plan: null, repeat_plan: null };
  if (before?.parent_invoice_id || before?.recurring_invoice_id) throw invalid({ plan: "A late fee, or an invoice a repeating invoice made, is paid in one payment." });
  if (plan.kind === "split") {
    let bp: number | undefined;
    if (plan.deposit) {
      const typed = toCents(plan.deposit.replace(/%$/, "").trim());
      if (typed === null || typed < 1 || typed > 9900) throw invalid({ "plan.deposit": "Enter a deposit from 0.01% to 99%, or clear it" });
      bp = typed;
    }
    const split = { ...(bp && { deposit_bp: bp }), count: plan.count, first_due: plan.first_due, every_days: plan.every_days };
    const problem = splitProblem(totalCents, splitOf(split));
    if (problem) throw invalid({ plan: problem });
    return { split_plan: split, repeat_plan: null };
  }
  if (before?.deal_fee_id) throw invalid({ plan: "A fee invoice is not repeated." });
  // review M-3: a repeat starting in the past would bill the periods gone by; review M-2: sent a whole period ahead, several at once
  if (dueOn < today) throw invalid({ due_on: "Choose a first due date from today on." });
  const period = periodDays(plan);
  if (plan.send_days_before >= period) {
    const every = plan.frequency === "monthly" ? (plan.interval === 1 ? "month" : `${plan.interval} months`) : plan.frequency === "yearly" ? (plan.interval === 1 ? "year" : `${plan.interval} years`) : `${period} days`;
    throw invalid({ "plan.send_days_before": `Send each one fewer than ${period} days before it is due: it repeats every ${every}.` });
  }
  let max: number | undefined;
  let endsOn: string | undefined;
  const second = issueDate({ frequency: plan.frequency, interval: plan.interval, anchor: dueOn }, 1);
  if (plan.ends === "after") {
    max = /^\d{1,3}$/.test(plan.max_count) ? Number(plan.max_count) : 0;
    if (max < 2 || max > 120) throw invalid({ "plan.max_count": "Enter 2 to 120 invoices" });
  } else if (plan.ends === "on") {
    if (!isDay(plan.ends_on)) throw invalid({ "plan.ends_on": "Choose the last day" });
    if (plan.ends_on < second) throw invalid({ "plan.ends_on": `Choose a day on or after ${second}, when the second invoice is due` });
    endsOn = plan.ends_on;
  }
  return { split_plan: null, repeat_plan: { frequency: plan.frequency, interval: plan.interval, send_days_before: plan.send_days_before, ...(max && { max_count: max }), ...(endsOn && { ends_on: endsOn }) } };
}

const money0 = (lines: Line[], discount: Discount | null, coupon: CouponRow | null, rates: TaxRate[], inclusive: boolean) =>
  invoiceTotals({ lines, discount, coupon: coupon ? couponDiscount(coupon) : null, taxes: rates, taxInclusive: inclusive }).total;

// The coupons whose use is recorded for this draft (coupon_redemptions, review I-3): a coupon is held only once its use counts.
async function heldCoupons(supabase: Supabase, invoice: InvoiceRow | null): Promise<number[]> {
  if (!invoice) return [];
  const { data, error } = await supabase.from("coupon_redemptions").select("coupon_id").eq("invoice_id", invoice.id);
  if (error) throw dbFailure(error, "read the invoice's coupon");
  return (data ?? []).map((row) => row.coupon_id);
}

/** A new draft with the same contact, deal, line, title and terms (#5); its due date is today plus the default due-after days. Task 92-5
 *  (C97): an estimate (any state: an expired or declined one is sent again this way) is copied into a new draft estimate, valid from today
 *  for the client's default days. */
export async function copyInvoice(input: { invoice_id: number }): Promise<ActionResult<{ id: number; number: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ invoice_id: recordId() }), input);
    const invoice = await readInvoice(supabase, data.invoice_id);
    const client = await clientRow(supabase, invoice.client_id);
    await requireMoney(supabase, invoice.client_id, client.pack_key);
    if (invoice.kind !== "invoice" && invoice.kind !== "estimate") throw fail("Only an invoice or an estimate can be copied.");
    if (invoice.installment_of) throw fail(PART_OF_PLAN);
    // EN191 (review I1): a fee's invoice is copied through fee_invoice, so the copy bills the same fee line and its payment marks the fee
    // paid; fee_invoice allows it only once the fee's own invoice is void (never two live invoices for one fee)
    if (invoice.deal_fee_id) {
      const { data: id, error } = await supabase.rpc("fee_invoice", { p_fee_id: invoice.deal_fee_id, p_due_on: null as unknown as string });
      if (error?.code === "22023") throw fail(feeWords(error.message));
      if (error) throw dbFailure(error, "copy the invoice");
      const { data: made, error: readError } = await supabase.from("invoices").select("number").eq("id", id as number).single();
      if (readError) throw dbFailure(readError, "read the copy");
      return { ok: true, data: { id: id as number, number: made.number ?? "" } };
    }
    const defaults = await invoiceDefaults(supabase, invoice.client_id);
    const db = scopedDb(createAdminSupabase(), invoice.client_id);
    const provider = await defaultProvider(db, client.pack_key);
    if (!provider) throw fail(await notConnected(db, client.pack_key));
    // Task 34b: the lines, discount and taxes go with it; a coupon does not (it is used again only when typed again)
    const money =
      invoice.lines.length > 0
        ? moneyColumns(invoice.lines, invoice.discount, null, invoice.taxes.map(({ label, rate_ppm }) => ({ label, rate_ppm })), invoice.tax_inclusive).columns
        : { total_cents: invoice.total_cents, description: invoice.description };
    const { data: row, error } = await db
      .insert("invoices", {
        ...money,
        contact_id: invoice.contact_id,
        opportunity_id: invoice.opportunity_id,
        provider: provider.key,
        status: "draft",
        kind: invoice.kind,
        ...(invoice.kind === "estimate"
          ? { due_on: null, expires_on: addDays(localDate(new Date(), client.timezone), defaults.estimateDays) }
          : { due_on: addDays(localDate(new Date(), client.timezone), defaults.dueDays) }),
        title: invoice.title ?? defaults.title,
        terms: invoice.terms,
        created_by: userId,
      })
      .select("id, number")
      .single();
    if (error) throw dbFailure(error, "copy the invoice");
    const made = row as { id: number; number: string };
    return { ok: true, data: { id: made.id, number: made.number } };
  });
}

/** A draft removed by an owner or admin (Task 26 N2): one never sent, or a provider invoice that never finished. A draft the provider made
 *  is voided there first, so its page stops taking payment. */
export async function removeDraftInvoice(input: { invoice_id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ invoice_id: recordId() }), input);
    const read = await readInvoice(supabase, data.invoice_id);
    await requireClientAdmin(supabase, userId, read.client_id);
    if (read.status !== "draft") throw fail("Only a draft can be removed. Void an invoice that was sent.");
    if (read.deal_fee_id) throw fail(FEE_DRAFT); // EN191 (review I1): the fee keeps a true record; invoice_remove_draft refuses it too
    if (read.parent_invoice_id) throw fail(LATE_FEE_DRAFT); // Task 34b review I-2: removed, the next run would make it again
    if (read.installment_of) throw fail(PART_OF_PLAN);
    const db = scopedDb(createAdminSupabase(), read.client_id);
    // Task C174 (C170): the draft's lease is taken before the provider is asked (a send's live lease: BEING_SENT) and ended after, so no
    // send claims the draft while it is voided there or removed; invoice_remove_draft refuses any other live lease under its lock
    const claim = await claimDraft(db, read, read.provider, INVOICE_COLUMNS, null);
    const invoice = claim.invoice;
    try {
      if (invoice.provider_invoice_id) await voidAtProvider(db, invoice);
      // Task 35: a split draft's installments made at the provider are voided there first (they go with it); a repeat never started goes too
      for (const part of invoice.split_plan ? await installmentsOf(supabase, invoice.id) : []) if (part.provider_invoice_id) await voidAtProvider(db, part);
      if (invoice.repeat_plan) {
        const { error: ruleError } = await db.delete("recurring_invoices").eq("source_invoice_id", invoice.id).eq("active", false);
        if (ruleError) throw dbFailure(ruleError, "remove the draft");
      }
      // ponytail: a draft whose provider call was cut off before Stripe answered (provider_tried_at, no id) may have an unsent invoice at
      // Stripe that nobody holds the page of; it is left there (Stripe never emails it: auto_advance is off)
      const { error } = await db.rpc("invoice_remove_draft", { p_invoice_id: invoice.id, p_actor: userId, p_lease: claim.until });
      if (error?.code === "22023" && [FEE_DRAFT, LATE_FEE_DRAFT, BEING_SENT].includes(error.message)) throw fail(error.message);
      if (error) throw dbFailure(error, "remove the draft");
      return { ok: true, data: { id: invoice.id } };
    } finally {
      await claim.release(); // a claim of its own (nothing was at a provider) is let go, so a draft not removed is as it was
      await claim.end();
    }
  });
}

/** An unpaid draft or open invoice voided (#5): at its provider first (a Stripe invoice is voided there, a payment link turned off), then
 *  here, which ends the overdue sweep and the chaser (invoice.voided). Any member who reaches the invoice's money. */
export async function voidInvoice(input: { invoice_id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ invoice_id: recordId() }), input);
    const read = await readInvoice(supabase, data.invoice_id);
    await requireMoney(supabase, read.client_id, await clientPack(supabase, read.client_id));
    if (read.status === "void") return { ok: true, data: { id: read.id } };
    if (read.amount_paid_cents > 0) throw fail("This invoice has a payment on it, so it cannot be voided. Remove or refund the payment first.");
    if (!["draft", "open"].includes(read.status)) throw fail("This invoice is paid or closed.");
    if (read.installment_of) throw fail(PART_OF_PLAN); // Task 35: the plan is voided whole, never one payment of it
    const db = scopedDb(createAdminSupabase(), read.client_id);
    // Task C174 (C170): a draft's lease is taken before the provider is asked and ended after, as Remove does (an open invoice has none)
    const claim = read.status === "draft" ? await claimDraft(db, read, read.provider, INVOICE_COLUMNS, null) : null;
    const invoice = claim?.invoice ?? read;
    try {
      if (invoice.provider_invoice_id) await voidAtProvider(db, invoice);
      // Task 35: a split invoice's payments are voided first, at the provider and here (none has a payment: the parent's amount paid is theirs)
      for (const part of invoice.split_plan ? await installmentsOf(supabase, invoice.id) : []) {
        if (part.status === "void") continue;
        if (part.provider_invoice_id) await voidAtProvider(db, part);
        const { data: done, error: partError } = await db.rpc("invoice_void", { p_invoice_id: part.id, p_actor: userId });
        if (partError) throw dbFailure(partError, "void the invoice");
        if (!done) throw fail("One of its payments has a payment on it, so it cannot be voided. Remove or refund the payment first.");
      }
      const { data: voided, error } = await db.rpc("invoice_void", { p_invoice_id: invoice.id, p_actor: userId });
      if (error) throw dbFailure(error, "void the invoice");
      if (!voided) {
        // review M1: the database did not void it (a payment came in meanwhile, or it was closed): say what it is now
        const now = await readInvoice(supabase, invoice.id);
        if (now.status === "void") return { ok: true, data: { id: invoice.id } };
        if (now.amount_paid_cents > 0) throw fail("This invoice has a payment on it, so it cannot be voided. Remove or refund the payment first.");
        throw fail("This invoice is paid or closed.");
      }
      return { ok: true, data: { id: invoice.id } };
    } finally {
      await claim?.release(); // a claim of its own (nothing was at a provider) is let go: a voided draft keeps no tried time it never had
      await claim?.end();
    }
  });
}

// The provider's own invoice voided, or its payment link turned off. Refused by the provider: the invoice stays as it is, in words.
async function voidAtProvider(db: Db, invoice: InvoiceRow) {
  const key = invoice.provider as (typeof PAYMENT_PROVIDERS)[number];
  const provider = paymentProvider(key);
  const name = PROVIDER_NAMES[key] ?? "The provider";
  const call = invoice.kind === "payment_link" ? provider?.deactivateLink : provider?.voidInvoice;
  if (!provider || !call) throw fail(`${name} cannot void this here. Void it in ${name}; it closes here when ${name} says so.`);
  try {
    if (invoice.kind === "payment_link") await provider.deactivateLink!({ clientId: invoice.client_id, db }, invoice.provider_invoice_id!);
    else await provider.voidInvoice!({ clientId: invoice.client_id, db }, invoice.provider_invoice_id!, `invoice:${invoice.client_id}:${invoice.id}`);
  } catch (failure) {
    const code = failure instanceof ProviderError ? failure.code : "UNEXPECTED";
    console.error("invoice: not voided at the provider", { code, clientId: invoice.client_id, invoiceId: invoice.id });
    if (code === "CONNECTION_MISSING" || code === "STRIPE_DEAUTHORIZED" || code === "STRIPE_DISCONNECTING")
      throw fail(`${name} is not connected, so this cannot be voided there. Connect it again on the Connections page, or void it in ${name}.`);
    throw fail(`${name} did not void this. Please try again, or void it in ${name}.`);
  }
}

// ---------------------------------------------------------------- sending an invoice (#3, #5)

const sendSchema = z.object({ invoice_id: recordId(), channel: z.enum(["sms", "email"], "Choose text or email"), request_id: z.uuid("Open the form again") });
const PLAN_BY_EMAIL = "A payment plan or a repeating invoice of this client is sent by email."; // the funding offer policy: never by text

/**
 * "Send" and "Send again": the customer's /i/ link by text or email through the send gate (Task 38's one-off path). A draft is first made
 * at the client's default provider when that provider hosts invoices (Stripe: its page becomes the invoice's pay button), then opened;
 * sent_at is set the first time (invoice.sent). The link is the invoice's one link, so sending again sends the same link. The message is
 * checked (copy rules, placeholders, content gate, length, sender) before any provider call; a refusal after it leaves the invoice as it
 * was. A funding client's stored copy leaves out the amount (EN10); every stored copy masks the link (EN14).
 * Task 35: a split draft is first split into its installments (invoice_installments_make, in the member's name), each made at the provider
 * (its own Pay button on every provider); the message names the plan and links the parent's page, which lists them; once it went, each
 * installment is opened and counted as sent (its own reminder), then the parent. A repeating draft's rule is kept (off) before the message
 * and turned on once it went. A funding client's plan goes by email only (the funding offer policy).
 */
export async function sendInvoice(input: { invoice_id: number; channel: "sms" | "email"; request_id: string }): Promise<ActionResult<{ message_id: number; status: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(sendSchema, input);
    const read = await readInvoice(supabase, data.invoice_id);
    await refuseDemo(supabase, read.client_id);
    const client = await clientRow(supabase, read.client_id);
    await requireMoney(supabase, read.client_id, client.pack_key);
    if (read.kind !== "invoice") throw fail("Only an invoice can be sent from here.");
    if (read.installment_of) throw fail(PART_OF_PLAN);
    if (!["draft", "open", "partially_paid"].includes(read.status)) throw fail("This invoice is paid or closed.");
    if (read.contact_id === null) throw fail("This invoice has no contact to send it to.");
    const statusOnly = isStatusOnly(client.pack_key);
    const to = await recipientOf(supabase, read.contact_id);
    const db = scopedDb(createAdminSupabase(), read.client_id);

    // a draft not yet at a provider is made there first (on the default provider at the time of sending; nothing reached one before)
    const toHost = read.status === "draft" && !read.provider_invoice_id;
    const provider = toHost ? await defaultProvider(db, client.pack_key) : null;
    if (toHost) {
      if (!provider) throw fail(await notConnected(db, client.pack_key));
      if (provider.key !== "manual" && !provider.createInvoice) throw fail(NOT_CONNECTED);
      if (read.provider_tried_at && provider.key !== read.provider)
        throw fail(`This draft was started on ${PROVIDER_NAMES[read.provider as keyof typeof PROVIDER_NAMES] ?? "another provider"}. Remove it and make a new one.`);
    }
    // Task 92-5 fix round 1 (review M-5, Ruling EN250): the draft is claimed first, and everything sent is worked out from the row the claim
    // returned, never from the first read. Until something reached a provider (Manual: until its message went, or its installments were
    // made), a refusal lets the claim go, so the draft can be changed again; from then on (noReturn), only the coupon that goes out keeps
    // a use (re-review R-3). Task C166: every draft is claimed with a lease (one made at the provider and not yet opened too), so a second
    // Send while this one runs sends nothing; the message goes under the claim's request id (a lapsed claim's message is never sent twice).
    const claim = read.status === "draft" ? await claimDraft(db, read, provider?.key ?? read.provider, INVOICE_COLUMNS, data.request_id) : null;
    const invoice = claim?.invoice ?? read;
    let letGo = !!claim;
    const release = async () => {
      if (letGo) await claim!.release();
    };
    const noReturn = async () => {
      if (!letGo) return;
      letGo = false;
      await claim!.keep();
    };
    try {
      if (statusOnly && data.channel === "sms" && (invoice.split_plan || invoice.repeat_plan)) throw fail(PLAN_BY_EMAIL);
      if (staleRepeat(invoice, client.timezone)) throw fail(FIRST_DUE_PASSED);
      // the plan in words on its first send (sent again, the page shows what is left of it)
      const parts = invoice.split_plan && toHost ? splitInstallments(invoice.total_cents, splitOf(invoice.split_plan)) : null;
      const plan = parts ? planWords(parts.length, parts[0]!) : undefined;
      const payable = toHost ? provider!.key !== "manual" : invoice.split_plan ? (await installmentsOf(supabase, invoice.id)).some((part) => part.hosted_url) : !!invoice.hosted_url;
      const message = { ...invoiceMessage(invoice, data.channel, payable, plan), requestId: claim?.requestId ?? data.request_id, userId };
      const problem = oneOffProblem(db, to, { ...message, values: messageValues(invoice, STAND_IN_INVOICE_LINK, plan) });
      if (problem) {
        await release();
        return problem;
      }
      if (toHost) {
        if (invoice.split_plan) {
          await noReturn();
          await makeInstallments(supabase, db, invoice, provider!, to.contact);
        } else if (provider!.key !== "manual") {
          // fix round 1 (M-2): no let-go from here but hostInvoice's own (when nothing reached the provider), so the stray uses are freed
          // only once it returned
          letGo = false;
          await hostInvoice(db, invoice, provider!, to.contact, true);
          await claim!.keep();
        }
        if (invoice.repeat_plan) await keepRepeat(supabase, db, invoice, userId);
      }

      let link: string;
      try {
        link = await issueInvoiceLink(db, invoice.client_id, invoice.id);
      } catch (error) {
        console.error("invoice: no link", { code: logCode(error), clientId: invoice.client_id });
        throw fail(linkWords(error, "invoice"));
      }
      const sent = await oneOffAction(db, to, {
        ...message,
        values: messageValues(invoice, link, plan),
        masked: { link: "[invoice link]", ...((await amountHidden(read.client_id, client.pack_key)) && { amount: "[amount]" }) },
      });
      // a message that went (or may have gone: oneOffWords' SEND_UNKNOWN words) opens the invoice and records the first send; a refused one
      // leaves it as it was
      if (sent.ok || /not known whether/.test(sent.error)) {
        await noReturn();
        await markSent(db, invoice);
      } else await release();
      return sent;
    } catch (error) {
      await release();
      throw error;
    } finally {
      await claim?.end();
    }
  });
}

// The invoice opened and its first send recorded (invoice.sent); a split one's installments first (each its own reminder), a repeating
// one's rule turned on.
async function markSent(db: Db, invoice: InvoiceRow) {
  const now = new Date().toISOString();
  if (invoice.split_plan) await openInstallments(db, invoice.id, now);
  const opened = await db.update("invoices", { status: "open" }).eq("id", invoice.id).eq("status", "draft");
  if (opened.error) throw dbFailure(opened.error, "open the invoice");
  const first = await db.update("invoices", { sent_at: now }).eq("id", invoice.id).is("sent_at", null);
  if (first.error) throw dbFailure(first.error, "record the send");
  if (invoice.repeat_plan) await startRepeat(db, invoice.id);
}
async function openInstallments(db: Db, parentId: number, now: string) {
  const opened = await db.update("invoices", { status: "open" }).eq("installment_of", parentId).eq("status", "draft");
  if (opened.error) throw dbFailure(opened.error, "open the payments");
  const first = await db.update("invoices", { sent_at: now }).eq("installment_of", parentId).is("sent_at", null);
  if (first.error) throw dbFailure(first.error, "record the send");
}
async function startRepeat(db: Db, invoiceId: number) {
  const { error } = await db.update("recurring_invoices", { active: true }).eq("source_invoice_id", invoiceId).eq("active", false);
  if (error) throw dbFailure(error, "start the repeating invoice");
}

// ---------------------------------------------------------------- payment plans and repeating invoices (Task 35)

// A split draft's installments, in order, as the member's session reads them.
async function installmentsOf(supabase: Supabase, parentId: number): Promise<InvoiceRow[]> {
  const { data, error } = await supabase.from("invoices").select(INVOICE_COLUMNS).eq("installment_of", parentId).order("installment_seq");
  if (error) throw dbFailure(error, "read the payments");
  return (data ?? []) as InvoiceRow[];
}

const SPLIT_REFUSALS = ["Only a draft with a payment plan is split.", "This invoice has a payment on it, so it cannot be split.", "Each payment must be at least $0.01. Use fewer payments."];

// The installments made once (the database works the amounts out and refuses a split that does not add up; a second call answers the same
// ones), then each made at the provider when it hosts invoices: each has its own key, so a retry makes nothing twice.
async function makeInstallments(supabase: Supabase, db: Db, parent: InvoiceRow, provider: Provider, person: { first_name: string | null; last_name: string | null; email: string | null }) {
  const { error } = await supabase.rpc("invoice_installments_make", { p_invoice_id: parent.id });
  if (error?.code === "22023") throw fail(SPLIT_REFUSALS.find((words) => words === error.message) ?? "This invoice could not be split. Reload the page and try again.");
  if (error) throw dbFailure(error, "split the invoice");
  if (provider.key === "manual") return;
  for (const part of await installmentsOf(supabase, parent.id)) if (!part.provider_invoice_id) await hostInvoice(db, part, provider, person);
}

// A repeating draft's rule (recurring_invoices), kept off until the first invoice is sent (markSent turns it on): its lines, the money parts
// worked out as they were, with and without the coupon, and the day the coupon stops (its duration: the first invoice only, some months,
// or every invoice); the first invoice's due date is its anchor, so the next is the rule's second date. Kept again (the same row) when the
// draft is sent again after a refusal.
async function keepRepeat(supabase: Supabase, db: Db, invoice: InvoiceRow, userId: string) {
  const plan = invoice.repeat_plan!;
  if (!invoice.due_on || invoice.contact_id === null) throw fail("A repeating invoice needs a due date and a contact.");
  const rates = invoice.taxes.map(({ label, rate_ppm }) => ({ label, rate_ppm }));
  const plain = moneyColumns(invoice.lines, invoice.discount, null, rates, invoice.tax_inclusive).columns;
  let withCoupon: typeof plain | null = null;
  let couponUntil: string | null = null;
  if (invoice.coupon_id) {
    const { data: coupon, error } = await supabase.from("coupons").select(COUPON_COLUMNS).eq("id", invoice.coupon_id).maybeSingle();
    if (error) throw dbFailure(error, "read the coupon");
    const row = coupon as CouponRow | null;
    if (row && row.duration !== "once") {
      withCoupon = moneyColumns(invoice.lines, invoice.discount, row, rates, invoice.tax_inclusive).columns;
      couponUntil = row.duration === "forever" ? "infinity" : issueDate({ frequency: "monthly", interval: row.duration_months ?? 1, anchor: invoice.due_on }, 1);
    }
  }
  const parts = (columns: typeof plain) => ({
    subtotal_cents: columns.subtotal_cents,
    discount: columns.discount,
    discount_cents: columns.discount_cents,
    coupon_cents: columns.coupon_cents,
    taxes: columns.taxes,
    tax_cents: columns.tax_cents,
    total_cents: columns.total_cents,
  });
  const rule = { frequency: plan.frequency, interval: plan.interval, anchor: invoice.due_on };
  const { error } = await db.upsert(
    "recurring_invoices",
    {
      contact_id: invoice.contact_id,
      source_invoice_id: invoice.id,
      title: invoice.title,
      terms: invoice.terms,
      description: forWords(invoice.lines),
      lines: invoice.lines,
      tax_inclusive: invoice.tax_inclusive,
      money: parts(plain) as NonNullable<Json>,
      money_coupon: withCoupon ? (parts(withCoupon) as Json) : null,
      coupon_id: withCoupon ? invoice.coupon_id : null,
      coupon_code: withCoupon ? invoice.coupon_code : null,
      coupon_until: couponUntil,
      frequency: plan.frequency,
      interval: plan.interval,
      anchor_on: invoice.due_on,
      ends_on: plan.ends_on ?? null,
      max_count: plan.max_count ?? null,
      issued_count: 1,
      send_days_before: plan.send_days_before,
      next_issue_on: issueDate(rule, 1),
      active: false,
      created_by: userId,
    },
    { onConflict: "client_id,source_invoice_id" },
  );
  if (error) throw dbFailure(error, "set the invoice to repeat");
}

/** "Stop repeating": no more invoices from this repeating invoice (the ones made stay as they are). Any member who reaches the client's
 *  invoices (the money rule EN10). Audited (audit_money). */
export async function stopRepeating(input: { recurring_id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ recurring_id: recordId() }), input);
    const { data: rule, error } = await supabase.from("recurring_invoices").select("client_id").eq("id", data.recurring_id).maybeSingle();
    if (error) throw dbFailure(error, "read the repeating invoice");
    if (!rule) throw fail("Repeating invoice not found.");
    await requireMoney(supabase, rule.client_id, await clientPack(supabase, rule.client_id));
    const { error: stopError } = await scopedDb(createAdminSupabase(), rule.client_id).update("recurring_invoices", { active: false }).eq("id", data.recurring_id);
    if (stopError) throw dbFailure(stopError, "stop the repeating invoice");
    return { ok: true, data: { id: data.recurring_id } };
  });
}

/** "Mark as sent" (review M5): a Manual draft opened with no message, for an invoice handed over another way (on paper, in person, or to a
 *  contact with no email or phone). Owners and admins (who hold the money power). Its link is made, so "Copy link" works after; sent_at
 *  is set (invoice.sent), so the sweep and the chaser count it from now. Task 35: a split one is split first; a repeating one starts. Task C134
 *  (Ruling EN250): the draft is claimed as Send claims it, and the row the claim took is what is marked; a refusal before it is split or
 *  opened lets the claim go. A draft a send claimed (in flight, or cut off) is being sent: Send finishes it (re-review R-5). */
export async function markInvoiceSent(input: { invoice_id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ invoice_id: recordId() }), input);
    const read = await readInvoice(supabase, data.invoice_id);
    await requireClientAdmin(supabase, userId, read.client_id);
    const client = await clientRow(supabase, read.client_id);
    await requireMoney(supabase, read.client_id, client.pack_key);
    if (read.installment_of) throw fail(PART_OF_PLAN);
    if (read.kind !== "invoice" || read.status !== "draft") throw fail("Only a draft invoice can be marked as sent.");
    if (staleRepeat(read, client.timezone)) throw fail(FIRST_DUE_PASSED);
    if (read.provider !== "manual" || read.provider_invoice_id) throw fail("Only a Manual invoice can be marked as sent. Send this one instead.");
    // a split draft tried before was split by a Mark as sent cut off, which this one finishes
    if (read.provider_tried_at && !read.split_plan) throw fail(triedWords(read));
    const db = scopedDb(createAdminSupabase(), read.client_id);
    const claim = await claimDraft(db, read, "manual", INVOICE_COLUMNS, null); // it sends no message
    const invoice = claim.invoice;
    let letGo = true;
    const noReturn = async () => {
      if (!letGo) return;
      letGo = false;
      await claim.keep();
    };
    try {
      if (invoice.split_plan) {
        await noReturn();
        await makeInstallments(supabase, db, invoice, paymentProvider("manual")!, { first_name: null, last_name: null, email: null });
      }
      if (invoice.repeat_plan) await keepRepeat(supabase, db, invoice, userId);
      try {
        await issueInvoiceLink(db, invoice.client_id, invoice.id);
      } catch (error) {
        console.error("invoice: no link", { code: logCode(error), clientId: invoice.client_id });
        throw fail(linkWords(error, "invoice"));
      }
      const now = new Date().toISOString();
      if (invoice.split_plan) await openInstallments(db, invoice.id, now);
      const { data: rows, error } = await db
        .update("invoices", { status: "open", sent_at: now })
        .eq("id", invoice.id)
        .eq("status", "draft")
        .select("id");
      if (error) throw dbFailure(error, "mark the invoice as sent");
      if (!rows?.length) throw fail(CHANGED_MEANWHILE);
      await noReturn(); // fix round 1 (M-3): one not split reached no one until it opened; a failed open lets the claim go
      if (invoice.repeat_plan) await startRepeat(db, invoice.id);
      return { ok: true, data: { id: invoice.id } };
    } catch (error) {
      if (letGo) await claim.release();
      throw error;
    } finally {
      await claim.end();
    }
  });
}

/** The invoice's customer link, for "Copy link" (a sent invoice only: its link already went to the customer). */
export async function invoiceLink(input: { invoice_id: number }): Promise<ActionResult<{ link: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ invoice_id: recordId() }), input);
    const invoice = await readInvoice(supabase, data.invoice_id);
    await requireMoney(supabase, invoice.client_id, await clientPack(supabase, invoice.client_id));
    if (invoice.kind !== "invoice" || invoice.status === "draft" || invoice.status === "void") throw fail("Send the invoice first; its link is made then.");
    try {
      return { ok: true, data: { link: await issueInvoiceLink(scopedDb(createAdminSupabase(), invoice.client_id), invoice.client_id, invoice.id) } };
    } catch (error) {
      console.error("invoice: no link", { code: logCode(error), clientId: invoice.client_id });
      throw fail(linkWords(error, "invoice"));
    }
  });
}

// SEC-1 fix round 1 (I1): a link closed more than 30 days ago is never issued again (Copy link and Send included); only an owner's or an
// admin's "Make a new link" opens it
const LINK_EXPIRED_WORDS = "This link has expired. An owner or admin can make a new link.";
const linkWords = (error: unknown, what: "invoice" | "estimate") =>
  error instanceof Error && error.message === "LINK_EXPIRED" ? LINK_EXPIRED_WORDS : `The ${what} link could not be made. Please try again.`;

// ---------------------------------------------------------------- estimates (Task 36)

const ESTIMATE_BY_EMAIL = "An estimate of this client is sent by email."; // the funding offer policy: never by text
const STAND_IN_ESTIMATE_LINK = `https://app.example.test/e/${"x".repeat(43)}`; // as long as an /e/ link on a short app address

/**
 * "Send" and "Send again" for an estimate (Task 36): its /e/ link by email or text through the send gate (the one-off path), where the
 * customer accepts or declines it. The message is checked before the link is made; one that went (or may have gone) opens the estimate
 * and records its first send (estimate.sent, which starts the follow-up). The link is the estimate's one link, so sending again sends the
 * same one. A funding client's estimate goes by email only (the funding offer policy); its stored copy leaves out the amount (EN10), and
 * every stored copy masks the link (EN14). One past its valid-until day is not sent. Task C134 (Ruling EN250): a draft is claimed first, and
 * the message is the row the claim took (its amount, lines and valid-until day); a refusal lets the claim go, and once the message may have
 * gone only the coupon the estimate carries keeps a use (its accepted invoice takes the estimate's uses).
 */
export async function sendEstimate(input: { invoice_id: number; channel: "sms" | "email"; request_id: string }): Promise<ActionResult<{ message_id: number; status: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(sendSchema, input);
    const read = await readInvoice(supabase, data.invoice_id);
    await refuseDemo(supabase, read.client_id);
    const client = await clientRow(supabase, read.client_id);
    await requireMoney(supabase, read.client_id, client.pack_key);
    if (read.kind !== "estimate") throw fail("Only an estimate can be sent from here.");
    if (!["draft", "open"].includes(read.status)) throw fail("This estimate was answered, expired or withdrawn, so it is not sent again.");
    if (read.contact_id === null) throw fail("This estimate has no contact to send it to.");
    const statusOnly = isStatusOnly(client.pack_key);
    if (statusOnly && data.channel === "sms") throw fail(ESTIMATE_BY_EMAIL);
    if (read.expires_on && read.expires_on < localDate(new Date(), client.timezone)) throw fail("Its valid-until day has passed. Change it on the draft, or make a new estimate.");
    const to = await recipientOf(supabase, read.contact_id);
    const db = scopedDb(createAdminSupabase(), read.client_id);
    const claim = read.status === "draft" ? await claimDraft(db, read, read.provider, INVOICE_COLUMNS, data.request_id) : null;
    const estimate = claim?.invoice ?? read;
    let letGo = !!claim;
    const release = async () => {
      if (letGo) await claim!.release();
    };
    try {
      const message = { ...estimateMessage(estimate, data.channel), requestId: claim?.requestId ?? data.request_id, userId };
      const problem = oneOffProblem(db, to, { ...message, values: estimateValues(estimate, STAND_IN_ESTIMATE_LINK) });
      if (problem) {
        await release();
        return problem;
      }
      let link: string;
      try {
        link = await issueEstimateLink(db, estimate.client_id, estimate.id);
      } catch (error) {
        console.error("estimate: no link", { code: logCode(error), clientId: estimate.client_id });
        throw fail(linkWords(error, "estimate"));
      }
      const masked = { link: "[estimate link]", ...((await amountHidden(estimate.client_id, client.pack_key)) && { amount: "[amount]" }) };
      const sent = await oneOffAction(db, to, { ...message, values: estimateValues(estimate, link), masked });
      if (sent.ok || /not known whether/.test(sent.error)) {
        letGo = false;
        await claim?.keep(); // the point of no return
        const opened = await db.update("invoices", { status: "open" }).eq("id", estimate.id).eq("status", "draft");
        if (opened.error) throw dbFailure(opened.error, "open the estimate");
        const first = await db.update("invoices", { sent_at: new Date().toISOString() }).eq("id", estimate.id).is("sent_at", null);
        if (first.error) throw dbFailure(first.error, "record the send");
      } else await release();
      return sent;
    } catch (error) {
      await release();
      throw error;
    } finally {
      await claim?.end();
    }
  });
}

/** "Extend" (Task 92-5, C97, Task 36 review): an open estimate stays valid for the client's default days more, counted from its valid-until
 *  day, or from today once that passed (before the hourly sweep marked it expired). Its link stays the same; the customer's page shows the
 *  new day. An answered, expired or withdrawn one is copied instead, as is one whose day passed more than 30 days ago (its link closed,
 *  SEC-2). Members who reach the client's invoices (the money rule EN10). */
export async function extendEstimate(input: { invoice_id: number }): Promise<ActionResult<{ expires_on: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ invoice_id: recordId() }), input);
    const estimate = await readInvoice(supabase, data.invoice_id);
    const client = await clientRow(supabase, estimate.client_id);
    await requireMoney(supabase, estimate.client_id, client.pack_key);
    if (estimate.kind !== "estimate" || estimate.status !== "open") throw fail("Only an open estimate can be extended. Make a copy of it instead.");
    const today = localDate(new Date(), client.timezone);
    // SEC-2 (C595 m3): its link closed 30 days after its last valid day (SEC-1); Extend never opens it again (the sweep may have missed it)
    if (estimate.expires_on && estimate.expires_on < addDays(today, -30))
      throw fail("This estimate's last valid day was more than 30 days ago. Make a copy of it instead."); // C597: no claim about its link (Make a new link opens it)
    const from = estimate.expires_on && estimate.expires_on > today ? estimate.expires_on : today;
    const expires = addDays(from, (await invoiceDefaults(supabase, estimate.client_id)).estimateDays);
    // answered or swept meanwhile (both lock the row): nothing changes
    const { data: rows, error } = await scopedDb(createAdminSupabase(), estimate.client_id).update("invoices", { expires_on: expires }).eq("id", estimate.id).eq("status", "open").select("id");
    if (error) throw dbFailure(error, "extend the estimate");
    if (!rows?.length) throw fail(changedWords("estimate"));
    return { ok: true, data: { expires_on: expires } };
  });
}

/** The estimate's customer link, for "Copy link" (a sent estimate only: its link already went to the customer). */
export async function estimateLink(input: { invoice_id: number }): Promise<ActionResult<{ link: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ invoice_id: recordId() }), input);
    const estimate = await readInvoice(supabase, data.invoice_id);
    await requireMoney(supabase, estimate.client_id, await clientPack(supabase, estimate.client_id));
    if (estimate.kind !== "estimate" || estimate.status === "draft" || estimate.status === "void") throw fail("Send the estimate first; its link is made then.");
    try {
      return { ok: true, data: { link: await issueEstimateLink(scopedDb(createAdminSupabase(), estimate.client_id), estimate.client_id, estimate.id) } };
    } catch (error) {
      console.error("estimate: no link", { code: logCode(error), clientId: estimate.client_id });
      throw fail(linkWords(error, "estimate"));
    }
  });
}

/**
 * "Make a new link" (Task SEC-1): an owner or admin turns off a sent invoice's or estimate's customer link (one that went to the wrong
 * person, or was passed on) and gets its new link to copy. invoice_link_renew gives the record a new key and clears the old link's hash at
 * once; the new link is issued as Send and Copy link issue it, and every later Send carries it. C597: an Authorize.net invoice's /pay/
 * link (its Pay button), and each sent part's of one paid in parts, is re-keyed first, so the old ones stop too.
 */
export async function renewLink(input: { invoice_id: number }): Promise<ActionResult<{ link: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ invoice_id: recordId() }), input);
    const record = await readInvoice(supabase, data.invoice_id);
    await requireMoney(supabase, record.client_id, await clientPack(supabase, record.client_id));
    await requireClientAdmin(supabase, userId, record.client_id);
    const estimate = record.kind === "estimate";
    if (record.kind !== "invoice" && !estimate) throw fail(NOT_FOUND);
    if (record.status === "draft" || record.status === "void") throw fail(`Send the ${estimate ? "estimate" : "invoice"} first; its link is made then.`);
    const db = scopedDb(createAdminSupabase(), record.client_id);
    try {
      if (record.provider === "authorize_net" && record.provider_invoice_id) await rekeyPayLink(db, record.client_id, record.id, record.provider_invoice_id);
      // fix round 1 (correctness M1): each sent part of an invoice paid in parts has its own /pay/ link
      const { data: parts, error: partsError } = await db
        .select("invoices", "id, provider_invoice_id")
        .eq("installment_of", record.id)
        .eq("provider", "authorize_net")
        .not("provider_invoice_id", "is", null)
        .not("status", "in", "(draft,void)");
      if (partsError) throw new DbError("read the invoice's parts", partsError.code);
      for (const part of (parts ?? []) as { id: number; provider_invoice_id: string }[]) await rekeyPayLink(db, record.client_id, part.id, part.provider_invoice_id);
    } catch (failure) {
      console.error("payments: the pay link was not re-keyed", { code: logCode(failure), clientId: record.client_id });
      throw fail("Could not turn off the old link. Please try again.");
    }
    const { error } = await db.rpc("invoice_link_renew", { p_invoice_id: record.id });
    if (error) throw dbFailure(error, "turn off the old link");
    try {
      return { ok: true, data: { link: await (estimate ? issueEstimateLink : issueInvoiceLink)(db, record.client_id, record.id) } };
    } catch (failure) {
      console.error("payments: the new link was not issued", { code: logCode(failure), clientId: record.client_id });
      throw fail("The old link is off, but the new one could not be made. Press Copy link to make it.");
    }
  });
}

// ---------------------------------------------------------------- the funding fee (#2)

/** "Invoice this fee": the deal's fee line becomes a draft invoice on the client's default provider (fee_invoice: the money power, EN10),
 *  the fee line marked invoiced with its number. A provider that cannot be used makes nothing. */
export async function invoiceFee(input: { fee_id: number; due_on?: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ fee_id: recordId(), due_on: optionalDay.optional() }), input);
    const { data: fee, error: feeError } = await supabase.from("deal_fees").select("client_id").eq("id", data.fee_id).maybeSingle();
    if (feeError) throw dbFailure(feeError, "read the fee");
    if (!fee) throw fail("Fee line not found.");
    const pack = await clientPack(supabase, fee.client_id);
    if (pack === "credit-repair") throw fail(CREDIT_REPAIR_HOLD);
    const feeDb = scopedDb(createAdminSupabase(), fee.client_id);
    if (!(await defaultProvider(feeDb, pack))) throw fail(await notConnected(feeDb, pack));
    const { data: id, error } = await supabase.rpc("fee_invoice", { p_fee_id: data.fee_id, p_due_on: (data.due_on ?? null) as string });
    if (error?.code === "22023") throw fail(feeWords(error.message));
    if (error) throw dbFailure(error, "invoice the fee");
    return { ok: true, data: { id: id as number } };
  });
}

// fee_invoice's own refusals are plain words written for the member; any other text stays out (dbFailure's rule).
const FEE_REFUSALS = [
  "This fee is already invoiced.",
  "The fee is $0, so there is nothing to invoice.",
  "Add a contact to this deal first.",
  "This fee is void.",
  "This fee has an invoice reference from another tool. Clear it under Change the fee line first.",
  "This fee was invoiced in another tool.", // Task 34a re-review
];
const FEE_DRAFT = "This draft bills a fee. Void it instead; the fee can then be invoiced again.";
const LATE_FEE_DRAFT = "This draft is a late fee. Void it instead; it is not charged again.";
const feeWords = (message: string | undefined) => FEE_REFUSALS.find((words) => words === message) ?? "Could not invoice the fee. Please try again.";

// ---------------------------------------------------------------- text-to-pay (Task 38)

const requestSchema = z.object({
  contact_id: recordId("Choose a contact"),
  opportunity_id: recordId().nullish(),
  amount: dollars,
  description: requiredText("Enter what it is for", 200),
  channel: z.enum(["sms", "email"], "Choose text or email"),
  request_id: z.uuid("Open the form again"),
  deposit: z.boolean().default(false), // Task 101: a deposit: its payment asks for no review and does not mark the job done
});

/**
 * "Request a payment": a link from the client's default provider for the amount, kept as the contact's payment-link invoice (on the deal
 * chosen, Task 38's carry, so its payment moves that deal), sent now by text or email through the send gate (oneOffAction). request_id, the
 * form's UUID, is the message's idempotency key and, with the amount, the provider's, so a double click (or "Send it by email" after a
 * refused text) makes one link and one message, and a changed amount gets a fresh key (Task 38's carry). A link whose message was refused
 * with no email to offer is turned off and its invoice voided (Task 38's carry: no stray live link). A credit-repair client is refused before
 * any provider call (EN7); a funding client's needs the money power (EN10), and its stored copy leaves out the link and the amount; Manual
 * makes no link (EF35).
 */
export async function requestPayment(input: {
  contact_id: number;
  opportunity_id?: number | null;
  amount: string;
  description: string;
  channel: "sms" | "email";
  request_id: string;
  deposit?: boolean;
}): Promise<ActionResult<{ message_id: number; status: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(requestSchema, input);
    const to = await recipientOf(supabase, data.contact_id);
    await refuseDemo(supabase, to.clientId);
    const pack = to.client.pack_key;
    await requireMoney(supabase, to.clientId, pack); // credit repair first (EN7), then the money power (EN10)
    const statusOnly = isStatusOnly(pack);
    if (data.opportunity_id) {
      const { data: deal, error } = await supabase.from("opportunities").select("contact_id").eq("id", data.opportunity_id).maybeSingle();
      if (error) throw dbFailure(error, "read the deal");
      if (!deal || deal.contact_id !== data.contact_id) throw invalid({ opportunity_id: "Choose one of this contact's deals" });
    }
    const db = scopedDb(createAdminSupabase(), to.clientId);
    const provider = await defaultProvider(db, pack);
    if (provider?.key === "manual") throw fail(NO_LINKS);
    if (!provider) throw fail(await notConnected(db, pack));
    const text =
      data.channel === "sms"
        ? `{{business.name}}: ${data.description}, {{event.amount}}. Pay here: {{invoice.pay_link}}`
        : `Hello,

Here is your payment link for ${data.description}: {{event.amount}}.

Pay here: {{invoice.pay_link}}

{{business.name}}`;
    const message = {
      channel: data.channel,
      subject: `Payment request: ${data.description}`,
      body: text,
      requestId: data.request_id,
      userId,
      // EN10: staff without the money power read a funding client's messages, so the stored copy has neither the link nor the amount.
      // Ruling EN970 (F2-P): our own agency's funding client's keeps the amount; the link stays masked
      masked: statusOnly ? { ...((await amountHidden(to.clientId, pack)) && { amount: "[amount]" }), pay_link: "[payment link]" } : undefined,
    };
    // review M1: the copy rules, placeholders, content gate, length and sender first, with a stand-in link as long as a real one, so a
    // message refused for its words makes no live link
    const problem = oneOffProblem(db, to, { ...message, values: { amount: formatMoney(data.amount), pay_link: STAND_IN_LINK } });
    if (problem) return problem;
    const name = [to.contact.first_name, to.contact.last_name].filter(Boolean).join(" ") || null;
    let link: { providerInvoiceId: string; url: string };
    try {
      link = await provider.createLink(
        { clientId: to.clientId, db },
        { amountCents: data.amount, description: data.description, contact: { email: to.contact.email, name } },
        `pay-request:${to.clientId}:${data.request_id}:${data.amount}`,
      );
    } catch (failure) {
      const code = failure instanceof ProviderError ? failure.code : "UNEXPECTED";
      console.error("text-to-pay: no link", { code, clientId: to.clientId });
      if (code === "CONNECTION_MISSING") throw fail(NOT_CONNECTED);
      if (code === "STRIPE_DEAUTHORIZED" || code === "STRIPE_DISCONNECTING") throw fail(`${PROVIDER_NAMES[provider.key]} access was removed. Connect it again on the Connections page.`);
      throw fail(`${PROVIDER_NAMES[provider.key]} did not make the payment link. Please try again.`);
    }
    // the link is the contact's payment-link invoice (as the workflow step keeps it, EN160a): found again on a repeat, never doubled
    const { data: kept, error: keptError } = await db.select("invoices", "id").eq("provider", provider.key).eq("provider_invoice_id", link.providerInvoiceId).maybeSingle();
    if (keptError) throw dbFailure(keptError, "keep the payment link");
    if (!kept) {
      const { error } = await db.upsert(
        "invoices",
        {
          contact_id: data.contact_id,
          opportunity_id: data.opportunity_id ?? null,
          provider: provider.key,
          provider_invoice_id: link.providerInvoiceId,
          kind: "payment_link",
          status: "open",
          total_cents: data.amount,
          description: data.description,
          hosted_url: link.url,
          created_by: userId,
          deposit: data.deposit,
        },
        { onConflict: "client_id,provider,provider_invoice_id", ignoreDuplicates: true },
      );
      if (error) throw dbFailure(error, "keep the payment link");
    }
    const sent = await oneOffAction(db, to, { ...message, values: { amount: formatMoney(data.amount), pay_link: link.url } });
    // a refusal with no email to offer: nothing went and nothing will reuse the link, so it is turned off (Task 38's carry); a lost send
    // (it may have gone) and a text refused with the email offer keep it
    if (!sent.ok && !sent.emailInstead && !/not known whether/.test(sent.error)) await retireLink(db, provider, to.clientId, link.providerInvoiceId, userId);
    return sent;
  });
}

// An unsent request's link turned off and its invoice voided. Best effort: the refusal's own words stay the answer, and a link that could
// not be turned off is still listed open, so a member can void it from the invoice list.
async function retireLink(db: Db, provider: Provider, clientId: number, providerInvoiceId: string, userId: string) {
  try {
    await provider.deactivateLink?.({ clientId, db }, providerInvoiceId);
    const { data: row } = await db.select("invoices", "id").eq("provider", provider.key).eq("provider_invoice_id", providerInvoiceId).maybeSingle();
    if (row) await db.rpc("invoice_void", { p_invoice_id: (row as { id: number }).id, p_actor: userId });
  } catch (failure) {
    console.error("text-to-pay: the unsent link stays on", { code: failure instanceof ProviderError ? failure.code : "UNEXPECTED", clientId });
  }
}

// ---------------------------------------------------------------- payments

const paymentSchema = z.object({
  invoice_id: recordId(),
  amount: dollars,
  method: z.enum(["cash", "check", "other"], "Choose cash, check or other"),
  note: optionalText(500),
});

/** Cash, a check or another offline payment on an invoice, in the member's name, up to the amount due. */
export async function recordPayment(input: { invoice_id: number; amount: string; method: "cash" | "check" | "other"; note?: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(paymentSchema, input);
    const { data: invoice, error: readError } = await supabase.from("invoices").select("kind, status, total_cents, amount_paid_cents").eq("id", data.invoice_id).maybeSingle();
    if (readError) throw dbFailure(readError, "read the invoice");
    if (!invoice) throw fail(NOT_FOUND);
    if (invoice.kind === "estimate") throw fail("An estimate takes no payment. Once it is accepted, record the payment on its invoice."); // Task 36
    if (!["draft", "open", "partially_paid"].includes(invoice.status)) throw fail("This invoice is paid or closed.");
    // Task 35: a split invoice takes each payment on one of its payments (the database refuses it too)
    const { count: parts, error: partsError } = await supabase.from("invoices").select("id", { count: "exact", head: true }).eq("installment_of", data.invoice_id);
    if (partsError) throw dbFailure(partsError, "read the invoice");
    if (parts) throw fail("This invoice is paid in parts. Record the payment on one of its payments.");
    const due = invoice.total_cents - invoice.amount_paid_cents;
    if (invoice.total_cents > 0 && data.amount > due) throw invalid({ amount: `Enter at most ${formatMoney(due)}, the amount due` });
    const { data: id, error } = await supabase.rpc("payment_record_manual", {
      p_invoice_id: data.invoice_id,
      p_amount_cents: data.amount,
      p_method: data.method,
      p_note: (data.note ?? null) as string, // null: no note (the generated type cannot say a text argument may be null)
    });
    if (error) throw dbFailure(error, "record the payment");
    return { ok: true, data: { id: id as number } };
  });
}

/** A manual payment recorded by mistake, removed by an owner or admin (CR007 for staff). */
export async function voidManualPayment(input: { payment_id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ payment_id: recordId() }), input);
    const { error } = await supabase.rpc("payment_void_manual", { p_payment_id: data.payment_id });
    if (error) throw dbFailure(error, "remove the payment");
    return { ok: true, data: { id: data.payment_id } };
  });
}

// ---------------------------------------------------------------- settings

/** The client's default provider (owners and admins): one paymentProvidersFor offers, so a funding or credit-repair client never gets
 *  Stripe (the database's PY001 says the same). Changed in place, or made the first time (members have no update right on client_id). */
export async function setDefaultProvider(input: { client_id: number; provider: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ client_id: recordId(), provider: z.enum(PAYMENT_PROVIDERS, "Choose a provider") }), input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const pack = await clientPack(supabase, data.client_id);
    const { data: live, error: liveError } = await supabase.from("connections").select("provider").eq("client_id", data.client_id).eq("status", "connected");
    if (liveError) throw dbFailure(liveError, "read the connections");
    if (!paymentProvidersFor(pack, (live ?? []).map((row) => row.provider)).includes(data.provider)) {
      throw invalid({ provider: data.provider === "stripe" && isStatusOnly(pack) ? CODE_MESSAGES.PY001! : `Connect ${PROVIDER_NAMES[data.provider]} first` });
    }
    return saveSettings(supabase, data.client_id, { default_provider: data.provider }, "save the default provider");
  });
}

const blankOr = (max: number, message?: string) => z.string().trim().max(max, message ?? `Use ${max} characters or fewer`).transform((v) => v || null);
const settingsSchema = z.object({
  client_id: recordId(),
  invoice_prefix: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9-]{1,12}$/, "Use 1 to 12 letters, digits or dashes, like INV-")),
  invoice_due_days: z.coerce.number("Enter a number of days").int("Enter whole days").min(0, "Enter 0 to 365 days").max(365, "Enter 0 to 365 days"),
  invoice_title: requiredText("Enter a title", 60),
  invoice_terms: blankOr(2000),
  business_name: blankOr(120),
  business_address: blankOr(300),
  business_phone: blankOr(40),
  logo_url: blankOr(2048).refine((v) => v === null || /^https:\/\/\S+$/.test(v), "Use a link that starts with https://"),
  // Task 36 review I-2: an estimate's own prefix (never the invoice prefix) and how long a new one is valid
  estimate_prefix: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9-]{1,12}$/, "Use 1 to 12 letters, digits or dashes, like EST-")),
  estimate_expiry_days: z.coerce.number("Enter a number of days").int("Enter whole days").min(1, "Enter 1 to 365 days").max(365, "Enter 1 to 365 days"),
  // Task 100b: the deposit a won job asks for (a whole percent, kept in basis points) and the state whose cap holds it (deposit-caps.ts)
  deposit_percent_bp: z.coerce.number("Enter a percent").int("Enter a whole percent").min(1, "Enter 1 to 100").max(100, "Enter 1 to 100").transform((n) => n * 100),
  deposit_state: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase() || null)
    .refine((v) => v === null || isState(v), "Use a state's two letters, like CA"),
});
export type InvoiceSettingsInput = { [K in keyof z.input<typeof settingsSchema>]: K extends "client_id" ? number : string };

/** The invoice defaults (#6, #7), owners and admins: the prefix (future numbers only), due-after days, title, terms, and the business details
 *  shown on every invoice (each blank falls back to the client's name and first location). Task 36: the estimate prefix and how many days a
 *  new estimate is valid. */
export async function saveInvoiceSettings(input: InvoiceSettingsInput): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(settingsSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    if (data.estimate_prefix === data.invoice_prefix) throw invalid({ estimate_prefix: "Use a prefix different from the invoice prefix." });
    const { client_id, ...values } = data;
    return saveSettings(supabase, client_id, values, "save the invoice settings");
  });
}

// Changed in place, or made the first time (members have no update right on client_id); two rounds at most.
async function saveSettings(supabase: Supabase, clientId: number, values: Omit<TablesUpdate<"payment_settings">, "client_id">, what: string): Promise<ActionResult<{ id: number }>> {
  for (let round = 0; round < 2; round++) {
    const updated = await supabase.from("payment_settings").update(values).eq("client_id", clientId).select("client_id");
    if (updated.error) throw dbFailure(updated.error, what);
    if (updated.data?.length) return { ok: true, data: { id: clientId } };
    const inserted = await supabase.from("payment_settings").insert({ client_id: clientId, ...values }).select("client_id");
    if (!inserted.error) return { ok: true, data: { id: clientId } };
    if (inserted.error.code !== "23505") throw dbFailure(inserted.error, what);
  }
  throw fail(`Could not ${what}. Please try again.`);
}

// ---------------------------------------------------------------- tax rates, late fees, coupons, saved items (Task 34b; owners and admins)

// A percent as typed ("8.875", "8.875%") to parts per million: up to four decimals, above 0 and at most 30%.
const ratePpm = z
  .string("Enter a rate")
  .trim()
  .transform((text, ctx) => {
    const match = /^(\d{1,2})(?:\.(\d{1,4}))?%?$/.exec(text);
    const ppm = match ? Number(match[1]) * 10_000 + Number((match[2] ?? "").padEnd(4, "0")) : null;
    if (ppm === null || ppm < 1 || ppm > 300_000) ctx.issues.push({ code: "custom", message: "Enter a rate like 8.875 (at most 30)", input: text });
    return ppm ?? 0;
  });
const taxRatesSchema = z.object({
  client_id: recordId(),
  rates: z
    .array(z.object({ label: requiredText("Enter a name", 40), rate: ratePpm }))
    .max(10, "Use 10 tax rates or fewer")
    .refine((rates) => new Set(rates.map((r) => r.label.toLowerCase())).size === rates.length, "Give each tax rate its own name"),
});

/** The client's tax rates (owners and admins), chosen on each invoice by name. Audited with the settings (audit_settings). Invoices
 *  already made keep the rates they were made with. */
export async function saveTaxRates(input: { client_id: number; rates: { label: string; rate: string }[] }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(taxRatesSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    return saveSettings(supabase, data.client_id, { tax_rates: data.rates.map((r) => ({ label: r.label, rate_ppm: r.rate })) }, "save the tax rates");
  });
}

const wholeOrBlank = (min: number, max: number, message: string) =>
  z
    .string()
    .trim()
    .transform((text, ctx) => {
      if (text === "") return null;
      const n = /^\d{1,4}$/.test(text) ? Number(text) : NaN;
      if (!(n >= min && n <= max)) ctx.issues.push({ code: "custom", message, input: text });
      return n;
    });
const moneyTyped = (text: string) => toCents(text.replace(/^\$/, "").replace(/%$/, "").replaceAll(",", "").trim());
const lateFeeSchema = z
  .object({
    client_id: recordId(),
    kind: z.enum(["off", "flat", "percent"], "Choose a late fee"),
    value: z.string().trim().max(20),
    grace_days: wholeOrBlank(0, 365, "Enter 0 to 365 days"),
    every_days: wholeOrBlank(1, 365, "Enter 1 to 365 days, or leave it blank"),
    max_count: wholeOrBlank(1, 100, "Enter 1 to 100 times"),
    cap: z.string().trim().max(20),
  })
  .transform((data, ctx) => {
    if (data.kind === "off") return { client_id: data.client_id, late_fee: null };
    const typed = moneyTyped(data.value);
    const cap = data.cap === "" ? null : moneyTyped(data.cap);
    if (data.kind === "flat" && (typed === null || typed < 1 || typed > 10_000_000))
      ctx.issues.push({ code: "custom", path: ["value"], message: "Enter an amount like 25 (at most $100,000)", input: data.value });
    if (data.kind === "percent" && (typed === null || typed < 1 || typed > 5_000))
      ctx.issues.push({ code: "custom", path: ["value"], message: "Enter a percent like 1.5 (at most 50)", input: data.value });
    if (data.cap !== "" && (cap === null || cap < 1 || cap > MAX_VALUE_CENTS)) ctx.issues.push({ code: "custom", path: ["cap"], message: "Enter an amount like 100, or leave it blank", input: data.cap });
    if (data.every_days !== null && data.max_count === null) ctx.issues.push({ code: "custom", path: ["max_count"], message: "Enter how many times at most", input: "" });
    const late_fee = {
      ...(data.kind === "flat" ? { kind: "flat", cents: typed ?? 0 } : { kind: "percent", bp: typed ?? 0 }),
      grace_days: data.grace_days ?? 0,
      ...(data.every_days !== null && { every_days: data.every_days, max_count: data.max_count }),
      ...(cap !== null && { cap_cents: cap }),
    };
    return { client_id: data.client_id, late_fee };
  });
export type LateFeeInput = { client_id: number; kind: "off" | "flat" | "percent"; value: string; grace_days: string; every_days: string; max_count: string; cap: string };

/** The late-fee policy (owners and admins): off, or a flat amount or a percent of what is still due, after the grace days, once or again
 *  every N days up to a count, with an optional cap for all of one invoice's late fees. The hourly pass makes each late fee a draft invoice
 *  for a member to send (private.invoice_late_fees). Audited with the settings. */
export async function saveLateFeePolicy(input: LateFeeInput): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(lateFeeSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    return saveSettings(supabase, data.client_id, { late_fee: data.late_fee as Json }, "save the late fee");
  });
}

const couponSchema = z
  .object({
    client_id: recordId(),
    coupon_id: recordId().nullish(),
    code: z.string().trim().max(40),
    kind: z.enum(["percent", "fixed"], "Choose percent or amount"),
    value: z.string().trim().max(20),
    max_redemptions: wholeOrBlank(1, 9999, "Enter 1 to 9,999 uses, or leave it blank"),
    limit_per_contact: wholeOrBlank(1, 1000, "Enter 1 to 1,000 uses, or leave it blank"),
    starts_on: optionalDay,
    ends_on: optionalDay,
    // Task 35: on a repeating invoice, the first invoice only, every invoice, or for some months
    duration: z.enum(["once", "forever", "months"], "Choose how long it lasts").default("once"),
    duration_months: z.string().trim().max(5).default(""),
  })
  .transform((data, ctx) => {
    const months = /^\d{1,2}$/.test(data.duration_months) ? Number(data.duration_months) : 0;
    if (data.duration === "months" && (months < 1 || months > 36))
      ctx.issues.push({ code: "custom", path: ["duration_months"], message: "Enter 1 to 36 months", input: data.duration_months });
    const code = couponCode(data.code);
    if (!code) ctx.issues.push({ code: "custom", path: ["code"], message: "Use 2 to 30 letters, digits, dashes or underscores, like SAVE5", input: data.code });
    const typed = moneyTyped(data.value);
    if (data.kind === "percent" && (typed === null || typed < 1 || typed > 10_000))
      ctx.issues.push({ code: "custom", path: ["value"], message: "Enter a percent from 0.01 to 100", input: data.value });
    if (data.kind === "fixed" && (typed === null || typed < 1 || typed > MAX_VALUE_CENTS))
      ctx.issues.push({ code: "custom", path: ["value"], message: "Enter an amount like 5 or 5.50", input: data.value });
    if (data.starts_on && data.ends_on && data.ends_on < data.starts_on)
      ctx.issues.push({ code: "custom", path: ["ends_on"], message: "Choose an end on or after the start", input: data.ends_on });
    return { ...data, code: code ?? "", value: typed ?? 0, duration_months: data.duration === "months" ? months : null };
  });
export type CouponInput = {
  client_id: number;
  coupon_id?: number | null;
  code: string;
  kind: "percent" | "fixed";
  value: string;
  max_redemptions: string;
  limit_per_contact: string;
  starts_on: string;
  ends_on: string;
  duration?: "once" | "forever" | "months";
  duration_months?: string;
};

/** A coupon made or changed (owners and admins; the database's own policies refuse staff too). The code is kept in capitals, once per
 *  client. Audited (audit_money). */
export async function saveCoupon(input: CouponInput): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(couponSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const values = {
      code: data.code,
      kind: data.kind,
      value: data.value,
      max_redemptions: data.max_redemptions,
      limit_per_contact: data.limit_per_contact,
      starts_on: data.starts_on ?? null,
      ends_on: data.ends_on ?? null,
      duration: data.duration,
      duration_months: data.duration_months,
    };
    const result = data.coupon_id
      ? await supabase.from("coupons").update(values).eq("id", data.coupon_id).eq("client_id", data.client_id).select("id")
      : await supabase.from("coupons").insert({ client_id: data.client_id, ...values }).select("id");
    if (result.error?.code === "23505") throw invalid({ code: "Another coupon already has this code" });
    if (result.error) throw dbFailure(result.error, "save the coupon");
    if (!result.data?.length) throw fail("Coupon not found.");
    return { ok: true, data: { id: result.data[0]!.id } };
  });
}

/** A coupon switched on or off (owners and admins). Off, it no longer applies to new invoices; invoices that used it keep it. */
export async function setCouponActive(input: { coupon_id: number; active: boolean }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ coupon_id: recordId(), active: z.boolean() }), input);
    const { data: coupon, error } = await supabase.from("coupons").select("client_id").eq("id", data.coupon_id).maybeSingle();
    if (error) throw dbFailure(error, "read the coupon");
    if (!coupon) throw fail("Coupon not found.");
    await requireClientAdmin(supabase, userId, coupon.client_id);
    const { data: rows, error: saveError } = await supabase.from("coupons").update({ active: data.active }).eq("id", data.coupon_id).select("id");
    if (saveError) throw dbFailure(saveError, "save the coupon");
    if (!rows?.length) throw fail("Coupon not found.");
    return { ok: true, data: { id: data.coupon_id } };
  });
}

const itemSchema = z.object({ client_id: recordId(), item_id: recordId().nullish(), name: requiredText("Enter a name", 200), price, taxable: z.boolean() });

/** A saved item made or changed (owners and admins), picked into invoice lines. Audited (audit_money). */
export async function saveInvoiceItem(input: { client_id: number; item_id?: number | null; name: string; price: string; taxable: boolean }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(itemSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const values = { name: data.name, unit_cents: data.price, taxable: data.taxable };
    const result = data.item_id
      ? await supabase.from("invoice_items").update(values).eq("id", data.item_id).eq("client_id", data.client_id).select("id")
      : await supabase.from("invoice_items").insert({ client_id: data.client_id, ...values }).select("id");
    if (result.error) throw dbFailure(result.error, "save the item");
    if (!result.data?.length) throw fail("Item not found.");
    return { ok: true, data: { id: result.data[0]!.id } };
  });
}

/** A saved item removed (owners and admins). Invoices that used it keep their lines. */
export async function removeInvoiceItem(input: { item_id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ item_id: recordId() }), input);
    const { data: item, error } = await supabase.from("invoice_items").select("client_id").eq("id", data.item_id).maybeSingle();
    if (error) throw dbFailure(error, "read the item");
    if (!item) throw fail("Item not found.");
    await requireClientAdmin(supabase, userId, item.client_id);
    const { error: removeError } = await supabase.from("invoice_items").delete().eq("id", data.item_id);
    if (removeError) throw dbFailure(removeError, "remove the item");
    return { ok: true, data: { id: data.item_id } };
  });
}

// ---------------------------------------------------------------- subscriptions at the provider (Task 37)

const cancelSchema = z.object({ subscription_id: recordId(), when: z.enum(["period_end", "now"], "Choose when it ends") });

/**
 * "Cancel subscription" on a contact's page or the Payments page: owners and admins of the client who reach its money. The subscription
 * is read in the member's own session first (row-level security applies the money rule, EN10), so the answer is in words; then
 * subscription_cancel_begin checks again and audits the request in the member's name, the provider is called once (cancelAtProvider: a
 * second click finds it done), and the cancel is written and audited. At the period's end by default (the customer keeps what they paid
 * for); now when the member chooses it.
 */
export async function cancelSubscription(input: { subscription_id: number; when: "period_end" | "now" }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(cancelSchema, input);
    const atPeriodEnd = data.when === "period_end";
    const { data: row, error: readError } = await supabase.from("subscriptions").select(`client_id, ${SUBSCRIPTION_COLUMNS}`).eq("id", data.subscription_id).maybeSingle();
    if (readError) throw dbFailure(readError, "read the subscription");
    if (!row) throw fail("Subscription not found.");
    if (row.status === "canceled") throw fail("This subscription is already cancelled.");
    if (atPeriodEnd && row.cancel_at_period_end) throw fail("This subscription already ends at the end of its period.");
    const { error } = await supabase.rpc("subscription_cancel_begin", { p_subscription_id: row.id, p_at_period_end: atPeriodEnd });
    if (error) throw dbFailure(error, "cancel the subscription");
    const db = scopedDb(createAdminSupabase(), row.client_id);
    const name = isPaymentProvider(row.provider) ? PROVIDER_NAMES[row.provider] : "The provider";
    let changed: boolean;
    try {
      changed = await cancelAtProvider({ clientId: row.client_id, db }, row, atPeriodEnd, `subscription:${row.client_id}:${row.id}:${data.when}`, userId);
    } catch (failure) {
      const code = failure instanceof ProviderError || failure instanceof DbError ? failure.code : "UNEXPECTED";
      console.error("subscription: not cancelled", { code, clientId: row.client_id, subscriptionId: row.id });
      if (code === "CONNECTION_MISSING" || code === "STRIPE_DEAUTHORIZED" || code === "STRIPE_DISCONNECTING")
        throw fail(`${name} is not connected, so this cannot be cancelled there. Connect it again on the Connections page, or cancel it in ${name}.`);
      if (code === "CANCEL_IN_PROGRESS") throw fail("A cancel of this subscription is being sent right now. Refresh the page in a minute.");
      if (code === "CANCEL_OUT_OF_DATE") throw fail(`${name} has changed this subscription since this page was loaded. Refresh the page, then try again.`);
      throw fail(`${name} did not cancel this. Please try again, or cancel it in ${name}.`);
    }
    // fix round 1 (I-3): a success sentence only when something changed
    if (!changed) throw fail(atPeriodEnd ? "Nothing to change: this subscription already ends at the end of its period." : "Nothing to change: this subscription is already cancelled.");
    return { ok: true, data: { id: row.id } };
  });
}
