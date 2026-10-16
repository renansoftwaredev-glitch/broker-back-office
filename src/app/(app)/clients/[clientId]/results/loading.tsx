import { Block, PageSkeleton, Tiles } from "@/components/page-skeleton";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads.
// The month in the page's sentence is the page's own: a placeholder line stands in.
export default function Loading() {
  return (
    <PageSkeleton label="results" title="Results" meta actions>
      <Tiles />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <Block lines={6} />
        <Block lines={4} />
      </div>
    </PageSkeleton>
  );
}
