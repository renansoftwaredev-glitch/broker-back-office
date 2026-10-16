import { PageSkeleton, Rows } from "@/components/page-skeleton";
import { PROGRAM_WORDS } from "@/lib/funding/lenders";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads.
export default function Loading() {
  return (
    <PageSkeleton label="programs" title="Programs" intro={PROGRAM_WORDS.intro} meta>
      <Rows rows={8} />
    </PageSkeleton>
  );
}
