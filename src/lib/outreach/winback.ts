// Task R6a-8 (lead engine spec rev 8 "Win-back audiences", Q9 decided yes by EN426; EN428 C15, C17): a client emails its own past customers
// who gave marketing consent; the rest are a call list. The presets are the spec's four [A], built on contacts_in_segment's derived fields
// (supabase/migrations/20261026222017_winback_segments.sql). A missing date never matches a day count (as for every field), so "no reply" means the
// customer wrote before but not lately. Starting a win-back is R6b-2's startWinback (src/lib/automation/winback-start.ts); its button is R6b-4's.
import type { SupabaseClient } from "@supabase/supabase-js";
import { row } from "@/lib/data/load";
import type { Database, Json } from "@/lib/database.types";
import { formatCount } from "@/lib/format";
import type { SegmentFilter } from "@/lib/segments/schema";

export type WinbackPreset = { key: string; name: string; does: string; filter: SegmentFilter };

export const WINBACK_PRESETS = [
  {
    key: "no_visit",
    name: "No visit in 18 months",
    does: "Customers whose last completed visit was more than 18 months ago.",
    filter: { all: [{ field: "last_visit_at", op: "older_than_days", value: 548 }] },
  },
  {
    key: "open_estimate",
    name: "Open estimate older than 30 days with no reply",
    does: "A deal still open after more than 30 days, from a customer who wrote to you before but not in the last 30 days.",
    filter: { all: [{ field: "open_deal_age_days", op: "gte", value: 31 }, { field: "last_inbound_at", op: "older_than_days", value: 30 }] },
  },
  {
    key: "lost",
    name: "Lost more than 90 days ago",
    does: "Customers whose last won deal closed more than 90 days ago.",
    filter: { all: [{ field: "last_won_at", op: "older_than_days", value: 90 }] },
  },
  {
    key: "no_reply",
    name: "No reply in 90 days",
    does: "Customers who wrote to you before but not in the last 90 days.",
    filter: { all: [{ field: "last_inbound_at", op: "older_than_days", value: 90 }] },
  },
] as const satisfies readonly WinbackPreset[];

export type WinbackSplit = { match: number; emailable: number; callList: number };

/** How many contacts the filter matches, how many can be emailed for marketing, and the call list (the rest), through the person's session. */
export async function winbackPreview(supabase: SupabaseClient<Database>, clientId: number, filter: SegmentFilter): Promise<WinbackSplit> {
  const split = row(await supabase.rpc("winback_preview", { p_client_id: clientId, p_filter: filter as unknown as Json }), "count the win-back audience") as {
    match: number;
    emailable: number;
    call_list: number;
  };
  return { match: split.match, emailable: split.emailable, callList: split.call_list };
}

/** "312 match. 87 can be emailed. 225 have no email permission (call list)." (the spec's words) */
export function previewSentence({ match, emailable, callList }: WinbackSplit): string {
  return `${formatCount(match)} ${match === 1 ? "matches" : "match"}. ${formatCount(emailable)} can be emailed. ${formatCount(callList)} ${callList === 1 ? "has" : "have"} no email permission (call list).`;
}
