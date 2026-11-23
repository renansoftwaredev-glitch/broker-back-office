// Grant writer Phase 4 Task 12 (spec §10.6): whether the research an input froze is still current. Task 26b (ruling S3-g): a worker's
// ScopedDb asks the SQL twin; a member's session runs Phase 3's checks (tests/integration/grants/writer-contract.test.ts, on live rows).
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { disclosureRuleIds, type InputRow, inputCurrent } from "@/lib/grants/writer/contract/currency";
import type { ScopedDb } from "@/lib/sync/scoped-db";

const db = {} as SupabaseClient<Database>; // a fixture's currency, and a superseded input's, read no row
const row = (origin: string, superseded_at: string | null): InputRow => ({ id: 7, application_id: 3, origin, superseded_at, packet: {} });
const worker = (answer: { data: unknown; error: { code: string } | null }) => {
  const calls: unknown[] = [];
  const scoped = { rpc: async (name: string, args: unknown) => (calls.push([name, args]), answer), select: () => undefined } as unknown as ScopedDb;
  return { scoped, calls };
};

describe("inputCurrent", () => {
  it("a fixture input is current until a newer input supersedes it", async () => {
    expect(await inputCurrent(db, row("fixture", null))).toBe(true);
    expect(await inputCurrent(db, row("fixture", "2026-11-18T10:00:00Z"))).toBe(false);
  });

  it("a superseded Phase 3 input is not current, and nothing is read", async () => {
    expect(await inputCurrent(db, row("phase3", "2026-11-18T10:00:00Z"))).toBe(false);
  });

  // review M2: the flags' disclosure_rule_ids (asked of Phase 3 as contract row A10) are read by one helper, which names what is wrong
  it("reads the flags' fresh disclosure rules, and throws named words, never a TypeError, when the list is missing or malformed", () => {
    expect(disclosureRuleIds({ disclosure_rule_ids: [3, 12] })).toEqual([3, 12]);
    expect(disclosureRuleIds({ disclosure_rule_ids: [] })).toEqual([]);
    for (const flags of [{}, null, { disclosure_rule_ids: "3" }, { disclosure_rule_ids: [3, "12"] }, { disclosure_rule_ids: [1.5] }])
      expect(() => disclosureRuleIds(flags), JSON.stringify(flags)).toThrow(/^The research's flags hold no list of fresh disclosure rules\.$/);
  });

  it("a worker's ScopedDb asks public.grant_writer_input_current for the input, and a database error throws with its code only", async () => {
    for (const data of [true, false]) {
      const { scoped, calls } = worker({ data, error: null });
      expect(await inputCurrent(scoped, row("phase3", null))).toBe(data);
      expect(calls).toEqual([["grant_writer_input_current", { p_input_id: 7 }]]);
    }
    await expect(inputCurrent(worker({ data: null, error: { code: "42501" } }).scoped, row("phase3", null))).rejects.toThrow(/^Could not check the research \(database error 42501\)$/);
  });
});
