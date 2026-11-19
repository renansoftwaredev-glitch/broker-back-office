// Phase 3 Task 35 (spec §18.1): the first of the Phase 4 packet's view types, which the strategy brief reads its inputs as. Task 51 completes
// this file (WriterPacket, WriterBlocked, PacketVersions and the other views). Every view carries its label, its citations and its row id,
// so the writer can link each sentence to the ids behind it. Pure types.
import type { ClaimType, ProfilePart } from "@/lib/grants/research/claims";

/** Where an official statement was read: the section, the words, the page, the document's title and link, when it was read, its licence. */
export type Citation = { sectionId: number; quote: string; page: number | null; title: string; url: string | null; retrievedAt: string; licenceStatus: string };

/** One finding of the application's current eligibility check. */
export type FindingView = {
  id: number; requirementId: number | null; kind: string; outcome: "met" | "not_met" | "unknown"; text: string; factId: number | null; claim_type: "verified_fact";
};

/** One rule approved for the grant as it is now. */
export type RequirementView = {
  id: number; kind: string; rule: unknown; text: string; severity: "hard" | "adjustable"; citation: Citation | null; claim_type: "official_requirement";
};

/** One statement of the approved research, as the application's agency sees it. */
export type ProfileItemView = {
  id: number; part: ProfilePart; claim_type: ClaimType; text: string; value: unknown | null; citation: Citation | null; awardIds: number[]; buildsOn: number[];
};

/** Why the writer gets no packet (spec §18.1). */
export type PacketBlock = "not_eligible" | "grant_closed" | "profile_not_approved" | "brief_missing" | "brief_not_approved" | "brief_stale"
  | "recommendation_not_proceed" | "disclosure_missing" | "test_data";
