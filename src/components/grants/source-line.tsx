import { sourceLineWords } from "@/lib/grants/search";

// Where a grant record comes from (spec §6, provenance): "From Grants.gov, retrieved Nov 13, 2026, 7:02 AM CST, last verified Nov 13, 2026",
// in the client's time zone; "Entered by staff on <date>" for a staff record; "Test data, loaded <date>" for test data, which never names a
// real source and is never verified (F4; fix round 1, Minor 2). `short`: the day only, for a list row.
export function SourceLine({ sourceKey, dataOrigin, retrievedAt, lastVerifiedAt, timeZone, short = false }: {
  sourceKey: string;
  dataOrigin: string;
  retrievedAt: string;
  lastVerifiedAt: string | null;
  timeZone: string;
  short?: boolean;
}) {
  return <>{sourceLineWords({ source_key: sourceKey, data_origin: dataOrigin, retrieved_at: retrievedAt, last_verified_at: lastVerifiedAt }, timeZone, short)}</>;
}
