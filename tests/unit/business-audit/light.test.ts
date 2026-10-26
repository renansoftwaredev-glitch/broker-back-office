// Task R6a-3 (Ruling EN414; EN428 C22): the light audit's checks and cap, and their one SQL copy in the migration business_audit_light.
import { globSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { CHECK_KEYS, LIGHT_CHECKS } from "@/lib/business-audit/checks";
import { AUDIT_LIGHT_MONTHLY_CAP } from "@/lib/business-audit/thresholds";

const [file] = globSync("supabase/migrations/*_business_audit_light.sql");
const sql = readFileSync(file!, "utf8");

test("a light audit runs exactly the 7 automated checks the lead engine needs", () => {
  expect(LIGHT_CHECKS).toEqual(["speed", "search", "booking", "tools", "offers", "basics", "industry"]);
  for (const key of LIGHT_CHECKS) expect(CHECK_KEYS).toContain(key);
  // the migration makes the same 7 rows
  const listed = sql.match(/when v_light then array\[([^\]]+)\]/)?.[1];
  expect(listed?.split(",").map((k) => k.trim().replaceAll("'", ""))).toEqual([...LIGHT_CHECKS]);
});

test("1,000 light audits a month (BA008), in words and in the database", () => {
  expect(AUDIT_LIGHT_MONTHLY_CAP).toBe(1000);
  expect(sql).toMatch(new RegExp(`a\\.mode = 'light' and a\\.started_at >= date_trunc\\('month', now\\(\\), 'UTC'\\)\\) >= ${AUDIT_LIGHT_MONTHLY_CAP} then`));
  expect(CODE_MESSAGES.BA008).toBe("This month's light check limit is reached.");
});
