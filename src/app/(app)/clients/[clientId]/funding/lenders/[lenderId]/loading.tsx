import { Block, PageSkeleton } from "@/components/page-skeleton";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads.
// The lender's name is the page's title, which only the page knows: "Lender" stands in.
export default function Loading() {
  return (
    <PageSkeleton label="the lender" title="Lender" back="Lenders">
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-2">
        <Block lines={6} />
        <Block lines={4} />
      </div>
    </PageSkeleton>
  );
}
