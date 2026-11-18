// The items catalogue (Task F1-2a, funding spec §14.1): every thing a funding file can need from the client, with the client's title, a
// helper line, the vault class it lands in (null: the identity numbers, which are vault values), the phase that asks for it by default and
// the products it applies to (none listed: every product). Pure, and safe for the browser. Its SQL twin is private.funding_item_keys()
// (the funding_f1_intake migration); tests/fixtures/funding/item-keys.json holds the keys both must equal (tests/unit/funding/items.test.ts,
// supabase/tests/funding_f1_intake.test.sql). Every title and helper passes claimProblems.
import type { VaultClass } from "@/lib/vault/files";

export type ItemPhase = "application" | "underwriting" | "funding";
export type Item = { key: string; title: string; staff?: string; helper: string; class: VaultClass | null; phase: ItemPhase; products?: readonly string[] };

export const ITEMS = [
  { key: "bank_statements", title: "Business bank statements, last 3 months, all pages", helper: "The PDFs your bank gives you, every page.", class: "bank_statement", phase: "application" },
  { key: "owner_id", title: "A photo ID for each owner", helper: "A driver's license or passport, front and back.", class: "identity", phase: "application" },
  { key: "details", title: "Your identity numbers (secure)", staff: "Identity numbers (secure)", helper: "Entered on a secure step, never by email.", class: null, phase: "application" },
  // F2-B: signed on the link (seven initials and a signature), never uploaded; a business funding file's only (missing.ts)
  { key: "fee_agreement", title: "Fee agreement", helper: "Read each point, type your initials next to it, then sign.", class: null, phase: "application" },
  // F2-C2: each owner with 20% or more signs their own copy on their own link; wanted while one has not (missing.ts), never a lender's
  { key: "owner_sign", title: "Signature from each owner with 20% or more", helper: "Each owner adds their details and signs on their own link.", class: null, phase: "application" },
  { key: "articles", title: "Articles of organization or incorporation", helper: "The filing that formed your business with the state.", class: "business_document", phase: "application" },
  { key: "ein_letter", title: "The IRS letter with your EIN", staff: "The IRS letter with the business's EIN", helper: "The letter the IRS sent when it gave you the EIN.", class: "business_document", phase: "application" },
  { key: "operating_agreement", title: "Operating agreement", helper: "The signed agreement between the owners.", class: "business_document", phase: "application" },
  { key: "tax_return", title: "Last business tax return", helper: "Every page of the latest return you filed.", class: "tax_return", phase: "underwriting" },
  { key: "pnl_ytd", title: "Profit and loss, this year to date", helper: "From your bookkeeping, through last month.", class: "business_document", phase: "underwriting" },
  { key: "balance_sheet", title: "Balance sheet", helper: "From your bookkeeping, as of last month.", class: "business_document", phase: "underwriting" },
  { key: "debt_schedule", title: "A list of your business debts", staff: "A list of the business's debts", helper: "Each lender, the balance and the monthly payment.", class: "business_document", phase: "underwriting" },
  { key: "merchant_statements", title: "Card processing statements, last 3 months", helper: "The monthly statements from your card processor.", class: "business_document", phase: "underwriting" },
  { key: "ar_aging", title: "Accounts receivable aging report", helper: "What customers owe you, by how long it is past due.", class: "business_document", phase: "underwriting" },
  { key: "equipment_quote", title: "The equipment quote or invoice", helper: "From the seller, with the price and the model.", class: "business_document", phase: "underwriting", products: ["Equipment"] },
  { key: "sba_1919", title: "SBA Form 1919", helper: "The SBA's borrower information form, signed.", class: "business_document", phase: "underwriting", products: ["SBA"] },
  { key: "sba_413", title: "SBA Form 413", helper: "The SBA's personal financial statement, signed.", class: "business_document", phase: "underwriting", products: ["SBA"] },
  { key: "voided_check", title: "A voided business check", helper: "A check from the business account, marked VOID.", class: "business_document", phase: "funding" },
  { key: "landlord_letter", title: "A letter from your landlord", staff: "A letter from the business's landlord", helper: "Saying you rent the space and pay on time.", class: "business_document", phase: "funding" },
  { key: "payoff_letter", title: "A payoff letter for your current advance", staff: "A payoff letter for the current advance", helper: "From the company you owe, with the payoff amount.", class: "business_document", phase: "funding" },
  { key: "other", title: "Another document", helper: "What it is and why it is asked for is named on the request.", class: "business_document", phase: "underwriting" },
] as const satisfies readonly Item[];

export type ItemKey = (typeof ITEMS)[number]["key"];
export const ITEM_KEYS: readonly ItemKey[] = ITEMS.map((i) => i.key);
export const isItemKey = (key: string): key is ItemKey => (ITEM_KEYS as readonly string[]).includes(key);
export const itemOf = (key: ItemKey): Item => ITEMS.find((i) => i.key === key)!;

// F2-K (C586): staff screens speak about the client ("the business's EIN"); the client's own link, and every message to the client, keep the
// title in the client's words. A title as stored (a catalogue item's, or an owner's own "Your photo ID", owner_link_ask) in staff words;
// any other title as it is.
const STAFF_TITLES = new Map<string, string>([...(ITEMS as readonly Item[]).flatMap((i) => (i.staff ? [[i.title, i.staff] as const] : [])), ["Your photo ID", "Photo ID"]]);
export const staffTitle = (title: string): string => STAFF_TITLES.get(title) ?? title;

/** The items that apply to a product (null: not chosen yet, so only the items every product needs). */
export const itemsFor = (product: string | null): Item[] =>
  ITEMS.filter((i: Item) => i.products === undefined || (product !== null && i.products.includes(product)));
