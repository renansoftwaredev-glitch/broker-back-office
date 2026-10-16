import { Block, PageSkeleton, Rows, Tiles } from "@/components/page-skeleton";
import { INTROS } from "@/lib/page-intros";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads.
export default function Loading() {
  return (
    <PageSkeleton label="Funding HQ" title="Funding HQ" intro={INTROS.fundingHq} meta actions>
      <Block lines={3} />
      <Tiles />
      <Rows rows={5} />
    </PageSkeleton>
  );
}
