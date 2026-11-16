import type { ReactNode, Ref } from "react";
import { cn } from "cn";
import { Node } from "@/components/funding/deal/node";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { routeStops, STOPS, type Stops } from "./steps";

// The online application's frame (Task F1-4, funding spec §17.4, look C's screen 4): the business's bar (its logo or first letter and its
// name, nothing of the platform), with Save and finish later on steps 2 to 5; the five steps down the side at 1440 (About you · Your business
// · What you need · Bank statements · Review and sign, each with its hint) and, under the large breakpoint, five dots and "Step 2 of 5" at
// the top of the step's card. Step 1 on /apply/<slug> and steps 2 to 5 on the link use it alike, so the route carries on from the email.

/** The steps down the side: an ordered list, the current step marked for screen readers too. Hidden under the large breakpoint. */
export function ApplyRoute({ current, stops = STOPS }: { current: number; stops?: Stops }) {
  return (
    <ol aria-label={LINK_COPY.applySteps} className="relative flex flex-col gap-6 max-lg:hidden">
      {routeStops(current, stops).map((stop, i, all) => (
        <li
          key={stop.name}
          aria-current={stop.state === "current" ? "step" : undefined}
          className={cn(
            "relative grid grid-cols-[2.25rem_minmax(0,1fr)] items-center gap-x-3",
            i < all.length - 1 && "before:absolute before:top-9 before:left-[calc(1.125rem-1px)] before:h-6 before:w-0.5 before:bg-border",
            i < all.length - 1 && stop.state === "done" && "before:bg-success",
          )}
        >
          <span className="row-span-2">
            <Node n={i + 1} state={stop.state} size="sm" />
          </span>
          <span className={cn("text-[0.9375rem] leading-5 font-semibold", stop.state === "current" && "text-brand-strong")}>{stop.name}</span>
          <span className="text-[0.8125rem] leading-5 text-muted-foreground">{stop.line}</span>
        </li>
      ))}
    </ol>
  );
}

/** Five dots and "Step 2 of 5", at the top of the step's card under the large breakpoint (the route is beside the card above it). */
export function StepDots({ current, total = STOPS.length }: { current: number; total?: number }) {
  return (
    <p className="flex items-center gap-2 text-sm font-semibold lg:hidden">
      <span aria-hidden="true" className="flex items-center gap-1.5">
        {Array.from({ length: total }, (_, i) => i + 1).map((n) => (
          <span
            key={n}
            className={cn(
              "size-2.5 rounded-full border-2",
              n < current && "border-success bg-success",
              n === current && "border-brand-strong bg-brand",
              n > current && "border-muted-foreground bg-card",
            )}
          />
        ))}
      </span>
      {LINK_COPY.applyStepOf.replace("{n}", String(current)).replace("{total}", String(total))}
    </p>
  );
}

/** The step's card: the dots on a phone, its title (h2, focused when the step changes) and its line, then the step's own content. */
export function StepCard({ current, total, title, lead, titleRef, children }: {
  current: number;
  total?: number; // F2-C2: an owner's three steps
  title: string;
  lead?: string;
  titleRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  return (
    <>
      <StepDots current={current} total={total} />
      <h2 id="apply-step-title" ref={titleRef} tabIndex={-1} className="font-heading text-[2rem] leading-10 font-medium tracking-[-0.015em] max-md:text-[1.75rem] max-md:leading-9">
        {title}
      </h2>
      {lead && <p className="text-[0.9375rem] leading-6 text-muted-foreground">{lead}</p>}
      {children}
    </>
  );
}

/** The step's card, as look C draws it. */
export const CARD = "flex min-w-0 flex-col gap-5 rounded-xl border bg-card p-7 shadow-sm max-md:p-5";

export function ApplyFrame({
  business,
  logoUrl,
  current,
  stops = STOPS,
  title = LINK_COPY.applyTitle,
  action,
  intro,
  notice,
  children,
}: {
  business: string;
  logoUrl: string | null;
  current: number;
  stops?: Stops; // F2-C2: an owner's own three stops, under their own title
  title?: string;
  action?: ReactNode; // Save and finish later, on steps 2 to 5
  intro?: string; // the first screen's three-goal lines (§20)
  notice?: ReactNode; // an answer to the header's action, read out where it lands
  children: ReactNode;
}) {
  return (
    <>
      <header className="border-b bg-card">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-3.5 px-8 py-4 max-md:gap-3 max-md:px-4 max-md:py-3">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- the business's own logo, as the booking bar shows it
            <img src={logoUrl} alt="" referrerPolicy="no-referrer" className="size-10 shrink-0 rounded-[0.625rem] object-contain" />
          ) : (
            <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-[0.625rem] bg-primary font-heading text-lg font-semibold text-sidebar-primary">
              {business.trim().charAt(0).toUpperCase() || "B"}
            </span>
          )}
          <p className="min-w-0 font-heading text-xl leading-6 font-semibold [overflow-wrap:anywhere] max-md:text-[1.0625rem]">{business}</p>
          {action && <div className="ml-auto shrink-0">{action}</div>}
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl px-8 py-10 [overflow-wrap:anywhere] max-md:px-4 max-md:py-6">
        <div className="grid grid-cols-1 items-start gap-x-12 gap-y-6 lg:grid-cols-[14rem_minmax(0,42rem)]">
          <div className="lg:sticky lg:top-8 lg:pt-24">
            <ApplyRoute current={current} stops={stops} />
          </div>
          <div className="flex min-w-0 flex-col gap-6">
            <div className="flex flex-col gap-3">
              <h1 className="font-heading text-[2.75rem] leading-[3.25rem] font-medium tracking-[-0.025em] text-balance max-md:text-[2rem] max-md:leading-10">{title}</h1>
              {intro && <p className="max-w-[38rem] text-lg leading-7 text-muted-foreground max-md:text-base max-md:leading-6">{intro}</p>}
            </div>
            {notice}
            {children}
          </div>
        </div>
      </main>
    </>
  );
}
