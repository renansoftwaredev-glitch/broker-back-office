// Grant intelligence global constraint: every GR code a grants migration raises has its words in CODE_MESSAGES (Task 13 fix round 1,
// ruling T13-m), and the codes Task 13 added carry their exact words.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { CODE_MESSAGES } from "@/lib/actions/common";

const dir = join("supabase", "migrations");
const raised = new Set(
  readdirSync(dir)
    .filter((f) => /_grants_[a-z0-9_]+\.sql$/.test(f)) // Task 48a fix round 1: names with digits too (grants_gate_3d_fixes_2)
    .flatMap((f) => [...readFileSync(join(dir, f), "utf8").matchAll(/errcode = '(GR\d{3})'/g)].flatMap((m) => (m[1] ? [m[1]] : []))),
);

test("every GR code the grants migrations raise has words", () => {
  expect(raised.size).toBeGreaterThanOrEqual(10);
  for (const code of raised) expect(CODE_MESSAGES[code], code).toMatch(/^[A-Z].+\.$/);
});

test("Task 13's codes say exactly what global-constraints.md says", () => {
  expect(CODE_MESSAGES.GR007).toBe("This review cannot be approved while official documents are missing.");
  expect(CODE_MESSAGES.GR008).toBe("Test data can only be written by the seed scripts.");
  expect(CODE_MESSAGES.GR012).toBe("Approve or reject each staff or drafted rule on this grant before approving the review."); // Phase 3 Task 25
  expect(CODE_MESSAGES.GR013).toBe("This grant changed after the review was saved. Save the review again before approving it.");
});

// Phase 5 (C-9): every code GR501 to GR521 has words, and the ones Task 1 raises say exactly what spec §5.10 says
test("Phase 5's codes have words", () => {
  for (let n = 501; n <= 521; n++) expect(CODE_MESSAGES[`GR${n}`], `GR${n}`).toMatch(/^[A-Z].+\.$/);
  expect(CODE_MESSAGES.GR501).toBe("Choose a person who works on this customer's grants.");
  expect(CODE_MESSAGES.GR512).toBe("This application is being prepared outside the platform, so the strategy steps do not apply.");
  expect(CODE_MESSAGES.GR518).toBe("Approve this version inside the agency first.");
  expect(CODE_MESSAGES.GR519).toBe("The follow-up date is before the client submitted the application. Choose a date after the submission.");
  expect(CODE_MESSAGES.GR520).toBe("Approve this grant's funder research before adding its rules to the checklist.");
  expect(CODE_MESSAGES.GR521).toBe("This grant's funder research is test data. Add the funder's rules to a live application by hand.");
});

test("Phase 3 Task 3: the source registry raises GR029 and GR030, each with its words", () => {
  expect(raised).toContain("GR029");
  expect(raised).toContain("GR030");
  expect(CODE_MESSAGES.GR029).toBe("This source has not been approved for use yet. The platform owner approves it on the Sources page.");
  expect(CODE_MESSAGES.GR030).toBe("Only the platform owner can do this.");
});

test("Phase 3's codes say exactly what the Phase 3 global constraints say", () => {
  const words: Record<string, string> = {
    GR029: "This source has not been approved for use yet. The platform owner approves it on the Sources page.",
    GR030: "Only the platform owner can do this.",
    GR031: "These words were not found in the official document. Copy the sentence exactly as it is written.",
    GR032: "This item has no recorded license, so its text cannot be stored or used.",
    GR033: "This research changed after the review was saved. Open it again before approving.",
    GR034: "This customer is not eligible for this grant, so strategy work cannot start.",
    GR035: "This brief is out of date. Build it again before approving it.",
    GR036: "This brief cannot be approved as Proceed yet. The page lists what is still open.",
    GR037: "Tell the client that this grant may pay for our services, and record it, before this step.",
    GR038: "A second person must review this before it goes to the client.",
    GR039: "A program can be marked open only with its official page, the sentence that says it is open, and the date you saw it.",
    GR040: "Record who confirmed this, and how, before going on.",
    GR041: "Reviewer comments are kept but not read. Reading them needs the client's signed permission and is not switched on yet.",
    GR042: "This page may not be checked automatically (its robots file or terms say so). Check it by hand.",
    GR043: "This funder does not accept applications written by AI. Strategy, outlines and review are available; drafting sections is not.",
    GR044: "Remove the promise or the odds. We never promise an award or give odds of one.",
    GR045: "This item was reported by another site. Check it on the official page before it is used.",
    GR046: "This funder's rule on AI-written text has not been recorded. Find it in the funder's documents and record it before drafting sections.",
    GR047: "This check cannot be saved as Eligible without an approved, complete review of the grant as it is now. Check eligibility again.",
    GR048: "This document's text is not stored, so the quote cannot be checked. Only a rule that limits AI can be recorded from it.", // T15-h
    GR049: "Tick that each source is the funder's own document, then save the review before approving.", // Task 28c fix round 1 (T28c-a)
    GR050: "Approve this grant's funder research before building a strategy brief.", // Task 29 fix round 1 (T29-a (b))
    GR051: "This grant's funder research is test data. Build briefs from live research only.", // Task 29 fix round 1 (T29-a, M-3)
    GR052: "This permission cannot be recorded. Choose the client's signed permission form from this customer's documents, and confirm the client received this as the applicant.", // Task 39 (T39-a)
    GR053: "Write only what the funder's document says. This statement names one of your customers.", // Task 42a (Gate 3C I-6)
    GR054: "A quote from a program's page can be up to 30 words. Paste the part that says this.", // Task 43a fix round 1 (M-4); FR-3 (L51)
    GR055: "A note on a program is read by everyone in your agency. Leave out the customer's name.", // Task 43a fix round 1 (M-8)
    GR056: "A program can be marked upcoming only with its official page, the sentence that gives its dates, and the date you saw it.", // Task 43b fix round 1 (I-2)
    GR057: "A public grant is checked by its own source's sync. Watch a program staff verified, or a list of programs.", // Task 48a fix round 1 (m-3)
    GR058: "Being recalculated. Try again in a minute.", // final review I-1 (b)
  };
  for (const [code, text] of Object.entries(words)) expect(CODE_MESSAGES[code], code).toBe(text);
  expect(raised).toContain("GR048"); // T15-h: the AI-rule writers raise it for a link-only document
  expect(raised).toContain("GR049"); // T28c-a: grant_profile_review_approve raises it for a review saved without the licence tick
  expect(raised).toContain("GR050"); // T29-a (b): grant_brief_request, when the agency has not approved the grant's current research
  expect(raised).toContain("GR051"); // T29-a M-3: grant_brief_request, for a live grant whose approved research is test data
  expect(raised).toContain("GR052"); // T39-a: grant_consent_record, for every input it refuses
  expect(raised).toContain("GR053"); // Task 42a: grant_profile_item_add, for a statement naming one of the agency's customers
  expect(raised).toContain("GR054"); // Task 43a fix round 1 (M-4): a program's quote over 30 words, but Open's evidence (GR039)
  expect(raised).toContain("GR055"); // Task 43a fix round 1 (M-8): a staff note on a program naming one of the agency's customers
  expect(raised).toContain("GR056"); // Task 43b fix round 1 (I-2): grant_opportunity_review, for an Upcoming staff grant without its evidence
  expect(raised).toContain("GR057"); // Task 48a fix round 1 (m-3): grant_watched_page_add, for a grant that is not a staff program
  expect(raised).toContain("GR058"); // final review I-1 (b): grant_brief_request, while a re-check of the application is queued or running
});

// Phase 4 (writer spec §16.6): GR100 to GR120, each with its exact words
test("Phase 4's codes say exactly what the Phase 4 global constraints say", () => {
  const words: Record<string, string> = {
    GR100: "The research for this application is not ready for writing. Open the Strategy page to see what is missing.",
    GR101: "The research changed since this text was written. Take the new research before going on.",
    GR102: "Test data cannot be released to the client or exported as a client package.",
    GR103: "Confirm the application plan before writing sections.",
    GR104: "A section is over the funder's limit. Shorten it before going on.",
    GR105: "Some sentences are not linked to a verified source, or a required section has no text. Fix them before going on.",
    GR106: "Some text still says information is needed. Fill it in or remove it before going on.",
    GR107: "Every budget line needs an amount and where the amount comes from.",
    GR108: "The budget total is outside the award range the funder states.",
    GR109: "Run the internal review on the current text before this step.",
    GR110: "Resolve every critical review finding before this step.",
    GR111: "Build the client package from the current text, and let it pass every check, before releasing it to the client.",
    GR112: "A grant professional's review, or an owner's or admin's waiver of each listed point, is needed before approval.",
    GR113: "Only an owner or admin can do this.",
    GR114: "This funder's rule does not allow AI-written text. Rewrite the marked sections by hand.",
    GR115: "This export can no longer be rebuilt exactly. Create a new export.",
    GR116: "The PDF cannot show some characters in this text. Replace them, or export DOCX only.",
    GR117: "This source is not part of the research this text was written from.",
    GR118: "The funder's documents we read list no application questions or criteria. Add them on the Funder research page before planning.",
    GR119: "Tick each item that must be checked by hand before approval.",
    GR120: "Writing cannot start yet: the research handoff is not switched on in this build.",
  };
  expect(Object.keys(words)).toHaveLength(21);
  for (const [code, text] of Object.entries(words)) expect(CODE_MESSAGES[code], code).toBe(text);
});
