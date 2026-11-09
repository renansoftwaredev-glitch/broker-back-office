import { Block, PageSkeleton, Rows } from "@/components/page-skeleton";
import { INTROS } from "@/lib/page-intros";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads. F1-9: the headline card with the
// route, Needs you, then the scorecard.
export default function Loading() {
  return (
    <PageSkeleton label="Funding HQ" title="Funding HQ" intro={INTROS.fundingHq} meta actions>
      <Block lines={5} />
      <Rows rows={3} />
      <Block lines={4} />
    </PageSkeleton>
  );
}
