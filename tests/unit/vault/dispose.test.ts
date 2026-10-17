import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, test, vi } from "vitest";
import type { Database } from "@/lib/database.types";

// disposeDue against a fake service-role client: the order of the steps per item, and what a refusal or a failure stops. The database
// side is vault_dispose.test.sql; the real Storage is tests/integration/vault.test.ts.

import { disposeDue, removeListed } from "@/lib/vault/dispose";

const PATH = "7/0b6f7c1e-3a52-4d6e-9c1a-2f4b5d6e7f80";
type Item = { client_id: number; kind: string; id: number; storage_path: string | null };
type Fail = { code: string; message: string };

// `due` is the whole due set in (kind, id) order; vault_dispose_due returns the part after the cursor, at most p_limit items, as the SQL does.
function fakeAdmin({ due, refuse = {}, removeFails = false, lease = "2026-10-09T04:26:00Z" }: { due: Item[]; refuse?: Record<number, Fail>; removeFails?: boolean; lease?: string | null }) {
  const calls: unknown[][] = [];
  const after = (item: Item, kind?: string, id?: number) => kind === undefined || item.kind > kind || (item.kind === kind && item.id > (id ?? 0));
  const admin = {
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      calls.push([name, args]);
      if (name === "vault_dispose_claim") return { data: lease, error: null };
      if (name === "vault_dispose_due") {
        const page = due.filter((item) => after(item, args.p_after_kind as string | undefined, args.p_after_id as number | undefined));
        return { data: page.slice(0, args.p_limit as number), error: null };
      }
      if (name === "vault_mark_disposed") return { data: null, error: refuse[args.p_id as number] ?? null };
      return { data: null, error: null };
    },
    storage: {
      from: (bucket: string) => ({
        remove: async (paths: string[]) => {
          calls.push(["remove", bucket, paths]);
          return removeFails ? { data: null, error: { message: "Storage text", status: 503 } } : { data: [], error: null };
        },
      }),
    },
  };
  return { admin: admin as unknown as SupabaseClient<Database>, calls };
}

test("each item: the database first (the secret goes, the row is marked), then the file through Storage; the lease is taken and given back", async () => {
  const { admin, calls } = fakeAdmin({ due: [{ client_id: 7, kind: "document", id: 41, storage_path: PATH }, { client_id: 7, kind: "value", id: 9, storage_path: null }] });
  expect(await disposeDue(admin, 200)).toEqual({ disposed: 2 });
  expect(calls).toEqual([
    ["vault_dispose_claim", {}],
    ["vault_dispose_due", { p_limit: 200 }],
    ["vault_mark_disposed", { p_kind: "document", p_id: 41, p_client_id: 7 }],
    ["remove", "vault", [PATH]],
    ["vault_mark_disposed", { p_kind: "value", p_id: 9, p_client_id: 7 }],
    ["vault_dispose_release", { p_lock: "2026-10-09T04:26:00Z" }],
  ]);
});

test("an item the database refuses (a legal hold set since the listing) keeps its file, and the run goes on", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { admin, calls } = fakeAdmin({
    due: [{ client_id: 7, kind: "document", id: 41, storage_path: PATH }, { client_id: 7, kind: "value", id: 9, storage_path: null }],
    refuse: { 41: { code: "55000", message: "A vault item under legal hold cannot be deleted." } },
  });
  expect(await disposeDue(admin, 200)).toEqual({ disposed: 1 });
  expect(calls.filter((c) => c[0] === "remove")).toEqual([]);
  expect(log).toHaveBeenCalledWith("vault disposal skipped an item", { kind: "document", id: 41, code: "55000" });
  log.mockRestore();
});

test("a file Storage does not remove is not counted; the record is disposed and the next run finishes it", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { admin, calls } = fakeAdmin({ due: [{ client_id: 7, kind: "document", id: 41, storage_path: PATH }], removeFails: true });
  expect(await disposeDue(admin, 200)).toEqual({ disposed: 0 });
  expect(calls.map((c) => c[0])).toEqual(["vault_dispose_claim", "vault_dispose_due", "vault_mark_disposed", "remove", "vault_dispose_release"]);
  expect(JSON.stringify(log.mock.calls)).not.toContain("Storage text");
  log.mockRestore();
});

test("a path outside the item's client is refused before the database or Storage is asked", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { admin, calls } = fakeAdmin({ due: [{ client_id: 8, kind: "document", id: 41, storage_path: PATH }] });
  expect(await disposeDue(admin, 200)).toEqual({ disposed: 0 });
  expect(calls.map((c) => c[0])).toEqual(["vault_dispose_claim", "vault_dispose_due", "vault_dispose_release"]);
  log.mockRestore();
});

test("while another run holds the lease, nothing is listed or touched", async () => {
  const { admin, calls } = fakeAdmin({ due: [{ client_id: 7, kind: "value", id: 9, storage_path: null }], lease: null });
  expect(await disposeDue(admin, 200)).toEqual({ disposed: 0 });
  expect(calls).toEqual([["vault_dispose_claim", {}]]);
});

test("full batches are followed by the next one, after the last item seen; a short batch ends the run", async () => {
  const value = (id: number) => ({ client_id: 7, kind: "value", id, storage_path: null });
  const { admin, calls } = fakeAdmin({ due: [value(1), value(2), value(3)] });
  expect(await disposeDue(admin, 2)).toEqual({ disposed: 3 });
  expect(calls.filter((c) => c[0] === "vault_dispose_due")).toEqual([
    ["vault_dispose_due", { p_limit: 2 }],
    ["vault_dispose_due", { p_limit: 2, p_after_kind: "value", p_after_id: 2 }],
  ]);
});

test("items that always fail do not block the queue: 201 of them come first, and the due item after them is disposed", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const failing = Array.from({ length: 201 }, (_, i) => ({ client_id: 7, kind: "document", id: i + 1, storage_path: null }));
  const refuse = Object.fromEntries(failing.map((item) => [item.id, { code: "55000", message: "refused" }]));
  const { admin, calls } = fakeAdmin({ due: [...failing, { client_id: 7, kind: "value", id: 999, storage_path: null }], refuse });
  expect(await disposeDue(admin, 200)).toEqual({ disposed: 1 });
  const marked = calls.filter((c) => c[0] === "vault_mark_disposed").map((c) => c[1] as { p_kind: string; p_id: number });
  expect(marked).toHaveLength(202); // each item once: the run walks the due set once
  expect(marked.at(-1)).toEqual({ p_kind: "value", p_id: 999, p_client_id: 7 });
  log.mockRestore();
});

// ---------------------------------------------------------------- Task 92-11: the files the database listed for removal (C72, C115)

const P7 = ["7/0b6f7c1e-3a52-4d6e-9c1a-2f4b5d6e7f81", "7/0b6f7c1e-3a52-4d6e-9c1a-2f4b5d6e7f82"];
const P8 = "8/0b6f7c1e-3a52-4d6e-9c1a-2f4b5d6e7f83";
type Listed = { client_id: number; storage_path: string };

// vault_removals_due returns the first p_limit listed paths; vault_removals_done drops the given paths of that client (as the SQL does once
// Storage removed them) and returns how many, unless `keep` (Storage still has them)
function fakeRemovals({ listed, removeFails = [], keep = false }: { listed: Listed[]; removeFails?: string[]; keep?: boolean }) {
  const calls: unknown[][] = [];
  let queue = [...listed];
  const admin = {
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      calls.push([name, args]);
      if (name === "vault_removals_due") return { data: queue.slice(0, args.p_limit as number), error: null };
      if (name === "vault_removals_done") {
        if (keep) return { data: 0, error: null };
        const gone = queue.filter((l) => l.client_id === args.p_client_id && (args.p_paths as string[]).includes(l.storage_path));
        queue = queue.filter((l) => !gone.includes(l));
        return { data: gone.length, error: null };
      }
      return { data: null, error: null };
    },
    storage: {
      from: (bucket: string) => ({
        remove: async (paths: string[]) => {
          calls.push(["remove", bucket, paths]);
          return paths.some((p) => removeFails.includes(p)) ? { data: null, error: { message: "Storage text", status: 503 } } : { data: [], error: null };
        },
      }),
    },
  };
  return { admin: admin as unknown as SupabaseClient<Database>, calls };
}

test("listed files: one Storage call for the batch's checked paths, then each client's paths are dropped for that client only", async () => {
  const { admin, calls } = fakeRemovals({ listed: [...P7.map((p) => ({ client_id: 7, storage_path: p })), { client_id: 8, storage_path: P8 }] });
  expect(await removeListed(admin, 200)).toBe(3);
  expect(calls).toEqual([
    ["vault_removals_due", { p_limit: 200 }],
    ["remove", "vault", [...P7, P8]],
    ["vault_removals_done", { p_paths: P7, p_client_id: 7 }],
    ["vault_removals_done", { p_paths: [P8], p_client_id: 8 }],
  ]);
});

test("a listed path outside its client never reaches Storage, and is logged without the path", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { admin, calls } = fakeRemovals({ listed: [{ client_id: 8, storage_path: P7[0]! }, { client_id: 8, storage_path: "8/../7/x" }] });
  expect(await removeListed(admin, 200)).toBe(0);
  expect(calls.map((c) => c[0])).toEqual(["vault_removals_due"]);
  expect(log).toHaveBeenCalledWith("vault removals skipped a file", { clientId: 8, code: "PATH" });
  expect(JSON.stringify(log.mock.calls)).not.toContain("0b6f7c1e");
  log.mockRestore();
});

test("when Storage fails nothing is dropped, the run stops for the next one, and Storage's words stay out of the log", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { admin, calls } = fakeRemovals({ listed: [{ client_id: 7, storage_path: P7[0]! }, { client_id: 8, storage_path: P8 }], removeFails: [P7[0]!] });
  expect(await removeListed(admin, 1)).toBe(0);
  expect(calls.map((c) => c[0])).toEqual(["vault_removals_due", "remove"]);
  expect(log).toHaveBeenCalledWith("vault removals could not remove files", { status: 503 });
  expect(JSON.stringify(log.mock.calls)).not.toContain("Storage text");
  log.mockRestore();
});

test("fix round 1 (M-2): as many clients as fit in the run's time: one Storage call a batch, and nothing started after the deadline", async () => {
  const listed = Array.from({ length: 50 }, (_, i) => ({ client_id: i + 1, storage_path: `${i + 1}/0b6f7c1e-3a52-4d6e-9c1a-2f4b5d6e7f80` }));
  const run = fakeRemovals({ listed });
  expect(await removeListed(run.admin, 200)).toBe(50);
  expect(run.calls.filter((c) => c[0] === "remove")).toHaveLength(1);
  expect(run.calls.filter((c) => c[0] === "vault_removals_done")).toHaveLength(50);
  const late = fakeRemovals({ listed });
  expect(await removeListed(late.admin, 200, Date.now() - 1)).toBe(0); // the route's deadline already passed: nothing is listed or touched
  expect(late.calls).toEqual([]);
});

test("full batches are followed by the next one; a batch that drops nothing ends the run", async () => {
  const listed = Array.from({ length: 3 }, (_, i) => ({ client_id: 7, storage_path: `7/0b6f7c1e-3a52-4d6e-9c1a-2f4b5d6e7f9${i}` }));
  const run = fakeRemovals({ listed });
  expect(await removeListed(run.admin, 2)).toBe(3);
  expect(run.calls.filter((c) => c[0] === "vault_removals_due")).toHaveLength(2);
  const stuck = fakeRemovals({ listed, keep: true }); // Storage says removed, but the objects are still there: never a loop
  expect(await removeListed(stuck.admin, 2)).toBe(0);
  expect(stuck.calls.filter((c) => c[0] === "vault_removals_due")).toHaveLength(1);
});
