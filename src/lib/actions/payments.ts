"use server";

// Invoices and payments by hand (engine Task 24). Every check runs with the member's own session first (row-level security, aal2, the
// money rule EN10); only then is an invoice written with the service role, through scopedDb (ruling 53, EF13): members write no invoice
// row themselves. Payments go through the database's own functions (payment_record_manual, payment_void_manual) in the member's name.
import { z } from "zod";
import { isStatusOnly } from "@/lib/automation/content";
import { DbError, ProviderError } from "@/lib/automation/errors";
import { oneOffAction, oneOffProblem, recipientOf } from "@/lib/automation/one-off";
import { MAX_VALUE_CENTS, formatMoney, toCents } from "@/lib/money";
import { PAYMENT_PROVIDERS, PROVIDER_NAMES } from "@/lib/payments/capabilities";
import { paymentProvidersFor, paymentRegistry } from "@/lib/payments/provider";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { attempt, begin, CODE_MESSAGES, dbFailure, fail, invalid, optionalDay, optionalText, recordId, requireClientAdmin, requiredText, type Supabase } from "./common";
import type { ActionResult } from "./result";

const CREDIT_REPAIR_HOLD = "Credit repair billing is not available yet."; // EN7
const NO_MONEY = "Only owners, admins and staff with the money permission can see and change this client's invoices.";
const NOT_CONNECTED = "The default payment provider is not connected. Choose one in Settings → Payments.";
const NO_LINKS = "Connect a payment provider to send a payment link."; // EF35: Manual makes no link
const STAND_IN_LINK = `https://pay.example.test/${"x".repeat(60)}`; // [A] longer than a provider's hosted link (Stripe's is about 45 characters)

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
async function clientPack(supabase: Supabase, clientId: number): Promise<string | null> {
  const { data, error } = await supabase.from("clients").select("pack_key").eq("id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "check the client");
  if (!data) throw fail("Client not found.");
  return data.pack_key;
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

/** An invoice on the client's default provider. Manual makes a record with no link (cash, check). A credit-repair client is refused
 *  before any provider call (EN7); a funding client's needs the money power (EN10). */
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
    const pack = await clientPack(supabase, data.client_id);
    if (pack === "credit-repair") throw fail(CREDIT_REPAIR_HOLD);
    if (isStatusOnly(pack)) {
      const { data: powers, error } = await supabase.rpc("client_powers", { p_client_id: data.client_id });
      if (error) throw dbFailure(error, "check your access");
      if (!powers?.[0]?.money) throw fail(NO_MONEY);
    }
    const db = scopedDb(createAdminSupabase(), data.client_id);
    let provider;
    try {
      provider = await paymentRegistry.forClient(db, pack);
    } catch (error) {
      throw dbFailure({ code: error instanceof DbError ? error.code : undefined }, "read the payment settings");
    }
    if (!provider || (provider.key !== "manual" && !provider.createInvoice)) throw fail(NOT_CONNECTED);
    const hosted = provider.key !== "manual";
    // review M1: a draft kept from an unclear try with the same details (under a day old [A], inside the provider's 24-hour key) is
    // finished with its own keys, so the provider answers the same objects and one invoice exists
    const kept = hosted ? await keptDraft(db, provider.key, data) : null;
    const { data: row, error } = kept ? { data: { id: kept }, error: null } : await db
      .insert("invoices", {
        contact_id: data.contact_id,
        opportunity_id: data.opportunity_id ?? null,
        provider: provider.key,
        status: hosted ? "draft" : "open", // a hosted invoice is open once the provider made its page (below)
        kind: "invoice",
        total_cents: data.amount,
        due_on: data.due_on,
        description: data.description,
        created_by: userId,
      })
      .select("id")
      .single();
    if (error) throw dbFailure(error, "make the invoice");
    const id = (row as { id: number }).id;
    if (hosted) await hostInvoice(db, data.client_id, id, provider, { amountCents: data.amount, description: data.description, dueOn: data.due_on ?? null, contactId: data.contact_id });
    return { ok: true, data: { id } };
  });
}

const KEPT_DRAFT_MS = 23 * 3_600_000; // [A] an hour inside the provider's 24-hour idempotency keys
async function keptDraft(db: ReturnType<typeof scopedDb>, provider: string, data: { contact_id: number; opportunity_id?: number | null; amount: number; description: string; due_on?: string | null }) {
  let query = db
    .select("invoices", "id")
    .eq("status", "draft")
    .eq("provider", provider)
    .eq("kind", "invoice")
    .eq("contact_id", data.contact_id)
    .eq("total_cents", data.amount)
    .eq("description", data.description)
    .gte("created_at", new Date(Date.now() - KEPT_DRAFT_MS).toISOString());
  query = data.opportunity_id ? query.eq("opportunity_id", data.opportunity_id) : query.is("opportunity_id", null);
  query = data.due_on ? query.eq("due_on", data.due_on) : query.is("due_on", null);
  const { data: found, error } = await query.order("id", { ascending: false }).limit(1).maybeSingle();
  if (error) throw dbFailure(error, "read the invoices");
  return (found as { id: number } | null)?.id ?? null;
}

// Task 26: the provider's own hosted invoice (Stripe, on the client's own account) for our invoice row: its page becomes the row's pay link,
// its number goes to provider_number (EN169; ours stays the only number), and the row opens. The keys are the row's, so a repeat of the
// same row makes nothing twice. Review M1: only a failure before the provider was called (no connection) removes the draft; any other
// (a timeout, a refusal part way, our own write after the provider finished) keeps it, and the next try with the same details finishes it.
// ponytail: a draft never finished stays a draft (and its INV- number); an owner can remove it with the invoice tools of Task 34.
async function hostInvoice(
  db: ReturnType<typeof scopedDb>,
  clientId: number,
  id: number,
  provider: NonNullable<Awaited<ReturnType<typeof paymentRegistry.forClient>>>,
  input: { amountCents: number; description: string; dueOn: string | null; contactId: number },
) {
  try {
    const { data: who, error: whoError } = await db.select("contacts", "first_name, last_name, email").eq("id", input.contactId).maybeSingle();
    if (whoError) throw new DbError("read the contact", whoError.code);
    const person = who as { first_name: string | null; last_name: string | null; email: string | null } | null;
    const contact = { email: person?.email?.trim() || null, name: [person?.first_name, person?.last_name].filter(Boolean).join(" ").trim() || null };
    const made = await provider.createInvoice!({ clientId, db }, { amountCents: input.amountCents, description: input.description, dueOn: input.dueOn, contact }, `invoice:${clientId}:${id}`);
    const { error } = await db
      .update("invoices", { provider_invoice_id: made.providerInvoiceId, hosted_url: made.url, provider_number: made.number || null, status: "open" })
      .eq("id", id);
    if (error) throw new DbError("keep the invoice's page", error.code);
  } catch (failure) {
    const code = failure instanceof ProviderError ? failure.code : failure instanceof DbError ? "DB" : "UNEXPECTED";
    console.error("invoice: not hosted", { code, clientId, invoiceId: id });
    const name = PROVIDER_NAMES[provider.key];
    if (code === "CONNECTION_MISSING") {
      await db.delete("invoices").eq("id", id).eq("status", "draft"); // nothing was sent: the provider has no connection
      throw fail(NOT_CONNECTED);
    }
    if (code === "STRIPE_DEAUTHORIZED" || code === "STRIPE_DISCONNECTING")
      throw fail(`${name} access was removed. Connect it again on the Connections page, then select Make the invoice again with the same details.`);
    throw fail(`${name} may have made this invoice, so it is kept as a draft. Select Make the invoice again with the same details to finish it.`);
  }
}

// ---------------------------------------------------------------- text-to-pay (Task 38)

const requestSchema = z.object({
  contact_id: recordId("Choose a contact"),
  amount: dollars,
  description: requiredText("Enter what it is for", 200),
  channel: z.enum(["sms", "email"], "Choose text or email"),
  request_id: z.uuid("Open the form again"),
});

/**
 * "Request a payment": a link from the client's default provider for the amount, kept as the contact's payment-link invoice, sent now by
 * text or email through the send gate (oneOffAction). request_id, the form's UUID, is the provider's idempotency key and the message's, so a
 * double click (or "Send it by email" after a refused text) makes one link and one message. A credit-repair client is refused before any
 * provider call (EN7); a funding client's needs the money power (EN10), and its stored copy leaves out the link and the amount; Manual
 * makes no link (EF35).
 */
export async function requestPayment(input: { contact_id: number; amount: string; description: string; channel: "sms" | "email"; request_id: string }): Promise<ActionResult<{ message_id: number; status: string }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(requestSchema, input);
    const to = await recipientOf(supabase, data.contact_id);
    const pack = to.client.pack_key;
    if (pack === "credit-repair") throw fail(CREDIT_REPAIR_HOLD);
    const statusOnly = isStatusOnly(pack);
    if (statusOnly) {
      const { data: powers, error } = await supabase.rpc("client_powers", { p_client_id: to.clientId });
      if (error) throw dbFailure(error, "check your access");
      if (!powers?.[0]?.money) throw fail(NO_MONEY);
    }
    const db = scopedDb(createAdminSupabase(), to.clientId);
    let provider;
    try {
      provider = await paymentRegistry.forClient(db, pack);
    } catch (error) {
      throw dbFailure({ code: error instanceof DbError ? error.code : undefined }, "read the payment settings");
    }
    if (provider?.key === "manual") throw fail(NO_LINKS);
    if (!provider) throw fail(NOT_CONNECTED);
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
      // EN10: staff without the money power read a funding client's messages, so the stored copy has neither the link nor the amount
      masked: statusOnly ? { amount: "[amount]", pay_link: "[payment link]" } : undefined,
    };
    // review M1: the copy rules, placeholders, content gate, length and sender first, with a stand-in link as long as a real one, so a
    // message refused for its words makes no live link
    const problem = oneOffProblem(db, to, { ...message, values: { amount: formatMoney(data.amount), pay_link: STAND_IN_LINK } });
    if (problem) return problem;
    const name = [to.contact.first_name, to.contact.last_name].filter(Boolean).join(" ") || null;
    let link: { providerInvoiceId: string; url: string };
    try {
      link = await provider.createLink({ clientId: to.clientId, db }, { amountCents: data.amount, description: data.description, contact: { email: to.contact.email, name } }, `pay-request:${to.clientId}:${data.request_id}`);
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
        { contact_id: data.contact_id, provider: provider.key, provider_invoice_id: link.providerInvoiceId, kind: "payment_link", status: "open", total_cents: data.amount, description: data.description, hosted_url: link.url, created_by: userId },
        { onConflict: "client_id,provider,provider_invoice_id", ignoreDuplicates: true },
      );
      if (error) throw dbFailure(error, "keep the payment link");
    }
    return oneOffAction(db, to, { ...message, values: { amount: formatMoney(data.amount), pay_link: link.url } });
  });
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
    const { data: invoice, error: readError } = await supabase.from("invoices").select("status, total_cents, amount_paid_cents").eq("id", data.invoice_id).maybeSingle();
    if (readError) throw dbFailure(readError, "read the invoice");
    if (!invoice) throw fail("Invoice not found.");
    if (!["draft", "open", "partially_paid"].includes(invoice.status)) throw fail("This invoice is paid or closed.");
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

// ---------------------------------------------------------------- the default provider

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
    for (let round = 0; round < 2; round++) {
      const updated = await supabase.from("payment_settings").update({ default_provider: data.provider }).eq("client_id", data.client_id).select("client_id");
      if (updated.error) throw dbFailure(updated.error, "save the default provider");
      if (updated.data?.length) return { ok: true, data: { id: data.client_id } };
      const inserted = await supabase.from("payment_settings").insert({ client_id: data.client_id, default_provider: data.provider }).select("client_id");
      if (!inserted.error) return { ok: true, data: { id: data.client_id } };
      if (inserted.error.code !== "23505") throw dbFailure(inserted.error, "save the default provider");
    }
    throw fail("Could not save the default provider. Please try again.");
  });
}
