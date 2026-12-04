// The Stripe card (engine Task 26): who charges the card fees, Connect Stripe and Disconnect for owners and admins, words for an account
// Stripe stopped, no card at all for funding and credit-repair clients (EN3), and Disconnect on the Google card; the words after Stripe's
// page sends the owner back; and what a workflow with a pay link needs.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({}) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), unstable_rethrow() {}, redirect() {} }));

import { ConnectionsPanel } from "@/components/connections-panel";
import { CONNECTOR_CARDS } from "@/lib/automation/catalog";
import { connectionProviders, type NeedsStatus, workflowNeeds } from "@/lib/automation/needs";
import { loadAllPacks } from "@/lib/packs/load";
import type { WorkflowDefinition } from "@/lib/automation/definition";
import { stripeReturnNotice } from "@/lib/connectors/stripe/spec";

type Row = { provider: string; status: string; last_error_code: string | null };
const panel = (connections: Row[], opts: { admin?: boolean; packKey?: string } = {}) =>
  renderToStaticMarkup(ConnectionsPanel({ facts: { connections, endpoints: [], packKey: opts.packKey ?? "hvac" }, clientId: 7, admin: opts.admin ?? true }));
const card = (html: string, label: string) => {
  const start = html.search(new RegExp(`<h3[^>]*>${label}</h3>`));
  return start < 0 ? "" : html.slice(start, html.indexOf("</li>", start));
};

describe("the Stripe card", () => {
  test("says who charges the card fees and offers Connect Stripe to owners and admins", () => {
    const html = card(panel([]), "Stripe");
    expect(html).toContain("Not connected");
    expect(html).toContain("Card fees are charged by Stripe to your Stripe account. This app takes no fee.");
    expect(html).toMatch(/<form[^>]*method="post"/);
    expect(html).toMatch(/<button[^>]*>Connect Stripe<\/button>/);
    expect(html).not.toMatch(/>Disconnect</); // nothing to disconnect yet
  });

  test("connected: Disconnect for owners and admins; staff read it in words only", () => {
    const connected = [{ provider: "stripe", status: "connected", last_error_code: null }];
    expect(card(panel(connected), "Stripe")).toMatch(/<button[^>]*>Disconnect<\/button>/);
    const staff = card(panel(connected, { admin: false }), "Stripe");
    expect(staff).toContain("Connected");
    expect(staff).not.toMatch(/<button[^>]*>(?!Details<)/);
  });

  test("an account Stripe stopped says so in words, never the code", () => {
    const html = card(panel([{ provider: "stripe", status: "invalid", last_error_code: "STRIPE_DEAUTHORIZED" }]), "Stripe");
    expect(html).toContain("Stripe access was removed in Stripe. Connect again to take payments.");
    expect(html).not.toContain("STRIPE_");
    expect(html).toMatch(/<button[^>]*>Connect Stripe again<\/button>/);
  });

  test("a funding or credit-repair client sees no Stripe card (EN3)", () => {
    for (const packKey of ["funding", "credit-repair"]) expect(card(panel([], { packKey }), "Stripe")).toBe("");
    expect(CONNECTOR_CARDS.find((c) => c.key === "stripe")!.hiddenForPacks).toEqual(["funding", "credit-repair"]);
  });

  test("the Google card has Disconnect too, and every card with a Disconnect says what to check after it", () => {
    expect(card(panel([{ provider: "google", status: "connected", last_error_code: null }]), "Google")).toMatch(/<button[^>]*>Disconnect<\/button>/);
    for (const key of ["google", "stripe", "twilio", "resend"]) expect(CONNECTOR_CARDS.find((c) => c.key === key)!.afterDisconnect, key).toMatch(/^Disconnected\. /);
  });
});

test("Stripe's page sends the owner back to words, and any other value shows nothing", () => {
  expect(stripeReturnNotice({ connected: "stripe" })).toEqual({ kind: "status", text: "Stripe connected." });
  expect(stripeReturnNotice({ error: "stripe_not_allowed" })).toEqual({ kind: "alert", text: "Stripe cannot be used for funding or credit repair clients, so nothing was saved." });
  expect(stripeReturnNotice({ error: "toString" })).toBeNull();
  expect(stripeReturnNotice({ error: ["stripe_failed"] })).toBeNull();
});

// Usability acceptance: the invoice chaser's Needs reads Ready once a payment provider that makes links is connected (with email and
// texting in place); a published version depends on that provider's connection (carry 9).
test("the deposit template needs a payment provider until one is connected, and its version depends on that connection; the chaser needs none", () => {
  const hvac = loadAllPacks().find((p) => p.key === "hvac")!.workflows!;
  const deposit = hvac.deposit_on_won!.definition as WorkflowDefinition;
  const status = (payments: boolean): NeedsStatus => ({
    email: true, sms: true, sending: { email_provider: "gmail", sms_provider: "twilio" }, a2p: "approved", payments, calendar: false, connected: new Set(["google", "twilio"]), gaps: [],
  });
  expect(workflowNeeds(deposit, status(false))).toEqual(["Connect a payment provider"]);
  expect(workflowNeeds(deposit, status(true))).toEqual([]);
  // Task 35 (34b carry): the chaser links the invoice's own page ({{invoice.link}}), which works under Manual too
  expect(workflowNeeds(hvac.invoice_chaser!.definition as WorkflowDefinition, status(false))).toEqual([]);
  expect(connectionProviders(["payment_provider", "email_provider"], { email_provider: "gmail", sms_provider: null, payment_provider: "stripe" })).toEqual(["google", "stripe"]);
  expect(connectionProviders(["payment_provider"], { email_provider: null, sms_provider: null, payment_provider: "manual" })).toEqual([]);
});

// C01 (Task 98-4e): a connected account is always disconnectable, even on a client whose pack hides the card (moved to funding or credit repair)
test("a client whose pack hides Stripe keeps its row while an account is connected, with Disconnect only", () => {
  const connected = [{ provider: "stripe", status: "connected", last_error_code: null }];
  for (const packKey of ["funding", "credit-repair"]) {
    expect(card(panel([], { packKey }), "Stripe"), packKey).toBe("");
    const html = card(panel(connected, { packKey }), "Stripe");
    expect(html, packKey).toMatch(/<button[^>]*>Disconnect<\/button>/);
    expect(html, packKey).not.toMatch(/Connect Stripe|Send an invite link/);
    expect(html, packKey).toContain("This client&#x27;s industry pack does not use Stripe. Disconnect it to remove the access it still has.");
    const staff = card(panel(connected, { packKey, admin: false }), "Stripe");
    expect(staff, packKey).not.toMatch(/<button[^>]*>(?!Details<)/); // staff read it only
    expect(staff, packKey).toContain("An owner or admin can disconnect it to remove the access it still has."); // fix round 1, M1
  }
});
