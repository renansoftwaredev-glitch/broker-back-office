// Task RXc-2 (spec rx-receptionist-spec.md §8.4 note_gap, §8.6, §8.7, §15.6): noting a question the receptionist or Auto-pilot could not
// answer. One writer for every source: a call's note_gap and its handover when the model gave no answer (tools.ts), Auto-pilot's handover for
// "unsure" (autopilot.ts), web chat later (RXd-3a/3b). The words are masked here, before they are stored: the sensitive-number check (cards,
// SSNs), maskVoice, then any run of 3 or more digits and number words mixed ("4 two 4 two ..."), each reading every script's digits (C119;
// fix round 1, EN542 I1), so no card or phone number is kept in full; one line, at most 300 characters, counted and cut as whole characters
// (EN542 m1). A text's words (a burst, oldest first) keep their end, the newest, when cut; a call's their start (EN542 m2). The database's
// definer (below, the only place it is named) checks where the question came from, refuses a run of 3 or more digits in any script as well,
// groups the same question and counts it. A gap is a side write: this never throws, and a refusal comes back as its code for the caller's log.
import { stripSensitive } from "@/lib/funding/sensitive";
import type { ScopedDb } from "@/lib/sync/scoped-db";
import { maskVoice } from "./numbers";

export const GAP_QUESTION_MAX = 300; // the database's (receptionist_gaps.question)

const UNIT = "(?:\\p{Nd}|\\b(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\\b)";
const MIXED_RUN = new RegExp(`${UNIT}(?:[\\s,.-]*${UNIT}){2,}`, "giu");

/**
 * A gap's words as they are stored: masked (§8.7), one line, at most 300 characters (code points, as the database counts them), cut keeping
 * the start or, for `keep` "end", the end; null when nothing is left.
 */
export function gapQuestion(text: string, keep: "start" | "end" = "start"): string | null {
  const words = maskVoice(stripSensitive(text, "[number]").text).replace(MIXED_RUN, "[number]").replace(/[\p{Cc}\s]+/gu, " ").trim();
  if (!words) return null;
  const chars = Array.from(words);
  if (chars.length <= GAP_QUESTION_MAX) return words;
  return keep === "end"
    ? `…${chars.slice(1 - GAP_QUESTION_MAX).join("").trimStart()}`
    : `${chars.slice(0, GAP_QUESTION_MAX - 1).join("").trimEnd()}…`;
}

/** Where a gap's words came from: a call's session with its socket's generation (C288, NI1), or a text the client received. */
export type GapSource = { source: "voice"; sessionId: string; gen: number } | { source: "autopilot" | "chat"; messageId: number };

/** Notes a question one source could not answer, through the client's scopedDb. Never throws. */
export async function noteGap(db: ScopedDb, words: string, from: GapSource): Promise<{ ok: true } | { ok: false; code: string }> {
  const voice = from.source === "voice";
  const question = gapQuestion(words, voice ? "start" : "end");
  if (question === null) return { ok: true };
  try {
    const { error } = await db.rpc("receptionist_gap_add", {
      p_source: from.source,
      p_question: question,
      // the generated types call every argument non-null; a call's gap names no text, a text's no session
      p_session: (voice ? from.sessionId : null) as string,
      p_gen: (voice ? from.gen : null) as number,
      p_message_id: (voice ? null : from.messageId) as number,
    });
    if (!error) return { ok: true };
    return { ok: false, code: /^RC\d{3}$/.test(error.code ?? "") ? error.code! : "db_error" };
  } catch {
    return { ok: false, code: "db_error" };
  }
}
