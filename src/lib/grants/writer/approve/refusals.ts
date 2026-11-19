// Grant writer Phase 4 Task 23 (Task 4 M1; fix round 1, M5): grant_writing_stage_move's refusals (and grant_export_create's at the
// release) in words, read by code and hint, never by the message text; a list the database names in the detail (section ids, or
// section:<id> and line:<id>, budget line ids, point or hand-check keys) is said with the sections' titles, the points' words or a count.
// Shared by moveWritingStage (src/lib/actions/grant-writing.ts) and the release (src/lib/actions/grant-release.ts); not a "use server" file.
import { type ActionError, CODE_MESSAGES, dbFailure, fail, invalid, type Supabase } from "@/lib/actions/common";
import { type PointKey, POINT_WORDS } from "./points";

export const APPLICATION_NOT_FOUND = "This grant application was not found. Open the workspace's applications again.";
export const OUTSIDE_PLATFORM = "This application is prepared outside the platform.";
export const NO_PROPOSAL = "Start the writing for this application first.";

const MOVE_WORDS: Record<string, string> = {
  outside: OUTSIDE_PLATFORM,
  target: "Writing moves only to drafting, internal review or client review.",
  not_writing: "This application is not at a writing stage, so its writing cannot move.",
  stage: "This move is not allowed from the application's stage. Open the Writing page again.",
  no_proposal: NO_PROPOSAL,
};
export const NOTE_WORDS: Record<string, string> = {
  note: "Say why, in 10 to 500 characters",
  note_long: "Use 500 characters or fewer",
  note_sensitive: "Take the ID, card or tax number out of the note",
};
const GUARD_WORDS: Record<string, string> = {
  "GR101:budget": "The budget is on earlier research. Start a new budget on the current research, then confirm it.",
  // fix round 1 (T23-c)
  "GR101:ai_rule": "The funder's rule on AI use changed since the research was taken. Take the new research to go on.",
  "GR107:no_budget": "The funder states budget rules, so this application needs a confirmed budget. Build and confirm it on the Budget page.",
  "GR107:not_confirmed": "Confirm the budget on the Budget page before this step.",
  "GR110:human_judgement": "Note every finding that needs a person's judgement before this step.",
  // fix round 1 (T23-a): the move takes only the package the release just made, once
  "GR111:package_other": "This is not the client package this release made. Release it again.",
  "GR111:package_old": "This client package was made more than 15 minutes ago, or by someone else. Release it again.",
  "GR111:package_used": "This client package was released already. Release it again to make a new one.",
};
const SECTION_LISTS = new Set(["GR046", "GR101", "GR104", "GR105", "GR106", "GR114"]);

type MoveError = { code?: string; message?: string; hint?: string | null; details?: string | null };

export async function moveRefusal(supabase: Supabase, proposalId: number | null, error: MoveError): Promise<ActionError> {
  if (error.code === "42501") return fail(APPLICATION_NOT_FOUND);
  const hint = error.hint ?? "";
  if (error.code === "22023" && hint in NOTE_WORDS) return invalid({ note: NOTE_WORDS[hint]! });
  if (error.code === "22023" && hint in MOVE_WORDS) return fail(MOVE_WORDS[hint]!);
  const listed = (error.details ?? "").split(",").filter((x) => x !== "");
  if (error.code === "GR107" && hint === "links")
    return fail(`A budget line is no longer explained by the text (${listed.length} line${listed.length === 1 ? "" : "s"}). Link it again or note it, then confirm the budget again.`);
  if (`${error.code}:${hint}` in GUARD_WORDS) return fail(GUARD_WORDS[`${error.code}:${hint}`]!);
  if (error.code === "GR112" && listed.length > 0)
    return fail(`${CODE_MESSAGES.GR112} Still to cover: ${listed.map((k) => POINT_WORDS[k as PointKey] ?? k).join(" ")}`);
  if (error.code === "GR119" && listed.length > 0)
    return fail(`${CODE_MESSAGES.GR119} ${listed.length} item${listed.length === 1 ? " is" : "s are"} not ticked.`);
  if (error.code && SECTION_LISTS.has(error.code) && listed.length > 0 && proposalId !== null) {
    const sectionIds = listed.filter((x) => !x.startsWith("line:")).map((x) => Number(x.replace(/^section:/, "")));
    const lines = listed.filter((x) => x.startsWith("line:")).length; // T23-b: AI-derived budget lines (GR114, GR046)
    const { data } = sectionIds.length === 0 ? { data: [] }
      : await supabase.from("grant_proposal_sections").select("id, title").eq("proposal_id", proposalId).in("id", sectionIds);
    const titles = (data ?? []).map((s) => `"${s.title}"`);
    const parts = [titles.length === 0 ? "" : `${titles.length === 1 ? "Section" : "Sections"}: ${titles.join(", ")}.`, lines === 0 ? "" : `Budget lines: ${lines}.`];
    return fail([CODE_MESSAGES[error.code]!, ...parts].filter((x) => x !== "").join(" "));
  }
  return dbFailure(error, "move the grant writing stage");
}
