import { Bar, Block, PageSkeleton } from "@/components/page-skeleton";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads.
// The deal's name is the page's title, which only the page knows: "Deal" stands in.
export default function Loading() {
  return (
    <PageSkeleton label="the deal" title="Deal" back="Deals">
      <Bar className="h-10 w-full" />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          <Block lines={6} />
          <Block lines={2} />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <Block lines={3} />
          <Block lines={4} />
        </div>
      </div>
    </PageSkeleton>
  );
}
