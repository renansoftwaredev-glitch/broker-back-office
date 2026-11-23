// Grant writer Phase 4 Task 2 (contract §2.2, §4, §6, §9, §10.1): the writer-packet/1 schema. Every fixture parses and is labelled as test
// data; each planted break is refused with GR100 for the reason it was planted, and a cleaned live copy of a fixture parses (so the breaks
// are refused for their own reason, not for some other fault). Task 26b (ruling S3-b): every row of Phase 3's note
// (docs/grants/phase-4-contract-additions.md) parses, and nothing more.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONTRACT_VERSION, FIXTURE_LABEL, parseWriterInput } from "@/lib/grants/writer/contract/packet-v1";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- hand-written fixture bodies, mutated per case

const DIR = "tests/fixtures/grants/writer/packets";
const NAMES = ["cost-share-indirect", "nih-review-only", "no-parts", "nsf-rubric-full", "state-no-rubric"];
const text = (name: string) => readFileSync(`${DIR}/${name}.json`, "utf8");
const load = (name: string): Json => JSON.parse(text(name));
const parsed = (name: string) => {
  const r = parseWriterInput(load(name));
  if (!r.ok) throw new Error(`${name} does not parse: ${r.issues.join("; ")}`);
  return r.input;
};

// Every number under a key that names a row id, at any depth (id, sectionId, awardIds, buildsOn, criterion_item_id, ...).
const ID_KEY = /^(id|.*Id|.*Ids|.*_id|buildsOn)$/;
function ids(node: unknown, out: number[] = [], key = ""): number[] {
  if (typeof node === "number" && ID_KEY.test(key)) out.push(node);
  else if (Array.isArray(node)) node.forEach((v) => ids(v, out, key));
  else if (node && typeof node === "object") for (const [k, v] of Object.entries(node)) ids(v, out, k);
  return out;
}

describe("the fixture packets", () => {
  it("are exactly the five of contract §9", () => {
    expect(readdirSync(DIR).sort()).toEqual(NAMES.map((n) => `${n}.json`));
  });

  describe.each(NAMES)("%s", (name) => {
    it("parses, and says everywhere that it is test data", () => {
      const raw = load(name);
      const input = parsed(name);
      expect(Object.keys(raw)[0]).toBe("recorded");
      expect(raw.recorded).toMatch(/^hand-written \d{4}-\d{2}-\d{2} by the Phase 4 build$/);
      expect(input.fixture).toBe(true);
      expect(input.fixtureLabel).toBe(FIXTURE_LABEL);
      expect(input.origin).toBe("fixture");
      expect(input.dataOrigin).toBe("fixture");
      expect(input.opportunity.dataOrigin).toBe("fixture");
      expect(input.contractVersion).toBe(CONTRACT_VERSION);
    });

    it("uses negative ids only", () => {
      const all = ids(load(name));
      expect(all.length).toBeGreaterThan(50);
      expect(all.filter((n) => n >= 0)).toEqual([]);
    });

    it("holds one canary, in its project_summary fact", () => {
      const canary = `CANARY-${name}-7f3a`;
      expect(text(name).match(/CANARY-[a-z-]+-7f3a/g)?.every((c) => c === canary)).toBe(true);
      const summary = parsed(name).packet.client.facts.filter((f) => f.fieldKey === "project_summary");
      expect(summary).toHaveLength(1);
      expect(summary[0]?.claim).toContain(canary);
      expect(summary[0]?.value).toContain(canary);
    });

    it("has what the later tasks read (the brief's minimum)", () => {
      const p = parsed(name).packet;
      expect(p.client.facts.length).toBeGreaterThanOrEqual(6);
      expect(p.client.facts.some((f) => f.fieldKey === "legal_name" && typeof f.value === "string")).toBe(true);
      expect(p.client.claimsWithoutEvidence.length).toBeGreaterThanOrEqual(1);
      expect(p.eligibility.findings.length).toBeGreaterThanOrEqual(2);
      expect(p.requirements.rules.length).toBeGreaterThanOrEqual(2);
      expect(p.requirements.instructions.length).toBeGreaterThanOrEqual(3);
      const limits = p.requirements.submission.filter((s) => s.value?.kind === "word_limit");
      expect(limits.map((s) => s.value?.unit)).toEqual(expect.arrayContaining(["words", "characters"]));
      expect(p.requirements.budgetRules.length).toBeGreaterThanOrEqual(1);
      expect(p.awards.patterns.length).toBeGreaterThanOrEqual(1);
      expect(p.funder.analysis.length).toBeGreaterThanOrEqual(1);
      expect(Object.values(p.strategy.sections).filter((claims) => claims.length > 0).length).toBeGreaterThanOrEqual(5);
      expect(p.awards.comparables.length).toBeGreaterThanOrEqual(3);
      expect(p.guidance.sections.length).toBeGreaterThanOrEqual(2);
      expect(p.client.documents.length).toBeGreaterThanOrEqual(1);
    });
  });

  it("each covers its own case", () => {
    const nsf = parsed("nsf-rubric-full").packet;
    expect(nsf.rubric.published && nsf.rubric.criteria.every((c) => c.value?.points != null)).toBe(true);
    expect([nsf.aiUse.rule, nsf.aiUse.scope]).toEqual(["allowed", "full_drafting"]);
    expect(nsf.requirements.submission.some((s) => s.value?.kind === "attachment" && s.value.doc_kind !== null)).toBe(true);
    expect(nsf.guidance.examples.some((e) => e.licenceStatus === "link_only")).toBe(true);

    const nih = parsed("nih-review-only").packet;
    expect([nih.aiUse.rule, nih.aiUse.scope]).toEqual(["no_substantial_ai", "strategy_outline_review_only"]);

    const state = parsed("state-no-rubric").packet;
    expect(state.rubric.published).toBe(false);
    expect([state.aiUse.rule, state.aiUse.scope, state.aiUse.ruleId]).toEqual(["not_stated", "strategy_outline_review_only", null]);

    const cost = parsed("cost-share-indirect");
    expect(cost.opportunity.costSharing).toBe(true);
    expect(cost.packet.requirements.budgetRules.map((r) => r.value?.kind)).toEqual(expect.arrayContaining(["cost_share", "indirect_rate"]));

    const noParts = parsed("no-parts").packet;
    expect(noParts.rubric.published).toBe(true);
    expect(noParts.requirements.instructions.every((i) => i.value === null)).toBe(true);
  });
});

describe("planted breaks are refused with GR100", () => {
  // nsf-rubric-full turned into a live Phase 3 packet: what the breaks below start from when they need the live path
  const live = (raw: Json) => {
    delete raw.recorded;
    delete raw.fixture;
    delete raw.fixtureLabel;
    raw.origin = "phase3";
    raw.dataOrigin = "live";
    raw.opportunity.dataOrigin = "live";
  };
  function refused(mutate: (raw: Json) => void, reason: RegExp) {
    const raw = load("nsf-rubric-full");
    mutate(raw);
    const r = parseWriterInput(raw);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe("GR100");
    expect(r.issues.join("\n")).toMatch(reason);
  }

  it("a clean live copy parses (the control)", () => {
    const raw = load("nsf-rubric-full");
    live(raw);
    expect(parseWriterInput(raw).ok).toBe(true);
  });

  it("aiUse.scope missing", () => refused((raw) => delete raw.packet.aiUse.scope, /^packet\.aiUse\.scope: /m));
  it("an unknown claim_type", () => refused((raw) => (raw.packet.funder.analysis[0].claim_type = "expert_opinion"), /^packet\.funder\.analysis\.0\.claim_type: /m));
  it("analysis inside a published list", () =>
    refused((raw) => {
      const item = raw.packet.requirements.instructions[0];
      Object.assign(item, { claim_type: "reasonable_analysis", buildsOn: [raw.packet.requirements.instructions[1].id] });
    }, /^packet\.requirements\.instructions\.0\.claim_type: /m));
  it("analysis inside the rubric", () =>
    refused((raw) => (raw.packet.rubric.criteria[0].claim_type = "reasonable_analysis"), /^packet\.rubric\.criteria\.0\.claim_type: /m));
  it("a pattern cited as a requirement", () =>
    refused((raw) => raw.packet.requirements.submission.push(raw.packet.awards.patterns[0]), /^packet\.requirements\.submission\.\d+\.(part|claim_type): /m));
  it("a published item inside the analysis list", () =>
    refused((raw) => raw.packet.funder.analysis.push(raw.packet.funder.mission[0]), /^packet\.funder\.analysis\.\d+\.claim_type: /m));
  it("a fact in both facts and claimsWithoutEvidence", () =>
    refused((raw) => raw.packet.client.claimsWithoutEvidence.push({ ...raw.packet.client.facts[0], claim_type: "missing_evidence" }), /^packet\.client\.facts\.0\.id: A fact with its evidence gone/m));
  it("a disposed document's fact among the usable facts", () =>
    refused((raw) => raw.packet.client.facts.push({ ...raw.packet.client.claimsWithoutEvidence[0], id: -999, claim_type: "verified_fact" }), /^packet\.client\.facts\.\d+\.quote: /m));
  it("a fixture without its label", () => refused((raw) => delete raw.fixtureLabel, /^fixtureLabel: A fixture carries the test-data label/m));
  it("a fixture with other label words", () => refused((raw) => (raw.fixtureLabel = "TEST DATA"), /^fixtureLabel: /m));
  it("a fixture on a live grant", () => refused((raw) => (raw.opportunity.dataOrigin = "live"), /^opportunity\.dataOrigin: /m));
  it("phase3 with dataOrigin fixture", () =>
    refused((raw) => {
      live(raw);
      raw.dataOrigin = "fixture";
    }, /^dataOrigin: Research from Phase 3 is always live/m));
  it("phase3 carrying a test-data mark", () =>
    refused((raw) => {
      live(raw);
      raw.fixtureLabel = FIXTURE_LABEL;
    }, /^fixtureLabel: Only a fixture carries/m));
  it("phase3 on a grant that is not live", () =>
    refused((raw) => {
      live(raw);
      raw.opportunity.dataOrigin = "simulated";
    }, /^opportunity\.dataOrigin: /m));
  it("a newer contract version, with the words of contract §6", () =>
    refused((raw) => (raw.contractVersion = "writer-packet/2"), /^contractVersion: This research is in a newer format than the writer reads\. Update the writer\.$/m));
  it("an unknown field (strict objects)", () => refused((raw) => (raw.packet.client.notes = "x"), /^packet\.client: /m));
  it("a claim carrying clientConfirmed, a field Phase 3 does not send (ruling T2-d)", () =>
    refused((raw) => (raw.packet.strategy.sections.objectives[0].clientConfirmed = true), /^packet\.strategy\.sections\.objectives\.0: Unrecognized key: "clientConfirmed"/m));
  it("full drafting under a rule that forbids it", () => refused((raw) => (raw.packet.aiUse.rule = "no_substantial_ai"), /^packet\.aiUse\.scope: /m));
  it("text on a link_only example", () => refused((raw) => (raw.packet.guidance.examples[0].text = "copied text"), /^packet\.guidance\.examples\.0\.text: /m));
  it("a grant header of another grant", () => refused((raw) => (raw.opportunity.id -= 1), /^opportunity\.id: /m));
  it("not an object at all", () => {
    const r = parseWriterInput("not a packet");
    expect(r).toMatchObject({ ok: false, code: "GR100" });
  });
});

// Task 26b (ruling S3-b): each row of Phase 3's note, on a live copy of nsf-rubric-full; a row's neighbour outside the note still fails
describe("Phase 3's note: every row parses, and nothing more", () => {
  const live = (mutate: (raw: Json) => void) => {
    const raw = load("nsf-rubric-full");
    for (const key of ["recorded", "fixture", "fixtureLabel"]) delete raw[key];
    Object.assign(raw, { origin: "phase3", dataOrigin: "live" });
    raw.opportunity.dataOrigin = "live";
    mutate(raw);
    return parseWriterInput(raw);
  };
  const accepts = (mutate: (raw: Json) => void) => {
    const r = live(mutate);
    expect(r.ok ? [] : r.issues).toEqual([]);
  };
  const refuses = (mutate: (raw: Json) => void, reason: RegExp) => {
    const r = live(mutate);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.join("\n")).toMatch(reason);
  };
  const licence = { licenceStatus: "public_domain_us_gov", maxQuoteWords: null, url: "https://www.example.org/fixtures/nsf-rubric-full/solicitation" };
  const rule = (ruleId: number, text: string | null) => ({ ruleId, text, licence });

  it("A8: two disclosure rules, their joined wording over 2,000 characters, each within it", () => {
    const one = `Say which software helped. ${"a".repeat(1_500)}`;
    const two = `Name each tool in the budget justification as well. ${"b".repeat(1_400)}`;
    expect(`${one}\n\n${two}`.length).toBeGreaterThan(2_000);
    accepts((raw) => Object.assign(raw.packet.aiUse, { rule: "disclosure_required", disclosures: [rule(-1006, one), rule(-1007, two)], disclosureText: `${one}\n\n${two}` }));
  });
  it("A8: a rule whose wording the licence withholds (null) adds nothing to the joined wording", () => {
    accepts((raw) => Object.assign(raw.packet.aiUse, { disclosures: [rule(-1006, null)], disclosureText: null }));
    accepts((raw) => Object.assign(raw.packet.aiUse, { rule: "disclosure_required", disclosures: [rule(-1006, null), rule(-1007, "Say so.")], disclosureText: "Say so." }));
  });
  it("A8: one rule's wording over 2,000 characters is refused", () =>
    refuses((raw) => Object.assign(raw.packet.aiUse, { disclosures: [rule(-1006, "c".repeat(2_001))], disclosureText: "c".repeat(2_001) }), /^packet\.aiUse\.disclosures\.0\.text: /m));
  it("A8: a joined wording that is not the rules' wordings, in their order, is refused", () => {
    const reason = /^packet\.aiUse\.disclosureText: The disclosure wording is not the join/m;
    refuses((raw) => Object.assign(raw.packet.aiUse, { disclosures: [rule(-1006, "One."), rule(-1007, "Two.")], disclosureText: "Two.\n\nOne." }), reason);
    refuses((raw) => Object.assign(raw.packet.aiUse, { disclosures: [], disclosureText: "Say so." }), reason);
    refuses((raw) => Object.assign(raw.packet.aiUse, { disclosures: [rule(-1006, "One.")], disclosureText: null }), reason);
  });
  it("A8: disclosures is required, and no disclosureLicence field is", () => {
    refuses((raw) => delete raw.packet.aiUse.disclosures, /^packet\.aiUse\.disclosures: /m);
    refuses((raw) => (raw.packet.aiUse.disclosureLicence = licence), /^packet\.aiUse: Unrecognized key: "disclosureLicence"/m);
  });
  it("A8: the deadline's textLicence, a program record's 30 words or none", () => {
    accepts((raw) => (raw.packet.requirements.deadline.textLicence = { licenceStatus: "program_record", maxQuoteWords: 30, url: "https://www.grants.ca.gov/x" }));
    accepts((raw) => Object.assign(raw.packet.requirements.deadline, { text: null, textLicence: null }));
    refuses((raw) => delete raw.packet.requirements.deadline.textLicence, /^packet\.requirements\.deadline\.textLicence: /m);
    refuses((raw) => (raw.packet.requirements.deadline.textLicence.cut = true), /^packet\.requirements\.deadline\.textLicence: Unrecognized key: "cut"/m);
  });
  it("ruling T26b-d: a licence link is an http or https URL; any other scheme, or a relative link, is refused", () => {
    for (const url of ["http://www.grants.ca.gov/notice", "https://www.grants.gov/notice"]) {
      accepts((raw) => Object.assign(raw.packet.aiUse, { disclosures: [{ ruleId: -1006, text: null, licence: { ...licence, url } }] }));
      accepts((raw) => (raw.packet.requirements.deadline.textLicence = { ...licence, url }));
    }
    for (const url of ["javascript:alert(1)", "/fixtures/notice", "ftp://example.org/notice"]) {
      refuses((raw) => Object.assign(raw.packet.aiUse, { disclosures: [{ ruleId: -1006, text: null, licence: { ...licence, url } }] }),
        /^packet\.aiUse\.disclosures\.0\.licence\.url: /m);
      refuses((raw) => (raw.packet.requirements.deadline.textLicence = { ...licence, url }), /^packet\.requirements\.deadline\.textLicence\.url: /m);
    }
  });
  it("A5: an instruction names a part or has no value; an empty or null name is refused", () => {
    accepts((raw) => (raw.packet.requirements.instructions[0].value = null));
    refuses((raw) => (raw.packet.requirements.instructions[0].value = { name: null }), /^packet\.requirements\.instructions\.0\.value\.name: /m);
    refuses((raw) => (raw.packet.requirements.instructions[0].value = { name: "" }), /^packet\.requirements\.instructions\.0\.value\.name: /m);
  });
  it("A6, A7 and the typed values: a free-text budget kind, a registration's finding, and null where the research stored no value", () => {
    accepts((raw) => {
      raw.packet.requirements.budgetRules[0].value.kind = "match_in_kind_only";
      raw.packet.requirements.submission[0].requirementFindingId = -1301;
      raw.packet.requirements.submission[1].value = null;
      raw.packet.rubric.criteria[0].value = null;
    });
    accepts((raw) => (raw.packet.requirements.budgetRules[0].value = null));
    refuses((raw) => delete raw.packet.requirements.submission[0].requirementFindingId, /^packet\.requirements\.submission\.0\.requirementFindingId: /m);
    refuses((raw) => (raw.packet.requirements.instructions[0].requirementFindingId = null), /^packet\.requirements\.instructions\.0: Unrecognized key/m);
    refuses((raw) => (raw.packet.requirements.submission[0].findingIds = []), /^packet\.requirements\.submission\.0: Unrecognized key: "findingIds"/m); // still strict
  });
  it("guidance that explains no single criterion, the agency's own need, a claim citing the program, no professional points, no assessment", () => {
    accepts((raw) => {
      raw.packet.funder.reviewerGuidance[0].value = { criterion_item_id: null };
      const claim = raw.packet.strategy.sections.eligibility[0];
      Object.assign(claim, { needs: "agency", refs: [...claim.refs, { kind: "program", id: raw.packet.application.opportunityId }] });
      raw.packet.strategy.professionalReview = null;
      raw.packet.assessments = null;
    });
    refuses((raw) => (raw.packet.strategy.sections.eligibility[0].needs = "vendor"), /^packet\.strategy\.sections\.eligibility\.0\.needs: /m);
    refuses((raw) => raw.packet.strategy.sections.eligibility[0].refs.push({ kind: "page", id: -1 }), /^packet\.strategy\.sections\.eligibility\.0\.refs\.\d+\.kind: /m);
  });
  it("a fact whose document was disposed of is a claim without evidence there, never a verified fact", () =>
    refuses((raw) => (raw.packet.client.claimsWithoutEvidence[0].claim_type = "verified_fact"), /^packet\.client\.claimsWithoutEvidence\.0\.claim_type: /m));
  it("an example is its item: a link_only one with no section carries no text", () => {
    accepts((raw) => Object.assign(raw.packet.guidance.examples[0], { sectionId: null, heading: null, text: null }));
    refuses((raw) => delete raw.packet.guidance.examples[0].itemId, /^packet\.guidance\.examples\.0\.itemId: /m);
    refuses((raw) => Object.assign(raw.packet.guidance.examples[1], { sectionId: null }), /^packet\.guidance\.examples\.1\.text: An example without a section carries no text/m);
  });
});
