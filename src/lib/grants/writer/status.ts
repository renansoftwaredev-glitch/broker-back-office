// Grant writer Phase 4 Task 13 (spec §11; fix round 1, review I1, M3, M9): where a section stands, from its current version, the
// proposal's research and whether the funder's rule (live, grant_ai_drafting_scope) allows AI-written text. Never "Done" while its text is
// on earlier research, while AI-derived text stands under a rule that does not allow it (locked: only started over by hand, T10-c), or
// while AI-derived text no person has saved since (a model draft, or one restored or rebased) waits to be checked. Pure.
import { SectionBodySchema } from "./draft/body";

export type SectionStatus = "Not started" | "Draft" | "Flagged" | "Over limit" | "Done";
export type FlagReason = "earlier_research" | "ai_not_allowed" | "flags" | "gap";
type Version = { word_count: number; char_count: number; flags: unknown; body: unknown; action: string; ai_derived: boolean; input_id: number };
type Limit = { limit_kind: string | null; limit_value: number | null };

export function sectionStatus(v: Version | undefined, { inputId, aiAllowed }: { inputId: number; aiAllowed: boolean }, limit: Limit) {
  const flags = v && Array.isArray(v.flags) ? v.flags.length : 0;
  const body = SectionBodySchema.safeParse(v?.body);
  const gap = body.success && body.data.paragraphs.some((p) => p.sentences.some((s) => s.kind === "gap"));
  const locked = !!v && v.ai_derived && !aiAllowed;
  const leftBehind = !!v && v.input_id !== inputId;
  const reason: FlagReason | null = !v || v.word_count === 0 ? null
    : leftBehind ? "earlier_research" : locked ? "ai_not_allowed" : flags > 0 ? "flags" : gap ? "gap" : null;
  // fix wave FW-d2: the section's limit now, as private.grant_writer_ready_check counts it (a page limit is measured at export), never the
  // over_limit the version stored when it was saved
  const over = !!v && limit.limit_value !== null
    && (limit.limit_kind === "words" ? v.word_count > limit.limit_value : limit.limit_kind === "characters" && v.char_count > limit.limit_value);
  const status: SectionStatus = !v || v.word_count === 0 ? "Not started"
    : reason ? "Flagged"
    : over ? "Over limit"
    : v.ai_derived && v.action !== "manual_edit" ? "Draft"
    : "Done";
  return { status, reason, flags, gap, locked, leftBehind };
}

/** Task 15 fix round 1 (M7): names for a next step, "A, B and C", or the first three and the count of the rest ("A, B, C and 2 more"). */
export function namedFew(names: readonly string[], shown = 3): string {
  if (names.length > shown) return `${names.slice(0, shown).join(", ")} and ${names.length - shown} more`;
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Why AI-drafted text cannot stay:"AI-drafted text cannot be kept <for this funder | until the funder's AI rule is recorded>." */
export const aiTextKept = (rule: string) => (rule === "not_stated" ? "until the funder's AI rule is recorded" : "for this funder");
