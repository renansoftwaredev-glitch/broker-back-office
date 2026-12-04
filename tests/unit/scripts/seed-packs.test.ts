import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { packsDir, parseOnly } from "../../../scripts/seed-packs";

// Broker P0 Task 7: a broker copy seeds only the funding pack (`--only funding`); no flag seeds every pack, as before
it("reads --only", () => {
  expect(parseOnly(["--only", "funding"])).toEqual(["funding"]);
  expect(parseOnly(["--only", "funding,hvac"])).toEqual(["funding", "hvac"]);
  expect(parseOnly([])).toBeNull();
  expect(parseOnly(["./packs"])).toBeNull();
  expect(() => parseOnly(["--only"])).toThrow("--only needs a pack key, for example --only funding");
});

it("reads the packs folder apart from the flag", () => {
  expect(packsDir(["--only", "funding"])).toBeUndefined();
  expect(packsDir(["./packs", "--only", "funding"])).toBe("./packs");
  expect(packsDir(["--only", "funding", "./other"])).toBe("./other");
});

it("refuses an unknown pack before it writes anything", () => {
  const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/seed-packs.ts", "--only", "nope"], { encoding: "utf8" });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Unknown pack: nope");
  expect(result.stdout).toBe("");
}, 60_000);
