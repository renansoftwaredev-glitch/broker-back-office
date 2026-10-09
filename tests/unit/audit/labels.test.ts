import { expect, test } from "vitest";
import { AUDIT_LABELS, auditLabel, SETTINGS_ACTION } from "@/lib/audit/labels";

// Every action code the database writes today: the team functions, ghl_connection_save, and the settings trigger on its five tables.
const CODES = [
  "member.invited", "member.role_changed", "member.assignments_changed", "member.removed", "ghl.connection_saved",
  "client.created", "client.updated", "client.deleted",
  ...["field_definitions", "pipelines", "pipeline_stages", "locations"].flatMap((table) => ["insert", "update", "delete"].map((op) => `settings.${table}.${op}`)),
];

test("every action code the database writes has a label in words, and no label is left over", () => {
  for (const code of CODES) expect(auditLabel(code), code).toMatch(/^[A-Z][a-z]+ [a-zA-Z ]+$/);
  expect(Object.keys(AUDIT_LABELS).sort()).toEqual([...CODES].sort());
  expect(auditLabel("settings.pipelines.update")).toBe("Changed a pipeline");
  expect(auditLabel("member.assignments_changed")).toBe("Changed client access");
});

test("a code without a label shows as itself, and the Settings area is settings, client and ghl", () => {
  expect(auditLabel("grant.created")).toBe("grant.created");
  expect(CODES.filter((code) => SETTINGS_ACTION.test(code))).toHaveLength(16);
  expect(SETTINGS_ACTION.test("member.removed")).toBe(false);
});
