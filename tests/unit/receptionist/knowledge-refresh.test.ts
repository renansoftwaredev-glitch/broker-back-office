import { expect, test, vi } from "vitest";
import { DbError } from "@/lib/automation/errors";
import type { PageResult, Reader } from "@/lib/business-audit/reader";
import { REFRESH_PAGES_PER_RUN, refreshKnowledge } from "@/lib/receptionist/knowledge-refresh";

// Task RXc-1 (spec rx-receptionist-spec.md §8.6): the refresh. One claim across clients (a lease each), each page read with the reader
// within the deadline, and its result saved through its own client's scopedDb (p_client_id set there): a good read's title and text, a
// failed read's code; a read not made (its turn after the deadline) saves nothing.

type Rpc = { name: string; args: Record<string, unknown> };
function fakeAdmin(claimed: unknown[] | { error: string }, saveError?: string) {
  const calls: Rpc[] = [];
  const admin = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      if (name === "receptionist_knowledge_refresh_claim") return "error" in claimed ? { data: null, error: { code: claimed.error } } : { data: claimed, error: null };
      return saveError ? { data: null, error: { code: saveError } } : { data: "active", error: null };
    },
  };
  return { admin: admin as never, calls };
}
const page = (id: number, client: number, url: string) => ({ id, client_id: client, source_url: url, business: `Business ${client}` });
const answer = (over: Partial<PageResult>): PageResult => ({ url: "", final_url: "", status: 200, fetched_at: "", html: null, sha256: null, hsts: false, code: null, ...over });

test("claims at most a run's pages, reads each within the deadline, and saves each through its own client", async () => {
  const { admin, calls } = fakeAdmin([page(1, 10, "https://a.example/"), page(2, 20, "https://b.example/x"), page(3, 30, "https://c.example/"), page(4, 40, "https://d.example/")]);
  const pages: Record<string, PageResult> = {
    "https://a.example/": answer({ html: "<title>A</title><main><p>Plumbing in Tampa.</p></main>" }),
    "https://b.example/x": answer({ status: 0, code: "ROBOTS_DISALLOWED" }),
    "https://c.example/": answer({ status: 0, code: "READER_DEFERRED" }),
    "https://d.example/": answer({ html: "<main><p>Roofs.</p></main>" }),
  };
  const read = vi.fn(async (url: string) => pages[url]!);
  expect(await refreshKnowledge({ admin, reader: { robots: vi.fn(), page: read } as unknown as Reader, notAfter: 777 })).toEqual({ read: 2, failed: 1 });
  expect(REFRESH_PAGES_PER_RUN).toBe(5);
  expect(calls[0]).toEqual({ name: "receptionist_knowledge_refresh_claim", args: { p_limit: 5 } });
  expect(read.mock.calls).toEqual([["https://a.example/", 777], ["https://b.example/x", 777], ["https://c.example/", 777], ["https://d.example/", 777]]);
  expect(calls.slice(1)).toEqual([
    { name: "receptionist_knowledge_refresh_save", args: { p_id: 1, p_title: "A", p_body: "Plumbing in Tampa.", p_code: null, p_client_id: 10 } },
    { name: "receptionist_knowledge_refresh_save", args: { p_id: 2, p_title: null, p_body: null, p_code: "ROBOTS_DISALLOWED", p_client_id: 20 } },
    { name: "receptionist_knowledge_refresh_save", args: { p_id: 4, p_title: null, p_body: "Roofs.", p_code: null, p_client_id: 40 } },
  ]); // the deferred page saves nothing: its lease ends and a later run reads it
});

test("a page's sentences pass the checks, its business's own name left alone", async () => {
  const { admin, calls } = fakeAdmin([{ ...page(1, 10, "https://ai.example/"), business: "AI Plumbing" }]);
  const reader = { robots: vi.fn(), page: async () => answer({ html: "<main><p>AI Plumbing serves Tampa. Prices from $49. Our AI books.</p></main>" }) } as unknown as Reader;
  await refreshKnowledge({ admin, reader, notAfter: 1 });
  expect(calls[1]!.args).toMatchObject({ p_body: "AI Plumbing serves Tampa.", p_code: null });
});

test("a failed claim throws with its code; a failed save is logged with its code and the run goes on", async () => {
  const reader = { robots: vi.fn(), page: async () => answer({ html: "<main><p>Text.</p></main>" }) } as unknown as Reader;
  await expect(refreshKnowledge({ admin: fakeAdmin({ error: "57014" }).admin, reader, notAfter: 1 })).rejects.toThrow(new DbError("claim the knowledge pages due", "57014"));
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { admin, calls } = fakeAdmin([page(1, 10, "https://a.example/"), page(2, 10, "https://a.example/b")], "40001");
  expect(await refreshKnowledge({ admin, reader, notAfter: 1 })).toEqual({ read: 0, failed: 0 });
  expect(calls.filter((c) => c.name === "receptionist_knowledge_refresh_save")).toHaveLength(2);
  expect(log.mock.calls).toEqual([["knowledge refresh save failed", { code: "40001" }], ["knowledge refresh save failed", { code: "40001" }]]);
  log.mockRestore();
});

test("nothing due: one claim, nothing read", async () => {
  const { admin, calls } = fakeAdmin([]);
  const read = vi.fn();
  expect(await refreshKnowledge({ admin, reader: { robots: vi.fn(), page: read } as unknown as Reader, notAfter: 1 })).toEqual({ read: 0, failed: 0 });
  expect(calls).toHaveLength(1);
  expect(read).not.toHaveBeenCalled();
});
