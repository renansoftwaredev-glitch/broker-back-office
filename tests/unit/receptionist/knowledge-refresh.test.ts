import { expect, test, vi } from "vitest";
import { DbError } from "@/lib/automation/errors";
import type { PageResult, Reader } from "@/lib/business-audit/reader";
import { REFRESH_PAGES_PER_RUN, refreshKnowledge } from "@/lib/receptionist/knowledge-refresh";

// Task RXc-1 (spec rx-receptionist-spec.md §8.6): the refresh. One claim across clients (a lease each), each page read with the reader
// within the deadline, and its result saved through its own client's scopedDb (p_client_id set there): a good read's title and text, a
// failed read's code; a read not made (its turn after the deadline) saves nothing.

type Rpc = { name: string; args: Record<string, unknown> };
// saveError: the code a save fails with (a function of its arguments, or every save)
function fakeAdmin(claimed: unknown[] | { error: string }, saveError?: string | ((args: Record<string, unknown>) => string | undefined)) {
  const calls: Rpc[] = [];
  const admin = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      if (name === "receptionist_knowledge_refresh_claim") return "error" in claimed ? { data: null, error: { code: claimed.error } } : { data: claimed, error: null };
      const code = typeof saveError === "function" ? saveError(args) : saveError;
      return code ? { data: null, error: { code } } : { data: "active", error: null };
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
    { name: "receptionist_knowledge_refresh_save", args: { p_id: 3, p_title: null, p_body: null, p_code: "READER_DEFERRED", p_client_id: 30 } },
    { name: "receptionist_knowledge_refresh_save", args: { p_id: 4, p_title: null, p_body: "Roofs.", p_code: null, p_client_id: 40 } },
  ]); // fix round 1 (I2): the deferred page is saved as deferred (the database backs it off an hour, not counted), never left to its lease
});

test("a page's sentences pass the checks, its business's own name left alone", async () => {
  const { admin, calls } = fakeAdmin([{ ...page(1, 10, "https://ai.example/"), business: "AI Plumbing" }]);
  const reader = { robots: vi.fn(), page: async () => answer({ html: "<main><p>AI Plumbing serves Tampa. Prices from $49. Our AI books.</p></main>" }) } as unknown as Reader;
  await refreshKnowledge({ admin, reader, notAfter: 1 });
  expect(calls[1]!.args).toMatchObject({ p_body: "AI Plumbing serves Tampa.", p_code: null });
});

// C608 (EN1006): the claim names each page's client pack, so a re-read checks a bare figure as the first read did (C600 fix 2b: only on funding)
test("a re-read keeps an hvac page's bare figure and drops a funding client's", async () => {
  const { admin, calls } = fakeAdmin([{ ...page(1, 10, "https://h.example/"), pack_key: "hvac" }, { ...page(2, 20, "https://f.example/"), pack_key: "funding" }]);
  const reader = { robots: vi.fn(), page: async () => answer({ html: "<main><p>We put in a 50k BTU unit last spring. Call us today.</p></main>" }) } as unknown as Reader;
  expect(await refreshKnowledge({ admin, reader, notAfter: 1 })).toEqual({ read: 2, failed: 0 });
  expect(calls.slice(1).map((c) => c.args.p_body)).toEqual(["We put in a 50k BTU unit last spring. Call us today.", "Call us today."]);
});

test("a failed claim throws with its code; a failed save is logged with its code and the run goes on", async () => {
  const reader = { robots: vi.fn(), page: async () => answer({ html: "<main><p>Text.</p></main>" }) } as unknown as Reader;
  await expect(refreshKnowledge({ admin: fakeAdmin({ error: "57014" }).admin, reader, notAfter: 1 })).rejects.toThrow(new DbError("claim the knowledge pages due", "57014"));
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { admin, calls } = fakeAdmin([page(1, 10, "https://a.example/"), page(2, 10, "https://a.example/b")], "40001");
  expect(await refreshKnowledge({ admin, reader, notAfter: 1 })).toEqual({ read: 0, failed: 0 });
  expect(calls.filter((c) => c.name === "receptionist_knowledge_refresh_save")).toHaveLength(4); // each page's text, then its failure
  expect(log.mock.calls).toEqual(Array(4).fill(["knowledge refresh save failed", { code: "40001" }]));
  log.mockRestore();
});

// Fix round 1 (EN537, review I2): a text the database refuses (a check, 23514) is a failed read, so the 1-day retry and the two-failure rule
// apply; it is never left to its 3-minute lease, to be read again forever.
test("a refused save counts as a failure: the page is saved again with KNOWLEDGE_SAVE_FAILED", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const reader = { robots: vi.fn(), page: async () => answer({ html: "<main><p>Text.</p></main>" }) } as unknown as Reader;
  const { admin, calls } = fakeAdmin([page(1, 10, "https://a.example/")], (args) => (args.p_code === null ? "23514" : undefined));
  expect(await refreshKnowledge({ admin, reader, notAfter: 1 })).toEqual({ read: 0, failed: 1 });
  expect(calls.slice(1).map((c) => c.args)).toEqual([
    { p_id: 1, p_title: null, p_body: "Text.", p_code: null, p_client_id: 10 },
    { p_id: 1, p_title: null, p_body: null, p_code: "KNOWLEDGE_SAVE_FAILED", p_client_id: 10 },
  ]);
  expect(log.mock.calls).toEqual([["knowledge refresh save failed", { code: "23514" }]]);
  log.mockRestore();
});

test("nothing due: one claim, nothing read", async () => {
  const { admin, calls } = fakeAdmin([]);
  const read = vi.fn();
  expect(await refreshKnowledge({ admin, reader: { robots: vi.fn(), page: read } as unknown as Reader, notAfter: 1 })).toEqual({ read: 0, failed: 0 });
  expect(calls).toHaveLength(1);
  expect(read).not.toHaveBeenCalled();
});
