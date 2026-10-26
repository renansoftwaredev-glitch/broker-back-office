// The template gallery (engine Task 80): every pack's workflow templates, one entry per key, with their triggers and steps read as
// sentences, so any client can browse them later and add one, switched off, for review (GoHighLevel's template library: by category, with
// search and a preview). No server imports: the gallery page and the add action read the same entries, from the newest version of each
// pack in the packs table (EN64), never from the browser.
import { z } from "zod";
import { actionSpec, triggerSpec } from "./catalog";
import { type BranchWhen, CONDITION_FIELDS, describeWhen, triggerValue } from "./conditions";
import { isStatusOnly } from "./content";
import { childLists, parseDefinition, type WorkflowDefinition, type WorkflowNode, walkNodes } from "./definition";
import { businessDaysWords, duration, recurringWords, stepLabel } from "./describe";
import { neededConnectors } from "./needs";
import { PLACEHOLDERS, placeholderFamily } from "./placeholders";
import { publishErrors } from "./publish-check";
import { AGENCY_ONLY } from "./step-picker";
import type { DescribeNames, Needs } from "./registry";

/** The heading of the templates every base pack has (so every client's pack has them). */
export const EVERY_BUSINESS = "For every business";

/** A row of the packs table, or a pack read from the files: its key, its name and its whole (merged) definition, read here as it is. */
export type GalleryPack = { key: string; name: string; definition: unknown };

type PackPipeline = { key: string; name: string; stages: { key: string; name: string }[] };
type PackField = { object: string; key: string; label: string; type: string };

/** The pipelines and custom fields of the template's pack that its triggers and steps name, with the pack's names for them. */
export type TemplateRecords = { pipelines: PackPipeline[]; fields: PackField[] };

export type GalleryTemplate = {
  key: string;
  name: string;
  category: string;
  packKeys: string[]; // every pack whose newest version has the template, sorted
  triggers: string[];
  steps: string[];
  needs: Needs[]; // its connectors, as a publish computes them
  definition: WorkflowDefinition; // as the strict schema reads it
  records: TemplateRecords;
};

// What the gallery reads of a stored definition. Anything else in it, or a part that is not this shape, is left aside: a pack the engine
// cannot read shows no templates rather than breaking the page.
const named = z.object({ key: z.string(), name: z.string() });
const storedPack = z.object({
  archetype: z.string().optional().catch(undefined),
  pipelines: z.array(named.extend({ stages: z.array(named).catch([]) })).catch([]),
  fields: z.array(z.object({ object: z.string(), key: z.string(), label: z.string(), type: z.string() })).catch([]),
  workflows: z.record(z.string(), z.object({ name: z.string(), definition: z.unknown() }).nullable().catch(null)).catch({}),
});
type ReadPack = { key: string; name: string } & z.output<typeof storedPack>;
const readPack = (pack: GalleryPack): ReadPack => ({ key: pack.key, name: pack.name, ...(storedPack.safeParse(pack.definition ?? {}).data ?? storedPack.parse({})) });
const hasTemplate = (pack: ReadPack, key: string) => Object.hasOwn(pack.workflows, key) && pack.workflows[key] !== null;
const isBase = (pack: ReadPack) => pack.archetype === pack.key;
/** The keys the workflows table takes (workflows_key_check): what a template key looks like. */
export const WORKFLOW_KEY = /^[a-z][a-z0-9_]{0,39}$/;
const byName = (a: { name: string; key: string }, b: { name: string; key: string }) => a.name.localeCompare(b.name, "en") || a.key.localeCompare(b.key, "en");

/** The keys of the templates a pack holds (one stored as null or unreadable is left out): what the list counts as "not added yet" without
 *  building every card (95-1 review M3). */
export const packTemplateKeys = (pack: GalleryPack): string[] => {
  const read = readPack(pack);
  return Object.keys(read.workflows).filter((key) => hasTemplate(read, key));
};

/** Each pack's newest version, from the packs table's rows (packs can have several versions, EN64). */
export function latestPacks<T extends GalleryPack & { version: number }>(rows: T[]): T[] {
  const latest = new Map<string, T>();
  for (const row of rows) if ((latest.get(row.key)?.version ?? 0) < row.version) latest.set(row.key, row);
  return [...latest.values()];
}

// ---------------------------------------------------------------- the entries

/** The names a definition's sentences use; `stage` names a stage by its key alone (a deal stage condition names no pipeline). */
export type GalleryNames = DescribeNames & { stage?(key: string): string | undefined };

// The names a template's sentences use, from its pack: pipelines and stages, custom fields, and the pack's other templates by key.
function packNames(pack: ReadPack): GalleryNames {
  return {
    pipeline: (key) => pack.pipelines.find((p) => p.key === key),
    stage: (key) => pack.pipelines.flatMap((p) => p.stages).find((s) => s.key === key)?.name,
    field: (object, key) => pack.fields.find((f) => f.object === object && f.key === key),
    workflow: (ref) => ("key" in ref ? (pack.workflows[ref.key]?.name ?? undefined) : undefined),
  };
}

// A stored template the gallery leaves out, in the log: a code and ids only (cleanup round 1, M5). A publish check tightened later, or a
// database holding a pack version the files no longer match, would otherwise make a template vanish without a trace.
const refused = (packKey: string, key: string) => console.error("gallery", { code: "TEMPLATE_REFUSED", ids: [packKey, key] });

// One entry from the template in `pack` (null when today's strict schema or publish checks refuse it: it could not be added as it is).
function entry(key: string, pack: ReadPack, category: string, packKeys: string[]): GalleryTemplate | null {
  const template = pack.workflows[key];
  if (!template) return null;
  const parsed = parseDefinition(template.definition, "strict");
  if (!parsed.ok || publishErrors(parsed.def).length) {
    refused(pack.key, key);
    return null;
  }
  const { triggers, steps } = describeDefinition(parsed.def, packNames(pack));
  return { key, name: template.name, category, packKeys, triggers, steps, needs: neededConnectors(parsed.def), definition: parsed.def, records: recordsOf(parsed.def, pack) };
}

// `prefer`: the pack whose own version of a template is the one to take, where it has one (the client's pack: what its apply_pack installs).
function build(packs: GalleryPack[], prefer: string | null): GalleryTemplate[] {
  const read = packs.map(readPack);
  const bases = read.filter(isBase);
  const everyOf = bases.length ? bases : read;
  const keys = [...new Set(read.flatMap((pack) => Object.keys(pack.workflows).filter((key) => hasTemplate(pack, key))))];
  const out: GalleryTemplate[] = [];
  for (const key of keys) {
    const holders = read.filter((pack) => hasTemplate(pack, key));
    // A base's template is the base's (the overlays built on it inherit it); an overlay's own is the overlay's. Never a funding or credit
    // repair pack's version while another pack has the key too, so another client never gets theirs (EN82).
    const source = [...holders].sort((a, b) => Number(isBase(b)) - Number(isBase(a)) || Number(isStatusOnly(a.key)) - Number(isStatusOnly(b.key)) || byName(a, b))[0]!;
    // a key the workflows table takes (workflows_key_check); the pack files' schema allows no other
    if (!WORKFLOW_KEY.test(key)) {
      refused(source.key, key);
      continue;
    }
    const category = everyOf.every((pack) => hasTemplate(pack, key)) ? EVERY_BUSINESS : source.name;
    const packKeys = holders.map((pack) => pack.key).sort();
    const own = holders.find((pack) => pack.key === prefer);
    // the client's own pack's version when it reads; otherwise the template every other client gets
    const made = (own && own !== source ? entry(key, own, category, packKeys) : null) ?? entry(key, source, category, packKeys);
    if (made) out.push(made);
  }
  // For every business first, then the packs by name; by name inside each
  const rank = (t: GalleryTemplate) => (t.category === EVERY_BUSINESS ? 0 : 1);
  return out.sort((a, b) => rank(a) - rank(b) || a.category.localeCompare(b.category, "en") || a.name.localeCompare(b.name, "en") || a.key.localeCompare(b.key, "en"));
}

/** Every template of the packs, one entry per key: a key every base pack has is "For every business", any other is under its pack's name.
 *  Sorted by category, then name. */
export function galleryFrom(packs: GalleryPack[]): GalleryTemplate[] {
  return build(packs, null);
}

/** What a client on `packKey` may browse and add: every template but those only the funding and credit repair packs have, which only their
 *  own clients see (EN82: funding talk never goes to another client's customers). Where the client's own pack has its own version of a
 *  template, that version is the one shown and added. */
export function galleryFor(packs: GalleryPack[], packKey: string | null): GalleryTemplate[] {
  return build(packs, packKey).filter((t) => !t.packKeys.every((key) => isStatusOnly(key)) || (packKey !== null && t.packKeys.includes(packKey)));
}

/** A template built on the agency's billing of its clients (its trigger or a step is agency-only): only for the agency's own client
 *  (95-3 review m7, as the pickers, M4). Task R6b-2: so is one that writes prospecting emails (prospecting runs in Trifecta's own account
 *  only, OB001). */
export const agencyOnly = (t: Pick<GalleryTemplate, "definition">): boolean =>
  t.definition.triggers.some((trigger) => AGENCY_ONLY.has(trigger.kind)) ||
  walkNodes(t.definition).some(({ node }) => node.type === "action" && (AGENCY_ONLY.has(node.kind) || (node.kind === "ai_draft" && paramsOf(node.params).mode === "outreach")));

/** The keys of a pack's templates that only the agency's own client gets (agencyOnly), read without the strict checks: the list's count of
 *  ready-made workflows not added leaves them out for every other client (95-3 re-review). */
export const agencyOnlyKeys = (pack: GalleryPack): string[] => {
  const read = readPack(pack);
  return Object.keys(read.workflows).filter((key) => {
    if (!hasTemplate(read, key)) return false;
    const parsed = parseDefinition(read.workflows[key]!.definition, "draft");
    return parsed.ok && agencyOnly({ definition: parsed.def });
  });
};

// ---------------------------------------------------------------- in sentences

const lowerFirst = (text: string) => (/^[A-Z](?![A-Z])/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text); // a word in capitals stays
const paramsOf = (params: unknown): Record<string, unknown> => (typeof params === "object" && params !== null && !Array.isArray(params) ? (params as Record<string, unknown>) : {});

// A value in a step's text, by its label: "{{contact.first_name}}" reads "[Contact first name]".
const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;
const labelled = (text: string) =>
  text.replace(PLACEHOLDER, (_match, inner: string) => {
    const key = inner.trim();
    if (Object.hasOwn(PLACEHOLDERS, key)) return `[${PLACEHOLDERS[key]!.label}]`;
    const family = placeholderFamily(key)?.family;
    return family === "event" ? "[a value from the trigger]" : family === "draft" ? "[a written draft]" : "[a value]";
  });

// A step's params as its sentence should read them: its text with values by their labels, and a pipeline, stage or field named by its name
// where the names know it (a step's own sentence prints what it is given).
function readable(params: unknown, names: DescribeNames): Record<string, unknown> {
  const out = Object.fromEntries(Object.entries(paramsOf(params)).map(([key, value]) => [key, typeof value === "string" ? labelled(value) : value]));
  const pipeline = typeof out.pipeline_key === "string" ? names.pipeline?.(out.pipeline_key) : undefined;
  if (pipeline && typeof out.stage_key === "string") {
    const stage = pipeline.stages.find((s) => s.key === out.stage_key);
    if (stage) out.stage_key = stage.name;
  }
  if (pipeline) out.pipeline_key = pipeline.name;
  // "Set a field": its key is the field's (the calculation reads its names itself)
  if (typeof out.key === "string" && (out.object === "contact" || out.object === "opportunity")) {
    const field = names.field?.(out.object, out.key);
    if (field) out.key = field.label;
  }
  return out;
}

// A condition's field and value in words: the builder's labels, a custom field by its pack's label, a stage or trigger by its name.
function conditionWords(def: WorkflowDefinition, names: GalleryNames) {
  const label = (field: string) => {
    const known = CONDITION_FIELDS.find((f) => f.key === field);
    if (known) return known.label;
    const match = /^(contact|deal)\.custom\.([a-z0-9_]+)$/.exec(field);
    const found = match ? names.field?.(match[1] === "deal" ? "opportunity" : "contact", match[2]!) : undefined;
    if (!found) return "A field";
    return match![1] === "deal" ? `Deal ${lowerFirst(found.label)}` : found.label;
  };
  const words = (field: string, value: string) => {
    if (field === "deal.pipeline_key") return names.pipeline?.(value)?.name;
    if (field === "deal.stage_key") return names.stage?.(value);
    if (field === "run.trigger") {
      const trigger = def.triggers.find((t) => t.id === value);
      return trigger ? triggerValue(triggerSpec(trigger.kind)?.describe(trigger.params, names) ?? "a trigger") : "a trigger it no longer has";
    }
    return undefined;
  };
  return (when: BranchWhen) => lowerFirst(describeWhen(when, label, words));
}

// What an event wait waits for.
const EVENT_WORDS: Record<string, string> = {
  "message.replied": "a reply",
  "payment.received": "a payment",
  "appointment.booked": "a booking",
  "link.clicked": "a click on a link",
  "review.received": "a review",
  "opportunity.stage_entered": "the deal to move",
  "appointment.confirmed": "the appointment to be confirmed",
  "appointment.cancelled": "the appointment to be cancelled",
  "appointment.reschedule_requested": "a request for a new time",
  "payment.disputed": "a dispute",
  "invoice.voided": "the invoice to be voided",
  "team.replied": "a team member's answer",
  "agency.payment_received": "their payment to the agency", // Task 101
};

/** A definition in sentences: each trigger's own sentence, and one line per step in order. A step with steps of its own says them in its
 *  line: each path of an if/else is an "If <conditions>: …" line (then "Otherwise: …"), each path of a split a line of its own, and a wait's
 *  "if it does not come" steps follow its sentence. `names` are the names for pipelines, stages, fields and workflows: the gallery always
 *  passes those of the template's own pack, so a step that names a pipeline or a field reads by its name, never its key. */
export function describeDefinition(def: WorkflowDefinition, names: GalleryNames = {}): { triggers: string[]; steps: string[] } {
  const when = conditionWords(def, names);
  const order = walkNodes(def).map(({ node }) => node);
  const noun = def.settings.subject === "opportunity" ? "deals" : "contacts";
  const inner = (list: WorkflowNode[]) => lines(list).map(lowerFirst).join(", then ") || "go on";
  const timeout = (list: WorkflowNode[], what = "it does not come") => (list.length ? `. If ${what}: ${inner(list)}` : "");

  function wait(node: Extract<WorkflowNode, { type: "wait" }>): string {
    const w = node.wait;
    const limit = (minutes: number | undefined) => duration(minutes ?? node.max_days * 1_440);
    switch (w.kind) {
      case "duration":
        return `Wait ${duration(w.minutes)}`;
      case "until":
        return "Wait until a set date and time";
      case "record": {
        const what = w.field === "appointment.starts_at" ? "the appointment starts" : "the invoice is due";
        if (w.offset_minutes === 0) return `Wait until ${what}`;
        return `Wait until ${duration(Math.abs(w.offset_minutes))} ${w.offset_minutes < 0 ? "before" : "after"} ${what}`;
      }
      case "event":
        // EN116: a wait that also ends by a time before the appointment says so
        return `Wait up to ${limit(w.timeout_minutes)}${w.ends_by ? ` (and no later than ${duration(Math.abs(w.ends_by.offset_minutes))} before the appointment)` : ""} for ${EVENT_WORDS[w.event] ?? "something to happen"}${timeout(w.on_timeout)}`;
      case "recurring":
        return `Wait until ${recurringWords(w, def.settings.timezone)}`;
      case "business_days":
        return businessDaysWords(w.days);
      case "conditions":
        return `Wait until ${when(w.when)}, for up to ${limit(w.timeout_minutes)}${timeout(w.on_timeout, "they are not met in time")}`;
    }
  }

  function lines(list: WorkflowNode[]): string[] {
    return list.flatMap((node): string[] => {
      switch (node.type) {
        case "action": {
          const spec = actionSpec(node.kind);
          const sentence = spec ? spec.describe(readable(node.params, names), names) : "A step that is not available";
          return node.on_fail?.mode === "path" ? [sentence, `If it fails: ${inner(node.on_fail.nodes)}`] : [sentence];
        }
        case "wait":
          return [wait(node)];
        case "if_else":
          return [...node.branches.map((branch) => `If ${when(branch.when)}: ${inner(branch.nodes)}`), `Otherwise: ${inner(node.else)}`];
        case "split":
          return node.paths.map((path) => `${path.label.trim()} (${path.percent}% of ${noun}): ${inner(path.nodes)}`);
        case "go_to": {
          const at = order.findIndex((n) => n.id === node.target);
          const target = at < 0 ? "an earlier step" : `step ${at + 1} (${stepLabel(order[at]!)})`;
          return [`Go back to ${target}, at most ${node.max} ${node.max === 1 ? "time" : "times"}`];
        }
        case "exit":
          return ["End the workflow"];
        case "approval":
          return [`Wait for ${"role" in node.approver ? "an owner or admin" : "a team member"} to approve${node.on_timeout.length ? `. If no one does in ${node.timeout_hours} hours: ${inner(node.on_timeout)}` : ""}`];
      }
    });
  }

  return {
    triggers: def.triggers.map((trigger) => triggerSpec(trigger.kind)?.describe(trigger.params, names) ?? "A trigger that is not available"),
    steps: lines(def.nodes),
  };
}

// ---------------------------------------------------------------- the card's words (cleanup round 1)

// A trigger's sentence that is a clause starts with its subject: "A new lead arrives", "The tag "vip" is added to a contact", "Any webhook
// receives a delivery", "One chosen webhook …". Others are not: "No stage change for 3 days in any pipeline", "Every day at 7:00 AM", "You
// start it from a contact", or a trigger's label when its settings do not read ("Deal has not moved").
const CLAUSE = /^(?:A|An|Any|The|One)\s/;
const bare = (sentence: string) => sentence.trim().replace(/\.+$/, "");

/** What starts the template, as the card says it: "Starts when a new lead arrives." when every trigger's sentence is a clause (several are
 *  joined by ", or ": any one of them starts it), else a neutral lead: "Trigger: No stage change for 3 days in any pipeline." or "Triggers,
 *  any one of them: … ." So a trigger a later task registers reads right as it is. */
export function startsWords(sentences: string[]): string {
  const said = sentences.map(bare).filter(Boolean);
  if (!said.length) return "No trigger.";
  if (said.every((sentence) => CLAUSE.test(sentence))) return `Starts when ${said.map(lowerFirst).join(", or ")}.`;
  if (said.length === 1) return `Trigger: ${said[0]}.`;
  return `Triggers, any one of them: ${said.map((sentence) => `${sentence}.`).join(" ")}`;
}

/** A list row's line for what starts it (Task 95b): "When a new lead arrives", "When a contact is created, or you start it from a contact";
 *  a trigger that is not a clause stays as it reads ("Every day at 7:00 AM"). */
const WHEN_CLAUSE = /^(?:A|An|Any|The|One|You|Someone|They)\s/;
export function whenWords(sentences: string[]): string {
  const said = sentences.map(bare).filter(Boolean);
  if (!said.length) return "Nothing starts it yet";
  const joined = said.map((sentence, i) => (i ? lowerFirst(sentence) : sentence)).join(", or ");
  return WHEN_CLAUSE.test(said[0]!) ? `When ${lowerFirst(joined)}` : joined;
}

// The steps that hold steps of their own, as the step count names them (one, then many).
const HOLDERS: Partial<Record<WorkflowNode["type"], [string, string]>> = {
  action: ["a step's failure path", "steps' failure paths"],
  wait: ["a wait", "waits"],
  if_else: ["an if/else", "if/else steps"],
  split: ["a split", "splits"],
  approval: ["an approval", "approvals"],
};

/** Every step, as the builder numbers them, and how many of them sit inside another step, which the preview says within that step's line:
 *  "6 steps, 1 of them inside a wait", "8 steps, 5 of them inside a step's failure path, a wait and an if/else", "1 step". A step inside a
 *  wait inside an if/else is counted inside the if/else. */
export function stepCountWords(def: Pick<WorkflowDefinition, "nodes">): string {
  const total = walkNodes(def).length;
  if (!total) return "No steps";
  const all = `${total} ${total === 1 ? "step" : "steps"}`;
  let inside = 0;
  const holders = new Map<WorkflowNode["type"], number>(); // in the order the workflow first uses each
  for (const node of def.nodes) {
    const held = childLists(node).reduce((sum, [, list]) => sum + walkNodes({ nodes: list }).length, 0);
    if (!held) continue;
    inside += held;
    holders.set(node.type, (holders.get(node.type) ?? 0) + 1);
  }
  if (!inside) return all;
  const where = [...holders].map(([type, n]) => {
    const [one, many] = HOLDERS[type] ?? ["another step", "other steps"];
    return n === 1 ? one : `${n} ${many}`;
  });
  return `${all}, ${inside} of them inside ${where.length > 1 ? `${where.slice(0, -1).join(", ")} and ${where.at(-1)}` : where[0]}`;
}

// ---------------------------------------------------------------- what the client lacks

/** The pipelines (with their stage keys) and custom fields a client has. */
export type ClientRecords = { pipelines: { key: string; stages: string[] }[]; fields: { object: string; key: string }[] };

type Ref = { kind: "pipeline"; pipeline: string } | { kind: "stage"; pipeline: string; stage: string } | { kind: "any_pipeline" } | { kind: "field"; object: string; key: string };

// The pipelines, stages and custom fields a definition names, in the order it names them: its triggers', its steps' and its conditions'.
function refsOf(def: WorkflowDefinition): Ref[] {
  const refs: Ref[] = [];
  const stageOf = (params: Record<string, unknown>) => {
    if (typeof params.pipeline_key !== "string") return;
    refs.push(typeof params.stage_key === "string" ? { kind: "stage", pipeline: params.pipeline_key, stage: params.stage_key } : { kind: "pipeline", pipeline: params.pipeline_key });
  };
  const conditions = (when: BranchWhen) => {
    for (const condition of when.any.flatMap((set) => set.all)) {
      const match = /^(contact|deal)\.custom\.([a-z0-9_]+)$/.exec(condition.field);
      if (match) refs.push({ kind: "field", object: match[1] === "deal" ? "opportunity" : "contact", key: match[2]! });
    }
  };
  for (const trigger of def.triggers) stageOf(paramsOf(trigger.params));
  for (const { node } of walkNodes(def)) {
    if (node.type === "if_else") for (const branch of node.branches) conditions(branch.when);
    if (node.type === "wait" && node.wait.kind === "conditions") conditions(node.wait.when);
    if (node.type !== "action") continue;
    const params = paramsOf(node.params);
    if (node.kind === "create_deal" && typeof params.pipeline_key !== "string") refs.push({ kind: "any_pipeline" }); // the client's first pipeline
    stageOf(params);
    if (node.kind === "set_field" && typeof params.key === "string" && typeof params.object === "string") refs.push({ kind: "field", object: params.object, key: params.key });
    if (node.kind === "calc") {
      const object = params.object === "deal" ? "opportunity" : "contact";
      if (typeof params.field === "string") refs.push({ kind: "field", object, key: params.field });
      const from = paramsOf(params.amount).field;
      if (typeof from === "string") refs.push({ kind: "field", object, key: from });
    }
  }
  return refs;
}

// The pack's pipelines and fields a definition names (the card's words for what a client lacks).
function recordsOf(def: WorkflowDefinition, pack: ReadPack): TemplateRecords {
  const refs = refsOf(def);
  const pipelines = new Set(refs.flatMap((ref) => (ref.kind === "pipeline" || ref.kind === "stage" ? [ref.pipeline] : [])));
  const fields = refs.flatMap((ref) => (ref.kind === "field" ? [ref] : []));
  return {
    pipelines: pack.pipelines.filter((p) => pipelines.has(p.key)),
    fields: pack.fields.filter((f) => fields.some((ref) => ref.object === f.object && ref.key === f.key)),
  };
}

/** What a template needs that this client's records lack, in words, each once: a pipeline or stage it names (the client can choose one of
 *  its own in the workflow), a pipeline for the deals it makes, and the custom fields it reads or sets, by the names the template's pack
 *  gives them, never by key. */
export function recordNeeds(template: Pick<GalleryTemplate, "definition" | "records">, client: ClientRecords): string[] {
  const out = new Set<string>();
  const pipelineName = (key: string) => template.records.pipelines.find((p) => p.key === key)?.name;
  for (const ref of refsOf(template.definition)) {
    if (ref.kind === "any_pipeline") {
      if (!client.pipelines.length) out.add("Add a pipeline in Settings → Pipelines");
      continue;
    }
    if (ref.kind === "field") {
      if (client.fields.some((f) => f.object === ref.object && f.key === ref.key)) continue;
      const label = template.records.fields.find((f) => f.object === ref.object && f.key === ref.key)?.label;
      const object = ref.object === "opportunity" ? "deal" : "contact";
      out.add(`This client has no ${object} field${label ? ` ${label}` : " this workflow uses"}: add it in Settings → Fields, or choose another in the workflow`);
      continue;
    }
    const pipeline = client.pipelines.find((p) => p.key === ref.pipeline);
    const name = pipelineName(ref.pipeline);
    if (!pipeline) {
      out.add(`This client has no ${name ? `${name} pipeline` : "pipeline this workflow names"}: choose one of its own in the workflow`);
      continue;
    }
    if (ref.kind === "stage" && !pipeline.stages.includes(ref.stage)) {
      const stage = template.records.pipelines.find((p) => p.key === ref.pipeline)?.stages.find((s) => s.key === ref.stage)?.name;
      out.add(`This client's ${name ?? "chosen"} pipeline has no ${stage ? `${stage} stage` : "stage this workflow names"}: choose one in the workflow`);
    }
  }
  return [...out];
}
