import { AppLink } from "@/components/app-link";
import { Section } from "@/components/contact-sections";
import { Chip } from "@/components/ui/chip";
import { ELIGIBILITY_KEYS, FACT_CATALOGUE, type FactKey, type WizardStep } from "@/lib/grants/facts";
import { completeness, type ProfileEntry } from "@/lib/grants/profile";

// The onboarding wizard's five steps (spec §9.2; Task 10 builds them at /onboarding/<key>), in order.
export const ONBOARDING_STEPS: { key: WizardStep | "documents"; words: string }[] = [
  { key: "organization", words: "Organization" },
  { key: "financial", words: "Financial and operational" },
  { key: "goals", words: "Funding goals" },
  { key: "capacity", words: "Eligibility and capacity" },
  { key: "documents", words: "Documents" },
];
export const stepOf = (key: FactKey) => ONBOARDING_STEPS.findIndex((s) => s.key === FACT_CATALOGUE[key].step);

// "Needed for eligibility checks" (spec §9.2): the facts that most often decide eligibility, each confirmed, entered but not confirmed, or
// missing, with where to fill or confirm it. Only confirmed facts count for a check, so the count says confirmed. No values here: the
// Evidence library shows each fact with its source.
export function CompletenessPanel({ base, profile }: { base: string; profile: ReadonlyMap<FactKey, ProfileEntry> }) {
  const { have, unconfirmed } = completeness(profile, ELIGIBILITY_KEYS);
  return (
    <Section id="needed" title="Needed for eligibility checks">
      <p className="text-sm text-muted-foreground">
        {have.length} of {ELIGIBILITY_KEYS.length} confirmed{unconfirmed.length > 0 && `, ${unconfirmed.length} entered but not confirmed`}. Eligibility checks
        decide on confirmed facts only.
      </p>
      <ul className="flex flex-col">
        {ELIGIBILITY_KEYS.map((key) => {
          const { label } = FACT_CATALOGUE[key];
          const step = ONBOARDING_STEPS[stepOf(key)]!;
          return (
            // the state at the right edge, so the chips line up; where to fill or confirm it under the name
            <li key={key} className="flex items-start justify-between gap-3 border-b py-2.5 last:border-b-0">
              <div className="flex min-w-0 flex-col gap-0.5 text-sm">
                <span className="font-medium">{label}</span>
                {unconfirmed.includes(key) ? (
                  <AppLink href={`${base}/evidence`} className="w-fit" aria-label={`Confirm in Evidence: ${label}`}>Confirm in Evidence</AppLink>
                ) : (
                  !have.includes(key) && (
                    <AppLink href={`${base}/onboarding/${step.key}`} className="w-fit" aria-label={`Add in ${step.words}: ${label}`}>Add in {step.words}</AppLink>
                  )
                )}
              </div>
              {have.includes(key) ? <Chip tone="success">Confirmed</Chip> : unconfirmed.includes(key) ? <Chip tone="warning">Not confirmed</Chip> : <Chip>Missing</Chip>}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
