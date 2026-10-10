import { LINK_COPY } from "@/lib/funding/link-copy";
import { comparisonRows, OFFER_WORDS as W, type OfferFigures } from "@/lib/funding/offers";

// The deal's offers side by side (Funding Task 25, spec §5.6): the lender's figures unchanged ("not stated" when missing) and one CRM
// figure, "Total cost (computed)", labelled as such. A wide table scrolls inside its own region, never the page.
export function OfferComparison({ offers }: { offers: { id: number; heading: string; figures: OfferFigures }[] }) {
  const rows = comparisonRows(offers.map((o) => o.figures));
  return (
    <div className="flex flex-col gap-2">
      <h3 id="offer-comparison" className="font-medium">
        {W.compare}
      </h3>
      {/* keyboard users scroll the region with the arrow keys once it has focus */}
      <div role="region" aria-labelledby="offer-comparison" tabIndex={0} className="max-w-full overflow-x-auto rounded-md border">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b">
              <th scope="col" className="p-2 font-medium">
                Figure
              </th>
              {offers.map((o) => (
                <th key={o.id} scope="col" className="p-2 font-medium">
                  {o.heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className="border-b last:border-b-0">
                <th scope="row" className="p-2 font-normal text-muted-foreground">
                  {row.label}
                </th>
                {row.values.map((value, i) => (
                  <td key={offers[i]!.id} className="p-2 break-words">
                    {value ?? LINK_COPY.notComputed}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="meta">{W.computedHint}</p>
    </div>
  );
}
