import { expect, test } from "vitest";
import { parseDefinition, walkNodes } from "@/lib/automation/definition";
import {
  describeDefinition, EVERY_BUSINESS, filterGallery, galleryCategories, galleryFor, galleryFrom, type GalleryPack, latestPacks, parseGalleryParams, recordNeeds,
} from "@/lib/automation/gallery";
import { publishErrors } from "@/lib/automation/publish-check";
import { TOOL_WORDS } from "@/lib/funding/claims";
import { loadAllPacks } from "@/lib/packs/load";

// The template gallery (engine Task 80): every pack's templates, one entry per key, read in sentences, for any client to add later.
// Today's templates are packs/shared/workflows.json (speed_to_lead, in every base) and the AI agency overlay's two checklists.

// The packs as the packs table holds them: key, name and the whole (merged) definition.
const filePacks = (): GalleryPack[] => loadAllPacks().map((pack) => ({ key: pack.key, name: pack.name, definition: pack }));

// words, never codes such as send_sms, contact.tag_added or NO_CONSENT. A value in quotes is the template's own text (a tag such as "web_lead",
// an email's subject), shown as it is written.
const CODE = /\b[a-z]+_[a-z_]+\b|\b[a-z]+\.[a-z_]+\b|\b[A-Z]{2,}_[A-Z_]+\b|\{\{|\}\}/;
const unquoted = (text: string) => text.replace(/"[^"]*"/g, '""');

// A template that passes the strict schema and the publish checks, for the packs that have none today (EN82's funding and credit repair).
const checkTemplate = (name: string, tag: string) => ({
  name,
  definition: {
    schema: 1,
    triggers: [{ id: "t_fund0001", kind: "contact.tag_added", params: { tag } }],
    settings: { subject: "contact", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
    goals: [],
    nodes: [{ id: "n_task0001", type: "action", kind: "create_task", params: { title: "Check where the file stands" } }],
  },
});
// the packs with one more template in a pack's definition
function withTemplate(packs: GalleryPack[], packKey: string, key: string, template: unknown): GalleryPack[] {
  return packs.map((pack) => {
    if (pack.key !== packKey) return pack;
    const definition = pack.definition as { workflows?: Record<string, unknown> };
    return { ...pack, definition: { ...definition, workflows: { ...definition.workflows, [key]: template } } };
  });
}

test("a shared template appears once, under For every business", () => {
  const packs = filePacks();
  const gallery = galleryFrom(packs);
  const speed = gallery.filter((t) => t.key === "speed_to_lead");
  expect(speed).toHaveLength(1);
  expect(speed[0]).toMatchObject({ name: "Speed to lead", category: EVERY_BUSINESS, packKeys: packs.map((p) => p.key).sort() });
  expect(EVERY_BUSINESS).toBe("For every business");
  // its connectors, as a publish computes them
  expect(speed[0]!.needs).toEqual(["webhooks", "email_provider"]);
  // For every business comes first, then the packs by name; inside a category, by name
  expect(gallery.map((t) => [t.category, t.name])).toEqual([
    [EVERY_BUSINESS, "Speed to lead"],
    ["AI agency", "Onboarding stage checklists"],
    ["AI agency", "Sales stage checklists"],
  ]);
  expect(galleryCategories(gallery)).toEqual([EVERY_BUSINESS, "AI agency"]);
});

test("an industry template is listed under its pack's name", () => {
  const gallery = galleryFrom(filePacks());
  expect(gallery.find((t) => t.key === "agency_sales_checklists")).toMatchObject({ category: "AI agency", packKeys: ["ai-agency"] });
  // a template of one base is listed under that base's name, although the overlays built on it inherit it
  const packs = withTemplate(filePacks(), "job-estimate", "estimate_follow_up", checkTemplate("Estimate follow-up", "estimate_sent"));
  const estimate = galleryFrom(packs).find((t) => t.key === "estimate_follow_up");
  expect(estimate).toMatchObject({ category: "Job / estimate business", packKeys: ["job-estimate"] });
  // a template every base has, given only the packs table's latest version of each pack (EN64)
  const old = { key: "hvac", name: "HVAC (old)", version: 1, definition: { archetype: "job-estimate" } };
  const latest = latestPacks([old, ...packs.map((p) => ({ ...p, version: 2 }))]);
  expect(latest.find((p) => p.key === "hvac")?.name).toBe("HVAC");
  expect(latest).toHaveLength(13);
});

test("every gallery template passes the strict schema and publish checks", () => {
  const packs = filePacks();
  const gallery = galleryFrom(packs);
  const keys = new Set(loadAllPacks().flatMap((pack) => Object.keys(pack.workflows ?? {})));
  expect(gallery.map((t) => t.key).sort()).toEqual([...keys].sort()); // none left out
  for (const template of gallery) {
    const parsed = parseDefinition(template.definition, "strict");
    expect(parsed.ok, template.key).toBe(true);
    if (parsed.ok) expect(publishErrors(parsed.def), template.key).toEqual([]);
    // the step count the card shows is every step, in branches and timeout lists too
    expect(template.steps.length).toBeGreaterThan(0);
  }
  // a template today's checks refuse cannot be added, so the gallery leaves it out
  const broken = { ...checkTemplate("Broken", "x"), definition: { ...checkTemplate("Broken", "x").definition, nodes: [{ id: "n_task0001", type: "action", kind: "create_task", params: {} }] } };
  expect(galleryFrom(withTemplate(packs, "hvac", "broken_one", broken)).map((t) => t.key)).not.toContain("broken_one");
  const unpublishable = checkTemplate("Unpublishable", "x");
  unpublishable.definition.nodes = [{ id: "n_task0001", type: "action", kind: "create_task", params: { title: "Hi {{owner.name}}" } }];
  expect(galleryFrom(withTemplate(packs, "hvac", "owner_name", unpublishable)).map((t) => t.key)).not.toContain("owner_name");
});

test("describeDefinition reads triggers and steps as sentences with no codes", () => {
  const speed = galleryFrom(filePacks()).find((t) => t.key === "speed_to_lead")!;
  expect(describeDefinition(speed.definition)).toEqual({
    triggers: ["A new lead arrives"],
    steps: [
      'Create the deal "[Contact first name] web lead"',
      'Add the tag "web_lead"',
      'Send the email "We got your request"',
      'Wait up to 15 minutes for a reply. If it does not come: send the email "Following up on your request"',
      'Create the task "Call [Contact first name] about their re…", due in 1 hour',
    ],
  });
  expect({ triggers: speed.triggers, steps: speed.steps }).toEqual(describeDefinition(speed.definition));
  // a pipeline by its pack's name, never its key
  expect(galleryFrom(filePacks()).find((t) => t.key === "agency_onboarding_checklists")!.triggers).toEqual(["A deal enters any stage of the Onboarding pipeline"]);

  // every kind of step, with the names a pack gives its pipelines, stages and fields
  const def = parseDefinition(
    {
      schema: 1,
      triggers: [
        { id: "t_tag00001", kind: "contact.tag_added", params: { tag: "vip" } },
        { id: "t_stage0001", kind: "manual", params: {} },
      ],
      nodes: [
        { id: "n_move0001", type: "action", kind: "move_stage", params: { pipeline_key: "sales", stage_key: "quote_sent" } },
        { id: "n_field001", type: "action", kind: "set_field", params: { object: "contact", key: "last_service", value: "{{business.name}}" } },
        {
          id: "n_branch01",
          type: "if_else",
          branches: [{ label: "Big", when: { any: [{ all: [{ field: "deal.value_cents", op: "gte", value: 500000 }, { field: "contact.custom.last_service", op: "not_empty" }] }] }, nodes: [{ id: "n_note0001", type: "action", kind: "add_note", params: { text: "Big one" } }] }],
          else: [],
        },
        { id: "n_split001", type: "split", paths: [{ label: "A", percent: 50, nodes: [{ id: "n_wait0001", type: "wait", wait: { kind: "duration", minutes: 1440 } }] }, { label: "B", percent: 50, nodes: [] }] },
        { id: "n_wait0002", type: "wait", wait: { kind: "recurring", weekdays: [2, 4], at: "09:00" } },
        { id: "n_wait0003", type: "wait", wait: { kind: "conditions", when: { any: [{ all: [{ field: "contact.tags", op: "contains", value: "paid" }] }] }, timeout_minutes: 2880, on_timeout: [] }, max_days: 3 },
        { id: "n_back0001", type: "go_to", target: "n_move0001", max: 2 },
        { id: "n_end00001", type: "exit" },
      ],
    },
    "strict",
  );
  expect(def.ok).toBe(true);
  if (!def.ok) return;
  const names = {
    pipeline: (key: string) => (key === "sales" ? { name: "Sales", stages: [{ key: "quote_sent", name: "Quote sent" }] } : undefined),
    field: (object: string, key: string) => (object === "contact" && key === "last_service" ? { label: "Last service", type: "date" } : undefined),
  };
  const read = describeDefinition(def.def, names);
  expect(read.triggers).toEqual(['The tag "vip" is added to a contact', "You start it from a contact"]);
  expect(read.steps).toEqual([
    "Move the deal to Quote sent in the Sales pipeline",
    'Set Last service on the contact to "[Business name]"',
    "If deal value is at least $5,000.00 and last service is not empty: add the note \"Big one\"",
    "Otherwise: go on",
    "A (50% of contacts): wait 1 day",
    "B (50% of contacts): go on",
    "Wait until the next Tuesday or Thursday at 9:00 AM (contact's time zone)",
    "Wait until tags include paid, for up to 2 days",
    "Go back to step 1 (Move the deal to a stage), at most 2 times",
    "End the workflow",
  ]);
  for (const line of [...read.triggers, ...read.steps]) expect(unquoted(line), line).not.toMatch(CODE);
});

test("no template the gallery shows names AI or a tool", () => {
  const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const words = new RegExp(`(?<![\\p{L}\\p{N}])(?:${["llm", ...TOOL_WORDS].map(escape).join("|")})(?![\\p{L}\\p{N}])`, "iu");
  for (const template of galleryFrom(filePacks())) {
    const sent = walkNodes(template.definition).flatMap(({ node }) => (node.type === "action" ? Object.values(node.params as Record<string, unknown>).filter((v) => typeof v === "string") : []));
    for (const text of [template.name, ...template.triggers, ...template.steps, ...sent]) expect(text, template.key).not.toMatch(words);
  }
});

// EN82: funding talk never goes to another client's customers, so the funding and credit-repair packs' templates are theirs alone.
test("the funding and credit repair templates show only for clients on that pack; every other pack's show for everyone", () => {
  let packs = withTemplate(filePacks(), "funding", "funding_status_check", checkTemplate("Funding status check", "funded"));
  packs = withTemplate(packs, "credit-repair", "dispute_check", checkTemplate("Dispute check", "disputed"));
  const keys = (packKey: string | null) => galleryFor(packs, packKey).map((t) => t.key);
  expect(keys("funding")).toEqual(expect.arrayContaining(["speed_to_lead", "agency_sales_checklists", "funding_status_check"]));
  expect(keys("funding")).not.toContain("dispute_check");
  expect(keys("credit-repair")).toContain("dispute_check");
  expect(keys("credit-repair")).not.toContain("funding_status_check");
  for (const other of ["hvac", "ai-agency", null]) {
    expect(keys(other)).toEqual(["speed_to_lead", "agency_onboarding_checklists", "agency_sales_checklists"]);
  }
  expect(galleryFor(packs, "funding").find((t) => t.key === "funding_status_check")?.category).toBe("Funding brokerage");
});

test("a client whose own pack has its own version of a template adds that version", () => {
  const own = checkTemplate("Speed to lead", "funding_lead");
  const packs = withTemplate(filePacks(), "funding", "speed_to_lead", own);
  const forFunding = galleryFor(packs, "funding").find((t) => t.key === "speed_to_lead")!;
  expect(forFunding.definition.triggers[0]?.params).toEqual({ tag: "funding_lead" });
  // every other client keeps the shared one, never the funding pack's
  expect(galleryFor(packs, "hvac").find((t) => t.key === "speed_to_lead")!.definition.triggers[0]?.kind).toBe("lead.received");
  expect(galleryFor(packs, null).find((t) => t.key === "speed_to_lead")!.category).toBe(EVERY_BUSINESS);

  // a key the funding pack and the HVAC pack each have: every other client gets HVAC's, listed under HVAC, never funding's
  let shared = withTemplate(filePacks(), "funding", "lead_check", checkTemplate("Lead check", "funding_tag"));
  shared = withTemplate(shared, "hvac", "lead_check", checkTemplate("Lead check", "hvac_tag"));
  for (const packKey of ["plumbing", "hvac", null]) {
    const check = galleryFor(shared, packKey).find((t) => t.key === "lead_check")!;
    expect(check).toMatchObject({ category: "HVAC", packKeys: ["funding", "hvac"] });
    expect(check.definition.triggers[0]?.params).toEqual({ tag: "hvac_tag" });
  }
  expect(galleryFor(shared, "funding").find((t) => t.key === "lead_check")!.definition.triggers[0]?.params).toEqual({ tag: "funding_tag" });
  // the client's own version, when today's checks refuse it, gives way to the one every other client gets
  const broken = withTemplate(shared, "funding", "lead_check", { name: "Lead check", definition: { schema: 1, triggers: [], nodes: [] } });
  expect(galleryFor(broken, "funding").find((t) => t.key === "lead_check")!.definition.triggers[0]?.params).toEqual({ tag: "hvac_tag" });
});

test("Needs for this client name a pipeline, stage or field it lacks by the pack's names", () => {
  const onboarding = galleryFrom(filePacks()).find((t) => t.key === "agency_onboarding_checklists")!;
  expect(recordNeeds(onboarding, { pipelines: [], fields: [] })).toEqual(["This client has no Onboarding pipeline: choose one of its own in the workflow"]);
  expect(recordNeeds(onboarding, { pipelines: [{ key: "delivery", stages: [] }], fields: [] })).toEqual([]);
  // a deal made with no pipeline named goes to the client's first one, so it needs one
  const speed = galleryFrom(filePacks()).find((t) => t.key === "speed_to_lead")!;
  expect(recordNeeds(speed, { pipelines: [], fields: [] })).toEqual(["Add a pipeline in Settings → Pipelines"]);
  expect(recordNeeds(speed, { pipelines: [{ key: "sales", stages: ["new"] }], fields: [] })).toEqual([]);

  const steps = {
    name: "Mark the visit",
    definition: {
      schema: 1,
      triggers: [{ id: "t_stage0001", kind: "opportunity.stage_entered", params: { pipeline_key: "sales", stage_key: "won" } }],
      settings: { subject: "opportunity", reentry: "after_end", stop_on_reply: false, pause_on_closed_days: false },
      goals: [],
      nodes: [
        { id: "n_field001", type: "action", kind: "set_field", params: { object: "opportunity", key: "last_service", value: "today" } },
        { id: "n_calc0001", type: "action", kind: "calc", params: { object: "contact", field: "visits", op: "add", amount: 1 } },
        { id: "n_if000001", type: "if_else", branches: [{ label: "A", when: { any: [{ all: [{ field: "contact.custom.tier", op: "is_empty" }] }] }, nodes: [] }], else: [] },
      ],
    },
  };
  const packs = withTemplate(filePacks(), "ai-agency", "mark_visit", steps).map((pack) => {
    if (pack.key !== "ai-agency") return pack;
    const definition = pack.definition as { fields: unknown[] };
    const fields = [
      { object: "opportunity", key: "last_service", label: "Last service", type: "date", required: false },
      { object: "contact", key: "visits", label: "Visits", type: "number", required: false },
      { object: "contact", key: "tier", label: "Tier", type: "text", required: false },
    ];
    return { ...pack, definition: { ...definition, fields: [...definition.fields, ...fields] } };
  });
  const visit = galleryFrom(packs).find((t) => t.key === "mark_visit")!;
  expect(recordNeeds(visit, { pipelines: [{ key: "sales", stages: ["open"] }], fields: [{ object: "contact", key: "visits" }] })).toEqual([
    "This client's Sales pipeline has no Won stage: choose one in the workflow",
    "This client has no deal field Last service: add it in Settings → Fields, or choose another in the workflow",
    "This client has no contact field Tier: add it in Settings → Fields, or choose another in the workflow",
  ]);
  for (const line of recordNeeds(visit, { pipelines: [], fields: [] })) expect(line).not.toMatch(CODE);
});

test("the gallery's address holds a name search and a category only", () => {
  expect(parseGalleryParams({ q: "  lead ", category: "AI agency", contact: "Wendy", page: "2" })).toEqual({ q: "lead", category: "AI agency" });
  expect(parseGalleryParams({ q: "   ", category: "" })).toEqual({});
  expect(parseGalleryParams({ q: "x".repeat(81) })).toEqual({});
  expect(parseGalleryParams({ q: "x".repeat(80) })).toEqual({ q: "x".repeat(80) });
  expect(parseGalleryParams({ q: ["lead", "x"], category: ["AI agency", "y"] })).toEqual({ q: "lead", category: "AI agency" });

  const gallery = galleryFrom(filePacks());
  expect(filterGallery(gallery, { q: "LEAD" }).map((t) => t.name)).toEqual(["Speed to lead"]);
  expect(filterGallery(gallery, { category: "AI agency" }).map((t) => t.name)).toEqual(["Onboarding stage checklists", "Sales stage checklists"]);
  expect(filterGallery(gallery, { q: "sales", category: "AI agency" }).map((t) => t.name)).toEqual(["Sales stage checklists"]);
  // a search reads template names only: a word of a step's text finds nothing
  expect(filterGallery(gallery, { q: "request" })).toEqual([]);
  expect(filterGallery(gallery, {})).toHaveLength(3);
});
