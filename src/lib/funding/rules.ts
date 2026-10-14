// State rules and registrations (Funding Task 17). Shared by the server actions, the pages and the tests; nothing here touches the database.
import rules from "./state-rules.json" with { type: "json" }; // the attribute lets Node and Playwright load it too

// The two-letter codes the CRM accepts for a state: the 50 states, DC and the five inhabited territories (the research's breach-law list,
// CD §8.2, names DC, Guam, Puerto Rico and the Virgin Islands).
export const STATES = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware",
  DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon",
  PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
  AS: "American Samoa", GU: "Guam", MP: "Northern Mariana Islands", PR: "Puerto Rico", VI: "U.S. Virgin Islands",
} as const satisfies Record<string, string>;
export type StateCode = keyof typeof STATES;
export const isState = (code: string): code is StateCode => Object.hasOwn(STATES, code);
export const stateName = (code: string): string => (isState(code) ? STATES[code] : code);

// The kinds of financing a state rule covers; state_rules.products checks the same list.
export const PRODUCTS = ["commercial_loan", "open_end", "factoring", "sales_based", "lease"] as const;
export type Product = (typeof PRODUCTS)[number];
export const PRODUCT_LABELS: Record<Product, string> = {
  commercial_loan: "Commercial loans",
  open_end: "Open-end credit",
  factoring: "Factoring and receivables purchases",
  sales_based: "Sales-based financing",
  lease: "Leases",
};

export type StateRule = {
  state: string;
  law: string;
  products: Product[];
  max_amount_cents: number | null;
  max_inclusive: boolean | null;
  broker_registration: boolean;
  disclosure_by: string | null;
  retention_years: number | null;
  source_url: string;
  last_verified_on: string;
  notes: string | null;
};

// The machine copy of the research's state table (CD §3.1), checked against the research file by tests/unit/funding/rules.test.ts. Each
// rule's dated duties (`deadlines`) are read by deadlines.ts and are not a column of state_rules, so they are left out here.
export const STATE_RULES: StateRule[] = rules.map((rule) => {
  const copy: StateRule & { deadlines?: unknown } = { ...(rule as StateRule) };
  delete copy.deadlines;
  return copy;
});

const whole = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100);

// Which offers a rule covers, in the research's words: "$500,000 or less", "Less than $1,000,000", or "No dollar cap".
export const capText = (rule: Pick<StateRule, "max_amount_cents" | "max_inclusive">): string =>
  rule.max_amount_cents === null ? "No dollar cap" : rule.max_inclusive ? `${whole(rule.max_amount_cents)} or less` : `Less than ${whole(rule.max_amount_cents)}`;

// A client's own state registrations (CD §11.4 D3); registrations.kind and .status check the same lists. Records only (ruling FR36).
// annual_report (engine Task 90): a yearly filing, such as California's commercial financing annual report, marked done from the HQ deadlines.
export const REGISTRATION_KINDS = ["commercial_broker", "sales_based_broker", "credit_services", "credit_services_bond", "annual_report"] as const;
export type RegistrationKind = (typeof REGISTRATION_KINDS)[number];
export const REGISTRATION_KIND_LABELS: Record<RegistrationKind, string> = {
  commercial_broker: "Commercial financing broker",
  sales_based_broker: "Sales-based financing broker",
  credit_services: "Credit services organization",
  credit_services_bond: "Credit services bond",
  annual_report: "Annual report filed",
};
export const REGISTRATION_STATUSES = ["active", "pending", "lapsed"] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number];
export const REGISTRATION_STATUS_LABELS: Record<RegistrationStatus, string> = { active: "Active", pending: "Pending", lapsed: "Lapsed" };
