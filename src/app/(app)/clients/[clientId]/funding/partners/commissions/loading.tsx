import { Block, PageSkeleton } from "@/components/page-skeleton";
import { INTROS } from "@/lib/page-intros";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads.
export default function Loading() {
  return (
    <PageSkeleton label="commissions" title="Commissions" intro={INTROS.commissions} back="Partners">
      <div className="flex max-w-6xl flex-col gap-6">
        <Block lines={4} />
        <Block lines={3} />
      </div>
    </PageSkeleton>
  );
}
