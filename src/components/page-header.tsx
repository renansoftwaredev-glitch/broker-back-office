import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "cn";

// Every page's header (Task 96e, direction §3.3): a back link to the parent page ("← Contacts", always the parent's own name), the one h1,
// one sentence on what the page is for, and the page's primary action on the right (below the title on a phone). `meta`: a line of facts
// under the sentence (a date, a count). The back link's name says where it goes ("Back to Contacts"), its visible words are the parent's.
export function PageHeader({
  title,
  intro,
  meta,
  back,
  actions,
  className,
}: {
  title: ReactNode;
  intro?: ReactNode;
  meta?: ReactNode;
  back?: { href: string; label: string };
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header data-slot="page-header" className={cn("flex flex-col gap-2", className)}>
      {back && <BackLink {...back} />}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex max-w-[62ch] min-w-0 flex-col gap-1">
          <h1 className="page-title text-balance [overflow-wrap:anywhere] max-md:text-2xl max-md:leading-8">{title}</h1>
          {intro && <p className="text-[0.9375rem] leading-6 text-pretty text-muted-foreground">{intro}</p>}
          {meta && <div className="meta">{meta}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

/** "← Workflows": the back link of a page header, also on the workflow builder's own header (Task 95-3). */
export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      aria-label={`Back to ${label}`}
      className="-ml-1 inline-flex min-h-6 w-fit items-center gap-1 rounded-sm px-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
    >
      <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
      {label}
    </Link>
  );
}
