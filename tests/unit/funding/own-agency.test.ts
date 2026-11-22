// Task F2-P (Ruling EN970): the limits for outside businesses switch off only for a funding client of our own agency (`own`: the database's
// private.is_own_agency_client, read on the server). Credit repair keeps every limit, ours too; every other agency's funding client too.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({}) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), unstable_rethrow() {}, redirect() {}, notFound() {} }));

import { aiOff, isStatusOnly, ownFunding } from "@/lib/automation/content";
import { builderAi } from "@/lib/automation/load";
import { aiCapLine } from "@/components/sending-rules-form";
import { settingsFor } from "@/lib/nav";

describe("ownFunding and aiOff", () => {
  it("only our funding client is lifted", () => {
    expect([ownFunding("funding", true), ownFunding("funding", false), ownFunding("credit-repair", true), ownFunding("hvac", true), ownFunding(null, true)]).toEqual([
      true, false, false, false, false,
    ]);
  });
  it("AI is off for every status-only client but our funding client (the SQL twin is private.ai_off)", () => {
    expect([aiOff("funding", true), aiOff("funding", false), aiOff("credit-repair", true), aiOff("credit-repair", false), aiOff("hvac", false), aiOff(null, false)]).toEqual([
      false, true, true, true, false, false,
    ]);
    for (const pack of ["funding", "credit-repair", "hvac", null]) expect(aiOff(pack, false)).toBe(isStatusOnly(pack));
  });
});

describe("the AI settings pages in the menu", () => {
  const slugs = (packKey: string, ownAgency?: boolean) => settingsFor({ admin: true, packKey, ownAgency }).flatMap((g) => g.pages.map((p) => p.slug));
  it("show on our funding client", () => {
    expect(slugs("funding", true)).toEqual(expect.arrayContaining(["ai-replies", "receptionist-knowledge"]));
  });
  it("stay hidden for another agency's funding client and for credit repair, ours too", () => {
    for (const hidden of [slugs("funding"), slugs("funding", false), slugs("credit-repair", true), slugs("credit-repair")]) {
      expect(hidden).not.toContain("ai-replies");
      expect(hidden).not.toContain("receptionist-knowledge");
    }
    expect(slugs("hvac")).toEqual(expect.arrayContaining(["ai-replies", "receptionist-knowledge"]));
  });
});

describe("no monthly AI cap on our accounts (ai_status cap_cents null)", () => {
  it("the builder shows the month's use with no cap", () => {
    expect(builderAi(false, { addon: true, used_microcents: 4_200_000, cap_cents: null })).toEqual({ access: "ready", usedCents: 5, capCents: null });
    expect(builderAi(false, { addon: true, used_microcents: 4_200_000, cap_cents: 2_000 })).toEqual({ access: "ready", usedCents: 5, capCents: 2_000 });
    expect(builderAi(true, { addon: true, used_microcents: 0, cap_cents: null })).toEqual({ access: "off", usedCents: 0, capCents: 0 });
  });
  it("Sending rules says there is no cap", () => {
    expect(aiCapLine(2_000, { addon: true, tier: null, usedCents: 500, capCents: null })).toBe("$5.00 used this month. No monthly cap: this is one of our own agency's accounts.");
    expect(aiCapLine(2_000, { addon: true, tier: null, usedCents: 500 })).toBe("$5.00 of $20.00 used this month.");
  });
});
