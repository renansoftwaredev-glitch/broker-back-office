// Grant writer Phase 4 Task 24 (spec §17; global constraints, "Fixed words used on more than one screen"): every fixed sentence of the
// writing guide, word for word, and the fixed words the writing screens share. Plain words for an operator who knows nothing about grants:
// each step says why it matters and who acts. No AI tool, vendor or model is named, nothing promises a result, nothing gives odds
// (guide.test.ts scans every string here). That test holds the Who column and the seven fixed sentences equal to the spec's text, and the
// copies it can import (GR102, the submission line, the internal mark, the score sentence) equal to these. Pure.

import type { PacketBlock } from "@/lib/grants/handoff/types";

export type GuideN = 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20;

export const WRITER_WORDS = {
  // spec §17, the table's titles and plain-words reasons; step 14 has one reason per AI scope
  steps: {
    12: { title: "Start writing", why: "Freezes the approved research this application will be written from." },
    13: { title: "Plan the application", why: "The funder's own questions and scoring decide the sections." },
    14: { title: "Write each section", why: "Draft each section from the verified facts, then read it." },
    15: { title: "Build the budget", why: "Every amount comes from the client or the funder. The system adds it up." },
    16: { title: "Review the draft", why: "A separate reviewer reads it the way the funder's reviewers will." },
    17: { title: "Grant professional review", why: "A person who has done this before reads the listed points." },
    18: { title: "Check by hand", why: "Some rules can only be checked in the funder's own system." },
    19: { title: "Release to the client", why: "Builds the final package from the checked text and sends it to client review." },
    20: {
      title: "Client approval and submission",
      why: "The client reviews, approves, signs and submits through the funder's system. We never submit or certify for them.",
    },
  } satisfies Record<GuideN, { title: string; why: string }>,
  reviewOnlyWhy: "This funder's rule does not allow AI-written text. Write each section yourself; the plan shows what to cover.", // step 14
  // spec §17's Who column, as each step shows it
  who: {
    12: "You",
    13: "You",
    14: "You",
    15: "You; ask the client",
    16: "You, then an owner or admin",
    17: "An owner or admin, recording a grant professional's review or a waiver", // fix wave round 1 (M4): FW-c, an owner or admin records both
    18: "You",
    19: "Owner or admin",
    20: "The client",
  } satisfies Record<GuideN, string>,
  // the one action of the current step
  actions: {
    openApplication: "Open the application",
    start: "Start writing",
    plan: "Open the plan",
    section: "Open", // "Open <section title>"
    buildBudget: "Build the budget",
    budget: "Open the budget",
    review: "Open the review",
    toReview: "Send to internal review",
    points: "Record the review or waive it",
    handChecks: "Tick the items checked",
    release: "Release to the client",
    approval: "Go to Versions and client approval", // step 20: Phase 5's section of the application page (Phase 5 bridge B4)
    takeResearch: "Take the new research",
    sendBack: "Send back to drafting",
    versions: "Open the versions",
  },
  // what stops the current step, when something does
  notReady: "Writing starts after the strategy brief is approved as Proceed.", // spec §18, the empty state of no proposal
  testData: "Test data cannot be released to the client or exported as a client package.", // GR102
  outside: "This application is prepared outside the platform.",
  withdrawn: "This application was withdrawn, so nothing more is written for it.",
  running: "A review round is running. You are told when it is done.",
  // fix wave FW-b: at internal review the text, the plan and the budget do not change; the Review, section, budget and plan pages say it too
  toDrafting: "The text changes only at drafting. Send it back to drafting to fix it.",
  criticalAtReview: "Fixing a critical finding changes the text, which happens at drafting. Send it back to drafting, or ask an owner or admin to reject the finding with a note.",
  // fix wave round 1 (I1): the whole-branch review's M6 words, for a critical finding of the compliance pass (a document, the deadline), which
  // no text change clears; the guide's step 16 says each finding first, and the Review page says them at internal review
  codeCriticalWays: "Ask for a new review, or have an owner or admin reject the finding with a note.",
  // step 20: the client's approval comes next, on the application page (Phase 5 bridge B4 links it)
  takesOver:
    "Next is the client's approval of this package. Nothing is sent from here: download the client package under Files and share it with the client, who approves it, signs it and submits it through the funder's system.",
  waived: "Not reviewed by a grant professional", // spec §16.5, on the checklist and the Writing page
  // the global constraints' fixed words (P, Q, R and N stand for the numbers the screens put in)
  practiceScore:
    "Internal practice score: P of Q points assessed. R points not judged. This is our reviewer's reading of the draft against the funder's published criteria. It is not the funder's score and does not predict the funder's decision.",
  dropped: "N sentences were removed because they could not be traced to a source.",
  researchChanged: "The research changed. Take the new research to go on.",
  // Phase 5 bridge B6, fix round 2 (M-j): at our own review the research is taken after the send-back (grant_writing_input_move), as the approval's notice says
  researchChangedAtReview: "The research changed. Send the writing back to drafting first, then take the new research there.",
  reviewOnly: "Write this section by hand. This funder's rule does not allow AI-written text.",
  // Phase 5 bridge B6-c: the research changed while Phase 3 holds it back; what comes first (its step is the way), then the take. What eligibility needs,
  // and a closed grant, are said in the guide's own step's words (WriterSnapshot.blocked.words).
  held: {
    profile_not_approved: "The research changed. The funder research is not approved. Have it approved first, then take the new research.",
    brief_missing: "The research changed. The strategy brief is being built again. Have it approved when it is ready, then take the new research.",
    brief_not_approved: "The research changed. The strategy brief is not approved. Have it approved first, then take the new research.",
    brief_stale: "The research changed. The strategy brief is out of date. Build it again and have it approved first, then take the new research.",
    recommendation_not_proceed: "The research changed. The approved recommendation is not Proceed. Settle what the Strategy page lists, or withdraw the application.",
    disclosure_missing: "The research changed. The client has not been told, and a second person has not reviewed it, that this grant may pay for our services. Record it first, then take the new research.",
    test_data: "The research changed. This grant's records are test data.",
  } satisfies Record<Exclude<PacketBlock, "not_eligible" | "grant_closed">, string>,
  submissionLine: "The client reviews, signs and submits. We never submit or certify for them.",
  internalMark: "Internal: do not submit",
  awardLine:
    "These are public records of money awarded. They are not applications, and they do not show why an applicant was chosen or how many applied.",
} as const;

/** Fix round 4 (review-fix3.md m-3): research that changed, in the words of the application's stage: the take at drafting, the send-back first at our own
 *  review, where the take is refused (as the writer guide's steps say it). */
export const researchChangedWords = (stage: string): string =>
  stage === "internal_review" ? WRITER_WORDS.researchChangedAtReview : WRITER_WORDS.researchChanged;
