import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

test("seed script exits 1 with a clear message when no packs are found", () => {
  const empty = mkdtempSync(join(tmpdir(), "packs-empty-"));
  try {
    const run = spawnSync(process.execPath, ["--import", "tsx", "scripts/seed-packs.ts", empty], {
      encoding: "utf8",
      // Dummy values: the zero-packs check runs before any database call.
      env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1", SUPABASE_SERVICE_ROLE_KEY: "test" },
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("No packs found");
    expect(run.stdout).not.toContain("nothing to seed");
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
}, 30_000);
