// Task R6a-6 (spec "Evidence tiers", Screen decision 9): after a missed test call, a call in from the business's main line to our number
// within 48 clock hours [A] (nights, weekends and a clock change included, so the sentence "within 48 hours" is literally true) marks
// "called back"; none by then marks `no_callback`. A call back from the owner's cell does not show, which is why the sentence never says
// "you never called back". The callback job (jobs/callback.ts) applies this to each watched test call.
import { CALLBACK_WINDOW_HOURS } from "@/lib/business-audit/thresholds";

/** A call of the client with the number at the other end: the caller for a call in (null when withheld), as its last 10 digits. */
export type CallRow = { direction: string; phone10: string | null; at: string };
export type CallbackState = "called_back" | "no_callback" | "watching";

/** The end of the watch: the test call plus 48 clock hours. */
export const callbackWatchEndsAt = (placedAt: Date): Date => new Date(placedAt.getTime() + CALLBACK_WINDOW_HOURS * 3_600_000);

type Lead = { phone10: string; testCallAt: Date };

/** The first call in from the lead's main line after the test call and by the watch's end, or null. */
export function callBack(calls: CallRow[], lead: Lead): CallRow | null {
  const from = lead.testCallAt.getTime();
  const until = callbackWatchEndsAt(lead.testCallAt).getTime();
  const back = calls.filter((c) => c.direction === "in" && c.phone10 === lead.phone10 && Date.parse(c.at) > from && Date.parse(c.at) <= until);
  return back.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0] ?? null;
}

/** Whether the lead's main line called back after the test call and by the watch's end; else still watching, or no call back once it ended. */
export function classifyCallback(calls: CallRow[], lead: Lead, now = new Date()): CallbackState {
  if (callBack(calls, lead)) return "called_back";
  return now.getTime() >= callbackWatchEndsAt(lead.testCallAt).getTime() ? "no_callback" : "watching";
}
