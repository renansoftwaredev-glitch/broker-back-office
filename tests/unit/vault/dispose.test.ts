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

function fakeAdmin({ due, refuse = {}, removeFails = false, lease = "2026-10-09T04:26:00Z" }: { due: Item[][]; refuse?: Record<number, Fail>; removeFails?: boolean; lease?: string | null }) {
  const calls: unknown[][] = [];
  const batches = [...due];
  const admin = {
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      calls.push([name, args]);
      if (name === "vault_dispose_claim") return { data: lease, error: null };
      if (name === "vault_dispose_due") return { data: batches.shift() ?? [], error: null };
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
  const { admin, calls } = fakeAdmin({ due: [[{ client_id: 7, kind: "document", id: 41, storage_path: PATH }, { client_id: 7, kind: "value", id: 9, storage_path: null }]] });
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
    due: [[{ client_id: 7, kind: "document", id: 41, storage_path: PATH }, { client_id: 7, kind: "value", id: 9, storage_path: null }]],
    refuse: { 41: { code: "55000", message: "A vault item under legal hold cannot be deleted." } },
  });
  expect(await disposeDue(admin, 200)).toEqual({ disposed: 1 });
  expect(calls.filter((c) => c[0] === "remove")).toEqual([]);
  expect(log).toHaveBeenCalledWith("vault disposal skipped an item", { kind: "document", id: 41, code: "55000" });
  log.mockRestore();
});

test("a file Storage does not remove is not counted; the record is disposed and the next run finishes it", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { admin, calls } = fakeAdmin({ due: [[{ client_id: 7, kind: "document", id: 41, storage_path: PATH }]], removeFails: true });
  expect(await disposeDue(admin, 200)).toEqual({ disposed: 0 });
  expect(calls.map((c) => c[0])).toEqual(["vault_dispose_claim", "vault_dispose_due", "vault_mark_disposed", "remove", "vault_dispose_release"]);
  expect(JSON.stringify(log.mock.calls)).not.toContain("Storage text");
  log.mockRestore();
});

test("a path outside the item's client is refused before the database or Storage is asked", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { admin, calls } = fakeAdmin({ due: [[{ client_id: 8, kind: "document", id: 41, storage_path: PATH }]] });
  expect(await disposeDue(admin, 200)).toEqual({ disposed: 0 });
  expect(calls.map((c) => c[0])).toEqual(["vault_dispose_claim", "vault_dispose_due", "vault_dispose_release"]);
  log.mockRestore();
});

test("while another run holds the lease, nothing is listed or touched", async () => {
  const { admin, calls } = fakeAdmin({ due: [[{ client_id: 7, kind: "value", id: 9, storage_path: null }]], lease: null });
  expect(await disposeDue(admin, 200)).toEqual({ disposed: 0 });
  expect(calls).toEqual([["vault_dispose_claim", {}]]);
});

test("full batches are followed by the next one; a short batch ends the run", async () => {
  const value = (id: number) => ({ client_id: 7, kind: "value", id, storage_path: null });
  const { admin, calls } = fakeAdmin({ due: [[value(1), value(2)], [value(3)]] });
  expect(await disposeDue(admin, 2)).toEqual({ disposed: 3 });
  expect(calls.filter((c) => c[0] === "vault_dispose_due")).toHaveLength(2);
});

test("a full batch where nothing could be disposed ends the run (no loop over the same failures)", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const value = (id: number) => ({ client_id: 7, kind: "value", id, storage_path: null });
  const refused = { code: "55000", message: "not due" };
  const { admin, calls } = fakeAdmin({ due: [[value(1), value(2)], [value(1), value(2)], [value(1), value(2)]], refuse: { 1: refused, 2: refused } });
  expect(await disposeDue(admin, 2)).toEqual({ disposed: 0 });
  expect(calls.filter((c) => c[0] === "vault_dispose_due")).toHaveLength(1);
  log.mockRestore();
});
