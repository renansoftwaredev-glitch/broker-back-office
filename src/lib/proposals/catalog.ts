import { z } from "zod";
import { daysBetween } from "@/lib/time";
import { MODULE_KEYS } from "./modules";
import prices from "./software-prices.json" with { type: "json" }; // the attribute lets Node and Playwright load it too

// The machine copy of §1 of docs/research/pricing/software-prices-2026.md. Edit both together. One row per plan; prices are the
// lower, annual monthly figure in integer cents. `basis` is the research file's code for the figure:
//   V  read on the vendor's own pricing page          VS  search excerpt of the vendor's domain
//   D  computed from vendor figures (derived_from lists their bases; the note says how)   T  third-party figure   NP  not published
//   unverified  the file marks V, but a caveat in the file leaves doubt (the row's `note` says which); when in doubt, it is not
//               a proposal source (ruling PG6)
// `price_kind` is "from" when the research file words the figure "from" or "about" (a starting price), else "exact".
// `billed` is "annual" when the research file states `price_cents` as the monthly equivalent of an annual plan, and "monthly"
// when it does not (not stated as annual-billed; the file may not say how the plan is billed). `per_user` is true only when that plan is priced per user or per seat, so Task 5 multiplies by quantity only then.

export const CATALOG_BASES = ["V", "VS", "D", "T", "NP", "unverified"] as const;
export type CatalogBasis = (typeof CATALOG_BASES)[number];
export type CatalogFit = "replace" | "connect" | "connect_partial" | "stays";

export const catalogRowSchema = z.strictObject({
  id: z.string().min(1),
  group: z.string().min(1),
  tool: z.string().min(1),
  category: z.string().min(1),
  plan: z.string().min(1),
  price_cents: z.number().int().nonnegative().nullable(),
  price_kind: z.enum(["exact", "from"]),
  billed: z.enum(["annual", "monthly"]),
  unit: z.string().min(1),
  per_user: z.boolean(),
  fit: z.enum(["replace", "connect", "connect_partial", "stays"]),
  modules: z.array(z.enum(MODULE_KEYS)),
  basis: z.enum(CATALOG_BASES),
  url: z.string().startsWith("https://"),
  checked: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  // For basis D: the research file's basis code of each figure the derivation uses.
  derived_from: z.array(z.enum(CATALOG_BASES)).optional(),
  note: z.string().min(1).optional(),
});
export type CatalogRow = z.infer<typeof catalogRowSchema>;

// Frozen, rows and their arrays too: nothing edits the catalog at run time.
const rows = z.array(catalogRowSchema).parse(prices);
for (const r of rows) {
  Object.freeze(r.modules);
  if (r.derived_from) Object.freeze(r.derived_from);
  Object.freeze(r);
}
export const CATALOG: readonly CatalogRow[] = Object.freeze(rows);
export const CATALOG_CHECKED = "2026-10-08";

export const catalogRow = (id: string): CatalogRow | undefined => CATALOG.find((row) => row.id === id);

// Ruling PG5(a): only a figure read on the vendor's own page may back a number a prospect sees. A D row qualifies only when it
// names the basis of every input it derives from and all are V (the research row's own code for each figure it uses). VS, T, NP
// and unverified never qualify. Today's D rows are HighLevel's three plans, whose monthly figure is the annual total divided by 12.
export const isProposalSource = (row: CatalogRow): boolean =>
  row.basis === "V" || (row.basis === "D" && row.derived_from !== undefined && row.derived_from.length > 0 && row.derived_from.every((b) => b === "V"));

// The catalog price a new tool line starts with, or null when the editor must ask for the prospect's own figure. Never a quote.
export const prefillCents = (row: CatalogRow): number | null => (isProposalSource(row) ? row.price_cents : null);

// The caption a price carries on a proposal, beside the vendor and the check date.
export const priceLabel = (row: CatalogRow): string =>
  `${row.price_kind === "from" ? "Starting list price" : "List price"}${row.billed === "annual" ? " (billed annually)" : ""}`;

// Prices change; past 90 days the catalog is stale [assumption, spec §3].
export const catalogStale = (today: string): boolean => daysBetween(CATALOG_CHECKED, today) > 90;

export const BASIS_WORDS: Record<CatalogBasis, string> = {
  V: "vendor pricing page",
  VS: "vendor page, search excerpt",
  D: "derived from vendor pricing page figures",
  T: "third-party figure",
  NP: "not published",
  unverified: "not verified on the vendor page",
};
