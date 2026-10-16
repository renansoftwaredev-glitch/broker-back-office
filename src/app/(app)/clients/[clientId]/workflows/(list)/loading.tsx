import { Bar, PageSkeleton, Rows } from "@/components/page-skeleton";
import { INTROS } from "@/lib/page-intros";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads. Folders beside the list on a wide
// screen, then the list's heading, views and rows, as WorkflowList lays them out.
export default function Loading() {
  return (
    <PageSkeleton label="workflows" title="Workflows" intro={INTROS.workflows} className="max-md:pb-20">
      <div aria-hidden="true" className="grid min-w-0 items-start gap-7 xl:grid-cols-[15rem_minmax(0,1fr)]">
        <div className="hidden flex-col gap-3 xl:flex">
          <Bar className="h-3 w-16" />
          <Bar className="h-8 w-full" />
          <Bar className="h-8 w-full" />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Bar className="h-7 w-40" />
          <div className="flex flex-wrap gap-5 border-b pb-3">
            <Bar className="h-4 w-10" />
            <Bar className="h-4 w-8" />
            <Bar className="h-4 w-8" />
            <Bar className="h-4 w-14" />
            <Bar className="h-4 w-32" />
          </div>
          <Bar className="h-9 w-64 max-w-full" />
          <Rows rows={6} />
        </div>
      </div>
    </PageSkeleton>
  );
}
