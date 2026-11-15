import { dayIn, formatDateTime } from "@/lib/format";
import { sourceName } from "@/lib/grants/search";

// Where a grant record comes from (spec §6, provenance): "From Grants.gov, retrieved Nov 13, 2026, 7:02 AM CST, last verified Nov 13, 2026",
// in the client's time zone. `short`: the day only, for a list row. Test data is never verified (F4), so it never says so.
export function SourceLine({ sourceKey, retrievedAt, lastVerifiedAt, timeZone, short = false }: {
  sourceKey: string;
  retrievedAt: string;
  lastVerifiedAt: string | null;
  timeZone: string;
  short?: boolean;
}) {
  const when = short ? dayIn(retrievedAt, timeZone) : formatDateTime(retrievedAt, timeZone);
  const from = sourceKey === "staff" ? `Entered by staff, ${when}` : `From ${sourceName(sourceKey)}, retrieved ${when}`;
  return <>{lastVerifiedAt ? `${from}, last verified ${dayIn(lastVerifiedAt, timeZone)}` : from}</>;
}
