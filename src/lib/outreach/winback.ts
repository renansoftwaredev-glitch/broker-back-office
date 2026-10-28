// Task R6a-8 (lead engine spec rev 8 "Win-back audiences", Q9 decided yes by EN426; EN428 C15, C17; fix round 1, EN455): a client emails its
// own past customers who gave marketing consent, calls the others it may call, and sees how many it can't reach. The presets are the spec's
// four [A] on contacts_in_segment's derived fields (supabase/migrations/20261027012626_winback_segments_fixes.sql). Each leaves out a customer
// with a visit booked or an open deal made inside its window (M4). Starting a win-back is R6b-2's startWinback; its button is R6b-4's.
import type { SupabaseClient } from "@supabase/supabase-js";
import { row } from "@/lib/data/load";
import type { Database, Json } from "@/lib/database.types";
import { formatCount } from "@/lib/format";
import type { SegmentFilter } from "@/lib/segments/schema";

export type WinbackPreset = { key: string; name: string; does: string; filter: SegmentFilter };

// no visit booked, and no open deal made in the last `days` days (a customer who is already coming back)
const notComingBack = (days: number) =>
  [
    { field: "next_visit_at", op: "is_empty" },
    { field: "last_open_deal_at", op: "older_than_days", value: days },
  ] as const;
const LEFT_OUT = "Anyone with a visit booked, or a deal made in that time and still open, is left out.";

export const WINBACK_PRESETS = [
  {
    key: "no_visit",
    name: "No visit in 18 months",
    does: `Customers whose last completed visit was more than 18 months ago. ${LEFT_OUT}`,
    filter: { all: [{ field: "last_visit_at", op: "older_than_days", value: 548 }, ...notComingBack(548)] },
  },
  {
    key: "open_deal",
    name: "Open deal older than 30 days with no reply",
    does: "Deals still open after more than 30 days, from customers you have not heard from in 30 days, or ever. An imported customer who never wrote counts from the day it was imported. Anyone with a visit booked or a newer open deal is left out.",
    filter: { all: [{ field: "open_deal_age_days", op: "gte", value: 31 }, { field: "days_since_heard", op: "gte", value: 31 }, ...notComingBack(30)] },
  },
  {
    key: "lost",
    name: "Lost more than 90 days ago",
    // Task R6b-4 (C230): a customer who won a deal after the loss came back, so is left out
    does: `Customers whose last lost deal closed more than 90 days ago and who have not won a deal since. ${LEFT_OUT}`,
    filter: { all: [{ field: "last_lost_at", op: "older_than_days", value: 90 }, { field: "won_after_lost", op: "eq", value: false }, ...notComingBack(90)] },
  },
  {
    key: "no_reply",
    name: "No reply in 90 days",
    does: `Customers you have not heard from in 90 days, counted from when they were added if they never wrote. An imported customer who never wrote counts from the day it was imported. ${LEFT_OUT}`,
    filter: { all: [{ field: "days_since_heard", op: "gte", value: 91 }, ...notComingBack(90)] },
  },
] as const satisfies readonly WinbackPreset[];

export type WinbackSplit = { match: number; emailable: number; callList: number; unreachable: number };

/** How many contacts the filter matches, how many can be emailed for marketing, how many of the rest can be called, and how many neither. */
export async function winbackPreview(supabase: SupabaseClient<Database>, clientId: number, filter: SegmentFilter): Promise<WinbackSplit> {
  const split = row(await supabase.rpc("winback_preview", { p_client_id: clientId, p_filter: filter as unknown as Json }), "count the win-back audience") as {
    match: number;
    emailable: number;
    call_list: number;
    unreachable: number;
  };
  return { match: split.match, emailable: split.emailable, callList: split.call_list, unreachable: split.unreachable };
}

/** "312 match. 87 can be emailed. 200 can be called (call list). 25 can't be reached by email or phone." */
export function previewSentence({ match, emailable, callList, unreachable }: WinbackSplit): string {
  return `${formatCount(match)} ${match === 1 ? "matches" : "match"}. ${formatCount(emailable)} can be emailed. ${formatCount(callList)} can be called (call list). ${formatCount(unreachable)} can't be reached by email or phone.`;
}

/** R6b-4 fix round 1 (EN467, B2): the running "Win-back, 2 emails" start of the client, if any (winback_running, through the person's session). */
export async function winbackRunning(supabase: SupabaseClient<Database>, clientId: number): Promise<{ workflowId: number; enrolled: number; startedAt: string } | null> {
  const { data, error } = await supabase.rpc("winback_running", { p_client_id: clientId });
  if (error) throw new Error(`could not read the running win-back (${error.code})`);
  const r = data as { workflow_id: number; enrolled: number; started_at: string } | null;
  return r ? { workflowId: r.workflow_id, enrolled: r.enrolled, startedAt: r.started_at } : null;
}
