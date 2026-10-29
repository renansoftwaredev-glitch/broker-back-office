// Task R6e-1 (lead engine spec rev 8 "Weekly grading": steps with at least 100 sends [A]; the plan's job table: grading, weekly; EN428 C13):
// once a week, per running or paused prospecting run of Trifecta's own account, each step's emails with and without each library phrase
// (outreach_grading_read). A phrase whose emails got replies less than half as often as the same step's emails without it, each side with at
// least 100 sends and the side without with at least 3 replies [A], is proposed as a side-by-side change: the step's newest email with it,
// and the same email without its sentence. An owner or admin uses it (the run's emails on that step leave the phrase out) or ignores it on
// Results; either way it is never proposed again (outreach_suggestion_add). Greetings and closings are never proposed. Mondays, 7:15 to 7:29
// in New York (after the gates). Fix round (EN488): each side is within one hook, the leads whose first email leads with the same finding (M4,
// ruled); the words quote the phrase as the email said it (M2); the week is read once (outreach_grading_week_take, M10).
// Task R6f-2 (carry C263): an offer is compared only within emails that state one of the findings it answers, on both sides (the read is
// told each offer's findings, GRADED_OFFERS); a phrase a lead could take or not for a reason other than its findings (the sender's or the
// area's introduction, a follow-up of an earlier send or a colleague's) is never graded.
import { DbError } from "@/lib/automation/errors";
import type { Json } from "@/lib/database.types";
import { localDate } from "@/lib/time";
import { scopedDb } from "@/lib/sync/scoped-db";
import { failureCode } from "@/lib/sync/worker";
import { HOOK_WORDS } from "../lead-words";
import { PHRASES, phraseOf } from "../phrases";
import { phraseText } from "../structure";
import { HEALTH_ZONE } from "./health";
import type { Admin, Job } from "./index";

export const GRADE_MIN_SENDS = 100; // [A] spec: a step, and each side of a phrase, with at least 100 sends
export const GRADE_MIN_REPLIES = 3; // [A] the side without the phrase needs this many replies
export const GRADE_RATIO = 2; // [A] the side without replies at least twice as often

/** C263: each offer phrase and the finding keys it answers, as the library has them (the read compares an offer within those emails). */
export const GRADED_OFFERS: Record<string, string[]> = Object.fromEntries(
  Object.entries(PHRASES).flatMap(([id, p]) => (p.answers ? [[id, [...p.answers]]] : [])),
);
// C263: available by the sender (intro: their own name; intro_local: the area the run serves) or by an earlier send (`later`), not by findings
const NOT_GRADED = new Set(["intro", "intro_local"]);

const LOCAL = new Intl.DateTimeFormat("en-US", { timeZone: HEALTH_ZONE, weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" });

/** Whether `now` is the grading time: Monday, 7:15 to 7:29 in New York. */
export function gradingDue(now: Date): boolean {
  const parts = Object.fromEntries(LOCAL.formatToParts(now).map((p) => [p.type, p.value]));
  return parts.weekday === "Mon" && Number(parts.hour) === 7 && Number(parts.minute) >= 15 && Number(parts.minute) < 30;
}

export type GradingRow = {
  client_id: number; run_id: number; step: number; hook: string; sends: number; replies: number; phrase: string; with_sends: number; with_replies: number;
  sample_body: string | null; sample_structure: Json;
};
export type Suggestion = {
  clientId: number; runId: number; step: number; phrase: string; now: string; suggested: string; words: string;
  counts: { sends: number; replies: number; with_sends: number; with_replies: number; without_sends: number; without_replies: number };
};

const pct = (n: number, of: number) => `${((n / of) * 100).toFixed(1)}%`;
const replies = (n: number) => `${n.toLocaleString("en-US")} repl${n === 1 ? "y" : "ies"}`;

// The sample email without the phrase's sentence (its rendered words cut out with the space or blank line beside them) and those words;
// null when the sample does not hold them
function without(body: string, structure: Json, phrase: string): { suggested: string; text: string } | null {
  const sentences = (structure as { sentences?: unknown[] } | null)?.sentences;
  const sentence = (Array.isArray(sentences) ? sentences : []).find((s): s is { phrase: string; slots: { name: string; value: string }[] } =>
    typeof s === "object" && s !== null && (s as { phrase?: unknown }).phrase === phrase && Array.isArray((s as { slots?: unknown }).slots));
  if (!sentence) return null;
  const text = phraseText(sentence).normalize("NFC");
  if (!text) return null;
  for (const cut of [` ${text}`, `${text} `, `\n\n${text}`, `${text}\n\n`, text]) if (body.includes(cut)) return { suggested: body.replace(cut, ""), text };
  return null;
}
const hookWords = (hook: string) => (HOOK_WORDS[hook] ?? hook).replace(/^./, (c) => c.toLowerCase());

/** The week's proposals from the read's rows (pure). */
export function suggestionsOf(rows: GradingRow[]): Suggestion[] {
  return rows.flatMap((r): Suggestion[] => {
    const phrase = phraseOf(r.phrase);
    if (!phrase || phrase.greeting || phrase.closing || phrase.later || NOT_GRADED.has(r.phrase) || r.sample_body === null) return [];
    const withoutSends = r.sends - r.with_sends;
    const withoutReplies = r.replies - r.with_replies;
    // each side with 100 sends (so the step has at least 200, past the spec's 100)
    if (r.with_sends < GRADE_MIN_SENDS || withoutSends < GRADE_MIN_SENDS || withoutReplies < GRADE_MIN_REPLIES) return [];
    // the side without replies at least GRADE_RATIO times as often (cross-multiplied: no division)
    if (withoutReplies * r.with_sends < GRADE_RATIO * r.with_replies * withoutSends) return [];
    const cut = without(r.sample_body, r.sample_structure, r.phrase);
    if (cut === null) return [];
    return [{
      clientId: r.client_id, runId: r.run_id, step: r.step, phrase: r.phrase, now: r.sample_body, suggested: cut.suggested,
      counts: { sends: r.sends, replies: r.replies, with_sends: r.with_sends, with_replies: r.with_replies, without_sends: withoutSends, without_replies: withoutReplies },
      words: `To leads whose first email leads with ${hookWords(r.hook)}: email ${r.step} with "${cut.text}" got ${replies(r.with_replies)} in ` +
        `${r.with_sends.toLocaleString("en-US")} sends (${pct(r.with_replies, r.with_sends)}); without it, ${withoutReplies.toLocaleString("en-US")} in ` +
        `${withoutSends.toLocaleString("en-US")} (${pct(withoutReplies, withoutSends)}). Try email ${r.step} without it.`,
    }];
  });
}

export async function grade(admin: Admin, now: Date): Promise<{ proposed: number; failed: number; read?: false }> {
  const report = { proposed: 0, failed: 0 };
  const week = localDate(now, HEALTH_ZONE);
  // fix round (EN488 M10): the week is graded once; a later due minute reads nothing. Fix round 2 (EN489): a read that fails lets go of the
  // week, so the next due minute reads again (a suggestion is never proposed twice)
  const { data: first, error: weekError } = await admin.rpc("outreach_grading_week_take", { p_week: week });
  if (weekError) throw new DbError("mark the week graded", weekError.code);
  if (!first) return { ...report, read: false };
  const { data, error } = await admin.rpc("outreach_grading_read", { p_answers: GRADED_OFFERS });
  if (error) {
    const { error: releaseError } = await admin.rpc("outreach_grading_week_release", { p_week: week });
    if (releaseError) console.error("grading week not let go", { code: failureCode(new DbError("let go of the week", releaseError.code)) });
    throw new DbError("read the grading counts", error.code);
  }
  for (const s of suggestionsOf((data ?? []) as GradingRow[])) {
    const { data: added, error: addError } = await scopedDb(admin, s.clientId).rpc("outreach_suggestion_add", {
      p_run_id: s.runId, p_step: s.step, p_phrase: s.phrase, p_counts: { ...s.counts, words: s.words } as Json, p_now: s.now, p_suggested: s.suggested, p_week: week,
    });
    if (addError) {
      report.failed++;
      console.error("grading suggestion failed", { code: failureCode(new DbError("add a suggestion", addError.code)), clientId: s.clientId, runId: s.runId });
      continue;
    }
    if (added) report.proposed++;
  }
  return report;
}

export const gradingJob: Job = {
  due: async (now) => gradingDue(now),
  run: async (admin, now) => grade(admin, now),
};
