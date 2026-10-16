import { ArrowLeft } from "lucide-react";
import { Bar } from "@/components/page-skeleton";

// Task 99: shown the moment a link to this page is clicked, in its own layout, while its data loads. The builder's own header (BuilderHeader)
// with "Workflow" standing in for the workflow's name, which only the page knows, then the canvas with a few steps.
export default function Loading() {
  return (
    <div aria-busy="true" className="flex min-w-0 flex-col max-md:pb-20">
      <p role="status" className="sr-only">Loading the workflow</p>
      <div className="sticky top-0 z-20 -mx-4 border-b bg-card px-4 pt-3 md:-mx-8 md:px-8">
        <span aria-hidden="true" className="-ml-1 inline-flex min-h-6 w-fit items-center gap-1 px-1 text-sm text-muted-foreground">
          <ArrowLeft className="size-4 shrink-0" />
          Workflows
        </span>
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 pt-1 pb-3">
          <h1 className="font-heading text-2xl leading-8 font-medium tracking-[-0.01em]">Workflow</h1>
          <div aria-hidden="true" className="flex gap-2">
            <Bar className="h-9 w-24" />
            <Bar className="h-9 w-24" />
          </div>
        </div>
      </div>
      <div aria-hidden="true" className="flow-canvas -mx-4 -mb-10 min-h-[calc(100dvh-14rem)] md:-mx-8">
        <div className="mx-auto flex w-full max-w-[44rem] flex-col items-center gap-6 px-4 pt-8 pb-16">
          {[0, 1, 2].map((step) => (
            <div key={step} className="card flex h-20 w-full max-w-md flex-col justify-center gap-2 p-4">
              <Bar className="h-4 w-40" />
              <Bar className="h-3 w-56" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
