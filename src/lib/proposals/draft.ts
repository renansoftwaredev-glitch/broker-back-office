import { z } from "zod";
import type { RoiBlock, RoiInput } from "@/lib/packs/schema";
import { cleanFigure, typedCents } from "./figure";
import { centsToText, httpsLinkOrBlank } from "./offer";
import { MODULE_KEYS, TEXT_BACK, TEXT_BACK_CLEARED, TEXT_BACK_MESSAGE, type ModuleKey } from "./modules";

// What the person builds for one deal, as typed (spec §3). The browser never sends numbers the snapshot trusts: the builder
// rebuilds every figure on the server from this draft, the pack's ROI block, the offer and the price catalog.

export type RoiPack = { key: string; name: string; version: number; roi: RoiBlock };

// A null `monthly` means the catalog price; text means the business's own figure. Either way it is the price per unit, and the
// quantity multiplies it once, in Task 5 (F13).
export type DraftTool = { catalog_id: string | null; name: string; plan: string; quantity: number; monthly: string | null; modules: ModuleKey[] };

// As typed (PG2b).
export type MissedCallTest = { date: string; placed: string; answered: string; recording_url: string };

// PG8: a figure the person fills in is the prospect's own, so it is stored with that basis ("business", the name RoiInput.basis uses).
// Later steps replace the pack's benchmark with it, and the estimate then no longer rests on an assumption.
export type OwnFigure = { value: string; basis: "business" };

export type ProposalDraft = {
  prepared_for: { person: string; business: string };
  pack_key: string | null;
  locations: number;
  // Keyed by ROI input key. The hourly wage is `figures.cost_per_hour`.
  figures: Record<string, OwnFigure>;
  // PG5b: keyed by estimate key. true shows an estimate that rests on an assumption; absent or false hides it.
  show_estimates: Record<string, boolean>;
  staff_hours: string;
  gross_margin: string;
  // PG3: the hourly wage is shown only when this is true.
  show_wage: boolean;
  tools: DraftTool[];
  option_a: "growth" | "complete";
  include_options: boolean;
  note: string;
  missed_call_test: MissedCallTest;
  // Audit Task 14 (spec §10.1): the reviewed audit this proposal uses and the gap numbers of its frozen report shown as "What we found"
  // (at most 6). Absent or null: none. The send reads the audit again through row-level security; the browser sends only these numbers.
  audit?: { id: number; found: number[] } | null;
};

const chars = (max: number) => z.string().max(max, `Use ${max} characters or fewer`);
const key = z.string().regex(/^[a-z0-9_]+$/).max(60);

function validDay(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// All four blank, or the date, calls placed and calls answered all filled (PG2b). The recording alone proves nothing.
const missedCallTestSchema = z.strictObject({ date: z.string(), placed: z.string(), answered: z.string(), recording_url: httpsLinkOrBlank }).check((ctx) => {
  const t = ctx.value;
  const issue = (message: string, field: string) => ctx.issues.push({ code: "custom", message, input: t, path: [field] });
  const counts = /^(?:0|[1-9]\d{0,3})$/;
  const filled = [t.date, t.placed, t.answered].filter((text) => text !== "").length;
  const partial = filled > 0 && filled < 3;
  if (t.recording_url !== "" && filled === 0) issue("Add the date, calls placed and calls answered, or clear this link.", "recording_url");

  if (t.date !== "") {
    if (!validDay(t.date)) issue("Use a day like 2026-10-07", "date");
  } else if (partial) issue("Fill in the date, calls placed and calls answered, or clear all three.", "date");

  let placed: number | null = null;
  if (t.placed !== "") {
    if (counts.test(t.placed) && Number(t.placed) >= 1 && Number(t.placed) <= 1000) placed = Number(t.placed);
    else issue("Use a whole number from 1 to 1000", "placed");
  } else if (partial) issue("Fill in the date, calls placed and calls answered, or clear all three.", "placed");

  if (t.answered !== "") {
    if (!counts.test(t.answered) || Number(t.answered) > 1000) issue("Use a whole number from 0 to 1000", "answered");
    else if (placed !== null && Number(t.answered) > placed) issue("Answered calls cannot be more than calls placed", "answered");
  } else if (partial) issue("Fill in the date, calls placed and calls answered, or clear all three.", "answered");
});

// A catalog tool takes its name and plan from the catalog, so they may be blank; a tool the person typed in needs a name.
const toolSchema = z.strictObject({
  catalog_id: chars(120).nullable(),
  name: chars(120),
  plan: chars(120),
  quantity: z.number().int("Use a whole number from 1 to 500").min(1, "Use a whole number from 1 to 500").max(500, "Use a whole number from 1 to 500"),
  // null is the catalog price; text is the business's own figure, so "" is neither.
  monthly: chars(20).refine((text) => text.trim() !== "", "Enter an amount, or use the catalog price").nullable(),
  modules: z.array(z.enum(MODULE_KEYS)).max(3),
}).check((ctx) => {
  if (ctx.value.catalog_id === null && ctx.value.name.trim() === "") ctx.issues.push({ code: "custom", message: "Name this tool", input: ctx.value, path: ["name"] });
});

export const draftSchema: z.ZodType<ProposalDraft> = z
  .strictObject({
    prepared_for: z.strictObject({ person: chars(200), business: chars(200) }),
    pack_key: z.string().regex(/^[a-z0-9_-]+$/).max(60).nullable(),
    locations: z.number().int("Use a whole number from 1 to 100").min(1, "Use a whole number from 1 to 100").max(100, "Use a whole number from 1 to 100"),
    figures: z.record(key, z.strictObject({ value: chars(20), basis: z.literal("business") })).refine((figures) => Object.keys(figures).length <= 40, "Use 40 figures or fewer"),
    show_estimates: z.record(key, z.boolean()).refine((shown) => Object.keys(shown).length <= 40, "Use 40 estimates or fewer"),
    staff_hours: chars(20),
    gross_margin: chars(20),
    show_wage: z.boolean(),
    tools: z.array(toolSchema).max(30, "Use 30 tools or fewer"),
    option_a: z.enum(["growth", "complete"]),
    include_options: z.boolean(),
    note: chars(600),
    missed_call_test: missedCallTestSchema,
    audit: z.strictObject({ id: z.number().int().positive(), found: z.array(z.number().int().positive()).max(6) }).nullable().optional(),
  })
  .check((ctx) => {
    const draft = ctx.value;
    // Each raw text leaf on its own, never joined or stringified (F18).
    const refuse = (text: string, path: (string | number)[]) => {
      if (!TEXT_BACK_CLEARED && TEXT_BACK.test(text)) ctx.issues.push({ code: "custom", message: TEXT_BACK_MESSAGE, input: draft, path });
    };
    refuse(draft.prepared_for.person, ["prepared_for", "person"]);
    refuse(draft.prepared_for.business, ["prepared_for", "business"]);
    draft.tools.forEach((tool, i) => {
      refuse(tool.name, ["tools", i, "name"]);
      refuse(tool.plan, ["tools", i, "plan"]);
    });
    refuse(draft.note, ["note"]);
  });

// A typed figure as a number: a count or hours as written, a share as a fraction, money as cents. Blank means "keep the benchmark".
export function parseFigure(unit: RoiInput["unit"], text: string): { ok: true; value: number | null } | { ok: false; error: string } {
  if (text.trim() === "") return { ok: true, value: null };
  if (unit === "money") {
    const value = typedCents(text);
    return value === null ? { ok: false, error: "Enter an amount like 350 or 349.99" } : { ok: true, value };
  }
  const t = cleanFigure(text, unit === "share" ? "share" : "plain");
  const number = /^\d+(?:\.\d+)?$/.test(t) ? Number(t) : Number.NaN;
  if (unit === "share") {
    // "e-2" moves the decimal point in the digits, so 33.3 becomes exactly 0.333 and not 33.3 / 100.
    return number <= 100 ? { ok: true, value: Number(`${t}e-2`) } : { ok: false, error: "Use a percent from 0 to 100" };
  }
  return Number.isFinite(number) ? { ok: true, value: number } : { ok: false, error: "Enter a number, 0 or more" };
}

// The deal fields the draft starts from. `custom` is the deal's custom fields; the draft never writes back to it.
export type DealPrefill = { business: string; person: string; custom: Record<string, unknown> };

// A deal field is a whole number, in cents when the input is money.
function dealFigure(unit: RoiInput["unit"], value: unknown): string | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return null;
  if (unit === "count") return String(value);
  return unit === "money" ? centsToText(value) : null;
}

export function prefillDraft(deal: DealPrefill, packs: RoiPack[]): ProposalDraft {
  const { custom } = deal;
  const pack = typeof custom.industry === "string" ? (packs.find((p) => p.name === custom.industry) ?? null) : null;
  const figures: Record<string, OwnFigure> = {};
  for (const input of pack?.roi.inputs ?? []) {
    if (!input.deal_field) continue;
    const value = dealFigure(input.unit, custom[input.deal_field]);
    if (value !== null) figures[input.key] = { value, basis: "business" };
  }
  const { locations } = custom;
  return {
    prepared_for: { person: deal.person.slice(0, 200), business: deal.business.slice(0, 200) },
    pack_key: pack?.key ?? null,
    locations: typeof locations === "number" && Number.isInteger(locations) && locations >= 1 && locations <= 100 ? locations : 1,
    figures,
    show_estimates: {},
    staff_hours: "",
    gross_margin: "",
    show_wage: false,
    tools: [],
    option_a: "growth",
    include_options: true,
    note: "",
    missed_call_test: { date: "", placed: "", answered: "", recording_url: "" },
  };
}
