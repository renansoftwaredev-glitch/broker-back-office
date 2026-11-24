// Grant intelligence Phase 3 Task 21 (spec §4.5, §6.7): AI cost by workflow, from grant_research_runs and grant_ai_runs, for owners and admins.
import { describe, expect, it } from "vitest";
import type { Supabase } from "@/lib/actions/common";
import { loadResearchCosts, monthKey } from "@/lib/grants/costs";
import { loadSourcesView } from "@/lib/grants/data";

// A query builder that answers every chain with the rows of its table, and notes the filters of each query.
function stub(data: Record<string, Record<string, unknown>[]>) {
  const asked: { table: string; filters: [string, unknown][] }[] = [];
  const chain = (rowsOf: Record<string, unknown>[], q: { table: string; filters: [string, unknown][] }): unknown =>
    new Proxy(() => undefined, {
      get: (_t, prop) => {
        if (prop === "then") return (resolve: (v: unknown) => unknown) => resolve({ data: rowsOf, error: null });
        return (...args: unknown[]) => {
          if (prop === "eq" || prop === "gte" || prop === "lt") q.filters.push([`${String(prop)}:${String(args[0])}`, args[1]]);
          return chain(rowsOf, q);
        };
      },
    });
  const db = {
    from: (table: string) => {
      const q = { table, filters: [] as [string, unknown][] };
      asked.push(q);
      return chain(data[table] ?? [], q);
    },
    rpc: () => chain([], { table: "rpc", filters: [] }),
  };
  return { db: db as unknown as Supabase, asked };
}

describe("monthKey", () => {
  it("is the UTC calendar month", () => {
    expect(monthKey(new Date("2026-11-30T23:59:59Z"))).toBe("2026-11");
    expect(monthKey(new Date("2026-12-01T00:00:00Z"))).toBe("2026-12");
  });
});

describe("loadResearchCosts", () => {
  it("groups the research runs and the document runs by workflow and sums them, the costliest first", async () => {
    const { db, asked } = stub({
      grant_research_runs: [
        { workflow: "source_extract", cost_microcents: 2_000_000 },
        { workflow: "source_extract", cost_microcents: 3_000_000 },
        { workflow: "strategy_brief", cost_microcents: 4_000_000 },
        { workflow: "support_check", cost_microcents: 0 },
      ],
      grant_ai_runs: [
        { workflow: "document_facts", cost_microcents: 7_000_000 },
        { workflow: "document_facts", cost_microcents: 1_000_000 },
      ],
    });
    const got = await loadResearchCosts(db, 12, "2026-11");
    expect(got).toEqual([
      { workflow: "document_facts", runs: 2, costMicrocents: 8_000_000 },
      { workflow: "source_extract", runs: 2, costMicrocents: 5_000_000 },
      { workflow: "strategy_brief", runs: 1, costMicrocents: 4_000_000 },
      { workflow: "support_check", runs: 1, costMicrocents: 0 },
    ]);
    // both tables, for this client and this month only (UTC)
    expect(asked.map((a) => a.table).sort()).toEqual(["grant_ai_runs", "grant_research_runs"]);
    for (const a of asked) {
      expect(a.filters).toContainEqual(["eq:client_id", 12]);
      expect(a.filters).toContainEqual(["gte:created_at", "2026-11-01T00:00:00.000Z"]);
      expect(a.filters).toContainEqual(["lt:created_at", "2026-12-01T00:00:00.000Z"]);
    }
  });

  it("is empty when no run was made, and refuses a month that is not YYYY-MM", async () => {
    expect(await loadResearchCosts(stub({}).db, 12, "2026-12")).toEqual([]);
    await expect(loadResearchCosts(stub({}).db, 12, "November")).rejects.toThrow(/month/i);
    await expect(loadResearchCosts(stub({}).db, 12, "2026-13")).rejects.toThrow(/month/i);
  });
});

describe("loadSourcesView cost rows", () => {
  const runs = { grant_research_runs: [{ workflow: "source_extract", cost_microcents: 2_000_000 }], grant_ai_runs: [{ workflow: "document_facts", workspace_id: 1, cost_microcents: 1_000_000 }] };

  it("returns no cost rows for a staff role, and does not ask for them", async () => {
    const { db, asked } = stub(runs);
    const view = await loadSourcesView(db, 12, 3, false);
    expect(view.workflowCosts).toEqual([]);
    expect(view.costs).toEqual([]);
    expect(asked.map((a) => a.table)).not.toContain("grant_research_runs");
    expect(asked.map((a) => a.table)).not.toContain("grant_ai_runs");
  });

  it("returns the workflow rows for an owner or admin", async () => {
    const view = await loadSourcesView(stub(runs).db, 12, 3, true);
    expect(view.workflowCosts.map((c) => c.workflow)).toEqual(["source_extract", "document_facts"]);
  });
});
