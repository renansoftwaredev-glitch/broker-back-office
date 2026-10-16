// Task 100b: the most a home-improvement deposit may be, by state, in one place. "Create a payment link" with the amount "deposit" takes the
// client's deposit percent (payment settings, 10% by default [A]) of the deal's value and never more than its state allows. With no state
// set, the strictest cap below applies (California's). Not legal advice: each cap names its source, and counsel confirms them (lawyer packet).
// No server imports: the builder reads this file too.

export type DepositCap = { maxBp: number; maxCents?: number; source: string };

// ponytail: the three states the template research found (section 3.6); add a state here, with its source, when a client works there
export const DEPOSIT_CAPS: Readonly<Record<string, DepositCap>> = {
  CA: {
    maxBp: 1000,
    maxCents: 100_000,
    source:
      "California Contractors State License Board, home improvement contracts: a down payment of at most $1,000 or 10% of the price, whichever is less. https://www.cslb.ca.gov/resources/GuidesAndPublications/HomeImprovementContractsConsumerGuide.pdf",
  },
  MD: {
    maxBp: 3333,
    source: "Maryland Business Regulation 8-617(b): at most one third of the price before or at signing. https://law.justia.com/codes/maryland/2005/gbr/8-617.html",
  },
  PA: {
    maxBp: 3333,
    source:
      "Pennsylvania Home Improvement Consumer Protection Act: at most one third of the price for contracts over $1,000, plus special-order materials. https://www.phfa.org/forms/renovate_and_repair/r_and_r_forms/hicpa_info_sheet.pdf",
  },
};

/** The default deposit percent, in basis points (10%) [A]: inside every cap above. */
export const DEFAULT_DEPOSIT_BP = 1000;

const STRICTEST: DepositCap = DEPOSIT_CAPS.CA!;

/** The deposit in cents: `percentBp` of the deal's value (rounded half up to the cent), held under the state's cap; an unknown state (null)
 *  takes the strictest cap, a state with no cap here takes none. */
export function depositCents(dealCents: number, percentBp: number, state: string | null): number {
  const cap = state === null ? STRICTEST : DEPOSIT_CAPS[state];
  const bp = Math.min(percentBp, cap?.maxBp ?? percentBp);
  const cents = Math.floor((dealCents * bp + 5000) / 10_000);
  return cap?.maxCents === undefined ? cents : Math.min(cents, cap.maxCents);
}
