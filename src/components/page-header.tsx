import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "cn";
import { SETTINGS_GROUPS } from "@/lib/nav";
import { ActionStatusLine } from "./action-status";

// Every page's header (Task 96e, direction §3.3): a back link to the parent page ("← Contacts", always the parent's own name), the one h1,
// one sentence on what the page is for, and the page's primary action on the right (below the title on a phone). `meta`: a line of facts
// under the sentence (a date, a count). The back link's name says where it goes ("Back to Contacts"), its visible words are the parent's.
// Under it, the page-level status line where a provider holds one (ActionStatus: the grant pages, Task 42c); none elsewhere.
// `menu`: the page's ⋮ (rare actions). After the actions on a wide screen; on a phone, at the header's top right beside the title, so it never
// sits alone on a row of its own once the primary is pinned to the bottom (Task 98-3 review m6).
export function PageHeader({
  title,
  intro,
  meta,
  back,
  actions,
  menu,
  className,
}: {
  title: ReactNode;
  intro?: ReactNode;
  meta?: ReactNode;
  back?: { href: string; label: string };
  actions?: ReactNode;
  menu?: ReactNode;
  className?: string;
}) {
  return (
    <header data-slot="page-header" className={cn("relative flex flex-col gap-2", className)}>
      {back && <BackLink {...back} />}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className={cn("flex max-w-[62ch] min-w-0 flex-col gap-1", menu && "max-md:pr-11")}>
          <h1 className="page-title text-balance [overflow-wrap:anywhere] max-md:text-2xl max-md:leading-8">{title}</h1>
          {intro && <p className="text-[0.9375rem] leading-6 text-pretty text-muted-foreground">{intro}</p>}
          {meta && <div className="meta">{meta}</div>}
        </div>
        {(actions || menu) && (
          <div data-slot="page-actions" className="flex flex-wrap items-center gap-2 empty:hidden">
            {actions}
            {menu && <div className="max-md:absolute max-md:top-0 max-md:right-0">{menu}</div>}
          </div>
        )}
      </div>
      <ActionStatusLine />
    </header>
  );
}

/** A settings page's own heading (QA-1 A12), under Settings' h1: the page's name in Settings' menu, then one line on what it is for (the
 *  menu's own line unless the page gives a fuller `intro`). */
export function SettingsHead({ slug, intro }: { slug: string; intro?: ReactNode }) {
  const page = SETTINGS_GROUPS.flatMap((group) => group.pages).find((p) => p.slug === slug);
  return (
    <div className="flex flex-col gap-1">
      <h2 className="font-heading text-[1.375rem] leading-[1.875rem] font-semibold tracking-[-0.008em] text-balance">{page?.label}</h2>
      <p className="max-w-[62ch] text-[0.9375rem] leading-6 text-pretty text-muted-foreground">{intro ?? page?.does}</p>
    </div>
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
