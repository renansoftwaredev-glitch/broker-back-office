// Task 100b: the most a home-improvement deposit may be, by state, in one place. "Create a payment link" with the amount "deposit" takes the
// client's deposit percent (payment settings, 10% by default [A]) of the deal's value and never more than the cap below for its state. With no state
// set, the strictest cap below applies (California's). Not legal advice: each cap names its source, and counsel confirms them (lawyer packet).
// No server imports: the builder reads this file too.

export type DepositCap = { maxBp: number; maxCents?: number; source: string };

// ponytail: the three states the template research found (section 3.6); add a state here, with its source, when a client works there.
// Florida has no cap here (EN505 (2)): Fla. Stat. 489.126(2) sets permit and start deadlines when a contractor takes more than 10%, not a
// limit on the deposit (lawyer packet).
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

/** The deposit in cents: `percentBp` of the deal's value, held under the state's cap; an unknown state (null) takes the strictest cap, a state
 *  with no cap here takes none. Under a cap the cents are rounded down, so the deposit never passes the cap by a fraction of a cent (fix
 *  round 1, M2: 10% of $9,999.95 is $999.99, not $1,000.00); with no cap they are rounded half up. */
export function depositCents(dealCents: number, percentBp: number, state: string | null): number {
  const cap = state === null ? STRICTEST : DEPOSIT_CAPS[state];
  if (!cap) return Math.floor((dealCents * percentBp + 5000) / 10_000);
  const cents = Math.floor((dealCents * Math.min(percentBp, cap.maxBp)) / 10_000);
  return cap.maxCents === undefined ? cents : Math.min(cents, cap.maxCents);
}

const STATE_NAMES: Readonly<Record<string, string>> = { CA: "California", MD: "Maryland", PA: "Pennsylvania" };

/** EN505 (2): the limit a state's cap is named by ("California's limit"), or null for a state with no cap here; no state: California's. */
export function capWords(state: string | null): string | null {
  const key = state ?? "CA";
  return DEPOSIT_CAPS[key] ? `${STATE_NAMES[key] ?? key}'s limit` : null;
}

/** Task R5d-1: what a booking pays now, in cents: a service's fixed deposit (at most its price) or its percent of the price, under the state's
 *  cap as depositCents holds it; 0 with no price or no rule. The database's private.booking_deposit_cents is the same rule (an integration
 *  test holds the two equal); the booking page shows the database's. */
export function bookingDepositCents(priceCents: number | null, fixedCents: number | null, percentBp: number | null, state: string | null): number {
  if (priceCents === null || priceCents <= 0 || (fixedCents === null && percentBp === null)) return 0;
  if (fixedCents === null) return depositCents(priceCents, percentBp!, state);
  const cap = state === null ? STRICTEST : DEPOSIT_CAPS[state];
  if (!cap) return Math.min(fixedCents, priceCents);
  return Math.min(fixedCents, priceCents, Math.floor((priceCents * cap.maxBp) / 10_000), cap.maxCents ?? priceCents);
}
