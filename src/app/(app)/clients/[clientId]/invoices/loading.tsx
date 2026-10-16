import { Bar, Filters, PageSkeleton, Rows, Tiles } from "@/components/page-skeleton";
import { INTROS } from "@/lib/page-intros";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads.
export default function Loading() {
  return (
    <PageSkeleton label="payments" title="Payments" intro={INTROS.payments} actions>
      <div className="flex flex-col gap-2">
        <Bar className="h-6 w-24" />
        <Tiles />
        <Bar className="h-3 w-96 max-w-full" />
      </div>
      <Filters count={4} />
      <Rows rows={6} />
    </PageSkeleton>
  );
}
