import { CircleAlert } from "lucide-react";
import { DataList } from "@/components/ui/data-list";
import { parseId } from "@/lib/data/load";
import { type CompanyFact, CompanyFactError, loadCompanyFacts } from "@/lib/outreach/company-facts";

export const metadata = { title: "Data sources" };

// Settings → Prospecting → Data sources (Task R6a-7; lead engine spec rev 8 "Sources", "Data", Screen decisions 1 and 14; Ruling EN458): the
// one page that names the data's providers (every other prospecting screen says "Open map data" and "State licence records"), what each is
// used for, the credits its licence asks for, and the company facts outreach emails may state about Trifecta (company-facts.ts, read-only:
// changing one is a code change with its confirmation). Free sources only: paid contact data and its provider join this page with R6a-9
// (carry C229). Trifecta's own account only (layout.tsx).

type Source = { name: string; what: string; use: string; credit: string };
const SOURCES: Source[] = [
  {
    name: "Overture Maps Foundation, Overture Places",
    what: "Open map data: local businesses with their category, address, phone and website. Imported monthly for each run's areas and trades.",
    use: "Finds businesses. Each one is confirmed against its own website before it becomes a lead; nothing is shared outside Trifecta's own account.",
    credit: "CDLA Permissive 2.0, with ODbL for rows from OpenStreetMap. Shown where the data shows: \"Data from Meta, Microsoft, Foursquare and others\" (each row's own sources), and \"© OpenStreetMap contributors\".",
  },
  {
    name: "Florida Department of Business and Professional Regulation (DBPR)",
    what: "State licence records: certified and registered contractors (construction and electrical). Imported weekly.",
    use: "Confirms a licence only: a licence number on the business's own site, or its phone, matching the record. No match never drops a business.",
    credit: "Public records of the State of Florida.",
  },
  {
    name: "Texas State Board of Plumbing Examiners (TSBPE) and Texas Department of Licensing and Regulation (TDLR)",
    what: "State licence records for plumbers, air conditioning and electrical contractors. Imported weekly, kept current.",
    use: "Used only once Texas prospecting is turned on with Trifecta's Texas registration or counsel's written confirmation.",
    credit: "Public records of the State of Texas.",
  },
  {
    name: "Google Places",
    what: "A business's listing on Google Maps: rating, reviews and hours, read live when a person presses Show on Google on a lead.",
    use: "Shown live and never saved, never in a fact or an email. Only the place's ID is kept, to show it again.",
    credit: "\"Google Maps\", shown with the live view.",
  },
];

const FACT_NAMES: Record<string, string> = { company_name: "The sending name" };
const factName = (id: string) =>
  FACT_NAMES[id] ?? (id.startsWith("serves_trade_area:") ? `Serves ${id.split(":").slice(1).join(" in ")}` : id.startsWith("offers:") ? `Offers ${id.slice(7)}` : id);

export default async function DataSourcesPage({ params }: PageProps<"/clients/[clientId]/settings/data-sources">) {
  parseId((await params).clientId);
  let facts: CompanyFact[] = [];
  let restricted: string | null = null;
  try {
    facts = loadCompanyFacts(new Date());
  } catch (error) {
    if (!(error instanceof CompanyFactError)) throw error;
    restricted = "The sending name has a word prospecting email never uses, so no prospecting email can be written or sent. Change it in the code's company facts.";
  }
  return (
    <section aria-labelledby="sources-title" className="flex min-w-0 flex-col gap-5">
      <div className="min-w-0">
        <h2 id="sources-title" className="font-heading text-[1.375rem] leading-[1.875rem] font-semibold tracking-[-0.008em]">
          Data sources
        </h2>
        <p className="mt-1 max-w-[62ch] text-[0.9375rem] leading-6 text-muted-foreground">
          Where prospecting data comes from, what each source may be used for, and what emails may say about Trifecta. The other prospecting screens
          name these sources by what they are, not by who provides them.
        </p>
      </div>

      <section aria-labelledby="free-title" className="card flex min-w-0 flex-col">
        <div className="px-5 pt-4 pb-3 max-md:px-4">
          <h3 id="free-title" className="section-title">Free sources</h3>
          <p className="meta max-w-prose">Every run uses these. Nothing is bought from them.</p>
        </div>
        <ul aria-labelledby="free-title" className="flex flex-col divide-y border-t">
          {SOURCES.map((s) => (
            <li key={s.name} className="flex min-w-0 flex-col gap-1 px-5 py-3 max-md:px-4">
              <p className="font-medium [overflow-wrap:anywhere]">{s.name}</p>
              <p className="text-sm">{s.what}</p>
              <p className="meta">{s.use}</p>
              <p className="meta">
                <span className="font-medium text-foreground">Licence and credit:</span> {s.credit}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="facts-title" className="flex min-w-0 flex-col gap-2">
        <div>
          <h3 id="facts-title" className="section-title">Company facts</h3>
          <p className="meta max-w-prose">
            The only claims an email may make about Trifecta. Each has its source, who confirmed it and until when; changing one is a change to the code.
          </p>
        </div>
        {restricted && (
          <p role="alert" className="card flex max-w-3xl items-start gap-2 p-4 text-sm font-medium text-destructive">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {restricted}
          </p>
        )}
        <DataList
          caption="Company facts"
          rows={facts}
          rowKey={(f) => f.id}
          columns={[
            { header: "Fact", cell: (f) => factName(f.id), phone: "title" },
            { header: "What emails may say", cell: (f) => f.value, phone: "aside" },
            { header: "Source", cell: (f) => f.source, phone: "meta" },
            { header: "Confirmed", cell: (f) => `${f.confirmedBy}, ${f.confirmedOn}`, phone: "meta" },
            { header: "Until", cell: (f) => f.expiresOn ?? "No end date", phone: "below" },
          ]}
        />
      </section>
    </section>
  );
}
