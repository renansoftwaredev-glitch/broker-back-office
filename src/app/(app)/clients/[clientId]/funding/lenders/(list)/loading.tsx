import { Filters, PageSkeleton, Rows } from "@/components/page-skeleton";
import { INTROS } from "@/lib/page-intros";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads.
export default function Loading() {
  return (
    <PageSkeleton label="lenders" title="Lenders" intro={INTROS.lenders}>
      <Filters count={2} />
      <Rows rows={8} />
    </PageSkeleton>
  );
}
