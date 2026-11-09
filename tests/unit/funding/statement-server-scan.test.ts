// Task F1-3b (C404): one scan at a time in a process. Where a Node has no Worker.getHeapStatistics, the scan's memory check measures the whole
// process, so two scans at once would stop each other; the worker queues them. The scan is a slow stand-in here that records overlaps.
import { readFileSync } from "node:fs";
import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, test, vi } from "vitest";
import type { Database } from "@/lib/database.types";

const scans = vi.hoisted(() => ({ running: 0, most: 0 }));
vi.mock("@/lib/funding/statement-scan", () => ({
  SCAN_DEADLINE_MS: 20_000,
  checkPdf: async () => {
    scans.running += 1;
    scans.most = Math.max(scans.most, scans.running);
    await new Promise((resolve) => setTimeout(resolve, 50));
    scans.running -= 1;
    return { ok: false, refusal: "photo", words: "" };
  },
}));

import { seal, toBase64 } from "@/lib/vault/crypto";
import { documentContext } from "@/lib/vault/files";
import { newWrappedKey } from "@/lib/vault/server";
import { runStatementWorker } from "@/lib/funding/statement-server";

process.env.VAULT_KEK_V1 ??= Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");

test("two runs in one process scan one file at a time", async () => {
  const { dataKey, wrapped, version } = await newWrappedKey();
  const sealed = await seal(dataKey, new Uint8Array(readFileSync("tests/fixtures/statements/basic-table.pdf")), documentContext(11, "bank_statement"));
  const admin = {
    rpc: async (name: string) => {
      if (name === "statement_read_claim") return { data: [{ id: 7, client_id: 3, opportunity_id: 9, vault_document_id: 11, attempts: 1, lender_hub: true }], error: null };
      if (name === "statement_read_key") return { data: [{ storage_path: "3/00000000-0000-0000-0000-000000000000", wrapped_key: toBase64(wrapped), kek_version: version, class: "bank_statement" }], error: null };
      return { data: true, error: null };
    },
    storage: { from: () => ({ download: async () => ({ data: new Blob([new Uint8Array(sealed)]), error: null }) }) },
  } as unknown as SupabaseClient<Database>;
  const runs = await Promise.all([1, 2, 3].map(() => runStatementWorker({ admin, client: {} as Anthropic })));
  expect(runs.map((r) => r.outcome)).toEqual(["failed", "failed", "failed"]);
  expect(scans.most).toBe(1);
});
