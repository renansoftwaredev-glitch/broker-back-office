// Grant writer Phase 4 Task 7 (spec §8, §11 "View sources"): what a source chip shows of each ref, read from the fixture packets.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parseWriterInput, type WriterInputV1 } from "@/lib/grants/writer/contract/packet-v1";
import { refsOf } from "@/lib/grants/writer/contract/refs";
import { sourceViews } from "@/lib/grants/writer/sources";

const NAMES = ["cost-share-indirect", "nih-review-only", "no-parts", "nsf-rubric-full", "state-no-rubric"];
const input = (name: string): WriterInputV1 => {
  const r = parseWriterInput(JSON.parse(readFileSync(`tests/fixtures/grants/writer/packets/${name}.json`, "utf8")));
  if (!r.ok) throw new Error(`${name} does not parse`);
  return r.input;
};
const UTC = "UTC";

it("every ref of every fixture has a view in words, with refsOf's key, label and use", () => {
  for (const name of NAMES) {
    const i = input(name);
    const views = sourceViews(i, UTC);
    expect(Object.keys(views).sort(), name).toEqual(refsOf(i).map((r) => r.key).sort());
    for (const r of refsOf(i)) {
      expect(views[r.key], `${name} ${r.key}`).toMatchObject({ key: r.key, label: r.label, usableFor: r.usableFor });
      expect(views[r.key]!.kind, `${name} ${r.key}`).not.toBe(r.kind); // a word for people, never the raw kind
    }
  }
});

it("a funder's item shows its quote, page, link and retrieval day; a document fact its quote and confirmation day", () => {
  const views = sourceViews(input("nsf-rubric-full"), UTC);
  expect(views["item:-1405"]).toMatchObject({
    kind: "Instruction",
    note: null,
    cites: [{ title: "Test solicitation: Advanced Sensing Phase I", page: 6, url: "https://www.example.org/fixtures/nsf-rubric-full/solicitation", retrieved: "Nov 10, 2026" }],
  });
  expect(views["item:-1405"]!.cites[0]!.quote).toContain("must address the Intellectual Merit");
  expect(views["item:-1408"]!.kind).toBe("Criterion");
  expect(views["fact:-1106"]).toMatchObject({
    kind: "Fact", confirmed: "Nov 6, 2026", note: "From the customer's document.",
    cites: [{ title: "The customer's document, page 3", quote: "Quillfeather designs and builds field sensors for agriculture.", page: null, url: null }],
  });
  expect(views["fact:-1101"]).toMatchObject({ cites: [], note: "Entered by staff." });
});

it("an award record says what it does not show; a pattern says a sentence never cites it", () => {
  const views = sourceViews(input("nsf-rubric-full"), UTC);
  expect(views["award:-1601"]).toMatchObject({ kind: "Award record", note: "Award records show who was funded, not why.", cites: [{ retrieved: "Nov 9, 2026" }] });
  expect(views["item:-1416"]).toMatchObject({ kind: "Award pattern", usableFor: "basis_only", note: "Used for planning only. The application text never cites it." });
});

it("gives the views of the keys asked for only, none for a key that is not a ref, and days in the time zone given", () => {
  const i = input("nsf-rubric-full");
  expect(Object.keys(sourceViews(i, UTC, ["item:-1405", "fact:-9999", "item:-1405"]))).toEqual(["item:-1405"]);
  expect(sourceViews(i, "Pacific/Kiritimati", ["fact:-1106"])["fact:-1106"]!.confirmed).toBe("Nov 7, 2026"); // 11:30 UTC is the next day there
});

it("never shows a link_only source's quote, nor more of a quote than its section's word limit (Task 13, T7 M1)", () => {
  const i = structuredClone(input("nsf-rubric-full"));
  i.packet.guidance.sections.find((s) => s.id === -1702)!.maxQuoteWords = 3;
  i.packet.requirements.instructions.find((x) => x.id === -1405)!.citation!.licenceStatus = "link_only";
  const views = sourceViews(i, UTC);
  expect(views["item:-1405"]!.cites[0]!.quote).toBeNull();
  expect(views["item:-1405"]!.cites[0]!.title).toBe("Test solicitation: Advanced Sensing Phase I"); // the title and link stay
  expect(views["item:-1404"]!.cites[0]!.quote).toBe("The proposal must …");
  expect(sourceViews(input("nsf-rubric-full"), UTC)["item:-1404"]!.cites[0]!.quote)
    .toBe("The proposal must contain a Project Summary, a Project Description and a Commercialization Plan.");
});
