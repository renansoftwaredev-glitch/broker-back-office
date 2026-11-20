import Link from "next/link";
import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { buttonVariants } from "@/components/ui/button";
import type { NextStep } from "@/lib/grants/data";
import { TERM_TOOLTIPS } from "@/lib/grants/guide/words";
import { WHO } from "./guide-steps";
import { Termed } from "./term-tip";

/** Ruling T38-d: a customer with no open application. */
export const noGrantWords = (company: string) => `No grant is being pursued for ${company} yet.`;

// The "Next step" card (spec §13.1, §16.1; rulings T38-b, T38-c): one customer's next guide step, in the guide's own words: the grant it
// belongs to (opening its application), the step, who acts, why it matters, what blocks it and its one action. `here`: this page's address;
// an action that points at it goes to `anchor` instead (the Overview is the profile step's own page). `level` 3: inside another card (the
// contact page's Grants card), so drawn without a card of its own.
export function NextStepCard({ step, clientId, here, anchor = "#next-heading", actionId, primary = false, level = 2 }: {
  step: NextStep;
  clientId: number;
  here?: string;
  anchor?: string;
  actionId?: string;
  primary?: boolean;
  level?: 2 | 3;
}) {
  const href = step.action && (step.action.href === here ? anchor : step.action.href);
  const body = (
    <>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
          For <AppLink href={`/clients/${clientId}/grants/applications/${step.applicationId}`}>{step.grantTitle || "this grant"}</AppLink>
        </p>
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="font-medium">{step.title}</span>
          {step.who && <span className="text-xs text-muted-foreground">{WHO[step.who]}</span>}
        </p>
        <p className="max-w-[65ch] text-sm text-muted-foreground"><Termed text={step.why} terms={TERM_TOOLTIPS} /></p>
        {step.blockedBy && <p className="text-sm font-medium text-warning">{step.blockedBy}</p>}
      </div>
      {href && (
        <div>
          <Link id={actionId} href={href} className={buttonVariants({ variant: primary ? "default" : "outline" })}>
            {step.action!.label}
          </Link>
        </div>
      )}
    </>
  );
  if (level === 2) return <Section id="next" title="Next step">{body}</Section>;
  return (
    <section aria-labelledby="grants-next-heading" className="flex min-w-0 flex-col gap-3 border-t pt-3">
      <h3 id="grants-next-heading" className="text-sm font-medium">Next step</h3>
      {body}
    </section>
  );
}
