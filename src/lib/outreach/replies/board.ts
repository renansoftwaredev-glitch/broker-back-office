// Task R6d-1 (lead engine spec rev 8 R6d; the approved mock design/mocks/r6/replies.html): the Replies board's rules, pure. Where a prospect's
// newest reply belongs (Needs you: a positive reply or one not labelled yet, until a person answered or a call is booked; Waiting on them: an
// answer went, or they asked us to write later; Booked; Closed: every other label), and the clock of the "yes" flow: a person's answer within 2
// business hours [A] of Trifecta's own business hours and zone (the account's own hours; with none set, 2 hours from the reply).
import { type ClosedDay, type HoursRange, hoursState } from "@/lib/conversations/hours";

export type BoardGroup = "needs" | "waiting" | "booked" | "closed";
type Label = "interested" | "wants_time" | "question" | "not_now" | "not_interested" | "wrong_person" | "out_of_office" | "auto_reply" | "spam" | "stop";

const ANSWER_WITHIN_MS = 2 * 3_600_000; // [A] spec R6d: 2 business hours

/**
 * The group of a prospect's newest reply: its label, whether an answer went to them after it, and whether a call was booked after it. Fix
 * round (EN479 I3): a "not now" reply whose day has come (waitCame) needs a person's answer too, until they wrote or a call is booked.
 */
export function groupOf(label: Label | null, after: { answered: boolean; booked: boolean; waitCame?: boolean }): BoardGroup {
  if (label === null || label === "interested" || label === "wants_time" || label === "question" || (label === "not_now" && after.waitCame)) {
    return after.booked ? "booked" : after.answered ? "waiting" : "needs";
  }
  return label === "not_now" ? "waiting" : "closed";
}

/** When a person's answer is due: 2 hours of open business hours after the reply (closed days skipped); 2 hours flat when no hours are set. */
export function answerDue(receivedAt: Date, hours: HoursRange[], closed: ClosedDay[], timeZone: string): Date {
  let at = receivedAt.getTime();
  let left = ANSWER_WITHIN_MS;
  // ponytail: one open range a step, at most 60 (a month of two-range weekdays); hours that never open fall back to the flat 2 hours
  for (let step = 0; step < 60 && hours.length > 0; step++) {
    const state = hoursState({ hours, closed, timeZone, now: new Date(at) });
    if (state.open && state.closesAt) {
      const closes = Date.parse(state.closesAt);
      if (closes - at >= left) return new Date(at + left);
      left -= closes - at;
      at = closes;
    } else if (state.opensAt) at = Date.parse(state.opensAt);
    else break;
  }
  return new Date(at + left);
}

/** The clock's words: "1 h 05 min left", "40 min left", or past. */
export function clockWords(due: Date, now: Date): { text: string; late: boolean } {
  const minutes = Math.ceil((due.getTime() - now.getTime()) / 60_000);
  if (minutes <= 0) return { text: "Past 2 business hours", late: true };
  if (minutes < 60) return { text: `${minutes} min left`, late: false };
  return { text: `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min left`, late: false };
}

/** The board's first line: how many replies need an answer, and how many are past the 2 business hours. */
export function needsLine(needs: number, late: number): string {
  if (needs === 0) return "No reply needs an answer now.";
  const head = needs === 1 ? "1 reply needs an answer." : `${needs} replies need an answer.`;
  return `${head} The aim is a person's answer within 2 business hours${late === 0 ? "." : `; ${late} ${late === 1 ? "is" : "are"} past it.`}`;
}
