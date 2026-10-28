// Task R6b-4 (lead engine spec rev 8 "The structured editor"; Screen decisions 2, 4, 6; carries C215, C222, C228): the review screens' rules,
// pure. Which queue holds a draft, a draft's check state in words, the Fact check's reasons by line, when a save may reuse the last Fact
// check, a run's email mode under the account's, and when Start win-back may start.
import { dayIn, formatCount } from "@/lib/format";

/**
 * Screen decision 2: a lead's first email that passed both checks and that no person edited is approved with its lead in Leads (Ready to
 * approve); every other draft is in To review: follow-ups (steps 2 and 3, the engine's), drafts a check flagged, drafts a person edited.
 * One draft is in exactly one queue.
 */
export const inToReview = (c: { step: number | null; passed: boolean; editedBy: string | null }): boolean => c.step !== 1 || !c.passed || c.editedBy !== null;

export type CheckState = "passed" | "rules" | "unsupported" | "pending";
/** A draft's state: passed (both checks, as the database computes it), the Rules check refused it, the Fact check did not support it, or the
 *  Fact check has not answered yet (never run, or could not run). */
export function checkState(c: { rules: string; fact: string | null; passed: boolean }): CheckState {
  if (c.rules !== "passed") return "rules";
  if (c.fact === "unsupported") return "unsupported";
  return c.passed ? "passed" : "pending";
}
export const STATE_WORDS: Record<CheckState, string> = {
  passed: "Checks passed",
  rules: "Rules check failed",
  unsupported: "Fact check: not supported",
  pending: "Second check pending",
};
export const PENDING_WORDS = "Can't approve yet: second check pending.";
export const NOTE_PENDING_WORDS = "Can't mark sent yet: second check pending."; // fix round 1 (EN467, B8): a note is marked sent, not approved
export const QUEUE_MAX = 200; // To review shows the oldest 200 waiting drafts, and says how many wait in all (fix round 1, B1)
// fix round 1, B4; merge gate (EN469, N3, N4): any bound fact no longer on the lead's sheet (a site check, a person's fact, a company fact)
export const STALE_WORDS = "Needs a fresh check: it quotes a fact that is out of date or no longer open.";

/** The Fact check's reasons by line: "Subject: …", "Sentence N: …" (to the row at N − 1), and the rest (the email as a whole). */
export function reasonLines(reasons: string[]): { subject: string[]; sentences: Map<number, string[]>; email: string[] } {
  const out = { subject: [] as string[], sentences: new Map<number, string[]>(), email: [] as string[] };
  for (const reason of reasons) {
    const sentence = /^Sentence (\d+): (.*)$/.exec(reason);
    const subject = /^Subject: (.*)$/.exec(reason);
    if (sentence && Number(sentence[1]) >= 1) {
      const at = Number(sentence[1]) - 1;
      out.sentences.set(at, [...(out.sentences.get(at) ?? []), sentence[2]!]);
    } else if (subject) out.subject.push(subject[1]!);
    else out.email.push(reason);
  }
  return out;
}

type FactOutcome = { result: "supported" | "unsupported"; reasons: string[] };
/**
 * C215, fix round 1 (EN467, B7): a save keeps the revision's Fact check answer, with no new call, only when the Fact check would read exactly
 * the same: the hash of its input (the sheet as passed and the rendered draft, fact-input.ts factInputSha256) matches. Only an answer is
 * kept: a check that never ran, could not run ("Check again") or has no input hash runs again.
 */
export function reusableFact(before: { inputSha: string | null; fact: string | null; reasons: string[] }, inputSha: string): FactOutcome | null {
  if (before.fact !== "supported" && before.fact !== "unsupported") return null;
  if (before.inputSha === null || before.inputSha !== inputSha) return null;
  return { result: before.fact, reasons: before.reasons };
}

export type EmailMode = "off" | "by_hand" | "automatic";
const MODES: EmailMode[] = ["off", "by_hand", "automatic"]; // lowest first
/** Screen decision 6 (C228): a run's mode is never above the account's; outbound_run_save caps it the same way. */
export const cappedMode = (account: EmailMode, run: EmailMode): EmailMode => MODES[Math.min(MODES.indexOf(account), MODES.indexOf(run))]!;
/** What New run says under the account's ceiling; nothing when every mode is open. */
export function modeCeilingWords(account: EmailMode): string | null {
  if (account === "off") return "This account's prospecting email is off in Settings, Sending, so every run's email is off.";
  if (account === "by_hand") return "This account's prospecting email is set to by hand in Settings, Sending, so a run can be by hand or off.";
  return null;
}

/**
 * B2, merge gate (EN469, N1): a running start in words, its day the client's (EN70). Worded on the server and passed down, so the server's
 * render and the browser's agree.
 */
export function runningWords(startedAt: string | null, enrolled: number, timeZone: string): string {
  const day = startedAt ? dayIn(startedAt, timeZone) : "earlier";
  return `Already running: started ${day} for ${formatCount(enrolled)} ${enrolled === 1 ? "customer" : "customers"}. Another can start when it finishes.`;
}

export const WINBACK_MAX = 10_000; // the database's start refuses more (WF005)
/** C222: Start win-back starts for 1 to 10,000 emailable customers; the screen says why not otherwise. */
export function winbackStart(emailable: number): { ok: boolean; why: string | null } {
  // fix round 1 (EN467, B13): the screen offers other audiences, not a way to narrow one
  if (emailable > WINBACK_MAX) return { ok: false, why: `${formatCount(emailable)} can be emailed. A win-back starts for ${formatCount(WINBACK_MAX)} or fewer: pick another audience.` };
  if (emailable < 1) return { ok: false, why: "Nobody in this audience can be emailed, so there is nothing to start." };
  return { ok: true, why: null };
}

/** How an approved prospecting email goes, said on To review (its run's mode decides which). */
export const SENDS_WORDS = "As its run sends: by hand in Sending today, or by itself in the send window, under the caps";

type RunSettings = {
  name: string; trades: string[]; coverage_plan: { areas?: unknown[] } | null; sources: string[]; weekly_target: number | null; min_strength: number; email_mode: string;
  daily_cap: number | null; workflow_id: number | null; calendar_id: number | null; ends_on: string | null; reviewers: string[] | null;
};
/**
 * Duplicate run (spec "How a run moves", Done: "reuses settings"; carry C231; fix round 1, EN467 B6, Q2): a new draft (no id, so a new run;
 * never its leads, state or place in the plan) with the run's settings and reviewers, its mode under the account's, its name marked as a
 * copy, and no end day that has already come (`today`, the account's day).
 */
export function duplicateDraft(run: RunSettings, ceiling: EmailMode, today: string) {
  return {
    id: null, name: `${run.name} (copy)`.slice(0, 100), trades: [...run.trades], areas: [...(run.coverage_plan?.areas ?? [])], sources: [...run.sources],
    weeklyTarget: run.weekly_target, minStrength: run.min_strength, emailMode: cappedMode(ceiling, run.email_mode as EmailMode), dailyCap: run.daily_cap,
    workflowId: run.workflow_id, calendarId: run.calendar_id, endsOn: run.ends_on && run.ends_on > today ? run.ends_on : null, reviewers: [...(run.reviewers ?? [])],
  };
}
