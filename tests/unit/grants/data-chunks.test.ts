// Grant intelligence fix wave C (controller addition 2): the two id lists in data.ts that grew with the data (the documents the facts cite,
// the waiting judgements' applications) are asked for 200 ids at a time, never in one unbounded list. A fake client records every .in().
import { describe, expect, it } from "vitest";

function fakeClient(results: Record<string, unknown[]>) {
  const ins: { table: string; ids: number[] }[] = [];
  const chain = (name: string): unknown =>
    new Proxy(() => undefined, {
      get: (_, prop) => {
        if (prop === "then") return (resolve: (v: unknown) => void) => resolve({ data: results[name] ?? [], error: null });
        if (prop === "in") return (column: string, ids: number[]) => (column === "id" && ins.push({ table: name, ids }), chain(name));
        return () => chain(name);
      },
      apply: () => chain(name),
    });
  return { ins, client: { from: (table: string) => chain(table), rpc: (fn: string) => chain(fn) } };
}

describe("data.ts id lists", () => {
  it("loadFactRecords asks for the cited documents 200 at a time", async () => {
    const { loadFactRecords } = await import("@/lib/grants/data");
    const facts = Array.from({ length: 450 }, (_, i) => ({ id: i + 1, document_id: 1000 + i }));
    const { ins, client } = fakeClient({ grant_facts: facts, vault_documents: [{ id: 1000, file_name: "plan.pdf" }] });
    const { documents } = await loadFactRecords(client as never, 3);
    expect(ins.filter((c) => c.table === "vault_documents").map((c) => c.ids.length)).toEqual([200, 200, 50]);
    expect(documents.get(1000)).toBe("plan.pdf");
  });

  it("loadReviewQueue asks for the waiting judgements' applications 200 at a time", async () => {
    const { loadReviewQueue } = await import("@/lib/grants/data");
    const judgements = Array.from({ length: 401 }, (_, i) => ({ fact_id: i + 1, application_id: 5000 + i, requirement_id: 7 }));
    const { ins, client } = fakeClient({ grant_judgements_waiting: judgements, grant_applications: [{ id: 5000, grant_opportunities: { data_origin: "live" } }] });
    const queue = await loadReviewQueue(client as never, 1, 2);
    expect(ins.filter((c) => c.table === "grant_applications").map((c) => c.ids.length)).toEqual([200, 200, 1]);
    expect(queue.judgements.find((j) => j.application_id === 5000)?.testData).toBe(false);
  });
});
