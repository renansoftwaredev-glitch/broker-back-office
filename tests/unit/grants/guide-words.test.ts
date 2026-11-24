// Phase 3 Task 36 (spec §13.2, §16.4): the guide's words, word for word, and the banned-word scan. Pure.
import { describe, expect, it } from "vitest";
import * as words from "@/lib/grants/guide/words";
import { bannedWords } from "@/lib/grants/research/claims";
import { FACT_CATALOGUE, type FactKey } from "@/lib/grants/facts";
import { GUIDE_STEP_KEYS } from "@/lib/grants/guide/steps";

const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);
// Spec §16.4 line 5 itself holds "guarantee", which the ban list matches; it is the one line allowed to say it, to deny it.
const DENIAL = "We do not guarantee any award.";

describe("GUIDE_WORDS", () => {
  it("has the reasons of spec 13.2 word for word", () => {
    const w = words.GUIDE_WORDS;
    expect(w.profile.why).toBe("Grants ask who the business is. We cannot check a grant without these answers.");
    expect(w.documents.why).toBe("A fact counts only after someone checks it against a document.");
    expect(w.rules.why).toBe(
      "The funder's own documents decide who can apply. Choose Research this funder to have the rules drafted from those documents, then check each against its quote.",
    );
    expect(w.eligibility.why).toBe("Shows whether the customer meets every hard rule.");
    expect(w.disclosure.why).toBe("The client must know we could earn money from this grant before we advise on it.");
    expect(w.research.why).toBe("This is what the funder says it wants and how it scores. Read each item against its quote.");
    expect(w.brief.why).toBe("Puts the funder's rules next to the customer's verified facts.");
    expect(w.ask_client.why).toBe("Only the client can confirm goals, numbers and missing documents.");
    expect(w.professional.why).toBe("A person who has done this before should read the points listed here.");
    expect(w.decide.why).toBe("Choose whether this application is worth the work.");
    expect(w.writing.why).toBe("Everything the writer needs is stored.");
  });
  it("has the titles of spec 13.2 for every key", () => {
    expect(GUIDE_STEP_KEYS.map((k) => words.GUIDE_WORDS[k].title)).toEqual([
      "Complete the customer profile", "Add documents and confirm facts", "Review the grant's official rules", "Check eligibility",
      "Tell the client this grant may pay for our services", "Review the funder research", "Build the strategy brief", "Ask the client",
      "Get a grant professional's review", "Decide", "Ready for writing",
    ]);
  });
});

describe("client lines and tooltips", () => {
  it("has the five lines of spec 16.4", () => {
    expect(words.CLIENT_LINES).toEqual([
      "We check official program pages and record the date we last confirmed each one.",
      "Coverage differs by state and by type of program. The coverage report shows what we watch.",
      "Few federal grants accept for-profit businesses. Most grants for businesses are local, small and competitive, and many pay you back after you spend.",
      "The funder decides. You review, sign and submit the application. Our fee is for our work, not for access to a grant.",
      DENIAL,
    ]);
  });
  it("explains the terms of art (Task 44: aggregator and SBDC, on the verification screen's first step)", () => {
    expect(Object.keys(words.TERM_TOOLTIPS).sort()).toEqual(["Assistance Listing", "NOFO", "SBDC", "aggregator", "cost share"]);
  });
});

describe("banned words", () => {
  it("no exported string has a banned word or an AI vendor or model name", () => {
    const all = strings({ ...words }).filter((s) => s !== DENIAL);
    expect(all.length).toBeGreaterThan(20);
    for (const s of all) {
      expect(bannedWords(s), s).toBeNull();
      expect(s, s).not.toMatch(/Claude|Anthropic|Opus|GPT|OpenAI|%|percent|chance|odds|winning|winners/i);
    }
  });
});

describe("clientQuestions", () => {
  it("builds each question from the plain label, never the key or an underscore", () => {
    for (const key of Object.keys(FACT_CATALOGUE)) {
      const q = words.clientQuestions([key], [], { openGapIds: new Set(), objectivesConfirmed: false, budgetConfirmed: false });
      expect(q, key).toHaveLength(1);
      expect(q[0], key).toContain(FACT_CATALOGUE[key as FactKey].label);
      expect(q[0], key).not.toContain(key);
      expect(q[0], key).not.toContain("_");
    }
  });
  const claim = (id: number, text: string, section: string, claimType: string, needs = "ask_client", neededFactKey: string | null = null) =>
    ({ id, text, section, claimType, needs, neededFactKey });
  const none = { openGapIds: new Set<number>(), objectivesConfirmed: false, budgetConfirmed: false };
  it("adds the ask_client claims as written and drops repeats", () => {
    const asked = [claim(1, "Confirm the budget.", "budget", "reasonable_analysis"), claim(2, "Confirm the budget.", "budget", "reasonable_analysis"), claim(3, "Send the lease.", "risks", "reasonable_analysis")];
    expect(words.clientQuestions([], asked, none)).toEqual(["Confirm the budget.", "Send the lease."]);
  });
  // FR-3 (L47): only what is still open: a missing item still open (openGapIds, the guide's own count), objectives and budget claims until
  // the client confirms them; a confirmed or accepted one is never asked again
  it("lists only the items still open", () => {
    const claims = [
      claim(1, "Aim to serve forty rural shops in the first year.", "objectives", "reasonable_analysis"),
      claim(2, "Confirm the number of employees on the latest payroll.", "missing_evidence", "missing_evidence", "none", "employees"),
      claim(3, "Ask for a letter of support from a rural partner.", "missing_evidence", "missing_evidence", "none"),
      claim(4, "Keep the request near $40,000.", "budget", "reasonable_analysis"),
    ];
    expect(words.clientQuestions([], claims, { openGapIds: new Set([2]), objectivesConfirmed: true, budgetConfirmed: true }))
      .toEqual(["Confirm the number of employees on the latest payroll."]);
    // FR-3 fix round 1 (M-4): a missing item whose fact is already asked for as a missing fact is not asked twice
    expect(words.clientQuestions(["employees"], claims, { openGapIds: new Set([2, 3]), objectivesConfirmed: false, budgetConfirmed: false })).toEqual([
      `Please tell us: ${FACT_CATALOGUE.employees.label}.`, "Aim to serve forty rural shops in the first year.", "Ask for a letter of support from a rural partner.",
      "Keep the request near $40,000.",
    ]);
  });
});

// FR-3 (L12): the guide's count and Application Readiness count different things, so each names its own
describe("openItemsWords", () => {
  it("names the strategy brief's missing items, apart from Application Readiness", () => {
    expect(words.openItemsWords(2)).toBe("2 missing items in the strategy brief still open.");
    expect(words.openItemsWords(1)).toBe("1 missing item in the strategy brief still open.");
    expect(words.openItemsWords(0)).toBe("No missing item in the strategy brief is still open.");
    expect(words.openItemsWords(1)).not.toContain("not in hand");
  });
});
