import Link from "next/link";
import type { ReactNode } from "react";
import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { buttonVariants } from "@/components/ui/button";
import type { NextStep } from "@/lib/grants/data";
import { FACT_CATALOGUE, type FactKey } from "@/lib/grants/facts";
import { ACTION_LABELS, TERM_TOOLTIPS } from "@/lib/grants/guide/words";
import { ONBOARDING_STEPS, stepOf } from "./completeness-panel";
import { WHO } from "./guide-steps";
import { Termed } from "./term-tip";

/** Ruling T38-d (fix round 1, M-2: "now", as a customer whose applications all ended pursues none now either). */
export const noGrantWords = (company: string) => `No grant is being pursued for ${company} now.`;

export type StartStep = { title: string; text: string; href: string; action: string };

/**
 * A customer's one next step while it pursues no grant (moved here from the Overview; ruling T38-i: the contact page's Grants card names the
 * same step): start onboarding, fill what eligibility checks still need (at its step), confirm those that were entered, then find grants.
 * Each says where its result lands.
 */
export function startStep({ base, company, started, missing, unconfirmed }: { base: string; company: string; started: boolean; missing: readonly FactKey[]; unconfirmed: number }): StartStep {
  const at = (i: number) => `Step ${i + 1} of ${ONBOARDING_STEPS.length}: ${ONBOARDING_STEPS[i]!.words}`;
  if (!started) {
    return {
      title: at(0),
      text: "Enter what the company is, where it is and when it was founded. Each answer is saved as a fact in Evidence, unconfirmed until someone confirms how they checked it.",
      href: `${base}/onboarding/${ONBOARDING_STEPS[0]!.key}`,
      action: "Start onboarding",
    };
  }
  if (missing.length > 0) {
    const i = stepOf(missing[0]!);
    return {
      title: at(i),
      text: `Eligibility checks still need ${missing.map((key) => FACT_CATALOGUE[key].label.toLowerCase()).join(", ")}. Answers are saved as facts in Evidence.`,
      href: `${base}/onboarding/${ONBOARDING_STEPS[i]!.key}`,
      action: "Continue onboarding",
    };
  }
  if (unconfirmed > 0) {
    return {
      title: "Confirm the facts",
      text: "Eligibility checks decide on confirmed facts only. In Evidence, confirm each one with a note on how you checked it, or correct or reject it.",
      href: `${base}/evidence`,
      action: "Review facts",
    };
  }
  return {
    title: noGrantWords(company), // ruling T38-d
    text: "The profile has every fact eligibility checks need. Find grants lists the open and upcoming grants and checks each against these facts.",
    href: `${base}/find`,
    action: `Find grants for ${company}`,
  };
}

// The "Next step" card (spec §13.1, §16.1; rulings T38-b, T38-c, T38-h): one customer's next guide step, in the guide's own words: the grant
// it belongs to (opening its application), the step, who acts, why it matters, what blocks it and its one action. A step with no action
// (Ready for writing, done or blocked) opens the application instead (fix round 1, M-5), so the card always has one. `here`: this page's
// address; an action that points at it goes to `anchor` instead (the Overview is the profile step's own page). `level` 3: inside another
// card (the contact page's Grants card), so drawn without a card of its own.
export function NextStepCard({ step, clientId, here, anchor = "#next-heading", actionId, primary = false, level = 2 }: {
  step: NextStep;
  clientId: number;
  here?: string;
  anchor?: string;
  actionId?: string;
  primary?: boolean;
  level?: 2 | 3;
}) {
  const application = `/clients/${clientId}/grants/applications/${step.applicationId}`;
  const action = step.action
    ? { label: step.action.label, href: step.action.href === here ? anchor : step.action.href }
    : { label: `${ACTION_LABELS.writing} the application`, href: application };
  return (
    <Frame level={level}>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
          For <AppLink href={application}>{step.grantTitle || "this grant"}</AppLink>
        </p>
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="font-medium">{step.title}</span>
          {step.who && <span className="text-xs text-muted-foreground">{WHO[step.who]}</span>}
        </p>
        <p className="max-w-[65ch] text-sm text-muted-foreground"><Termed text={step.why} terms={TERM_TOOLTIPS} /></p>
        {step.blockedBy && <p className="text-sm font-medium text-warning">{step.blockedBy}</p>}
      </div>
      <Action id={actionId} href={action.href} primary={primary}>{action.label}</Action>
    </Frame>
  );
}

/** The same card for a customer with no open application: startStep's words and link. */
export function StartStepCard({ step, actionId, primary = false, level = 2 }: { step: StartStep; actionId?: string; primary?: boolean; level?: 2 | 3 }) {
  return (
    <Frame level={level}>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="font-medium">{step.title}</p>
        <p className="max-w-[65ch] text-sm text-muted-foreground">{step.text}</p>
      </div>
      <Action id={actionId} href={step.href} primary={primary}>{step.action}</Action>
    </Frame>
  );
}

function Frame({ level, children }: { level: 2 | 3; children: ReactNode }) {
  if (level === 2) return <Section id="next" title="Next step">{children}</Section>;
  return (
    <section aria-labelledby="grants-next-heading" className="flex min-w-0 flex-col gap-3 border-t pt-3">
      <h3 id="grants-next-heading" className="text-sm font-medium">Next step</h3>
      {children}
    </section>
  );
}

function Action({ id, href, primary, children }: { id?: string; href: string; primary: boolean; children: ReactNode }) {
  return (
    <div>
      <Link id={id} href={href} className={buttonVariants({ variant: primary ? "default" : "outline" })}>{children}</Link>
    </div>
  );
}
