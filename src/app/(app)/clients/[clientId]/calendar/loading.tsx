import { Bar, PageSkeleton } from "@/components/page-skeleton";

// Task 99's pattern: shown the moment the link is clicked, in the Calendar's own layout (the toolbar, the filters, the week's columns), while
// its data loads. No shimmer and no spinner.
export default function Loading() {
  return (
    <PageSkeleton label="the calendar" title="Calendar" actions>
      <div aria-hidden="true" className="card overflow-hidden p-0">
        <div className="flex items-center gap-2 px-4 py-3">
          <Bar className="h-8 w-16" />
          <Bar className="h-6 w-40" />
          <Bar className="ml-auto h-8 w-60 max-md:hidden" />
        </div>
        <div className="flex gap-2 border-y px-4 py-2.5">
          <Bar className="h-7 w-32" />
          <Bar className="h-7 w-28" />
          <Bar className="h-7 w-24 max-md:hidden" />
        </div>
        <div className="grid h-[28rem] grid-cols-[3.5rem_repeat(7,minmax(0,1fr))] max-md:grid-cols-1">
          <div className="max-md:hidden" />
          {Array.from({ length: 7 }, (_, i) => (
            <div key={i} className="border-l max-md:hidden" />
          ))}
          <div className="flex flex-col gap-3 p-4 md:hidden">
            {Array.from({ length: 4 }, (_, i) => (
              <Bar key={i} className="h-14 w-full" />
            ))}
          </div>
        </div>
      </div>
    </PageSkeleton>
  );
}
