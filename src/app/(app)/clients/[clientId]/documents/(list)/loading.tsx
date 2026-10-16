import { Filters, PageSkeleton, Rows } from "@/components/page-skeleton";
import { INTROS } from "@/lib/page-intros";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads.
export default function Loading() {
  return (
    <PageSkeleton label="documents" title="Documents" intro={INTROS.documents} actions>
      <Filters count={1} />
      <Rows rows={6} />
    </PageSkeleton>
  );
}
