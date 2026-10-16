import { Block, PageSkeleton, Tiles } from "@/components/page-skeleton";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads.
// The page's title is a greeting by the client's own clock, which only the page knows: the menu's name for it stands in.
export default function Loading() {
  return (
    <PageSkeleton label="Home" title="Home" actions>
      <Tiles />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Block lines={6} />
        <Block lines={4} />
      </div>
    </PageSkeleton>
  );
}
