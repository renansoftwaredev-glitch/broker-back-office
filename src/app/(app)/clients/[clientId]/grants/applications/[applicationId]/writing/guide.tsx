import { Ban, Check, CircleDot, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "cn";
import { Section } from "@/components/contact-sections";
import { WHO } from "@/components/grants/guide-steps";
import type { GuideStepView } from "@/lib/grants/writer/guide/steps";
import { WRITER_WORDS } from "@/lib/grants/writer/guide/words";

// The writing guide on the Writing page (grant writer Phase 4 Task 24, spec §17): its steps in order (12 to 20 in the spec; shown without numbers,
// Phase 5's flow fixes, as the application page's guide counts the whole application), the current one drawn in brass
// with why it matters, who acts, what stops it and its one action (`control`: the page's primary action), every other step one line. The
// state is in words as well as in the mark (never colour alone). `after`: what follows the list (the send-back form, when the text can go
// back to drafting).
const WHO_WORDS = { ...WHO, client: "The client" }; // of the way past what stops the current step, as the application page says it
const STATE_WORDS = { done: "Done", current: "Now", blocked: "Cannot be done", upcoming: "Later" } as const;

export function WritingGuide({ steps, control, after }: { steps: GuideStepView[]; control: ReactNode; after?: ReactNode }) {
  const done = steps.filter((s) => s.state === "done").length;
  return (
    <Section id="guide" title="Writing guide">
      <p className="meta">{done} of {steps.length} steps done. Each step says why it matters and who does it.</p>
      <ol className="flex flex-col">
        {steps.map((s) => {
          const now = s.state === "current";
          const who = now && s.blockedBy ? s.who && WHO_WORDS[s.who] : WRITER_WORDS.who[s.n];
          return (
            <li key={s.n} aria-current={now ? "step" : undefined}
              className={cn("grid grid-cols-[1.75rem_minmax(0,1fr)] items-start gap-x-3 border-t py-3 first:border-t-0",
                now && "-mx-3 rounded-lg border-t-transparent bg-brand-soft px-3 py-4 [&+li]:border-t-transparent")}>
              <span aria-hidden="true" className={cn("mt-px flex size-6 items-center justify-center rounded-full border-[1.5px] border-input text-xs tabular-nums",
                s.state === "done" && "border-success bg-success text-primary-foreground", now && "border-brand text-brand-strong",
                s.state === "blocked" && "border-dashed text-muted-foreground")}>
                {s.state === "done" ? <Check className="size-3.5" strokeWidth={3} /> : now ? <CircleDot className="size-3.5" />
                  : s.state === "blocked" ? <Ban className="size-3.5" /> : null}
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <p className={cn("font-semibold", s.state !== "current" && "font-medium", s.state === "done" && "text-muted-foreground")}>
                  <span className="sr-only">{STATE_WORDS[s.state]}: </span>
                  {s.title}
                </p>
                {now ? (
                  <>
                    <p className="max-w-[60ch] text-sm">{s.why}</p>
                    {who && <p className="meta">Who: {who}</p>}
                    {s.blockedBy && (
                      <p role="note" className="flex max-w-[65ch] items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
                        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                        {s.blockedBy}
                      </p>
                    )}
                    {control && <div className="mt-1">{control}</div>}
                  </>
                ) : s.state === "blocked" ? (
                  <p className="meta max-w-[65ch]">{s.blockedBy}</p>
                ) : s.state === "upcoming" ? (
                  <p className="meta">Who: {who}</p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      {after}
    </Section>
  );
}
