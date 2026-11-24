// Grant writer Phase 4 Task 2 (contract §3): the grant header the packet does not carry, read by Phase 4 itself, read-only, from
// grant_opportunities (Phase 2) under the member's session. Null means the funder does not state it. The applicant's name is not here: it is
// the confirmed legal_name fact of the packet (namesOf in refs.ts). No server-only import: unit tests and the seed script import it.
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/lib/database.types";

export const OpportunityHeaderV1 = z.strictObject({
  id: z.int(), // the grant's row id: must be the packet's application.opportunityId
  title: z.string().min(1).max(1000),
  opportunityNumber: z.string().min(1).max(200).nullable(),
  funderName: z.string().min(1).max(500).nullable(),
  officialUrl: z.url({ protocol: /^https$/ }).max(2000),
  awardFloorCents: z.int().min(0).nullable(),
  awardCeilingCents: z.int().min(0).nullable(),
  costSharing: z.boolean().nullable(),
  closeAt: z.iso.datetime({ offset: true }).nullable(),
  closeTz: z.string().min(1).max(100).nullable(),
  closeTimeBasis: z.enum(["stated", "source_default", "unknown"]),
  closeDateText: z.string().max(1000).nullable(),
  dataOrigin: z.enum(["live", "simulated", "fixture"]), // a second check that the packet is live (contract §3)
});
export type OpportunityHeaderV1 = z.infer<typeof OpportunityHeaderV1>;

const HEADER_COLUMNS = "id, title, opportunity_number, funder_name, official_url, award_floor_cents, award_ceiling_cents, cost_sharing, close_at, close_tz, close_time_basis, close_date_text, data_origin";

/** Task 26a (contract §3): the header of grant `opportunityId` as `db` (the member's session) reads it, each null column passed on as null
 *  ("not stated by the funder"). Null when the member reads no such grant (row-level security) or its record does not fit the header: the
 *  take is then blocked (GR100, contract §1 rule 4), never patched. It holds no applicantName: the applicant's name stays the packet's
 *  confirmed legal_name fact (namesOf), read where it is used, so the header and the packet can never name two applicants. */
export async function loadOpportunityHeader(db: SupabaseClient<Database>, opportunityId: number): Promise<OpportunityHeaderV1 | null> {
  const { data, error } = await db.from("grant_opportunities").select(HEADER_COLUMNS).eq("id", opportunityId).maybeSingle();
  if (error) throw new Error(`Could not read the grant (database error ${error.code ?? "unknown"})`);
  if (!data) return null;
  const header = OpportunityHeaderV1.safeParse({
    id: data.id, title: data.title, opportunityNumber: data.opportunity_number, funderName: data.funder_name, officialUrl: data.official_url,
    awardFloorCents: data.award_floor_cents, awardCeilingCents: data.award_ceiling_cents, costSharing: data.cost_sharing, closeAt: data.close_at,
    closeTz: data.close_tz, closeTimeBasis: data.close_time_basis, closeDateText: data.close_date_text, dataOrigin: data.data_origin,
  });
  return header.success ? header.data : null;
}
