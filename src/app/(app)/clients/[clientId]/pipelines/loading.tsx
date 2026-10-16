import { Bar, PageSkeleton } from "@/components/page-skeleton";
import { INTROS } from "@/lib/page-intros";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads.
export default function Loading() {
  return (
    <PageSkeleton label="deals" title="Deals" intro={INTROS.deals} actions className="gap-4">
      <div aria-hidden="true" className="flex items-center gap-5 border-b pb-3">
        <Bar className="h-4 w-20" />
        <Bar className="h-4 w-24" />
        <Bar className="ml-auto h-8 w-32" />
      </div>
      <div aria-hidden="true" className="flex gap-4 overflow-hidden">
        {[3, 2, 2, 1].map((cards, column) => (
          <div key={column} className="flex w-72 shrink-0 flex-col gap-3 rounded-lg bg-muted/40 p-3">
            <Bar className="h-4 w-28" />
            {Array.from({ length: cards }, (_, card) => (
              <div key={card} className="card flex h-24 flex-col gap-2 p-3">
                <Bar className="h-4 w-40" />
                <Bar className="h-3 w-24" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </PageSkeleton>
  );
}
