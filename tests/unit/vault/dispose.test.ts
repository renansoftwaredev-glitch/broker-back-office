import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, test, vi } from "vitest";
import type { Database } from "@/lib/database.types";

// disposeDue against a fake service-role client: the order of the steps per item, and what a refusal or a failure stops. The database
// side is vault_dispose.test.sql; the real Storage is tests/integration/vault.test.ts.
vi.mock("server-only", () => ({}));

import { disposeDue } from "@/lib/vault/dispose";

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
