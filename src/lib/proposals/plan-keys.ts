// The three plan keys and the exact-dollars format, without zod: offer.ts builds its schemas when it loads, so a client component that needs
// only these (the client's plan form) imports them from here and keeps zod out of its page. offer.ts re-exports both for everything else.

export const PLAN_KEYS = ["starter", "growth", "complete"] as const;
export type PlanKey = (typeof PLAN_KEYS)[number];

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
// "$4,660.00": always two decimals, with thousands commas (PG1).
export const usdExact = (cents: number): string => usd.format(cents / 100);
