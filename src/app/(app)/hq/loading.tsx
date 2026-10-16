import { Bar, PageSkeleton, Rows, Tiles } from "@/components/page-skeleton";
import { INTROS } from "@/lib/page-intros";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads.
export default function Loading() {
  return (
    <PageSkeleton label="Agency HQ" title="Agency HQ" intro={INTROS.hq} meta className="gap-7">
      <Tiles />
      <div className="flex flex-col gap-3">
        <Bar className="h-6 w-24" />
        <Rows rows={6} />
      </div>
    </PageSkeleton>
  );
}
