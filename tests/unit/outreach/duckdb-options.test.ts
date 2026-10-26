// Task R6a-2 fix round 1: a serverless function may write only under the OS temp folder, and often has no usable home directory (DuckDB
// keeps its secrets and settings under it): DuckDB's home, extensions and spill files all go to the temp folder, and nothing is fetched or
// loaded unless the import asks for it.
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { readOverture } from "@/lib/outreach/sources/overture";

const created = vi.hoisted(() => ({ options: [] as Record<string, string>[] }));
vi.mock("@duckdb/node-api", () => ({
  DuckDBInstance: {
    create: async (_path: string, options: Record<string, string>) => {
      created.options.push(options);
      return {
        connect: async () => ({ run: async () => {}, runAndReadAll: async () => ({ getRowObjectsJson: () => [] }), closeSync: () => {} }),
        closeSync: () => {},
      };
    },
  },
}));
afterEach(() => vi.unstubAllEnvs());

test("DuckDB keeps its home, its extensions and its spill files in the OS temp folder, and fetches nothing by itself", async () => {
  vi.stubEnv("OVERTURE_BASE_URL", "C:/fixture-root");
  expect(await readOverture({ key: "tampa-bay", state: "FL", counties: ["Hillsborough County"] }, "hvac", "2026-10-21.0")).toEqual([]);
  expect(created.options).toEqual([
    {
      home_directory: tmpdir(),
      extension_directory: join(tmpdir(), "duckdb-extensions"),
      temp_directory: join(tmpdir(), "duckdb-spill"),
      autoinstall_known_extensions: "false",
      autoload_known_extensions: "false",
    },
  ]);
});
