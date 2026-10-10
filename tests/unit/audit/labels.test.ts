import { expect, test } from "vitest";
import { AUDIT_LABELS, auditLabel, SETTINGS_ACTION } from "@/lib/audit/labels";

// Every action code the database writes today: the team functions, ghl_connection_save, the settings trigger on its six tables, the
// agency_offer trigger (insert and update only), the client_grants trigger and vault_legal_hold_set.
const CODES = [
  "member.invited", "member.role_changed", "member.assignments_changed", "member.removed", "ghl.connection_saved",
  "client.created", "client.updated", "client.deleted",
  ...["field_definitions", "pipelines", "pipeline_stages", "locations", "client_billing"].flatMap((table) => ["insert", "update", "delete"].map((op) => `settings.${table}.${op}`)),
  "settings.agency_offer.insert", "settings.agency_offer.update",
  "grant.added", "grant.removed",
  "vault.legal_hold",
  "authorization_text.published", "authorization.granted", "authorization.revoked",
  "tradeline.removed", "tradeline_report.removed",
  "security_incident.created", "security_incident.updated", "security_incident.deleted",
  "lender.status_changed",
];

test("every action code the database writes has a label in words, and no label is left over", () => {
  for (const code of CODES) expect(auditLabel(code), code).toMatch(/^[A-Z][a-z]+ [a-zA-Z' ]+$/);
  expect(Object.keys(AUDIT_LABELS).sort()).toEqual([...CODES].sort());
  expect(auditLabel("settings.pipelines.update")).toBe("Changed a pipeline");
  expect(auditLabel("member.assignments_changed")).toBe("Changed client access");
  expect(auditLabel("settings.client_billing.update")).toBe("Changed billing");
  expect(auditLabel("settings.agency_offer.update")).toBe("Changed plans and prices");
  expect(auditLabel("grant.added")).toBe("Gave access");
  expect(auditLabel("grant.removed")).toBe("Removed access");
  expect(auditLabel("vault.legal_hold")).toBe("Changed a legal hold");
  expect(auditLabel("authorization_text.published")).toBe("Published an authorization text");
  expect(auditLabel("authorization.granted")).toBe("Authorization given");
  expect(auditLabel("authorization.revoked")).toBe("Authorization revoked");
  expect(auditLabel("tradeline.removed")).toBe("Removed a tradeline");
  expect(auditLabel("tradeline_report.removed")).toBe("Removed a verified report");
  expect(auditLabel("security_incident.created")).toBe("Recorded a security incident");
  expect(auditLabel("lender.status_changed")).toBe("Changed a lender's status");
});

test("a code without a label shows as itself, and the Settings area is settings, client and ghl", () => {
  expect(auditLabel("grant.created")).toBe("grant.created");
  expect(CODES.filter((code) => SETTINGS_ACTION.test(code))).toHaveLength(21);
  expect(SETTINGS_ACTION.test("member.removed")).toBe(false);
});
