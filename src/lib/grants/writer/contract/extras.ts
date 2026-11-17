// Grant writer Phase 4 Task 2 (contract §3): the grant header the packet does not carry, read by Phase 4 itself, read-only, from
// grant_opportunities (Phase 2) under the member's session. Null means the funder does not state it. The applicant's name is not here: it is
// the confirmed legal_name fact of the packet (namesOf in refs.ts). Pure: unit tests and the seed script import it.
import { z } from "zod";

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
