import { expect, test } from "vitest";
import { fieldDef, pipeline, stage } from "./fake-store";
import { ghl, n, runToEnd, setupImportFixture, store } from "./import-fixture";

setupImportFixture();

const messages = () => store.errors.map((e) => `${e.type} ${e.recordId}: ${e.message}`);
const stagesOf = (pipelineId: number) => store.stages.filter((s) => s.pipeline_id === pipelineId).sort((a, b) => a.position - b.position);

// ---------------------------------------------------------------- fields

test("a GoHighLevel field becomes a field definition: the key is the name as a snake_case slug, the type comes from fromGhlType", async () => {
  ghl.fields.push({ id: "gf6", name: "Café  Ñandú — Level 2!", dataType: "FLOAT", model: "contact" }, { id: "gf7", name: "Notes", dataType: "LARGE_TEXT", model: "contact" }, { id: "gf8", name: "???", dataType: "TIME", model: "contact" });
  await runToEnd();

  const defs = store.fieldDefs.map((d) => [d.object, d.key, d.label, d.type, d.options, d.required]);
  expect(defs).toContainEqual(["contact", "plan", "Plan", "text", null, false]);
  expect(defs).toContainEqual(["contact", "budget", "Budget", "money", null, false]);
  expect(defs).toContainEqual(["contact", "cafe_nandu_level_2", "Café  Ñandú — Level 2!", "number", null, false]);
  expect(defs).toContainEqual(["contact", "notes", "Notes", "text", null, false]);
  expect(defs).toContainEqual(["contact", "x", "???", "text", null, false]); // nothing left of the name: "x", as the settings screen does
  expect(store.map.get("field:1")).toBe("gf1");
});

test("keys follow the app's key rule (a letter first, a-z 0-9 _, 64 characters at most), so every imported record can be edited", async () => {
  const rule = /^[a-z][a-z0-9_]{0,63}$/;
  const long = "Preferred contact method for appointment reminders and follow up messages about the estimate";
  ghl.fields.push(
    { id: "gf6", name: "2nd Appointment Date", dataType: "DATE", model: "contact" },
    { id: "gf7", name: long, dataType: "TEXT", model: "contact" },
    { id: "gf8", name: `${long} (second)`, dataType: "TEXT", model: "contact" }, // the same first 56 characters
  );
  ghl.pipelines.push({ id: "gp2", name: "24 Hour Follow-up", stages: [{ id: "a", name: "1st Contact", position: 0 }, { id: "b", name: "Won", position: 1 }, { id: "c", name: "Lost", position: 2 }] });
  await runToEnd();

  const keys = store.fieldDefs.map((d) => d.key);
  expect(keys).toContain("x_2nd_appointment_date");
  expect(keys.filter((k) => k.startsWith("preferred_contact_method"))).toHaveLength(2);
  expect(new Set(keys).size).toBe(keys.length);
  expect([...keys, ...store.pipelines.map((p) => p.key), ...store.stages.map((x) => x.key)].filter((k) => !rule.test(k))).toEqual([]);
  expect(store.pipelines.map((p) => p.key)).toEqual(["sales", "x_24_hour_follow_up"]);
  expect(store.stages.filter((x) => x.pipeline_id === 2).map((x) => x.key)).toEqual(["x_1st_contact", "won", "lost"]);
});

test("a dropdown and a multi-select keep the options GoHighLevel has; a deal field is imported in a full import", async () => {
  await runToEnd();

  expect(store.fieldDefs.find((d) => d.key === "interests")).toMatchObject({ object: "contact", type: "multi-select", options: ["A", "B"] });
  expect(store.fieldDefs.find((d) => d.key === "priority")).toMatchObject({ object: "opportunity", type: "dropdown", options: ["High", "Low"] });
});

test("a list GoHighLevel gave no choices for is imported as text, with its values", async () => {
  ghl.fields.push({ id: "gf6", name: "Source type", dataType: "SINGLE_OPTIONS", model: "contact" }, { id: "gf7", name: "Channels", dataType: "MULTIPLE_OPTIONS", model: "contact", picklistOptions: [] });
  ghl.contacts[1]!.customFields = [{ id: "gf6", value: "Referral" }, { id: "gf7", value: ["Phone", "Email"] }];
  await runToEnd("contacts_only");

  expect(store.fieldDefs.find((d) => d.key === "source_type")).toMatchObject({ type: "text", options: null });
  expect(store.fieldDefs.find((d) => d.key === "channels")).toMatchObject({ type: "text", options: null });
  expect(store.contacts.find((c) => c.email === "b@x.com")!.custom).toEqual({ source_type: "Referral", channels: "Phone, Email" });
  expect(store.errors.map((e) => e.message)).toEqual(["Field seats: Enter a number"]);
});

test("a key that another field already has gets _2, _3; a field of the same type with exactly that key is mapped instead", async () => {
  store.fieldDefs.push(
    fieldDef({ id: 1, key: "plan", label: "Plan", type: "dropdown", options: ["x"] }), // same key, other type: a different field
    fieldDef({ id: 2, key: "plan_2", label: "Plan (old)", type: "text" }), // the user's own, and of the right type: still not taken
    fieldDef({ id: 3, key: "interests", label: "Interests", type: "multi-select", options: ["A", "B", "C"] }), // same key and type: the same field
    fieldDef({ id: 4, key: "budget", label: "Budget", type: "money" }),
  );
  store.map.set("field:4", "other-ghl-field"); // already belongs to another GoHighLevel field
  const { counts } = await runToEnd("contacts_only");

  expect(counts.fields).toEqual(n({ created: 3, mapped: 1 }));
  expect(store.map.get("field:3")).toBe("gf4");
  expect(store.fieldDefs.filter((d) => d.object === "contact").map((d) => d.key).sort()).toEqual(["budget", "budget_2", "interests", "plan", "plan_2", "plan_3", "seats"]);
  expect(store.fieldDefs.find((d) => d.key === "plan_3")).toMatchObject({ label: "Plan", type: "text" });
  expect(store.fieldDefs.find((d) => d.id === 1)).toMatchObject({ key: "plan", type: "dropdown", options: ["x"] }); // nothing existing was changed
  expect(store.map.has("field:2")).toBe(false); // plan_2 was not mapped
});

test("fields are created after the existing ones (position), and an unnamed field is a failed record", async () => {
  store.fieldDefs.push(fieldDef({ id: 1, key: "other", label: "Other", type: "text", position: 0 }));
  ghl.fields.push({ id: "gf9", name: "  ", dataType: "TEXT", model: "contact" });
  const { counts } = await runToEnd("contacts_only");

  expect(counts.fields).toEqual(n({ created: 4, failed: 1 }));
  expect(messages()).toContain("field gf9: The GoHighLevel field has no name");
  expect(store.fieldDefs.filter((d) => d.id !== 1).map((d) => d.position)).toEqual([1, 2, 3, 4]);
});

// ---------------------------------------------------------------- pipelines

test("a GoHighLevel pipeline becomes a pipeline with its stages in GoHighLevel's order, and every stage is mapped", async () => {
  ghl.pipelines[0]!.stages = [
    { id: "gs3", name: "Closed Won", position: 2 },
    { id: "gs1", name: "Lead", position: 0 },
    { id: "gs4", name: "Closed Lost", position: 3 },
    { id: "gs2", name: "Qualified", position: 1 },
  ];
  await runToEnd();

  expect(store.pipelines).toMatchObject([{ key: "sales", name: "Sales" }]);
  expect(stagesOf(1).map((s) => [s.key, s.name, s.position, s.kind])).toEqual([
    ["lead", "Lead", 0, "open"],
    ["qualified", "Qualified", 1, "open"],
    ["closed_won", "Closed Won", 2, "won"],
    ["closed_lost", "Closed Lost", 3, "lost"],
  ]);
  expect([...store.map].filter(([k]) => k.startsWith("stage:")).map(([, ghlId]) => ghlId).sort()).toEqual(["gs1", "gs2", "gs3", "gs4"]);
  expect(store.map.get("pipeline:1")).toBe("gp1");
  expect(messages().filter((m) => m.startsWith("pipeline"))).toEqual([]); // nothing was missing
});

test("stages named like won, signed, paid are won (only the last one is), lost, cancelled, dead are lost, and words that merely contain them are open", async () => {
  const names = ["New", "Won", "Contract signed", "Unpaid", "Deadline", "Cancelled", "Lost", "Paid"];
  ghl.pipelines[0] = { id: "gp1", name: "Sales", stages: names.map((name, i) => ({ id: `s${i}`, name, position: i })) };
  await runToEnd();

  expect(stagesOf(1).map((s) => [s.name, s.kind])).toEqual([
    ["New", "open"],
    ["Won", "open"], // matches, but is not the last match
    ["Contract signed", "open"],
    ["Unpaid", "open"],
    ["Deadline", "open"],
    ["Cancelled", "lost"],
    ["Lost", "lost"],
    ["Paid", "won"],
  ]);
});

test("a pipeline without a won or a lost stage gets a Won and a Lost stage, and the log says so", async () => {
  ghl.pipelines[0] = { id: "gp1", name: "Intake", stages: [{ id: "s1", name: "Lead", position: 0 }, { id: "s2", name: "Quoted", position: 1 }] };
  await runToEnd();

  expect(stagesOf(1).map((s) => [s.name, s.kind, s.position])).toEqual([["Lead", "open", 0], ["Quoted", "open", 1], ["Won", "won", 2], ["Lost", "lost", 3]]);
  expect(messages().filter((m) => m.startsWith("pipeline"))).toEqual([
    'pipeline gp1: Added a "Won" stage: the GoHighLevel pipeline has no won stage',
    'pipeline gp1: Added a "Lost" stage: the GoHighLevel pipeline has no lost stage',
  ]);
  expect([...store.map.keys()].filter((k) => k.startsWith("stage:"))).toHaveLength(2); // the added stages are not in GoHighLevel, so they are not mapped
});

test("a pipeline with no open stage gets one", async () => {
  ghl.pipelines[0] = { id: "gp1", name: "Closing", stages: [{ id: "s1", name: "Sold", position: 0 }, { id: "s2", name: "Lost", position: 1 }] };
  await runToEnd();

  expect(stagesOf(1).map((s) => s.kind)).toEqual(["won", "lost", "open"]);
});

test("a GoHighLevel pipeline with no stages becomes a pipeline with a New, a Won and a Lost stage", async () => {
  ghl.pipelines[0] = { id: "gp1", name: "Empty", stages: [] };
  const { counts } = await runToEnd();

  expect(counts.pipelines).toEqual(n({ created: 1 }));
  expect(stagesOf(1).map((s) => [s.name, s.kind])).toEqual([["New", "open"], ["Won", "won"], ["Lost", "lost"]]);
});

test("pipeline and stage keys that repeat get _2, _3", async () => {
  store.pipelines.push(pipeline({ id: 7, name: "Sales" })); // key "sales" is taken
  ghl.pipelines.push({ id: "gp2", name: "sales", stages: [{ id: "a", name: "Won" }, { id: "b", name: "won" }, { id: "c", name: "Lost" }, { id: "d", name: "Open" }] });
  await runToEnd();

  expect(store.pipelines.map((p) => p.key)).toEqual(["sales", "sales_2", "sales_3"]);
  expect(stagesOf(store.pipelines[2]!.id).map((s) => s.key)).toEqual(["won", "won_2", "lost", "open"]);
});

test("a pipeline whose import stopped half way is finished, not made twice, and a stage GoHighLevel added later is added", async () => {
  // the pipeline and its first stage were saved before the run stopped
  store.pipelines.push(pipeline({ id: 1, name: "Sales" }));
  store.stages.push(stage({ id: 1, pipeline_id: 1, name: "Lead", position: 0 }));
  store.map.set("pipeline:1", "gp1");
  store.map.set("stage:1", "gs1");
  await runToEnd();

  expect(store.pipelines).toHaveLength(1);
  expect(stagesOf(1).map((s) => s.name)).toEqual(["Lead", "Qualified", "Closed Won", "Closed Lost"]);

  ghl.pipelines[0]!.stages.push({ id: "gs5", name: "Signed", position: 4 }); // GoHighLevel grew a stage that looks won
  const second = await runToEnd();
  expect(second.counts.pipelines).toEqual(n({ updated: 1 }));
  expect(stagesOf(1).map((s) => [s.name, s.kind])).toEqual([["Lead", "open"], ["Qualified", "open"], ["Closed Won", "won"], ["Closed Lost", "lost"], ["Signed", "open"]]); // still one won stage
});

test("a pipeline whose import stopped after its stages and before the added Won and Lost stages gets them on the next run", async () => {
  ghl.pipelines[0] = { id: "gp1", name: "Intake", stages: [{ id: "s1", name: "Lead", position: 0 }, { id: "s2", name: "Quoted", position: 1 }] };
  store.pipelines.push(pipeline({ id: 1, name: "Intake" }));
  store.stages.push(stage({ id: 1, pipeline_id: 1, name: "Lead", position: 0 }), stage({ id: 2, pipeline_id: 1, name: "Quoted", position: 1 }));
  for (const [local, ghlId] of [["pipeline:1", "gp1"], ["stage:1", "s1"], ["stage:2", "s2"]] as const) store.map.set(local, ghlId);
  const { counts } = await runToEnd();

  expect(counts.pipelines).toEqual(n({ updated: 1 }));
  expect(stagesOf(1).map((s) => [s.name, s.kind, s.position])).toEqual([["Lead", "open", 0], ["Quoted", "open", 1], ["Won", "won", 2], ["Lost", "lost", 3]]);

  const again = await runToEnd();
  expect(again.counts.pipelines).toEqual(n({ skipped: 1 })); // complete now: nothing more is added
  expect(store.stages).toHaveLength(4);
});

test("a stage GoHighLevel adds later goes after the stages we have, wherever they were moved to", async () => {
  await runToEnd();
  for (const [i, s] of stagesOf(1).entries()) s.position = (i + 1) * 10; // the agency reordered and renumbered them: 10, 20, 30, 40
  ghl.pipelines[0]!.stages.push({ id: "gs5", name: "Review", position: 4 });
  await runToEnd();

  expect(stagesOf(1).map((s) => [s.name, s.position])).toEqual([["Lead", 10], ["Qualified", 20], ["Closed Won", 30], ["Closed Lost", 40], ["Review", 41]]);
});
