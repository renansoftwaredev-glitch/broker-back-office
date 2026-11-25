import { cn } from "cn";
import { CircleCheck, CircleDashed, CircleDot, Lock, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { Section } from "@/components/contact-sections";
import { buttonVariants } from "@/components/ui/button";
import type { GuideStep } from "@/lib/grants/guide/steps";
import { openItemsWords, TERM_TOOLTIPS } from "@/lib/grants/guide/words";
import { Termed } from "./term-tip";

const STATE: Readonly<Record<GuideStep["state"], { words: string; Icon: LucideIcon; tone: string }>> = {
  done: { words: "Done", Icon: CircleCheck, tone: "text-success" },
  current: { words: "Do this now", Icon: CircleDot, tone: "text-primary" },
  blocked: { words: "Blocked", Icon: Lock, tone: "text-warning" },
  upcoming: { words: "Later", Icon: CircleDashed, tone: "text-muted-foreground" },
};
export const WHO: Readonly<Record<NonNullable<GuideStep["who"]>, string>> = {
  you: "You", ask_client: "Ask the client", grant_professional: "A grant professional", owner_or_admin: "An owner or admin",
};
export const NOT_REVIEWED = "Not reviewed by a grant professional";

// The guide (spec §13.1, §13.2): every step in order, one marked current (aria-current), with who acts, why it matters in plain words, what
// blocks it and its one action. Only the current and blocked steps open up; done and later ones are one line each, so the next step is
// what the eye lands on. `here`: this page's address; an action that points at it goes to its step's place on the page instead (`anchors`,
// by step key, "*" for any other; Withdraw, on the application page, is its own form). `primary`: the current step's action is this page's
// one primary action. Ask the client says how many missing items are still open, with the questions to copy into an email (Phase 3 sends
// nothing); a waived review says so on its step.
export function GuideSteps({ steps, here, anchors, primary, openEvidence = null, waived = false, questions = [] }: {
  steps: readonly GuideStep[];
  here: string;
  anchors: Readonly<Record<string, string>>;
  primary: boolean;
  openEvidence?: number | null;
  waived?: boolean;
  questions?: readonly string[];
}) {
  return (
    <Section id="guide" title="What to do next">
      <p className="max-w-[70ch] text-sm text-muted-foreground">
        The steps for this application, in order. Each one says who acts and why.
      </p>
      <ol className="flex flex-col" aria-label="Steps">
        {steps.map((s, i) => {
          const look = STATE[s.state];
          const open = s.state === "current" || s.state === "blocked";
          const href = s.action && (s.action.href === here ? (anchors[s.key] ?? anchors["*"] ?? "#guide") : s.action.href);
          return (
            <li key={s.key} aria-current={s.state === "current" ? "step" : undefined}
              className={`flex min-w-0 gap-3 border-b py-2.5 first:pt-0 last:border-b-0 last:pb-0 ${s.state === "done" || s.state === "upcoming" ? "text-muted-foreground" : ""}`}>
              <look.Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${look.tone}`} />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className={open ? "font-medium text-foreground" : ""}>{steps.length > 1 && <span className="tabular-nums">{i + 1}. </span>}{s.title}</span>
                  <span className={`text-xs font-medium ${look.tone}`}>{look.words}</span>
                  {/* FR-3 (L46): never a tag that repeats the step's own title ("Ask the client") */}
                  {open && s.who && WHO[s.who] !== s.title && <span className="text-xs text-muted-foreground">{WHO[s.who]}</span>}
                </p>
                {open && <p className="max-w-[70ch] text-sm text-muted-foreground"><Termed text={s.why} terms={TERM_TOOLTIPS} /></p>}
                {s.blockedBy && <p className="text-sm font-medium text-warning">{s.blockedBy}</p>}
                {s.key === "ask_client" && openEvidence !== null && (
                  <p className="text-sm">{openItemsWords(openEvidence)}</p>
                )}
                {s.key === "ask_client" && open && questions.length > 0 && (
                  <div className="flex flex-col gap-1 text-sm text-foreground">
                    <p className="font-medium">Questions to copy into an email</p>
                    <ul aria-label="Questions for the client" className="flex list-disc flex-col gap-0.5 pl-5">
                      {questions.map((q) => <li key={q} className="[overflow-wrap:anywhere]">{q}</li>)}
                    </ul>
                    <p className="text-xs text-muted-foreground">Nothing is sent from here.</p>
                  </div>
                )}
                {s.key === "professional" && waived && <p className="text-sm font-medium text-warning">{NOT_REVIEWED}</p>}
                {open && href && (
                  // a label can hold a section's whole title ("Open <title>"), so it wraps on a phone
                  <Link href={href} className={cn(buttonVariants({ variant: primary && s.state === "current" ? "default" : "outline", size: "sm" }), "h-auto min-h-8 w-fit max-w-full py-1 text-left whitespace-normal")}>
                    {s.action!.label}
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </Section>
  );
}
