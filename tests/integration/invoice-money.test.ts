// Invoice money (engine Task 34b), end to end against the local Supabase: an owner sets tax rates, a saved item and a coupon, builds a
// two-line invoice with a coupon and tax, saves and sends it (the totals add up to the cent, the coupon is used once, the customer's page
// shows each part); a coupon taken off frees its use; staff cannot make coupons; a late fee becomes a draft invoice the team is told about;
// {{invoice.link}} gives a reminder the invoice's own page under Manual; the shared payment path tells the team of a payment on a void
// invoice or above the total, with the deal on the task; a Stripe payment recorded with no PaymentIntent is refunded in Stripe. Nothing
// leaves: a fake email sender.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
const fakes = vi.hoisted(() => ({ email: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("@/lib/connectors/email", async (original) => ({ ...(await original<object>()), emailSenderFor: () => fakes.email }));

import { checkCoupon, createInvoice, editInvoice, type InvoiceDraftInput, removeDraftInvoice, saveCoupon, saveInvoiceDraft, saveInvoiceItem, saveLateFeePolicy, saveTaxRates, sendInvoice, setCouponActive } from "@/lib/actions/payments";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { ProviderError } from "@/lib/automation/errors";
import { stripeProvider } from "@/lib/payments/providers/stripe";
import { recordProviderPayment } from "@/lib/payments/record";
import { scopedDb } from "@/lib/sync/scoped-db";
import { addDays, localDate } from "@/lib/time";
import { Fixture, localAdmin, type Member, ok, superuserQuery } from "./db";
import { fakeEmail, publishWorkflow, tick } from "./engine-fixture";

const admin = localAdmin();
const APP = "http://app.example.test";
const ZONE = "America/Chicago";
let fx: Fixture;
let owner: Member;

const today = () => localDate(new Date(), ZONE);
async function client(name: string): Promise<number> {
  const id = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} ${randomUUID().slice(0, 6)}`, timezone: ZONE }).select("id").single(), "make a client").id;
  ok(await admin.from("messaging_settings").upsert({ client_id: id, email_provider: "gmail" }, { onConflict: "client_id" }).select("client_id"), "send email through Gmail");
  return id;
}
const contact = async (clientId: number, first = "Ana") =>
  ok(await admin.from("contacts").insert({ client_id: clientId, first_name: first, email: `${first.toLowerCase()}.${randomUUID().slice(0, 6)}@example.test` }).select("id").single(), "make a contact").id;
const as = (member: Member) => {
  session.client = member.client;
};
const linkIn = (body: string) => /http:\/\/app\.example\.test\/i\/([A-Za-z0-9_-]{43})/.exec(body)?.[1] ?? null;
const twoLines = [
  { description: "Furnace tune-up", quantity: "2", price: "150", taxable: true },
  { description: "Air filter", quantity: "1", price: "25.00", taxable: false },
];

beforeAll(async () => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("LINK_TOKEN_SECRET", randomBytes(32).toString("hex"));
  fx = await Fixture.create(admin);
  owner = await fx.owner();
});
afterEach(() => {
  fakes.email = null;
});
afterAll(async () => {
  await fx?.cleanup();
  vi.unstubAllEnvs();
});

test("an owner sends a two-line invoice with a coupon and two taxes: the totals add up, the coupon is used once, and the page shows each part", async () => {
  const c = await client("Money");
  const ana = await contact(c);
  as(owner);
  expect(await saveTaxRates({ client_id: c, rates: [{ label: "State", rate: "8.875" }, { label: "City", rate: "1%" }] })).toEqual({ ok: true, data: { id: c } });
  expect(await saveInvoiceItem({ client_id: c, name: "Furnace tune-up", price: "150", taxable: true })).toMatchObject({ ok: true });
  expect(await saveCoupon({ client_id: c, code: "save5", kind: "fixed", value: "5", max_redemptions: "10", limit_per_contact: "1", starts_on: "", ends_on: "" })).toMatchObject({ ok: true });
  expect(await checkCoupon({ client_id: c, contact_id: ana, code: " Save5 " })).toMatchObject({ ok: true, data: { code: "SAVE5", kind: "fixed", value: 500 } });

  const saved = await saveInvoiceDraft({
    client_id: c,
    contact_id: ana,
    lines: twoLines,
    discount_kind: "percent",
    discount_value: "10",
    coupon_code: "SAVE5",
    tax_labels: ["State", "City"],
    tax_inclusive: false,
    due_on: "",
    title: "Invoice",
  });
  if (!saved.ok) throw new Error(saved.error);
  expect(saved.data).toMatchObject({ total_cents: 31_370, couponDropped: false });
  const row = ok(
    await admin.from("invoices").select("status, subtotal_cents, discount_cents, coupon_code, coupon_cents, tax_cents, total_cents, description, due_on, lines").eq("id", saved.data.id).single(),
    "read the invoice",
  );
  expect(row).toMatchObject({ status: "draft", subtotal_cents: 32_500, discount_cents: 3_250, coupon_code: "SAVE5", coupon_cents: 500, tax_cents: 2_620, total_cents: 31_370, description: "Furnace tune-up and 1 more", due_on: addDays(today(), 30) });
  expect(ok(await admin.from("coupon_redemptions").select("contact_id").eq("invoice_id", saved.data.id), "read the uses")).toEqual([{ contact_id: ana }]);
  expect(superuserQuery(`select count(*)::int as n from public.audit_log where action = 'money.invoices.insert' and object_id = '${saved.data.id}'`)).toEqual([{ n: 1 }]);

  // saved again (a second click, a typo fixed): the same draft, the coupon still counted once
  const again = await saveInvoiceDraft({ client_id: c, invoice_id: saved.data.id, contact_id: ana, lines: twoLines, discount_kind: "percent", discount_value: "10", coupon_code: "SAVE5", tax_labels: ["State", "City"], tax_inclusive: false, due_on: "", title: "Invoice" });
  expect(again).toMatchObject({ ok: true, data: { id: saved.data.id, total_cents: 31_370 } });
  expect(ok(await admin.from("coupon_redemptions").select("id").eq("invoice_id", saved.data.id), "read the uses")).toHaveLength(1);
  // Ana's second invoice cannot use it (once per customer)
  expect(await saveInvoiceDraft({ client_id: c, contact_id: ana, lines: twoLines, discount_kind: "none", discount_value: "", coupon_code: "SAVE5", tax_labels: [], tax_inclusive: false, due_on: "", title: "Invoice" })).toMatchObject({
    ok: false,
    fieldErrors: { coupon_code: "This coupon cannot be used now: it is off, out of date, or used up." },
  });

  // sent: the email has the total due; the page has the lines and the parts of the total
  const email = fakeEmail();
  fakes.email = email.sender;
  expect(await sendInvoice({ invoice_id: saved.data.id, channel: "email", request_id: randomUUID() })).toMatchObject({ ok: true });
  expect(email.sent[0]!.body).toContain("Furnace tune-up and 1 more: $313.70");
  const view = ok(await admin.rpc("invoice_view", { p_token: linkIn(email.sent[0]!.body)!, p_record: false }), "read the page") as Record<string, unknown>;
  expect(view).toMatchObject({
    total_cents: 31_370,
    lines: [
      { description: "Furnace tune-up", quantity: 2, unit_cents: 15_000, amount_cents: 30_000 },
      { description: "Air filter", quantity: 1, unit_cents: 2_500, amount_cents: 2_500 },
    ],
    money: { subtotal_cents: 32_500, discount_bp: 1000, coupon_code: "SAVE5", taxes: [{ label: "State", cents: 2_355 }, { label: "City", cents: 265 }] },
  });
});

// Review I-3: the coupon's use is recorded before the coupon goes on the invoice. A failed call leaves the draft without the coupon (and
// says so); saving again uses it once and puts it on.
test("a coupon call that fails leaves the draft without the coupon, and saving again uses it once", async () => {
  const c = await client("Coupon retry");
  const ana = await contact(c);
  as(owner);
  const made = await saveCoupon({ client_id: c, code: "TRY5", kind: "fixed", value: "5", max_redemptions: "1", limit_per_contact: "", starts_on: "", ends_on: "" });
  if (!made.ok) throw new Error(made.error);
  const real = owner.client as unknown as { rpc: (name: string, args: object) => PromiseLike<unknown> };
  let failures = 1;
  session.client = new Proxy(real, {
    get(target, key, receiver) {
      if (key !== "rpc") return Reflect.get(target, key, receiver);
      return (name: string, args: object) => (name === "coupon_redeem" && failures-- > 0 ? Promise.resolve({ data: null, error: { code: "08006", message: "lost" } }) : real.rpc(name, args));
    },
  });
  const base = { client_id: c, contact_id: ana, lines: twoLines.slice(0, 1), discount_kind: "none" as const, discount_value: "", coupon_code: "TRY5", tax_labels: [], tax_inclusive: false, due_on: "", title: "Invoice" };
  const first = await saveInvoiceDraft(base);
  expect(first).toMatchObject({ ok: true, data: { total_cents: 30_000, couponDropped: true } });
  if (!first.ok) return;
  const read = async () => ok(await admin.from("invoices").select("coupon_id, coupon_cents, total_cents").eq("id", first.data.id).single(), "read the invoice");
  expect(await read()).toEqual({ coupon_id: null, coupon_cents: 0, total_cents: 30_000 }); // no discount without a recorded use
  expect(ok(await admin.from("coupon_redemptions").select("id").eq("coupon_id", made.data.id), "read the uses")).toHaveLength(0);

  const again = await saveInvoiceDraft({ ...base, invoice_id: first.data.id });
  expect(again).toMatchObject({ ok: true, data: { id: first.data.id, total_cents: 29_500, couponDropped: false } });
  expect(await read()).toEqual({ coupon_id: made.data.id, coupon_cents: 500, total_cents: 29_500 });
  expect(ok(await admin.from("coupon_redemptions").select("invoice_id").eq("coupon_id", made.data.id), "read the uses")).toEqual([{ invoice_id: first.data.id }]);
  // and once more: still one use (the coupon is held)
  expect(await saveInvoiceDraft({ ...base, invoice_id: first.data.id })).toMatchObject({ ok: true, data: { total_cents: 29_500 } });
  expect(ok(await admin.from("coupon_redemptions").select("id").eq("coupon_id", made.data.id), "read the uses")).toHaveLength(1);
  // review M-7: the single-amount change refuses an invoice made of lines
  expect(await editInvoice({ invoice_id: first.data.id, description: "x", amount: "1", due_on: "", title: "Invoice", terms: "" })).toEqual({ ok: false, error: "Change it in the invoice editor." });
});

// Task 92-5 (C91, 34b re-review N-2): the coupon's use recorded but its answer lost is found, so the coupon goes on; a draft sent from
// another tab before the coupon went on keeps no coupon and frees its use.
test("a coupon whose answer is lost after its use was recorded still goes on the draft, used once", async () => {
  const c = await client("Coupon lost answer");
  const ana = await contact(c);
  as(owner);
  const made = await saveCoupon({ client_id: c, code: "LOST5", kind: "fixed", value: "5", max_redemptions: "", limit_per_contact: "", starts_on: "", ends_on: "" });
  if (!made.ok) throw new Error(made.error);
  const real = owner.client as unknown as { rpc: (name: string, args: object) => PromiseLike<unknown> };
  session.client = new Proxy(real, {
    get(target, key, receiver) {
      if (key !== "rpc") return Reflect.get(target, key, receiver);
      // the use is recorded, then the answer is lost on the way back
      return async (name: string, args: object) => (name === "coupon_redeem" ? (await real.rpc(name, args), { data: null, error: { code: "08006", message: "lost" } }) : real.rpc(name, args));
    },
  });
  const saved = await saveInvoiceDraft({ client_id: c, contact_id: ana, lines: twoLines.slice(0, 1), discount_kind: "none", discount_value: "", coupon_code: "LOST5", tax_labels: [], tax_inclusive: false, due_on: "", title: "Invoice" });
  expect(saved).toMatchObject({ ok: true, data: { total_cents: 29_500, couponDropped: false } });
  if (!saved.ok) return;
  expect(ok(await admin.from("invoices").select("coupon_id, coupon_cents, total_cents").eq("id", saved.data.id).single(), "read the invoice")).toEqual({ coupon_id: made.data.id, coupon_cents: 500, total_cents: 29_500 });
  expect(ok(await admin.from("coupon_redemptions").select("invoice_id").eq("coupon_id", made.data.id), "read the uses")).toEqual([{ invoice_id: saved.data.id }]);
});

test("a draft sent from another tab while its coupon is being used keeps no coupon, and the use is freed", async () => {
  const c = await client("Coupon raced");
  const ana = await contact(c);
  as(owner);
  const made = await saveCoupon({ client_id: c, code: "RACE5", kind: "fixed", value: "5", max_redemptions: "", limit_per_contact: "", starts_on: "", ends_on: "" });
  if (!made.ok) throw new Error(made.error);
  const real = owner.client as unknown as { rpc: (name: string, args: object) => PromiseLike<unknown> };
  session.client = new Proxy(real, {
    get(target, key, receiver) {
      if (key !== "rpc") return Reflect.get(target, key, receiver);
      return async (name: string, args: object) => {
        const answer = await real.rpc(name, args);
        // meanwhile another tab sends the draft as it was (no coupon)
        if (name === "coupon_redeem") superuserQuery(`update public.invoices set status = 'open', sent_at = now() where id = ${(args as { p_invoice_id: number }).p_invoice_id} returning id`);
        return answer;
      };
    },
  });
  const saved = await saveInvoiceDraft({ client_id: c, contact_id: ana, lines: twoLines.slice(0, 1), discount_kind: "none", discount_value: "", coupon_code: "RACE5", tax_labels: [], tax_inclusive: false, due_on: "", title: "Invoice" });
  expect(saved).toEqual({ ok: false, error: "This invoice changed meanwhile. Reload the page and try again." });
  const row = ok(await admin.from("invoices").select("id, status, coupon_id, total_cents").eq("client_id", c).single(), "read the invoice");
  expect(row).toMatchObject({ status: "open", coupon_id: null, total_cents: 30_000 }); // sent at the total it went with
  expect(ok(await admin.from("coupon_redemptions").select("id").eq("coupon_id", made.data.id), "read the uses")).toEqual([]); // not counted
});

// Task 92-5 fix round 1. The owner's session with coupon_redeem run for real, then `after` (another tab's work; it may return a lost
// answer); with failUseRead, the session's reads of coupon_redemptions fail once coupon_redeem has run.
const LOST = { data: null, error: { code: "08006", message: "lost" } };
const CHANGED = "This invoice changed meanwhile. Reload the page and try again.";
function redeemThen(after: (invoiceId: number) => typeof LOST | void, failUseRead = false) {
  const real = owner.client as unknown as { rpc: (name: string, args: object) => PromiseLike<unknown>; from: (table: string) => unknown };
  let redeemed = false;
  session.client = new Proxy(real, {
    get(target, key, receiver) {
      if (key === "rpc")
        return async (name: string, args: object) => {
          const answer = await real.rpc(name, args);
          if (name !== "coupon_redeem") return answer;
          redeemed = true;
          return after((args as { p_invoice_id: number }).p_invoice_id) ?? answer;
        };
      if (key === "from" && failUseRead)
        return (table: string) => {
          if (table !== "coupon_redemptions" || !redeemed) return real.from(table);
          const failed = { select: () => failed, eq: () => failed, maybeSingle: async () => LOST };
          return failed;
        };
      return Reflect.get(target, key, receiver);
    },
  });
}
const oneLine = (c: number, ana: number, code: string): InvoiceDraftInput => ({
  client_id: c,
  contact_id: ana,
  lines: twoLines.slice(0, 1),
  discount_kind: "none",
  discount_value: "",
  coupon_code: code,
  tax_labels: [],
  tax_inclusive: false,
  due_on: "",
  title: "Invoice",
});
async function couponOf(c: number, code: string, max = "") {
  const made = await saveCoupon({ client_id: c, code, kind: "fixed", value: "5", max_redemptions: max, limit_per_contact: "", starts_on: "", ends_on: "" });
  if (!made.ok) throw new Error(made.error);
  return made.data.id;
}
const usesOf = async (couponId: number) => ok(await admin.from("coupon_redemptions").select("invoice_id").eq("coupon_id", couponId), "read the uses");

// review I-1: the answer is lost while another tab saves the same coupon (coupon_redeem answers true for the use already recorded), puts it
// on and sends the draft: the sent invoice keeps its coupon's one use
test("a lost answer while another tab puts the same coupon on and sends the draft keeps that coupon's one use", async () => {
  const c = await client("Coupon kept");
  const ana = await contact(c);
  as(owner);
  const keep = await couponOf(c, "KEEP5");
  redeemThen((invoiceId) => {
    superuserQuery(`update public.invoices set coupon_id = ${keep}, coupon_code = 'KEEP5', coupon_cents = 500, total_cents = 29500 where id = ${invoiceId} returning id`);
    superuserQuery(`update public.invoices set status = 'open', sent_at = now() where id = ${invoiceId} returning id`);
    return LOST;
  });
  expect(await saveInvoiceDraft(oneLine(c, ana, "KEEP5"))).toEqual({ ok: false, error: CHANGED });
  const row = ok(await admin.from("invoices").select("id, status, coupon_id, total_cents").eq("client_id", c).single(), "read the invoice");
  expect(row).toMatchObject({ status: "open", coupon_id: keep, total_cents: 29_500 });
  expect(await usesOf(keep)).toEqual([{ invoice_id: row.id }]);
});

// review I-2: another tab's send claimed the draft at the provider (provider_tried_at; still a draft until its message goes)
test("a draft another tab started at the provider while its coupon is being used keeps no coupon, and the use is freed", async () => {
  const c = await client("Coupon tried");
  const ana = await contact(c);
  as(owner);
  const tried = await couponOf(c, "TRIED5");
  redeemThen((invoiceId) => void superuserQuery(`update public.invoices set provider_tried_at = now() where id = ${invoiceId} returning id`));
  expect(await saveInvoiceDraft(oneLine(c, ana, "TRIED5"))).toEqual({ ok: false, error: CHANGED });
  expect(ok(await admin.from("invoices").select("status, coupon_id, total_cents").eq("client_id", c).single(), "read the invoice")).toEqual({ status: "draft", coupon_id: null, total_cents: 30_000 });
  expect(await usesOf(tried)).toEqual([]);
});

// review M-4, fix round 2 (re-review R-4): the answer is lost and the check for the use fails too. The coupon is left off and the draft's id
// comes back (couponDropped), so the editor's next Save changes that same draft: no second draft holds the coupon's only use
test("a lost answer whose check also fails leaves the coupon off on the same draft; saving it again puts the coupon on, used once", async () => {
  const c = await client("Coupon unchecked");
  const ana = await contact(c);
  as(owner);
  const once = await couponOf(c, "CHECK5", "1");
  redeemThen(() => LOST, true);
  const first = await saveInvoiceDraft(oneLine(c, ana, "CHECK5"));
  expect(first).toMatchObject({ ok: true, data: { total_cents: 30_000, couponDropped: true } });
  if (!first.ok) return;
  as(owner);
  expect(await saveInvoiceDraft({ ...oneLine(c, ana, "CHECK5"), invoice_id: first.data.id })).toMatchObject({ ok: true, data: { id: first.data.id, total_cents: 29_500, couponDropped: false } });
  expect(ok(await admin.from("invoices").select("id, coupon_id").eq("client_id", c), "read the invoices")).toEqual([{ id: first.data.id, coupon_id: once }]);
  expect(await usesOf(once)).toEqual([{ invoice_id: first.data.id }]);
});

test("a coupon taken off a draft frees its use; off, a coupon is refused; staff cannot make one; an unknown tax rate is refused", async () => {
  const c = await client("Coupon off");
  const ana = await contact(c);
  as(owner);
  const made = await saveCoupon({ client_id: c, code: "ONCE", kind: "percent", value: "50", max_redemptions: "1", limit_per_contact: "", starts_on: "", ends_on: "" });
  if (!made.ok) throw new Error(made.error);
  const base = { client_id: c, contact_id: ana, lines: twoLines.slice(0, 1), discount_kind: "none" as const, discount_value: "", tax_labels: [], tax_inclusive: false, due_on: "", title: "Invoice" };
  const first = await saveInvoiceDraft({ ...base, coupon_code: "ONCE" });
  if (!first.ok) throw new Error(first.error);
  expect(first.data.total_cents).toBe(15_000);
  expect(await saveInvoiceDraft({ ...base, invoice_id: first.data.id, coupon_code: "" })).toMatchObject({ ok: true, data: { total_cents: 30_000 } });
  expect(ok(await admin.from("coupon_redemptions").select("id").eq("coupon_id", made.data.id), "read the uses")).toHaveLength(0);
  expect(await setCouponActive({ coupon_id: made.data.id, active: false })).toMatchObject({ ok: true });
  expect(await checkCoupon({ client_id: c, contact_id: ana, code: "ONCE" })).toMatchObject({ ok: false, fieldErrors: { coupon_code: expect.stringContaining("cannot be used now") } });
  expect(await saveInvoiceDraft({ ...base, tax_labels: ["Nope"], coupon_code: "" })).toMatchObject({ ok: false, fieldErrors: { tax_labels: expect.any(String) } });

  const staff = await fx.member("staff", [c]);
  as(staff);
  expect(await saveCoupon({ client_id: c, code: "STAFF", kind: "fixed", value: "1", max_redemptions: "", limit_per_contact: "", starts_on: "", ends_on: "" })).toMatchObject({ ok: false });
  expect(ok(await admin.from("coupons").select("code").eq("client_id", c), "read the coupons")).toEqual([{ code: "ONCE" }]);
});

test("a late fee becomes a draft invoice on its invoice's contact, once; owners and admins are told with no amount, and it is sent like any invoice", async () => {
  const c = await client("Late");
  const ana = await contact(c);
  as(owner);
  expect(await saveLateFeePolicy({ client_id: c, kind: "percent", value: "1.5", grace_days: "5", every_days: "", max_count: "", cap: "" })).toEqual({ ok: true, data: { id: c } });
  const parent = ok(
    await admin.from("invoices").insert({ client_id: c, contact_id: ana, provider: "manual", status: "open", total_cents: 50_000, description: "Old job", due_on: addDays(today(), -10) }).select("id, number").single(),
    "an overdue invoice",
  );
  // review I-1: only an invoice sent after the policy took effect is charged; sent_at by the database's clock, as since is
  superuserQuery(`update public.invoices set sent_at = now() where id = ${parent.id} returning id`);
  const before = ok(
    await admin.from("invoices").insert({ client_id: c, contact_id: ana, provider: "manual", status: "open", total_cents: 50_000, description: "Older job", due_on: addDays(today(), -10), sent_at: addDays(today(), -40) + "T12:00:00Z" }).select("id").single(),
    "an invoice sent before the policy",
  );
  superuserQuery("select private.invoice_late_fees() as n");
  superuserQuery("select private.invoice_late_fees() as n");
  const fees = ok(await admin.from("invoices").select("id, number, status, total_cents, title, contact_id").eq("parent_invoice_id", parent.id), "read the late fees");
  expect(fees).toEqual([{ id: expect.any(Number), number: expect.any(String), status: "draft", total_cents: 750, title: "Late fee", contact_id: ana }]);
  // review I-2: a late fee's draft is voided, never removed (removed, the next run would make it again)
  expect(await removeDraftInvoice({ invoice_id: fees[0]!.id })).toEqual({ ok: false, error: "This draft is a late fee. Void it instead; it is not charged again." });
  const alerts = ok(await admin.from("notifications").select("text, link").eq("client_id", c).eq("user_id", owner.id), "read the alerts");
  expect(alerts).toEqual([{ text: `Late fee ${fees[0]!.number} on ${parent.number} is ready to send`, link: `/clients/${c}/contacts/${ana}` }]);

  const email = fakeEmail();
  fakes.email = email.sender;
  expect(await sendInvoice({ invoice_id: fees[0]!.id, channel: "email", request_id: randomUUID() })).toMatchObject({ ok: true });
  expect(email.sent[0]!.body).toContain(`Late fee on ${parent.number}: $7.50`);
  expect(ok(await admin.from("invoices").select("id").eq("parent_invoice_id", before.id), "read its late fees")).toEqual([]);

});

// Task 92-5 (C88, 34b review M-4): the hourly job drafts a late fee on the default provider even when it is not connected; sending it then
// says which provider and what to do.
test("a late fee drafted on a default provider that is not connected says why when it is sent", async () => {
  const c = await client("Late on Stripe");
  const ana = await contact(c);
  as(owner);
  expect(await saveLateFeePolicy({ client_id: c, kind: "flat", value: "25", grace_days: "0", every_days: "", max_count: "", cap: "" })).toEqual({ ok: true, data: { id: c } });
  // Stripe was the default; its connection is gone
  ok(await admin.from("payment_settings").update({ default_provider: "stripe" }).eq("client_id", c).select("client_id"), "make Stripe the default");
  const parent = ok(
    await admin.from("invoices").insert({ client_id: c, contact_id: ana, provider: "manual", status: "open", total_cents: 10_000, description: "Old job", due_on: addDays(today(), -3) }).select("id").single(),
    "an overdue invoice",
  );
  superuserQuery(`update public.invoices set sent_at = now() where id = ${parent.id} returning id`);
  superuserQuery("select private.invoice_late_fees() as n");
  const fee = ok(await admin.from("invoices").select("id, provider, status").eq("parent_invoice_id", parent.id).single(), "read the late fee");
  expect(fee).toMatchObject({ provider: "stripe", status: "draft" });
  expect(await sendInvoice({ invoice_id: fee.id, channel: "email", request_id: randomUUID() })).toEqual({
    ok: false,
    error: "Stripe, this client's default payment provider, is not connected, so nothing can be made or sent through it. An owner or admin can connect it on the Connections page, or choose another default in Settings → Payments.",
  });
});

// Task 92-5 fix round 1 (review M-2): a funding client whose default is still Stripe (left from before its pack changed; connecting Stripe is
// refused for it, PY001), and a default provider that is not built yet
test("a funding client's Stripe default and a provider not built yet are each said in their own words", async () => {
  const c = await client("Funding on Stripe");
  const ana = await contact(c);
  ok(await admin.from("payment_settings").upsert({ client_id: c, default_provider: "stripe" }, { onConflict: "client_id" }).select("client_id"), "Stripe was the default");
  ok(await admin.from("clients").update({ pack_key: "funding" }).eq("id", c).select("id"), "the client moved to funding");
  as(owner);
  const invoice = { client_id: c, contact_id: ana, description: "Consulting", amount: "500", due_on: "" };
  expect(await createInvoice(invoice)).toEqual({
    ok: false,
    error: "Stripe cannot be used for funding or credit repair clients. Use Authorize.net or NMI. An owner or admin can choose another default in Settings → Payments.",
  });
  const sq = await client("Square default");
  ok(await admin.from("payment_settings").upsert({ client_id: sq, default_provider: "square" }, { onConflict: "client_id" }).select("client_id"), "a provider not built yet");
  expect(await createInvoice({ ...invoice, client_id: sq, contact_id: await contact(sq) })).toEqual({
    ok: false,
    error: "Square cannot be used here yet. An owner or admin can choose another default in Settings → Payments.",
  });
  expect(ok(await admin.from("invoices").select("id").in("client_id", [c, sq]), "read the invoices")).toEqual([]);
});

test("{{invoice.link}} gives a Manual invoice's reminder the invoice's own page, and the stored copy masks it", async () => {
  const c = await client("Invoice link");
  const ana = await contact(c);
  ok(
    await admin.from("invoices").insert({ client_id: c, contact_id: ana, provider: "manual", status: "open", total_cents: 4_000, description: "Repair", due_on: addDays(today(), -1), sent_at: new Date().toISOString() }).select("id"),
    "an overdue Manual invoice",
  );
  const def: WorkflowDefinition = {
    schema: 1,
    triggers: [{ id: "t_overdue1", kind: "invoice.overdue", params: {} }],
    settings: { subject: "invoice", reentry: "never", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [{ id: "n_mail01", type: "action", kind: "send_email", params: { subject: "Invoice {{invoice.number}}", body: "Your invoice is past due. See it here: {{invoice.link}}" }, purpose: "transactional" }],
  };
  await publishWorkflow(fx, { id: c }, def);
  superuserQuery("select private.invoice_overdue_sweep() as n");
  const email = fakeEmail();
  for (let i = 0; i < 100 && fx.pendingEvents() > 0; i++) await admin.rpc("engine_match_events", { p_limit: 50 });
  for (let i = 0; i < 3; i++) await tick({ providers: { email: email.sender }, log: { error: () => {} } });
  expect(email.sent).toHaveLength(1);
  const token = linkIn(email.sent[0]!.body);
  expect(token).not.toBeNull();
  expect(ok(await admin.rpc("invoice_view", { p_token: token!, p_record: false }), "read the page")).toMatchObject({ total_cents: 4_000, pay_url: null });
  // the stored copy masks it (EN14)
  expect(ok(await admin.from("messages").select("body").eq("client_id", c), "read the messages").map((m) => m.body)).toEqual(["Your invoice is past due. See it here: [invoice link]"]);
});

test("the shared payment path tells the team of a payment on a void invoice or above the total, once, with the deal on the task", async () => {
  const c = await client("Odd payments");
  const pipeline = ok(await admin.from("pipelines").insert({ client_id: c, key: "sales", name: "Sales" }).select("id").single(), "a pipeline").id;
  const stage = ok(await admin.from("pipeline_stages").insert({ client_id: c, pipeline_id: pipeline, key: "new", name: "New", kind: "open", position: 1 }).select("id").single(), "a stage").id;
  const deal = ok(await admin.from("opportunities").insert({ client_id: c, pipeline_id: pipeline, stage_id: stage, name: "Job" }).select("id").single(), "a deal with no contact").id;
  const inv = ok(
    await admin.from("invoices").insert({ client_id: c, opportunity_id: deal, provider: "stripe", provider_invoice_id: "in_odd1", status: "open", total_cents: 10_000, description: "Job" }).select("id, number").single(),
    "a Stripe invoice on the deal",
  );
  await fx.member("admin");
  const db = scopedDb(admin, c);
  const pay = (id: string, cents: number) =>
    recordProviderPayment(db, c, { provider: "stripe", type: "succeeded", providerPaymentId: id, providerInvoiceId: "in_odd1", amountCents: cents, method: "card", occurredAt: new Date().toISOString() });
  await pay("pi_odd1", 10_000);
  expect(ok(await admin.from("tasks").select("id").eq("client_id", c), "no task for an exact payment")).toHaveLength(0);
  await pay("pi_odd2", 2_000);
  await pay("pi_odd2", 2_000); // the same event again adds nothing
  await pay("pi_odd3", 1_000);
  const tasks = ok(await admin.from("tasks").select("title, contact_id, opportunity_id").eq("client_id", c), "read the tasks");
  expect(tasks).toEqual([{ title: `Payment above the amount due on ${inv.number}`, contact_id: null, opportunity_id: deal }]);
  const alerts = ok(await admin.from("notifications").select("text, link").eq("client_id", c), "read the alerts");
  expect(alerts.length).toBeGreaterThanOrEqual(2); // the owner and the admin
  expect(new Set(alerts.map((a) => a.link))).toEqual(new Set([`/clients/${c}/opportunities/${deal}`]));
  expect(alerts.every((a) => !a.text.includes("$"))).toBe(true); // no amount (EN10)
});

test("a Stripe payment recorded with no PaymentIntent (while Stripe could not be read) is refunded in Stripe, said in words", async () => {
  const c = await client("Refund in Stripe");
  const failure = await stripeProvider.refund!({ clientId: c, db: scopedDb(admin, c) }, "in_snapshot1:paid", 100, "k").catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ProviderError);
  expect((failure as ProviderError).code).toBe("REFUND_IN_STRIPE");
});
