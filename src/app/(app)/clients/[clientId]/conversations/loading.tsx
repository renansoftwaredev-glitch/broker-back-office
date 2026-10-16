import { Bar, PageSkeleton } from "@/components/page-skeleton";
import { INTRO } from "@/lib/conversations/words";

// Task 99's pattern: shown the moment the link is clicked, in the inbox's own layout (the list's tabs and rows, the thread's box), while
// its data loads. No shimmer and no spinner.
export default function Loading() {
  return (
    <PageSkeleton label="the conversations" title="Conversations" intro={INTRO}>
      <div aria-hidden="true" className="card grid overflow-hidden md:h-[calc(100dvh-15rem)] md:min-h-[32rem] md:grid-cols-[18rem_minmax(0,1fr)] lg:grid-cols-[21rem_minmax(0,1fr)] xl:grid-cols-[22rem_minmax(0,1fr)_19rem]">
        <div className="flex flex-col">
          <div className="flex h-11 items-center gap-5 border-b px-4">
            <Bar className="h-3 w-12" />
            <Bar className="h-3 w-20" />
            <Bar className="h-3 w-10" />
          </div>
          <div className="flex flex-col gap-2.5 border-b px-4 py-3">
            <Bar className="h-9 w-full" />
            <Bar className="h-7 w-56" />
          </div>
          {Array.from({ length: 7 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 border-b px-4 py-3">
              <Bar className="size-9 rounded-full" />
              <span className="flex flex-1 flex-col gap-1.5">
                <Bar className="h-3.5 w-32" />
                <Bar className="h-3 w-full" />
              </span>
            </div>
          ))}
        </div>
        <div className="hidden border-l md:block" />
        <div className="hidden border-l xl:block" />
      </div>
    </PageSkeleton>
  );
}
