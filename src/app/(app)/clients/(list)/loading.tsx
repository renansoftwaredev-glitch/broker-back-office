import { PageSkeleton, Rows } from "@/components/page-skeleton";
import { INTROS } from "@/lib/page-intros";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads.
export default function Loading() {
  return (
    <PageSkeleton label="clients" title="Clients" intro={INTROS.clients} actions>
      <Rows rows={6} />
    </PageSkeleton>
  );
}
