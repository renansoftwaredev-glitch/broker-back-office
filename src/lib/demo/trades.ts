// Task DS-2 (demo-sprint-spec.md §3): the demo line's trades. `pack` makes the prospect's client (create_client_with_pack); `gas` turns on
// the gas script (END_CALL_PHRASES, HVAC and plumbing only); `urgent` prefills the form's urgent phrases, which the brain matches as it
// matches the life-safety phrases (checks.ts); `nouns` are Part 2's words. The same six trades are demo_prospects.trade's list (a unit test
// reads the migration), and the database picks the receptionist template from them (hvac, plumbing, roofing, else generic).
export const TRADES = ["hvac", "plumbing", "roofing", "electrical", "garage_door", "other"] as const;
export type Trade = (typeof TRADES)[number];
export type TradeFacts = { label: string; pack: string; gas: boolean; urgent: readonly string[]; nouns: readonly string[] };

export const TRADE_FACTS: Readonly<Record<Trade, TradeFacts>> = {
  hvac: {
    label: "HVAC",
    pack: "hvac",
    gas: true,
    // EN813: the spoken and typed forms the brain's phrase match reads as these ("AC's out", "A/C is out", "isn't heating")
    urgent: ["no heat", "heat is out", "heats out", "furnace is out", "furnace stopped", "not heating", "no ac", "ac is out", "no air", "acs out", "a c is out", "isnt heating", "is not heating"],
    nouns: ["furnace", "AC"],
  },
  plumbing: {
    label: "Plumbing",
    pack: "plumbing",
    gas: true,
    urgent: ["burst pipe", "pipe burst", "water everywhere", "flooding", "sewer backup", "no hot water", "water heater leaking"],
    nouns: ["water heater", "leak"],
  },
  roofing: {
    label: "Roofing",
    pack: "roofing",
    gas: false,
    urgent: ["roof is leaking", "water coming through", "tarp", "storm damage", "tree on the roof"],
    nouns: ["roof leak"],
  },
  electrical: { label: "Electrical", pack: "job-estimate", gas: false, urgent: ["no power", "sparking", "burning smell", "breaker keeps tripping"], nouns: ["panel", "outlet"] },
  garage_door: { label: "Garage door", pack: "job-estimate", gas: false, urgent: ["door is stuck", "wont close", "broken spring", "car is stuck"], nouns: ["spring", "opener"] },
  other: { label: "Other", pack: "job-estimate", gas: false, urgent: [], nouns: ["visit"] },
};
