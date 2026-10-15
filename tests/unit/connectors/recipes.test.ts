import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { mappingSchema, mapPayload, PRESETS } from "@/lib/automation/webhooks";

// docs/connectors/recipes.md (Task 45): each tool's section holds one ```json lead block. Each is mapped with its preset here, and it is the
// sample the Connections page shows, so the page, the doc and the preset cannot drift apart.
const doc = readFileSync("docs/connectors/recipes.md", "utf8").replace(/\r\n/g, "\n"); // a Windows checkout may hold CRLF (core.autocrlf)
const sections = new Map(
  doc
    .split(/^## /m)
    .slice(1)
    .map((section) => [section.slice(0, section.indexOf("\n")).trim(), section] as const),
);
const leadBlocks = (title: string) => [...(sections.get(title) ?? "").matchAll(/```json lead\n([\s\S]*?)\n```/g)].map((m) => JSON.parse(m[1]!) as Record<string, unknown>);

const TOOLS = [
  ["Zapier", "zapier"],
  ["Make", "make"],
  ["n8n", "n8n"],
] as const;

test.each(TOOLS)("each preset maps the sample payload in recipes.md: %s", (title, key) => {
  const preset = PRESETS[key]!;
  const [sample, ...more] = leadBlocks(title);
  expect(more, "one lead sample per tool").toEqual([]);
  expect(sample).toEqual(preset.sample);
  expect(preset).toMatchObject({ auth_mode: "header_key", header_name: "x-trifecta-key", id_path: "id" });
  expect(mappingSchema.safeParse(preset.mapping).success).toBe(true);
  expect(mapPayload(preset.mapping, sample).warnings).toEqual([]);
});

test("the samples map to the contacts they describe, the source from source or else the UTM tags", () => {
  const row = (key: string) => mapPayload(PRESETS[key]!.mapping, PRESETS[key]!.sample).row;
  expect(row("zapier")).toEqual({
    first_name: "Maria",
    last_name: "Lopez",
    email: "maria.lopez@example.com",
    phone: "+13125550142",
    source: "facebook / paid_social / fall_tune_up",
    custom: { message: "Can someone look at my furnace this week?" },
  });
  expect(row("make")).toMatchObject({ first_name: "James", phone: "+13125550157", source: "Website form" });
  expect(row("n8n")).toEqual({ first_name: "Priya", email: "priya.shah@example.com", phone: "+13125550163", source: "google / cpc" });
});

// Task 47: Google Ads lead forms (developers.google.com/google-ads/webhook/docs/implementation, checked 2026-10-14)
test("the Google Ads preset maps the sample lead in recipes.md, keyed in the payload, deduplicated by lead_id", () => {
  const preset = PRESETS.google_ads!;
  const [sample, ...more] = leadBlocks("Google Ads lead forms");
  expect(more).toEqual([]);
  expect(sample).toEqual(preset.sample);
  expect(preset).toMatchObject({ auth_mode: "payload_key", payload_key_path: "google_key", id_path: "lead_id", test_path: "is_test" });
  expect(preset.header_name).toBeUndefined();
  expect(mappingSchema.safeParse(preset.mapping).success).toBe(true);
  expect(mapPayload(preset.mapping, sample)).toEqual({
    row: { first_name: "Daniel", last_name: "Reyes", email: "daniel.reyes@example.com", phone: "+13125550178", source: "Google Ads" },
    consent: [],
    warnings: [],
  });
  // first and last name columns win over the full name; an extra column is left out
  const columns = [
    { column_id: "FIRST_NAME", string_value: "Ana" },
    { column_id: "LAST_NAME", string_value: "Lima" },
    { column_id: "FULL_NAME", string_value: "Someone Else" },
    { column_id: "POSTAL_CODE", string_value: "60601" },
  ];
  expect(mapPayload(preset.mapping, { ...sample, user_column_data: columns }).row).toEqual({ first_name: "Ana", last_name: "Lima", source: "Google Ads" });
  // a business form (fix round 1, I2): the work email, then the verified phone or the work phone
  const work = [
    { column_id: "FULL_NAME", string_value: "Ann Lee" },
    { column_id: "WORK_EMAIL", string_value: "ann@acme.example.com" },
    { column_id: "WORK_PHONE", string_value: "+13125550111" },
  ];
  expect(mapPayload(preset.mapping, { ...sample, user_column_data: work }).row).toEqual({
    first_name: "Ann", last_name: "Lee", email: "ann@acme.example.com", phone: "+13125550111", source: "Google Ads",
  });
  const verified = [...work, { column_id: "PHONE_NUMBER_VERIFIED", string_value: "+13125550122" }];
  expect(mapPayload(preset.mapping, { ...sample, user_column_data: verified }).row.phone).toBe("+13125550122");
  for (const id of ["WORK_EMAIL", "WORK_PHONE", "PHONE_NUMBER_VERIFIED"]) expect(sections.get("Google Ads lead forms"), id).toContain(id);
});

test("the doc never puts a key in an address", () => {
  expect(doc).not.toMatch(/[?&](key|token|secret)=/i);
  expect(doc).toContain("x-trifecta-key");
});
