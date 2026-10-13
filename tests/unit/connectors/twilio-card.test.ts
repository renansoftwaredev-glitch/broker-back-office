// The Twilio card (engine Task 27): who bills the texts, the words for an account Twilio stopped, the two fields and Connect for owners and
// admins, words only for staff, and no card at all for funding and credit-repair clients (their texts go through GoHighLevel only).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({}) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), unstable_rethrow() {}, redirect() {} }));

import { ConnectionsPanel } from "@/components/connections-panel";
import { CONNECTOR_CARDS } from "@/lib/automation/catalog";
import type { A2pStatus } from "@/lib/connectors/twilio/a2p-checks";

type Row = { provider: string; status: string; last_error_code: string | null };
const panel = (connections: Row[], opts: { admin?: boolean; packKey?: string; numbers?: string[]; a2p?: A2pStatus } = {}) =>
  renderToStaticMarkup(ConnectionsPanel({ facts: { connections, endpoints: [], numbers: opts.numbers, packKey: opts.packKey ?? "hvac", a2p: opts.a2p }, clientId: 7, admin: opts.admin ?? true }));
const card = (html: string) => {
  const start = html.indexOf('<h2 class="section-title">Twilio texting</h2>');
  return start < 0 ? "" : html.slice(start, html.indexOf("</li>", start));
};

describe("the Twilio card", () => {
  test("says who bills the texts and offers the two values and Connect to owners and admins", () => {
    const html = card(panel([]));
    expect(html).toContain("Not connected");
    expect(html).toContain("Texts and numbers are billed by Twilio to your Twilio account.");
    expect(html).toMatch(/<label[^>]*>Account SID<\/label>/);
    expect(html).toMatch(/<input[^>]*type="password"[^>]*>/); // the Auth Token
    expect(html).toMatch(/<form[^>]*method="post"/);
    expect(html).toMatch(/<button[^>]*>Connect<\/button>/);
    expect(html).not.toContain("Check again"); // nothing to check before a connection
  });

  test("staff read it in words: the state, the bill, the numbers; no field and no button", () => {
    const html = card(panel([{ provider: "twilio", status: "connected", last_error_code: null }], { admin: false, numbers: ["+13125550100"] }));
    expect(html).toContain("Connected");
    expect(html).toContain("Numbers texting through Trifecta: +13125550100");
    expect(html).not.toContain("<input");
    expect(html).not.toContain("<button");
  });

  test("an account Twilio stopped, or held for its business profile, says what to fix in words, never the code", () => {
    const stopped = card(panel([{ provider: "twilio", status: "invalid", last_error_code: "TWILIO_ACCOUNT_INACTIVE" }], { admin: false }));
    expect(stopped).toContain("Twilio stopped this account. Fix it in your Twilio Console, then press Check again.");
    expect(stopped).not.toContain("TWILIO_");
    const profile = card(panel([{ provider: "twilio", status: "invalid", last_error_code: "TWILIO_21608" }], { admin: false }));
    expect(profile).toContain("until its business profile is approved");
    const admin = card(panel([{ provider: "twilio", status: "invalid", last_error_code: "TWILIO_ACCOUNT_INACTIVE" }]));
    expect(admin).toMatch(/<button[^>]*>Check again<\/button>/);
    expect(admin).toMatch(/<button[^>]*>Disconnect<\/button>/);
    expect(admin).toMatch(/<button[^>]*>Connect again<\/button>/);
  });

  // Task 29: every member reads the A2P status in words; the form, the fees and Submit are for owners and admins only (a2p-form.tsx)
  test("staff see the A2P status in words and no Submit button", () => {
    const connected = [{ provider: "twilio", status: "connected", last_error_code: null }];
    expect(card(panel(connected, { admin: false, a2p: "submitted" }))).toContain(
      "Texting registration (A2P): Submitted: Twilio and the carriers are reviewing it. Texts wait until it is approved.",
    );
    expect(card(panel(connected, { admin: false }))).toContain("Texting registration (A2P): Not registered yet");
    const staff = card(panel(connected, { admin: false, a2p: "approved" }));
    expect(staff).toContain("Approved: texts can go out.");
    expect(staff).not.toMatch(/Submit|<button/);
    expect(card(panel([], { admin: false }))).not.toContain("Texting registration"); // nothing to say before Twilio is connected
  });

  test("funding and credit-repair clients never see it", () => {
    for (const packKey of ["funding", "credit-repair"]) expect(card(panel([], { packKey }))).toBe("");
    expect(CONNECTOR_CARDS.find((c) => c.key === "twilio")).toMatchObject({
      hiddenForPacks: ["funding", "credit-repair"],
      afterDisconnect: "Disconnected. We deleted the saved Auth Token. Change it in your Twilio Console too.",
    });
  });
});
