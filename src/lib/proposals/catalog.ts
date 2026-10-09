import { z } from "zod";
import { daysBetween } from "@/lib/time";
import { MODULE_KEYS } from "./modules";
import prices from "./software-prices.json";

// The machine copy of §1 of docs/research/pricing/software-prices-2026.md. Edit both together. One row per plan; prices are the
// lower, annual monthly figure in integer cents. `basis` is the research file's code for the figure:
//   V  read on the vendor's own pricing page          VS  search excerpt of the vendor's domain
//   D  derived from vendor figures (see derived_from)   T   third-party figure          NP  not published
//   unverified  the file marks V, but a caveat in the file means the figure is not safe to show (the row's `note` says which)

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
  unit: z.string().min(1),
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

export const CATALOG: CatalogRow[] = z.array(catalogRowSchema).parse(prices);
export const CATALOG_CHECKED = "2026-10-08";

export const catalogRow = (id: string): CatalogRow | undefined => CATALOG.find((row) => row.id === id);

// Ruling PG5(a): only a figure read on the vendor's own page may back a number a prospect sees. A D row qualifies only when it
// names the basis of every input it derives from and all are V; in this catalog that is the research row's own code for the list
// price and the vendor-stated percentage. VS, T, NP and unverified never qualify.
export const isProposalSource = (row: CatalogRow): boolean =>
  row.basis === "V" || (row.basis === "D" && row.derived_from !== undefined && row.derived_from.length > 0 && row.derived_from.every((b) => b === "V"));

// The catalog price a new tool line starts with, or null when the editor must ask for the prospect's own figure. Never a quote.
export const prefillCents = (row: CatalogRow): number | null => (isProposalSource(row) ? row.price_cents : null);

// Prices change; past 90 days the catalog is stale [assumption, spec §3].
export const catalogStale = (today: string): boolean => daysBetween(CATALOG_CHECKED, today) > 90;

export const BASIS_WORDS: Record<CatalogBasis, string> = {
  V: "vendor pricing page",
  VS: "vendor page, search excerpt",
  D: "derived from vendor figures",
  T: "third-party figure",
  NP: "not published",
  unverified: "not verified on the vendor page",
};
