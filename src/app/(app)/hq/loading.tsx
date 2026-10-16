import { Bar, Block, PageSkeleton, Rows, Tiles } from "@/components/page-skeleton";
import { INTROS } from "@/lib/page-intros";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads.
export default function Loading() {
  return (
    <PageSkeleton label="Agency HQ" title="Agency HQ" intro={INTROS.hq} meta className="gap-7">
      {/* "Needs you" sits above the numbers, as on the page (review m1) */}
      <div className="flex flex-col gap-3">
        <Bar className="h-6 w-28" />
        <Block lines={1} />
      </div>
      <Tiles />
      <div className="flex flex-col gap-3">
        <Bar className="h-6 w-24" />
        <Rows rows={6} />
      </div>
    </PageSkeleton>
  );
}
