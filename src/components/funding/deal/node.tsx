import { Check, CircleAlert, MapPin } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "cn";
import type { StopState } from "@/lib/funding/phases";

// One stop's ring (spec §17.0). Decoration only: the words beside it say the state. Each state differs by shape as well as colour
// (fix round 1, EN654 (b), WCAG 1.4.1): done a tick; current its number in a brass ring with a second ring around it; needs you its number
// in an amber ring with an alert badge; passed its number in a solid grey ring; not yet a dashed ring; a lost file's stops a faint ring.
export function Node({ n, state, size = "md" }: { n: number; state: StopState; size?: "sm" | "md" }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative z-[1] flex shrink-0 items-center justify-center rounded-full border-2 font-heading font-semibold",
        size === "md" ? "size-11 text-xl max-md:size-8 max-md:text-base" : "size-9 text-base",
        state === "done" && "border-success bg-success-soft text-success",
        state === "current" && "border-brand-strong bg-brand-soft text-brand-strong outline-2 outline-offset-2 outline-brand-strong",
        state === "needs" && "border-warning bg-warning-soft text-warning",
        state === "passed" && "border-muted-foreground bg-secondary text-muted-foreground",
        state === "later" && "border-dashed border-muted-foreground bg-card text-muted-foreground",
        state === "closed" && "border-flow-line bg-surface-2 text-muted-foreground",
      )}
    >
      {state === "done" ? <Check className="size-4" /> : n}
      {state === "needs" && (
        <CircleAlert className="absolute -top-1.5 -right-1.5 size-4 rounded-full bg-card text-warning" strokeWidth={2.5} />
      )}
    </span>
  );
}

export const STATE_WORDS: Record<StopState, string> = { done: "done", current: "current", needs: "needs you", later: "not yet", closed: "closed", passed: "passed" };

// The visible word for the two states a person acts on (EN654 (b)): on the route's line and in the open phase's area line.
export function StateTag({ state }: { state: StopState }) {
  if (state !== "current" && state !== "needs") return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 text-xs leading-6 font-semibold [&_svg]:size-3.5 [&_svg]:shrink-0",
        state === "current" ? "bg-brand-soft text-brand-strong" : "bg-warning-soft text-warning",
      )}
    >
      {state === "current" ? <MapPin aria-hidden="true" /> : <CircleAlert aria-hidden="true" />}
      {state === "current" ? "Now" : "Needs you"}
    </span>
  );
}

// A phase's status in its area line (spec §17.1: "Review · 2 to check"): an icon and words in the heading face, the tone in the colour.
export function Status({ tone, icon, children }: { tone: "ok" | "warn" | "brass" | "mute"; icon?: ReactNode; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 font-heading text-base leading-6 font-semibold [&_svg]:size-4 [&_svg]:shrink-0",
        tone === "ok" && "text-success",
        tone === "warn" && "text-warning",
        tone === "brass" && "text-brand-strong",
        tone === "mute" && "text-muted-foreground",
      )}
    >
      {icon}
      {children}
    </span>
  );
}

// A calm card inside a phase with its own small heading (the phase holds the section's h2). `bare`: the component inside brings its own
// headings (Money, the readiness checklist), so the card is a region named by its title, which shows as a label (review m8).
export function Panel({ id, title, bare = false, className, children }: { id: string; title: string; bare?: boolean; className?: string; children: ReactNode }) {
  return (
    <section
      {...(bare ? { "aria-label": title } : { "aria-labelledby": `${id}-heading` })}
      id={id}
      className={cn("flex min-w-0 scroll-mt-24 flex-col gap-3 rounded-lg border bg-card p-5 shadow-xs max-md:p-4", className)}
    >
      {bare ? (
        <p aria-hidden="true" className="font-heading text-lg leading-6 font-semibold">
          {title}
        </p>
      ) : (
        <h3 id={`${id}-heading`} className="font-heading text-lg leading-6 font-semibold">
          {title}
        </h3>
      )}
      {children}
    </section>
  );
}
