import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { mappingSchema, mapPayload, PRESETS } from "@/lib/automation/webhooks";

// docs/connectors/recipes.md (Task 45): each tool's section holds one ```json lead block. Each is mapped with its preset here, and it is the
// sample the Connections page shows, so the page, the doc and the preset cannot drift apart.
const doc = readFileSync("docs/connectors/recipes.md", "utf8");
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

test("the doc never puts a key in an address", () => {
  expect(doc).not.toMatch(/[?&](key|token|secret)=/i);
  expect(doc).toContain("x-trifecta-key");
});
