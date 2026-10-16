import { Block, PageSkeleton } from "@/components/page-skeleton";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads.
// The contact's name is the page's title, which only the page knows: "Contact" stands in.
export default function Loading() {
  return (
    <PageSkeleton label="the contact" title="Contact" back="Contacts">
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-[22rem_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Block lines={6} />
          <Block lines={2} />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <Block lines={8} />
          <Block lines={3} />
        </div>
      </div>
    </PageSkeleton>
  );
}
