// The funding footer (Task F1-1, funding spec §9): the line, warn first and refuse only marketing, the owners' one alert a day, and the
// words of FN001 and FN002 (§18.4).
import { expect, test, vi } from "vitest";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { reasonText } from "@/lib/automation/describe";
import { FOOTER_MISSING, footedEmail, type FooterFacts, fundingFooter, loadFundingFooter, tellFooterMissing } from "@/lib/funding/footer";
import type { ScopedDb } from "@/lib/sync/scoped-db";

const facts = (change: Partial<FooterFacts> = {}): FooterFacts => ({
  clientName: "Trifecta",
  legalName: "Trifecta Funding LLC",
  dba: null,
  address: "100 Example St, Orlando, FL 32801",
  phone: "+14075550100",
  locationPhone: "+14075550199",
  ...change,
});

test("the line is the legal name, the broker profile's address and its phone", () => {
  expect(fundingFooter(facts())).toBe("Trifecta Funding LLC · 100 Example St, Orlando, FL 32801 · (407) 555-0100");
});

test("a DBA reads as a trade name of the legal name; with no legal name, the client's name stands in", () => {
  expect(fundingFooter(facts({ dba: "Sunshine Capital" }))).toBe("Sunshine Capital, a trade name of Trifecta Funding LLC · 100 Example St, Orlando, FL 32801 · (407) 555-0100");
  expect(fundingFooter(facts({ dba: "Trifecta Funding LLC" }))).toBe("Trifecta Funding LLC · 100 Example St, Orlando, FL 32801 · (407) 555-0100");
  expect(fundingFooter(facts({ legalName: " " }))).toBe("Trifecta · 100 Example St, Orlando, FL 32801 · (407) 555-0100");
  expect(fundingFooter(facts({ legalName: null, dba: "Sunshine Capital" }))).toBe("Sunshine Capital, a trade name of Trifecta · 100 Example St, Orlando, FL 32801 · (407) 555-0100");
});

test("the phone falls back to the client's first location, and is left out with neither", () => {
  expect(fundingFooter(facts({ phone: null }))).toBe("Trifecta Funding LLC · 100 Example St, Orlando, FL 32801 · (407) 555-0199");
  expect(fundingFooter(facts({ phone: null, locationPhone: null }))).toBe("Trifecta Funding LLC · 100 Example St, Orlando, FL 32801");
});

test("an address on several lines is one line", () => {
  expect(fundingFooter(facts({ address: "100 Example St\r\n  Suite 4\nOrlando, FL 32801 " }))).toBe("Trifecta Funding LLC · 100 Example St, Suite 4, Orlando, FL 32801 · (407) 555-0100");
});

test("no address, no line", () => {
  expect(fundingFooter(facts({ address: null }))).toBeNull();
  expect(fundingFooter(facts({ address: " \n " }))).toBeNull();
});

test("warn first, refuse only marketing (I7): the footer is the body's last paragraph", () => {
  expect(footedEmail("Hi Ana.", "Trifecta Funding LLC · 100 Example St", "transactional")).toEqual({ ok: true, body: "Hi Ana.\n\nTrifecta Funding LLC · 100 Example St", warn: false });
  expect(footedEmail("Hi Ana.\n\nUnsubscribe: https://x/u/t", "F · A", "marketing")).toEqual({ ok: true, body: "Hi Ana.\n\nUnsubscribe: https://x/u/t\n\nF · A", warn: false });
  expect(footedEmail("Hi Ana.", null, "transactional")).toEqual({ ok: true, body: "Hi Ana.", warn: true });
  expect(footedEmail("Hi Ana.", null, "marketing")).toEqual({ ok: false, code: "FN001" });
});

// a ScopedDb with the broker profile read and the rpc calls recorded
function fakeDb(profile: unknown, answers: Record<string, { data?: unknown; error?: { code: string } }> = {}) {
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const reads: string[] = [];
  const db = {
    select: (table: string, columns: string) => (reads.push(`${table}: ${columns}`), { maybeSingle: async () => ({ data: profile, error: null }) }),
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      const answer = answers[name];
      return { data: answer?.data ?? null, error: answer?.error ?? null };
    },
  };
  return { db: db as unknown as ScopedDb, rpcs, reads };
}

test("the footer is read from the client's broker profile; none saved is no line", async () => {
  const saved = fakeDb({ legal_name: "Trifecta Funding LLC", dba: null, address: "100 Example St", phone: null });
  expect(await loadFundingFooter(saved.db, { name: "Trifecta", locationPhone: "+14075550199" })).toBe("Trifecta Funding LLC · 100 Example St · (407) 555-0199");
  expect(saved.reads).toEqual(["broker_profiles: legal_name, dba, address, phone, email"]); // email: the portal's disclosure (F1-2f fix round 1, M2)
  expect(await loadFundingFooter(fakeDb(null).db, { name: "Trifecta", locationPhone: null })).toBeNull();
});

test("without the address the owners and admins get one alert a day, linked to Broker profile", async () => {
  const { db, rpcs } = fakeDb(null, { engine_owners_and_admins: { data: ["u-1", "u-2"] } });
  await tellFooterMissing(db, 7, Date.parse("2026-11-07T15:00:00Z"));
  expect(rpcs).toEqual([
    { name: "engine_owners_and_admins", args: {} },
    { name: "notification_add", args: { p_user_id: "u-1", p_text: FOOTER_MISSING, p_link: "/clients/7/funding/profile", p_engine_key: "funding-footer:2026-11-07:u-1" } },
    { name: "notification_add", args: { p_user_id: "u-2", p_text: FOOTER_MISSING, p_link: "/clients/7/funding/profile", p_engine_key: "funding-footer:2026-11-07:u-2" } },
  ]);
  expect(FOOTER_MISSING).toBe("Add the business address in Broker profile: funding emails go without it.");
});

test("a failed alert is logged by code and never stops the email", async () => {
  const log = { error: vi.fn() };
  const { db } = fakeDb(null, { engine_owners_and_admins: { error: { code: "57014" } } });
  await expect(tellFooterMissing(db, 7, Date.now(), log)).resolves.toBeUndefined();
  expect(log.error).toHaveBeenCalledWith("funding footer: the owners were not told", { code: "57014", clientId: 7 });
});

test("FN001 and FN002 in the spec's words (§18.4), and the run log's words for the gate's refusal and FN001", () => {
  expect(CODE_MESSAGES.FN001).toBe("Add the business address in Broker profile first: funding marketing emails must show it.");
  // Ruling EN968 (F2-N fix round 1): a person's own text goes to anyone who agreed to texts, with no offer or amount; workflows text only
  // status updates and appointment reminders
  expect(CODE_MESSAGES.FN002).toBe(
    "On funding, your own texts go to people who agreed to texts, with no offers or amounts, and workflows text only status updates and appointment reminders. Use email for the rest.",
  );
  // fix round 2 (re-review M1): a person meets it too (a single invoice by text), so the words name no workflow
  expect(reasonText("FUNDING_TEXT_NOT_ALLOWED")).toBe("on funding, only your team's own texts, status updates and appointment reminders go by text");
  expect(reasonText("FUNDING_TEXT_OFFER")).toBe("offers and amounts go to funding customers by email, not text");
  expect(reasonText("FN001")).toBe("the business address is missing from Broker profile, and funding marketing emails must show it");
});
