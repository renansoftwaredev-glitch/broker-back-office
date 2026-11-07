import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "cn";
import type { StopState } from "@/lib/funding/phases";

// One stop's ring (spec §17.0): done a tick, current its number in brass, needs you amber, not yet dashed, a lost file's grey. Decoration
// only: the words beside it say the state.
export function Node({ n, state, size = "md" }: { n: number; state: StopState; size?: "sm" | "md" }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative z-[1] flex shrink-0 items-center justify-center rounded-full border-2 font-heading font-semibold",
        size === "md" ? "size-11 text-xl max-md:size-8 max-md:text-base" : "size-9 text-base",
        state === "done" && "border-success bg-success-soft text-success",
        state === "current" && "border-brand-strong bg-brand-soft text-brand-strong shadow-[0_0_0_5px_color-mix(in_oklch,var(--brand-soft),transparent_20%)]",
        state === "needs" && "border-warning bg-warning-soft text-warning",
        state === "later" && "border-dashed border-muted-foreground bg-card text-muted-foreground",
        state === "closed" && "border-flow-line bg-surface-2 text-muted-foreground",
      )}
    >
      {state === "done" ? <Check className="size-4" /> : n}
    </span>
  );
}

export const STATE_WORDS: Record<StopState, string> = { done: "done", current: "current", needs: "needs you", later: "not yet", closed: "closed", passed: "passed" };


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

// A calm card inside a phase, with its own small heading (the phase holds the section's h2).
export function Panel({ id, title, className, children }: { id: string; title: string; className?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-heading`} id={id} className={cn("flex min-w-0 scroll-mt-24 flex-col gap-3 rounded-lg border bg-card p-5 shadow-xs max-md:p-4", className)}>
      <h3 id={`${id}-heading`} className="font-heading text-lg leading-6 font-semibold">
        {title}
      </h3>
      {children}
    </section>
  );
}
