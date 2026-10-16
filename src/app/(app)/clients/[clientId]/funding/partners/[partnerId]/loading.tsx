import { Block, PageSkeleton } from "@/components/page-skeleton";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads.
// The partner's name is the page's title, which only the page knows: "Partner" stands in.
export default function Loading() {
  return (
    <PageSkeleton label="the partner" title="Partner" back="Partners">
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Block lines={4} />
        <Block lines={6} />
      </div>
    </PageSkeleton>
  );
}
