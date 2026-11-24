import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return {
    createServerSupabase: async () => {
      const client = fake.client();
      return { ...client, auth: { ...client.auth, getClaims: async () => ({ data: fake.user ? { claims: { sub: fake.user.id, aal: "aal2" } } : null }) } };
    },
  };
});

import { saveClientBilling } from "@/lib/actions/billing";
import { canManageBilling, getAgencyRole, getMemberRoles, type MemberRole } from "@/lib/data/load";
import { fake } from "./fake-supabase";

const form = { client_id: 7, monthly_fee: "497", setup_fee: "1500.00", term_months: "3", started_on: "2026-10-01", went_live_on: "", term_ends_on: "2027-01-01", billing_status: "active", notes: " " };
const blank = { client_id: 7, monthly_fee: "", setup_fee: "", term_months: "", started_on: "", went_live_on: "", term_ends_on: "", billing_status: "paused", notes: "" };

beforeEach(() => {
  fake.reset();
  fake.ok("client_billing.upsert", [{ client_id: 7 }]);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

// What the action tells the form about one input: its field errors, or null when the save went through.
async function errorsFor(input: Partial<typeof form>) {
  const result = await saveClientBilling({ ...form, ...input });
  return result.ok ? null : (result.fieldErrors ?? {});
}

// ---------------------------------------------------------------- saveClientBilling

test("saves dollars as cents and blanks as null, upserting on the client", async () => {
  fake.ok("client_billing.upsert", [{ client_id: 7 }]);
  expect(await saveClientBilling(form)).toEqual({ ok: true, data: { client_id: 7 } });
  const call = fake.one("client_billing.upsert");
  expect(call.payload).toEqual({ client_id: 7, monthly_fee_cents: 49700, setup_fee_cents: 150000, term_months: 3, started_on: "2026-10-01", went_live_on: null, term_ends_on: "2027-01-01", billing_status: "active", notes: null });
  expect(call.options).toEqual({ onConflict: "client_id" });
});

test("rejects a bad amount, status, term and dates before any write", async () => {
  const result = await saveClientBilling({ ...form, monthly_fee: "4.975", billing_status: "unpaid", term_months: "0", went_live_on: "2026-09-01", term_ends_on: "2026-09-30" });
  expect(result).toMatchObject({ ok: false, fieldErrors: { monthly_fee: expect.any(String), billing_status: expect.any(String), term_months: expect.any(String), went_live_on: "Go-live cannot be before the start", term_ends_on: "The term cannot end before it starts" } });
  expect(fake.all("client_billing.upsert")).toHaveLength(0);
});

test("a staff member's save is refused by the database with the access message", async () => {
  fake.fail("client_billing.upsert", { code: "42501", message: "new row violates row-level security policy" });
  expect(await saveClientBilling(form)).toEqual({ ok: false, error: "You do not have access to this client. Sign in again with MFA and retry." });
});

test("blank fees are zero and a blank term and blank dates are null", async () => {
  await saveClientBilling(blank);
  expect(fake.one("client_billing.upsert").payload).toEqual({ client_id: 7, monthly_fee_cents: 0, setup_fee_cents: 0, term_months: null, started_on: null, went_live_on: null, term_ends_on: null, billing_status: "paused", notes: null });
});

test("every billing status is accepted and nothing else", async () => {
  for (const status of ["active", "past_due", "paused", "canceled"]) expect(await errorsFor({ billing_status: status })).toBeNull();
  for (const status of ["", "Active", "unpaid", "past due"]) expect(await errorsFor({ billing_status: status })).toEqual({ billing_status: "Choose a billing status" });
});

test("an amount is dollars with at most two decimals, up to $100,000,000", async () => {
  const message = "Enter an amount like 497 or 497.50";
  for (const amount of ["497.50", "0", "0.05", " 12 ", "100000000"]) expect(await errorsFor({ monthly_fee: amount, setup_fee: amount })).toBeNull();
  for (const amount of ["-1", "1e3", "$497", "497,50", "497.", ".5", "four", "4.975"]) expect(await errorsFor({ monthly_fee: amount, setup_fee: amount })).toEqual({ monthly_fee: message, setup_fee: message });
  const tooMuch = "Use an amount up to 100,000,000";
  expect(await errorsFor({ setup_fee: "100000000.01" })).toEqual({ setup_fee: tooMuch });
  expect(await errorsFor({ monthly_fee: "9999999999999" })).toEqual({ monthly_fee: tooMuch });
  expect(await errorsFor({ monthly_fee: "9007199254740991" })).toEqual({ monthly_fee: expect.any(String) }); // too large for a safe integer of cents
  fake.calls = [];
  await saveClientBilling({ ...form, monthly_fee: "497.5" });
  expect(fake.one("client_billing.upsert").payload).toMatchObject({ monthly_fee_cents: 49750 });
});

test("the term is whole months from 1 to 120", async () => {
  const message = "Use whole months from 1 to 120";
  for (const term of ["1", "120", " 12 ", "012"]) expect(await errorsFor({ term_months: term })).toBeNull();
  for (const term of ["0", "121", "-3", "1.5", "3 months", "1e2", "12345678901234567890"]) expect(await errorsFor({ term_months: term })).toEqual({ term_months: message });
});

test("a date is a real calendar day", async () => {
  for (const date of ["2026-02-28", "2028-02-29", "0001-01-01"]) expect(await errorsFor({ started_on: date, term_ends_on: "" })).toBeNull();
  for (const date of ["2026-02-30", "2027-02-29", "2026-13-01", "10/01/2026", "2026-1-5", "0000-01-01", "soon"]) expect(await errorsFor({ started_on: date })).toEqual({ started_on: "Use a date" });
});

test("go-live and the term end may fall on the start day but not before it", async () => {
  expect(await errorsFor({ went_live_on: "2026-10-01", term_ends_on: "2026-10-01" })).toBeNull();
  expect(await errorsFor({ went_live_on: "2026-09-30" })).toEqual({ went_live_on: "Go-live cannot be before the start" });
  expect(await errorsFor({ term_ends_on: "2026-09-30" })).toEqual({ term_ends_on: "The term cannot end before it starts" });
});

test("no order is checked without a start, or against a date that is not a date", async () => {
  expect(await errorsFor({ started_on: "", went_live_on: "2020-01-01", term_ends_on: "2020-01-02" })).toBeNull();
  expect(await errorsFor({ started_on: "2026-02-30", went_live_on: "2026-02-15", term_ends_on: "2026-02-16" })).toEqual({ started_on: "Use a date" });
  expect(await errorsFor({ went_live_on: "2026-13-40" })).toEqual({ went_live_on: "Use a date" });
});

test("notes are trimmed, kept up to 2000 characters, and blank means none", async () => {
  await saveClientBilling({ ...form, notes: "  Net 30  " });
  expect(fake.one("client_billing.upsert").payload).toMatchObject({ notes: "Net 30" });
  expect(await errorsFor({ notes: "x".repeat(2000) })).toBeNull();
  expect(await errorsFor({ notes: "x".repeat(2001) })).toEqual({ notes: "Use 2000 characters or fewer" });
});

test("notes must be sent, so a partial input cannot clear the stored notes", async () => {
  const withoutNotes = Object.fromEntries(Object.entries(form).filter(([name]) => name !== "notes"));
  for (const input of [withoutNotes, { ...form, notes: undefined }, { ...form, notes: null }]) {
    expect(await saveClientBilling(input as typeof form)).toMatchObject({ ok: false, fieldErrors: { notes: expect.any(String) } });
  }
  expect(fake.all("client_billing.upsert")).toHaveLength(0);
  await saveClientBilling({ ...form, notes: "" }); // an empty box is the way to clear them
  expect(fake.one("client_billing.upsert").payload).toMatchObject({ notes: null });
});

test("the client id must be a positive whole number", async () => {
  for (const id of [0, -1, 1.5, Number.NaN]) {
    expect(await saveClientBilling({ ...form, client_id: id })).toMatchObject({ ok: false, fieldErrors: { client_id: expect.any(String) } });
  }
  expect(fake.all("client_billing.upsert")).toHaveLength(0);
});

test("the write is signed-in only, and nothing from the input but the form fields reaches it", async () => {
  fake.user = null;
  expect(await saveClientBilling(form)).toEqual({ ok: false, error: "Sign in to continue." });
  expect(fake.all("client_billing.upsert")).toHaveLength(0);
  fake.user = { id: "user-1" };
  await saveClientBilling({ ...form, user_id: "someone-else", created_at: "2020-01-01" } as typeof form);
  expect(Object.keys(fake.one("client_billing.upsert").payload as object).sort()).toEqual(
    ["billing_status", "client_id", "monthly_fee_cents", "notes", "setup_fee_cents", "started_on", "term_ends_on", "term_months", "went_live_on"],
  );
});

test("input that is not even an object ends with a message, not a crash", async () => {
  for (const input of [null, undefined, "x", 7, []]) expect(await saveClientBilling(input as never)).toMatchObject({ ok: false });
  expect(fake.all("client_billing.upsert")).toHaveLength(0);
});

test("a write that returns no row is a client that is not there", async () => {
  fake.ok("client_billing.upsert", []);
  expect(await saveClientBilling(form)).toEqual({ ok: false, error: "Client not found." });
});

test("another database error is a plain message, and only its code is logged (SEC-1: never the database's text)", async () => {
  fake.fail("client_billing.upsert", { code: "23514", message: "new row violates check constraint" });
  expect(await saveClientBilling(form)).toEqual({ ok: false, error: "Could not save the billing record. Please try again." });
  expect(console.error).toHaveBeenCalledWith("could not save the billing record", { code: "23514" });
});

// ---------------------------------------------------------------- who may see billing

const roles = (...entries: [number, MemberRole["role"]][]): MemberRole[] => entries.map(([agency_id, role]) => ({ agency_id, role }));

test("owners and admins manage billing, staff and nobody do not", () => {
  expect(canManageBilling(roles([1, "owner"]))).toBe(true);
  expect(canManageBilling(roles([1, "admin"]))).toBe(true);
  expect(canManageBilling(roles([1, "staff"]))).toBe(false);
  expect(canManageBilling([])).toBe(false);
});

test("billing is managed per agency when an agency is given", () => {
  const mixed = roles([1, "staff"], [2, "admin"]);
  expect(canManageBilling(mixed)).toBe(true);
  expect(canManageBilling(mixed, 2)).toBe(true);
  expect(canManageBilling(mixed, 1)).toBe(false);
  expect(canManageBilling(mixed, 3)).toBe(false);
});

test("getMemberRoles reads the signed-in user's own memberships and drops a role it does not know", async () => {
  fake.ok("agency_members.select", [{ agency_id: 1, role: "owner" }, { agency_id: 2, role: "janitor" }, { agency_id: 3, role: "staff" }]);
  expect(await getMemberRoles()).toEqual(roles([1, "owner"], [3, "staff"]));
  const call = fake.one("agency_members.select");
  expect(call.filters).toEqual(expect.arrayContaining([["eq", "user_id", "user-1"]]));
});

test("getAgencyRole(id) is the role in that agency, getAgencyRole() the strongest, and null without a membership", async () => {
  fake.ok("agency_members.select", [{ agency_id: 1, role: "staff" }, { agency_id: 2, role: "admin" }]);
  expect(await getAgencyRole(1)).toBe("staff");
  expect(await getAgencyRole(2)).toBe("admin");
  expect(await getAgencyRole(3)).toBeNull();
  expect(await getAgencyRole()).toBe("admin");
  fake.ok("agency_members.select", [{ agency_id: 1, role: "admin" }, { agency_id: 2, role: "owner" }, { agency_id: 3, role: "staff" }]);
  expect(await getAgencyRole()).toBe("owner");
  fake.ok("agency_members.select", []);
  expect(await getAgencyRole()).toBeNull();
});

test("a failed read of the memberships goes to the error page", async () => {
  fake.fail("agency_members.select", { code: "XX000", message: "boom" });
  await expect(getMemberRoles()).rejects.toThrow("Could not load your team roles.");
});

// Task 29: the client's onboarding deal in the agency's own client (its alert client), which hears of the client's A2P status changes.
test("the onboarding deal is a deal of the agency's alert client; blank clears it, left out keeps it", async () => {
  const deal = "Choose a deal from the list";
  // left out: the stored link is kept (the upsert does not name it)
  await saveClientBilling(form);
  expect(fake.one("client_billing.upsert").payload).not.toHaveProperty("onboarding_opportunity_id");
  // blank: cleared
  fake.calls = [];
  expect(await saveClientBilling({ ...form, onboarding_opportunity_id: "" })).toEqual({ ok: true, data: { client_id: 7 } });
  expect(fake.one("client_billing.upsert").payload).toMatchObject({ onboarding_opportunity_id: null });
  // a deal of the alert client
  fake.calls = [];
  fake.ok("clients.select", { agencies: { alert_client_id: 3 } });
  fake.ok("opportunities.select", { client_id: 3 });
  expect(await saveClientBilling({ ...form, onboarding_opportunity_id: "42" })).toEqual({ ok: true, data: { client_id: 7 } });
  expect(fake.one("client_billing.upsert").payload).toMatchObject({ onboarding_opportunity_id: 42 });
  // a deal of any other client, a deal that is not there, or no alert client: refused before any write
  for (const [opportunity, alert] of [[{ client_id: 9 }, 3], [null, 3], [{ client_id: 3 }, null]] as const) {
    fake.calls = [];
    fake.ok("clients.select", { agencies: { alert_client_id: alert } });
    fake.ok("opportunities.select", opportunity);
    expect(await errorsFor({ onboarding_opportunity_id: "42" } as Partial<typeof form>)).toEqual({ onboarding_opportunity_id: deal });
    expect(fake.all("client_billing.upsert")).toHaveLength(0);
  }
  expect(await errorsFor({ onboarding_opportunity_id: "abc" } as Partial<typeof form>)).toEqual({ onboarding_opportunity_id: deal });
});

// Task 25: the client's customer in Trifecta's Stripe account and the person who pays, a contact of the agency's alert client. The
// subscription and the AI add-on are never written here: they come from Stripe (billing_from_stripe).
test("the Stripe customer and the billing contact: checked, blank clears, left out keeps; the AI add-on is never sent", async () => {
  await saveClientBilling(form);
  expect(fake.one("client_billing.upsert").payload).not.toHaveProperty("stripe_customer_id");
  expect(fake.one("client_billing.upsert").payload).not.toHaveProperty("billing_contact_id");
  fake.calls = [];
  fake.ok("clients.select", { agencies: { alert_client_id: 3 } });
  fake.ok("contacts.select", { client_id: 3 });
  expect(await saveClientBilling({ ...form, stripe_customer_id: " cus_Abc123 ", billing_contact_id: "55" })).toEqual({ ok: true, data: { client_id: 7 } });
  const payload = fake.one("client_billing.upsert").payload;
  expect(payload).toMatchObject({ stripe_customer_id: "cus_Abc123", billing_contact_id: 55 });
  expect(payload).not.toHaveProperty("ai_addon");
  expect(payload).not.toHaveProperty("stripe_subscription_id");
  fake.calls = [];
  expect(await saveClientBilling({ ...form, stripe_customer_id: "", billing_contact_id: "" })).toEqual({ ok: true, data: { client_id: 7 } });
  expect(fake.one("client_billing.upsert").payload).toMatchObject({ stripe_customer_id: null, billing_contact_id: null });
  // another client's contact, or no alert client: refused before any write
  for (const [contact, alert] of [[{ client_id: 9 }, 3], [{ client_id: 3 }, null]] as const) {
    fake.calls = [];
    fake.ok("clients.select", { agencies: { alert_client_id: alert } });
    fake.ok("contacts.select", contact);
    expect(await errorsFor({ billing_contact_id: "55" } as Partial<typeof form>)).toEqual({ billing_contact_id: "Choose a contact from the list" });
    expect(fake.all("client_billing.upsert")).toHaveLength(0);
  }
  const customer = "Enter the customer ID from Stripe, which starts with cus_";
  for (const typed of ["acct_123", "cus_", "cus_a b"]) expect(await errorsFor({ stripe_customer_id: typed } as Partial<typeof form>)).toEqual({ stripe_customer_id: customer });
  // a customer another client has
  fake.fail("client_billing.upsert", { code: "23505", message: "duplicate" } as never);
  expect(await errorsFor({ stripe_customer_id: "cus_Taken" } as Partial<typeof form>)).toEqual({ stripe_customer_id: "Another client already has this Stripe customer" });
});

// Task 25 review I1: for a client linked to a Stripe customer, the billing status is Stripe's. The server decides from the stored row,
// never from the input: a save (notes, the billing contact) never puts back the status the page loaded.
test("a client linked to Stripe keeps Stripe's billing status: the save leaves it out whatever is posted", async () => {
  fake.ok("client_billing.select", { stripe_customer_id: "cus_Linked1" });
  expect(await saveClientBilling({ ...form, billing_status: "active" })).toEqual({ ok: true, data: { client_id: 7 } });
  expect(fake.one("client_billing.upsert").payload).not.toHaveProperty("billing_status");
  fake.calls = [];
  const noStatus: Omit<typeof form, "billing_status"> & { billing_status?: string } = { ...form };
  delete noStatus.billing_status;
  expect(await saveClientBilling(noStatus)).toEqual({ ok: true, data: { client_id: 7 } }); // the form sends none for a linked client
  expect(fake.one("client_billing.upsert").payload).not.toHaveProperty("billing_status");
  // not linked: the status is the owner's to set, as before
  fake.calls = [];
  fake.ok("client_billing.select", { stripe_customer_id: null });
  await saveClientBilling({ ...form, billing_status: "paused" });
  expect(fake.one("client_billing.upsert").payload).toMatchObject({ billing_status: "paused" });
});
