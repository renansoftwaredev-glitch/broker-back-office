import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "cn";
import { PageHeader } from "@/components/page-header";

// Loading states (Task 99): what a page shows the moment its link is clicked, while its data loads. Each keeps the page's own layout: the
// real header with the page's title and sentence, then static blocks where the page's parts will be, so nothing moves when they arrive.
// No shimmer and no spinner (direction §7: no page-load motion). The region says it is busy, and a hidden line names what is loading.

/** A page's loading state: its header (with the back link's words when the page has one), then `children`. `intro`: the page's sentence,
 *  a placeholder line when it is the page's own data (undefined), none when the page has none (null). `meta`: a facts line under it.
 *  `actions`: the page's header has buttons; a placeholder keeps their room (on a phone they wrap onto a row of their own). */
export function PageSkeleton({
  label,
  title,
  intro,
  meta,
  actions,
  back,
  className,
  children,
}: {
  label: string;
  title: string;
  intro?: string | null;
  meta?: boolean;
  actions?: boolean;
  back?: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div aria-busy="true" className={cn("flex min-w-0 flex-col gap-6", className)}>
      <p role="status" className="sr-only">{`Loading ${label}`}</p>
      {back && (
        <span aria-hidden="true" className="-mb-4 inline-flex min-h-6 w-fit items-center gap-1 px-1 text-sm text-muted-foreground">
          <ArrowLeft className="size-4 shrink-0" />
          {back}
        </span>
      )}
      <PageHeader
        title={title}
        intro={intro === null ? undefined : (intro ?? <Bar className="mt-1 h-4 w-72 max-w-full" />)}
        meta={meta ? <Bar className="mt-0.5 h-3 w-56 max-w-full" /> : undefined}
        actions={actions ? <Bar className="h-9 w-32" /> : undefined}
      />
      {children}
    </div>
  );
}

/** Loading inside a layout that keeps its own header (Settings): blocks only. */
export function PartSkeleton({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div aria-busy="true" className="flex min-w-0 flex-col gap-6">
      <p role="status" className="sr-only">{`Loading ${label}`}</p>
      {children}
    </div>
  );
}

/** A Settings tab's loading state (each tab's loading.tsx): two cards under the Settings header and menu, which stay. */
export function SettingsTabLoading() {
  return (
    <PartSkeleton label="settings">
      <Block lines={4} />
      <Block lines={3} />
    </PartSkeleton>
  );
}

/** A static placeholder: a line of text, a control or a figure. */
export function Bar({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn("block rounded-md bg-muted", className)} />;
}

/** A card of placeholder rows, as a list or table shows them (52 px rows, as .data-table's); `head`: what the card holds above them. */
export function Rows({ rows = 8, head, className }: { rows?: number; head?: ReactNode; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("card flex flex-col divide-y overflow-hidden", className)}>
      {head}
      <div className="flex h-10 items-center gap-6 px-4">
        <Bar className="h-3 w-24" />
        <Bar className="h-3 w-20 max-sm:hidden" />
        <Bar className="ml-auto h-3 w-16" />
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-[3.25rem] items-center gap-6 px-4">
          <Bar className="h-4 w-44 max-w-[40%]" />
          <Bar className="h-4 w-32 max-sm:hidden" />
          <Bar className="ml-auto h-4 w-20" />
        </div>
      ))}
    </div>
  );
}

/** A row of number tiles. */
export function Tiles({ count = 4, className }: { count?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("grid grid-cols-2 gap-3 lg:grid-cols-4", className)}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="card flex h-28 flex-col justify-between p-4">
          <Bar className="h-3 w-24" />
          <Bar className="h-7 w-20" />
        </div>
      ))}
    </div>
  );
}

/** A card with a title line and a few lines of text (a section of a record page). */
export function Block({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("card flex flex-col gap-3 p-5 max-md:p-4", className)}>
      <Bar className="h-5 w-32" />
      {Array.from({ length: lines }, (_, i) => (
        <Bar key={i} className={cn("h-4", i % 3 === 2 ? "w-2/3" : "w-full")} />
      ))}
    </div>
  );
}

/** A row of filter controls (36 px, as the forms' fields). */
export function Filters({ count = 3, className }: { count?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn("flex flex-wrap items-end gap-3", className)}>
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className="flex flex-col gap-1.5">
          <Bar className="h-3 w-16" />
          <Bar className="h-9 w-44" />
        </span>
      ))}
    </div>
  );
}
