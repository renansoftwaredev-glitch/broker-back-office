// Phase 3 Task 36 (spec §13.2, §16.4): every word the guided mode shows, in one place so one test can scan them all. Pure.
// No promise, no odds, no AI vendor or model name. CLIENT_LINES[4] is spec §16.4's own line, which denies a guarantee.
import { FACT_CATALOGUE } from "@/lib/grants/facts";
import type { PacketBlock } from "@/lib/grants/handoff/types";
import type { GuideStepKey } from "./steps";

export const GUIDE_WORDS: Record<GuideStepKey, { title: string; why: string }> = {
  profile: { title: "Complete the customer profile", why: "Grants ask who the business is. We cannot check a grant without these answers." },
  documents: { title: "Add documents and confirm facts", why: "A fact counts only after someone checks it against a document." },
  rules: {
    title: "Review the grant's official rules",
    why: "The funder's own documents decide who can apply. Choose Research this funder to have the rules drafted from those documents, then check each against its quote.",
  },
  eligibility: { title: "Check eligibility", why: "Shows whether the customer meets every hard rule." },
  disclosure: {
    title: "Tell the client this grant may pay for our services",
    why: "The client must know we could earn money from this grant before we advise on it.",
  },
  research: { title: "Review the funder research", why: "This is what the funder says it wants and how it scores. Read each item against its quote." },
  brief: { title: "Build the strategy brief", why: "Puts the funder's rules next to the customer's verified facts." },
  ask_client: { title: "Ask the client", why: "Only the client can confirm goals, numbers and missing documents." },
  professional: { title: "Get a grant professional's review", why: "A person who has done this before should read the points listed here." },
  decide: { title: "Decide", why: "Choose whether this application is worth the work." },
  writing: { title: "Ready for writing", why: "Everything the writer needs is stored." },
};

export const INELIGIBLE_STEP = {
  title: "This customer no longer meets a hard rule",
  why: "A hard rule of this grant is not met, so the application cannot go on. Withdraw it and tell the client.",
};

// Phase 5 bridge B6 (B6-c): while the application is being written, a change can undo what the writing rests on: eligibility first, then the brief,
// then the research. Fix round 1 (I2): the check again only when it can answer differently; else what the latest one lists, with who settles it and where.
export const CHECK_AGAIN = "Check eligibility again";
export const CHECK_RUNNING = {
  title: "Eligibility is being checked again",
  why: "Something the decision rests on changed, so eligibility is being checked again by itself. It takes about a minute: open this page again then.",
} as const;
export const SETTLE_TITLE = "Settle what the eligibility check lists";
export const SETTLE_THEN = "Eligibility is checked again by itself after that. Next: the strategy brief, then the new research.";
export const SEE_FINDINGS = "See what the check lists";
// fix round 3 (I-A): the grant's record that is not current while the application is written, read again by itself, or no longer listed by its source
export const RECORD_READING = "The grant's record is being read again";
export const RECORD_GONE = "The grant is no longer listed";
// fix round 4 (ruling 1): its source is off, failing, or has not run whole within about a day, so nothing reads it by itself
export const RECORD_STOPPED = "The grant's source is not being read";
export const SOURCES_LABEL = "Open the Sources page";
// fix round 5 (review-fix4.md I-A): its listing is there but our reader could not read it, or the run could not tell (listings without an id)
export const RECORD_UNREAD = "The grant's listing could not be read";
// review-fix3.md m-1: after the record is read again, as a record read unchanged queues no check (saveRecord queues one only on a change)
export const RECORD_THEN = "Then check eligibility again on this page.";
export const WRITING_WHY = {
  eligibility: "Something the decision rests on changed after the latest check, so check eligibility again. Next: the strategy brief, then the new research.",
  ineligible: "A hard rule of this grant is not met, so the writing cannot go on. If a fact is wrong, correct it on the customer's profile: eligibility is checked again by itself. If it is right, withdraw the application and tell the client.",
  investigate: "The brief was approved as Investigate further. Settle what it lists, build it again and have it approved as Proceed. Next: take the new research on the Writing page.",
  closed: "The grant is closed. Withdraw the application and tell the client.", // PACKET_BLOCK_WORDS.grant_closed first (guide.test.ts holds them equal)
} as const;
/** "The funder research changed." as the end of a sentence that names what changed: ": the funder research changed". */
const because = (reason: string | null) => (reason ? `: ${reason.replace(/\.$/, "").replace(/^./, (c) => c.toLowerCase())}` : "");
/** Fix round 1 (M3): the brief step's reason, with the true one the brief was marked out of date for (stale_reason, as the Strategy page says it). */
export const changedWhy = (reason: string | null) =>
  `Something the brief rests on changed while the application was being written${because(reason)}. Build the brief again and have it approved. Next: take the new research on the Writing page.`;
/** B6-d: from the release on nothing is reopened; this note only says what changed and the way back. */
export const changedAfterRelease = (stage: "client_review" | "ready_to_submit", reason: string | null) =>
  `Something the brief rests on changed after the client package was made${because(reason)}. If it matters, ${
    stage === "client_review" ? "send" : "withdraw the version first, then send"} the writing back to drafting.`;
/** The stages that note shows at; none on the outside track, and none beside an ineligible decision, whose one step is Withdraw (fix round 1, M8). */
export const noteStage = (s: { stage: string; outside?: boolean; decision: string | null }) =>
  !s.outside && s.decision !== "ineligible" && (s.stage === "client_review" || s.stage === "ready_to_submit") ? s.stage : null;

// final review I-4: the writing step's title while the packet is blocked (its reason is the block's words, PACKET_BLOCK_WORDS)
export const NOT_READY_FOR_WRITING = "Not ready for writing";
export const CLOSED_DECIDE_NOTE = "Only Decline is possible now.";
export const BLOCKED_BY_ELIGIBILITY = "Check eligibility first. Strategy work cannot start without a decision.";

export const ACTION_LABELS: Record<GuideStepKey, string> = {
  profile: "Complete the profile", documents: "Add documents", rules: "Review the rules", eligibility: "Check eligibility", disclosure: "Record the disclosure",
  research: "Review the research", brief: "Build the brief", ask_client: "See the questions", professional: "Record the review", decide: "Decide", writing: "Open",
};
export const BRIEF_AGAIN_LABEL = "Build the brief again";
export const BRIEF_BUILDING_LABEL = "See progress";
export const WITHDRAW_LABEL = "Withdraw";
export const DECLINE_LABEL = "Decline this application";

/** Why the writer gets no packet, in plain words (Task 51 reads the same map). */
export const PACKET_BLOCK_WORDS: Record<PacketBlock, string> = {
  not_eligible: "The customer is not marked eligible for this grant.",
  grant_closed: "The grant is closed.",
  profile_not_approved: "The funder research is not approved.",
  brief_missing: "There is no strategy brief yet.",
  brief_not_approved: "The strategy brief is not approved.",
  brief_stale: "The strategy brief is out of date.",
  recommendation_not_proceed: "The approved recommendation is not Proceed.",
  disclosure_missing: "The client has not been told, and a second person has not reviewed it, that this grant may pay for our services.",
  test_data: "This grant's records are test data.",
};

/** Task 37 (spec §10.4): each recommendation, and what the Strategy page says once a brief is approved with it. */
export const RECOMMENDATION_WORDS = {
  proceed: { label: "Proceed", then: "Ready for writing: everything the writer needs is stored." },
  investigate: { label: "Investigate further", then: "Investigate further: the page lists what is still open." },
  decline: { label: "Decline", then: "Declined: Withdraw is offered, to end the application." },
} as const;

export const CLIENT_LINES = [
  "We check official program pages and record the date we last confirmed each one.",
  "Coverage differs by state and by type of program. The coverage report shows what we watch.",
  "Few federal grants accept for-profit businesses. Most grants for businesses are local, small and competitive, and many pay you back after you spend.",
  "The funder decides. You review, sign and submit the application. Our fee is for our work, not for access to a grant.",
  "We do not guarantee any award.",
] as const;

export const TERM_TOOLTIPS = {
  NOFO: "Notice of Funding Opportunity: the funder's own document that says who can apply, what it pays for and how applications are scored.",
  "cost share": "Money or work the applicant must put in too, beside the grant.",
  "Assistance Listing": "The federal catalogue number for a grant program. One program can have many notices.",
  // Task 44: the verification screen's first step
  aggregator: "A website that lists grants from many funders. It can be out of date, so it never counts as the program's own page.",
  SBDC: "Small Business Development Center: a free advising office. Its pages describe programs it does not run.",
} as const;

const QUESTION_FOR = (key: string) => `Please tell us: ${(FACT_CATALOGUE as Record<string, { label: string }>)[key]?.label ?? "more about the business"}.`;

/**
 * Plain questions to copy into an email: one per missing fact, then the brief's claims still open for the client, as written. Repeats are
 * dropped. FR-3 (L47): a missing item only while it is open (openGapIds, the guide's own count), and an objectives or budget claim marked
 * ask_client only until the client confirms that step; a confirmed or accepted one is never asked again. Fix round 1 (M-4): nor twice, so a
 * missing item whose fact is already asked for as a missing fact is left out.
 */
export function clientQuestions(
  missingFactKeys: readonly string[],
  claims: readonly { id: number; text: string; section: string; claimType: string; needs: string; neededFactKey: string | null }[],
  open: { openGapIds: ReadonlySet<number>; objectivesConfirmed: boolean; budgetConfirmed: boolean },
): string[] {
  const asked = claims.filter((c) => (c.claimType === "missing_evidence" ? open.openGapIds.has(c.id) && !missingFactKeys.includes(c.neededFactKey ?? "")
    : c.needs === "ask_client" && !(c.section === "objectives" && open.objectivesConfirmed) && !(c.section === "budget" && open.budgetConfirmed)));
  return [...new Set([...missingFactKeys.map(QUESTION_FOR), ...asked.map((c) => c.text)])];
}

/** FR-3 (L12): the guide's count, of the strategy brief's missing items still open; Application Readiness counts what is not in hand, in its own words. */
export const openItemsWords = (n: number): string =>
  n === 0 ? "No missing item in the strategy brief is still open." : `${n} missing item${n === 1 ? "" : "s"} in the strategy brief still open.`;
