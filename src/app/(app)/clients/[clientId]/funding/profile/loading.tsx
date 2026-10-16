import { Block, PageSkeleton } from "@/components/page-skeleton";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads.
export default function Loading() {
  return (
    <PageSkeleton label="the broker profile" title="Broker profile" intro={null}>
      <Block lines={2} />
      <Block lines={6} />
      <Block lines={4} />
    </PageSkeleton>
  );
}
