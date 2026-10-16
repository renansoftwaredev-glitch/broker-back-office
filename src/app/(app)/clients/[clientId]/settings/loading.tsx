import { Block, PartSkeleton } from "@/components/page-skeleton";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads.
// Inside the Settings layout, which keeps its header and menu: the tab's own part only.
export default function Loading() {
  return (
    <PartSkeleton label="settings">
      <Block lines={4} />
      <Block lines={3} />
    </PartSkeleton>
  );
}
