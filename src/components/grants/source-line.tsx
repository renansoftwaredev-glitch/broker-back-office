import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { httpsUrl, sourceLineWords } from "@/lib/grants/search";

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

// A source's own link: https only (pass httpsUrl's address), in a new tab, telling the other site nothing about this one
export function SourceLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2">
      {children}
      <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

// Foundation check P2: a deadline the approved requirement review states shows the review's quote of it and its official link (https only)
export function DeadlineCitation({ quote, url }: { quote: string; url: unknown }) {
  const link = httpsUrl(url);
  if (!quote.trim()) return null;
  return (
    <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
      The approved review quotes: “{quote}”{link && <> <SourceLink href={link}>Where it is stated</SourceLink></>}
    </p>
  );
}
