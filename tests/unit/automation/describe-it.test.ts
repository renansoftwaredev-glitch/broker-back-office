import { expect, test } from "vitest";
import { listActions, listTriggers } from "@/lib/automation/catalog";
import { DESCRIBE_IT_MAX_CHARS, DescribeItUnavailable, describeCatalog, draftFromSentence, notConfigured } from "@/lib/automation/describe-it";
import { GOAL_EVENTS, parseDefinition, type PublishError } from "@/lib/automation/definition";
import { publishErrors } from "@/lib/automation/publish-check";

const draft = (nodes: unknown[]) => ({
  schema: 1,
  triggers: [{ id: "t_x00001", kind: "contact.created", params: {} }],
  settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
  goals: [],
  nodes,
});
// A message with no marketing or transactional choice passes the schema and fails the publish check.
const unfinished = draft([{ id: "n_x00001", type: "action", kind: "send_email", params: { subject: "Thanks", body: "We got your request." } }]);

test("a generated draft that passes the schema comes back with its publish warnings", async () => {
  const result = await draftFromSentence("  When a lead comes in, email them  ", async () => unfinished);
  const parsed = parseDefinition(unfinished, "strict");
  expect(parsed.ok).toBe(true);
  if (!parsed.ok || !result.ok) throw new Error("expected a draft");
  expect(result.draft).toEqual(parsed.def);
  expect(result.warnings).toEqual(publishErrors(parsed.def));
  expect(result.warnings.map((warning) => warning.message)).toEqual(["Choose whether this message is marketing or transactional."]);
  expect(await draftFromSentence("Do nothing", async () => draft([]))).toMatchObject({ ok: true, warnings: [] });
});

test("an invalid generated draft is refused with the same errors parseDefinition gives", async () => {
  const raw = { schema: 1, triggers: [{ id: "t_x00001", kind: "contact.created", params: {} }], settings: {}, goals: [], nodes: [{ id: "n_x00001", type: "action", kind: "teleport", params: {} }] };
  expect(await draftFromSentence("When a lead comes in, teleport them", async () => raw)).toEqual({ ok: false, errors: (parseDefinition(raw, "strict") as { errors: PublishError[] }).errors });
  // not even an object
  expect(await draftFromSentence("Anything", async () => "I cannot do that")).toMatchObject({ ok: false });
});

test("the generator receives the trimmed sentence and the registry: every action and trigger kind with its label", async () => {
  let sentence = "";
  let seen: ReturnType<typeof describeCatalog> | undefined;
  await draftFromSentence("  Text new leads  ", async (given, catalog) => {
    sentence = given;
    seen = catalog;
    return draft([]);
  });
  expect(sentence).toBe("Text new leads");
  expect(seen?.actions).toEqual(listActions().map((spec) => ({ kind: spec.kind, label: spec.label, fields: spec.fields })));
  expect(seen?.triggers).toEqual(listTriggers().map((spec) => ({ kind: spec.kind, label: spec.label })));
  expect(seen?.goals).toEqual([...GOAL_EVENTS]);
  // the values an author may insert: never the render-only owner name (EN42)
  expect(seen?.placeholders).toEqual(expect.arrayContaining(["business.name", "contact.first_name", "appointment.when"]));
  expect(seen?.placeholders).not.toContain("owner.name");
  expect(seen?.actions.length).toBeGreaterThan(0);
  expect(seen?.triggers.length).toBeGreaterThan(0);
});

test("a sentence that is empty or over 500 characters is refused before the generator runs", async () => {
  let calls = 0;
  const generate = async () => {
    calls += 1;
    return draft([]);
  };
  expect(DESCRIBE_IT_MAX_CHARS).toBe(500);
  expect(await draftFromSentence("a".repeat(501), generate)).toEqual({ ok: false, errors: [{ nodeId: null, code: "SENTENCE_TOO_LONG", message: "Use 500 characters or fewer." }] });
  expect(await draftFromSentence("   ", generate)).toEqual({ ok: false, errors: [{ nodeId: null, code: "SENTENCE_EMPTY", message: "Describe what the workflow should do." }] });
  expect(calls).toBe(0);
  expect(await draftFromSentence("a".repeat(500), generate)).toMatchObject({ ok: true });
  expect(calls).toBe(1);
});

test("notConfigured answers in plain words, with no tool named", async () => {
  await expect(notConfigured("Text new leads", describeCatalog())).rejects.toThrow(DescribeItUnavailable);
  await expect(notConfigured("Text new leads", describeCatalog())).rejects.toThrow("Describe it is not available yet.");
  expect(await draftFromSentence("Text new leads", notConfigured)).toEqual({ ok: false, errors: [{ nodeId: null, code: "DESCRIBE_UNAVAILABLE", message: "Describe it is not available yet." }] });
  // EN65: no vendor, model or assistant word in the copy, in the error or in the answer
  const vendorWords = /claude|anthropic|openai|chatgpt|gpt|llm|assistant|\bai\b/i;
  expect(new DescribeItUnavailable().message).not.toMatch(vendorWords);
  const answered = await draftFromSentence("Text new leads", notConfigured);
  expect(answered.ok ? "" : answered.errors.map((error) => error.message).join(" ")).not.toMatch(vendorWords);
});

test("the catalog is a copy: a generator that changes it leaves the registry as it was", async () => {
  const before = structuredClone(listActions().map(({ kind, label, fields }) => ({ kind, label, fields })));
  const catalog = describeCatalog();
  expect(catalog.actions.some((action) => action.fields.some((field) => field.options?.length))).toBe(true); // there is an options list to change
  for (const action of catalog.actions) {
    action.label += "!";
    for (const field of action.fields) {
      field.label += "!";
      field.options?.push("injected");
    }
    action.fields.push({ key: "injected", label: "Injected", input: "text" });
  }
  catalog.placeholders.push("owner.name");
  catalog.goals.push("injected");
  catalog.triggers.push({ kind: "injected", label: "Injected" });
  expect(listActions().map(({ kind, label, fields }) => ({ kind, label, fields }))).toEqual(before);
  expect(describeCatalog().goals).toEqual([...GOAL_EVENTS]);
  expect(describeCatalog().placeholders).not.toContain("owner.name");
  expect(describeCatalog().triggers.map((trigger) => trigger.kind)).not.toContain("injected");
});

test("a generator that fails for any other reason is not hidden", async () => {
  await expect(draftFromSentence("Text new leads", async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
});
