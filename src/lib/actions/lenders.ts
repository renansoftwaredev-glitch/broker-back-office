"use server";

import { z } from "zod";
import type { TablesInsert, TablesUpdate } from "@/lib/database.types";
import { addLenderDirectory } from "@/lib/data/lenders";
import { FUNDING_PRODUCTS } from "@/lib/funding/authorizations";
import {
  AGREEMENT_FILE, AGREEMENT_TERMS, CHANNELS, COMMISSION_BASES, CREDENTIALS_PASSWORD, CRITERIA, type CriterionKey, ENTITY_TYPES, LENDER_CLASSES, LENDER_STATUSES,
  looksLikePassword, MONEY_ONLY, SOURCE_MISSING, type TermKey,
} from "@/lib/funding/lenders";
import type { LenderStatus } from "@/lib/funding/match";
import { DIRECTORY } from "@/lib/funding/programs";
import { isState } from "@/lib/funding/rules";
import { MAX_VALUE_CENTS, toCents } from "@/lib/money";
import { cleanFigure } from "@/lib/proposals/figure";
import { addDays, localDate } from "@/lib/time";
import { VAULT_CLASSES } from "@/lib/vault/files";
import { attempt, begin, dbFailure, fail, invalid, recordId, requiredText, type Supabase, writtenId } from "./common";
import type { ActionResult } from "./result";

// The lender screens' actions (Funding Task 21, spec §5.3). Members who reach a funding client keep its lenders, agreements and criteria;
// commission rules are money (the money rule); a status changes only through lender_set_status, which audits it; staff pause or offboard a
// lender rather than delete it (FR39). The database checks every rule again; these check first so the message is plain.

// ---------------------------------------------------------------- fields

// A real calendar day before 2200 (agreements: grow-only retention would keep a mistyped far date forever). Blank is null.
const isDay = (text: string) => text >= "0001-01-01" && z.iso.date().safeParse(text).success;
const BEFORE_2200 = "Use a date before 2200";
const day = z
  .string()
  .trim()
  .refine((t) => t === "" || isDay(t), "Use a date")
  .refine((t) => t === "" || t < "2200-01-01", BEFORE_2200)
  .transform((t) => t || null);
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use ${max} characters or fewer`)
    .transform((t) => t || null);
const whole = (min: number, max: number) =>
  z
    .string()
    .trim()
    .transform((t, ctx) => {
      if (t === "") return null;
      if (!/^\d{1,9}$/.test(t) || Number(t) < min || Number(t) > max) ctx.issues.push({ code: "custom", message: `Enter a whole number from ${min} to ${max}`, input: t });
      return Number(t);
    });
// Dollars as typed ("$250,000.50") to integer cents.
const dollars = (min: number) =>
  z
    .string()
    .trim()
    .transform((t, ctx) => {
      if (t === "") return null;
      const cents = toCents(cleanFigure(t, "money"));
      if (cents === null || cents < min || cents > MAX_VALUE_CENTS) ctx.issues.push({ code: "custom", message: "Enter an amount like 5000 or 5000.50", input: t });
      return cents;
    });
// A percent as typed ("9.99" or "10%") to basis points (999, 1000): two decimals, like cents.
const percent = z
  .string()
  .trim()
  .transform((t, ctx) => {
    if (t === "") return null;
    const bp = toCents(cleanFigure(t, "share"));
    if (bp === null || bp > 10_000) ctx.issues.push({ code: "custom", message: "Enter a percent from 0 to 100, like 10 or 9.5", input: t });
    return bp;
  });
const yesNo = z.enum(["", "yes", "no"], { error: "Choose yes, no or not stated" }).transform((v) => (v === "" ? null : v === "yes"));
const optionalChoice = <const T extends readonly string[]>(values: T, error: string) =>
  z.enum(["", ...values] as [string, ...string[]], { error }).transform((v) => (v === "" ? null : (v as T[number])));
const webAddress = (message: string) =>
  z
    .string()
    .trim()
    .max(500, "Use 500 characters or fewer")
    .refine((t) => t === "" || /^https:\/\/\S+$/i.test(t), message)
    .transform((t) => t || null);

// What the caller may do on the client (client_powers: admin, money, vault). Ends the action with `refusal` without the power.
async function requirePower(supabase: Supabase, clientId: number, power: "admin" | "money", refusal: string) {
  const { data, error } = await supabase.rpc("client_powers", { p_client_id: clientId });
  if (error) throw dbFailure(error, "check your access");
  if (!data?.[0]?.[power]) throw fail(refusal);
}

// Lenders are for funding clients (the pages answer 404 for any other). A client the caller cannot see reads as no row and goes on to the
// write, which row-level security refuses as it refuses any other.
async function requireFundingClient(supabase: Supabase, clientId: number) {
  const { data: client, error } = await supabase.from("clients").select("pack_key").eq("id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "check the client");
  if (client && client.pack_key !== "funding") throw fail("Lenders are for clients on the funding pack.");
}

// ---------------------------------------------------------------- lenders

// The text of each form field, as typed; contacts are ids (null: none).
export type LenderInput = {
  client_id: number;
  id?: number; // absent: a new lender (it starts as prospect)
  name: string;
  class: (typeof LENDER_CLASSES)[number];
  channel: string;
  portal_url: string;
  credentials_location: string;
  support_desk: string;
  turn_time_hours: string;
  turn_time_source: string;
  bans_double_funding: "" | "yes" | "no";
  conduct_notes: string;
  next_review_on: string;
  manager_contact_id: number | null;
  backup_contact_id: number | null;
};

const lenderSchema = z.object({
  client_id: recordId(),
  id: recordId().optional(),
  name: requiredText("Enter the lender's name", 120),
  class: z.enum(LENDER_CLASSES, { error: "Choose a kind of lender from the list" }),
  channel: optionalChoice(CHANNELS, "Choose a channel from the list"),
  portal_url: webAddress("Use a web address that starts with https://"),
  credentials_location: z
    .string()
    .trim()
    .max(200, "Use 200 characters or fewer")
    .refine((t) => !looksLikePassword(t), CREDENTIALS_PASSWORD)
    .transform((t) => t || null),
  support_desk: text(500),
  turn_time_hours: whole(0, 8760),
  turn_time_source: text(500),
  bans_double_funding: yesNo,
  conduct_notes: text(4000),
  next_review_on: day,
  manager_contact_id: recordId().nullable(),
  backup_contact_id: recordId().nullable(),
});

// Adds a lender to the client, or saves one of its lenders (by id). The status is never written here (lender_set_status).
export async function saveLender(input: LenderInput): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(lenderSchema, input);
    await requireFundingClient(supabase, data.client_id);
    const { client_id, id, ...fields } = data;
    const { data: rows, error } =
      id === undefined
        ? await supabase.from("lenders").insert({ client_id, ...fields }).select("id")
        : await supabase.from("lenders").update(fields).eq("client_id", client_id).eq("id", id).select("id");
    if (error?.code === "23505") throw invalid({ name: "This client already has a lender with this name" });
    // the database's own guard (lenders.credentials_location); a sensitive number in any field is CR020, said by dbFailure
    if (error?.code === "23514" && error.message?.includes("credentials_location")) throw invalid({ credentials_location: CREDENTIALS_PASSWORD });
    return writtenId(rows, error, "save the lender", "Lender not found.");
  });
}

const statusSchema = z.object({ id: recordId(), status: z.enum(LENDER_STATUSES, { error: "Choose a status from the list" }) });

// Sets a lender's status through lender_set_status, which checks access and audits the change (lender.status_changed). Pause: the
// lender leaves matching and open files continue. Offboard: every record is kept.
export async function setLenderStatus(input: { id: number; status: LenderStatus }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(statusSchema, input);
    // a lender the caller cannot see reads as no row: lender_set_status then refuses it, as it refuses an id that does not exist
    const { data: lender, error: readError } = await supabase.from("lenders").select("client_id").eq("id", data.id).maybeSingle();
    if (readError) throw dbFailure(readError, "check the lender");
    if (lender) await requireFundingClient(supabase, lender.client_id);
    const { error } = await supabase.rpc("lender_set_status", { p_lender_id: data.id, p_status: data.status });
    if (error) throw dbFailure(error, "change the status");
    return { ok: true, data: { id: data.id } };
  });
}

// Loads the program directory (Task 19) into the client: owners and admins of a funding client. Only what is missing is added; `kept`
// counts the programs already loaded, left as they are.
export async function loadLenderDirectory(input: { client_id: number }): Promise<ActionResult<{ added: number; kept: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ client_id: recordId() }), input);
    await requireFundingClient(supabase, data.client_id);
    await requirePower(supabase, data.client_id, "admin", "Only owners and admins can load the programs.");
    const loaded = await addLenderDirectory(supabase, data.client_id);
    if (loaded.error) throw dbFailure(loaded.error, "load the programs");
    return { ok: true, data: { added: loaded.added, kept: DIRECTORY.length - loaded.added } };
  });
}

// ---------------------------------------------------------------- agreements

// Each term as typed (dates YYYY-MM-DD, yes/no as "yes", "no" or "" for not stated, money in dollars); blank is not stated (null).
export type AgreementInput = {
  client_id: number;
  lender_id: number;
  id?: number; // absent: a new agreement
  program_id: number | null;
  vault_document_id: number | null; // a stored vault document of class lender_agreement
  status: "active" | "ended";
  terms: Record<TermKey, string>;
  section_refs: Partial<Record<TermKey, string>>; // the agreement section each term comes from
};

const TERM_FIELDS = { date: day, months: whole(0, 1200), days: whole(0, 3650), yesno: yesNo, money: dollars(0), text: text(2000) } as const;
const SECTION_TERMS = AGREEMENT_TERMS.filter((t) => t.section).map((t) => t.key);

const agreementSchema = z
  .object({
    client_id: recordId(),
    lender_id: recordId(),
    id: recordId().optional(),
    program_id: recordId().nullable(),
    vault_document_id: recordId().nullable(),
    status: z.enum(["active", "ended"], { error: "Choose active or ended" }),
    terms: z.object(Object.fromEntries(AGREEMENT_TERMS.map((t) => [t.key, TERM_FIELDS[t.kind]])) as unknown as Record<TermKey, z.ZodType<string | number | boolean | null>>),
    section_refs: z.partialRecord(z.enum(SECTION_TERMS), z.string().trim().max(100, "Use 100 characters or fewer")),
  })
  .superRefine(({ terms }, ctx) => {
    if (terms.signed_on !== null && terms.ends_on !== null && String(terms.ends_on) < String(terms.signed_on))
      ctx.addIssue({ code: "custom", path: ["terms", "ends_on"], message: "The end date is on or after the signing date" });
  });

// Adds an agreement to the lender, or saves one (by id). A section reference is kept for a stated term only.
export async function saveAgreement(input: AgreementInput): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(agreementSchema, input);
    const { client_id, lender_id, id, terms, section_refs, ...rest } = data;
    const refs = Object.fromEntries(Object.entries(section_refs).filter(([key, ref]) => ref && terms[key as TermKey] !== null));
    // each term parsed by its kind above, so it has its column's type
    const fields = { ...rest, ...terms, section_refs: refs } as TablesUpdate<"lender_agreements">;
    const { data: rows, error } =
      id === undefined
        ? await supabase.from("lender_agreements").insert({ client_id, lender_id, ...fields }).select("id")
        : await supabase.from("lender_agreements").update(fields).eq("client_id", client_id).eq("lender_id", lender_id).eq("id", id).select("id");
    if (error?.code === "22023") throw invalid({ vault_document_id: AGREEMENT_FILE }); // lender_agreement_retain: not a lender agreement
    if (error?.code === "23514") {
      const constraint = error.message ?? "";
      if (constraint.includes("signed_on_bound")) throw invalid({ "terms.signed_on": BEFORE_2200 });
      if (constraint.includes("ends_on_bound")) throw invalid({ "terms.ends_on": BEFORE_2200 });
      if (constraint.includes("dates_check")) throw invalid({ "terms.ends_on": "The end date is on or after the signing date" });
    }
    return writtenId(rows, error, "save the agreement", "Agreement not found.");
  });
}

// ---------------------------------------------------------------- commission rules (the money rule)

export type CommissionRuleInput = {
  client_id: number;
  agreement_id: number;
  id?: number; // absent: a new rule
  product: string; // "": every product
  position: string; // "": any position
  rate: string; // a percent
  basis: string;
  payout_timing: string;
  payout_days: string;
  renewal_rate: string; // a percent
  section_ref: string;
};

const ruleSchema = z.object({
  client_id: recordId(),
  agreement_id: recordId(),
  id: recordId().optional(),
  product: optionalChoice(FUNDING_PRODUCTS, "Choose a product from the list"),
  position: whole(1, 20),
  rate: percent,
  basis: optionalChoice(COMMISSION_BASES, "Choose a basis from the list"),
  payout_timing: text(200),
  payout_days: whole(0, 3650),
  renewal_rate: percent,
  section_ref: text(100),
});

// Adds a commission rule to an agreement, or saves one (by id). Money holders only (owners, admins, staff with the money grant); the
// database's money rule refuses everyone else (42501).
export async function saveCommissionRule(input: CommissionRuleInput): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(ruleSchema, input);
    await requirePower(supabase, data.client_id, "money", MONEY_ONLY);
    const { client_id, agreement_id, id, rate, renewal_rate, ...rest } = data;
    const fields = { ...rest, rate_bp: rate, renewal_rate_bp: renewal_rate };
    const { data: rows, error } =
      id === undefined
        ? await supabase.from("lender_commission_rules").insert({ client_id, agreement_id, ...fields }).select("id")
        : await supabase.from("lender_commission_rules").update(fields).eq("client_id", client_id).eq("agreement_id", agreement_id).eq("id", id).select("id");
    if (error?.code === "42501") throw fail(MONEY_ONLY);
    return writtenId(rows, error, "save the commission rule", "Commission rule not found.");
  });
}

// ---------------------------------------------------------------- criteria

// One product's criteria for a lender: each value as typed (lists as checked boxes or text), and for each stated criterion where it comes
// from (text or an https address) and the day it was checked. `url` is a research page kept from the program directory.
export type CriteriaInput = {
  client_id: number;
  lender_id: number;
  product: string;
  values: Partial<Record<CriterionKey, string | string[]>>;
  sources: Partial<Record<CriterionKey, { source: string; verified_on: string; url?: string }>>;
};

const STATES_HINT = "Use two-letter state codes, such as NV, ND";
const blankList = (list: string[]) => (list.length === 0 ? null : list);
const VALUE_FIELDS = {
  count: (c: { min?: number; max?: number }) => whole(c.min ?? 0, c.max ?? 1_000_000),
  money: (c: { min?: number }) => dollars(c.min ?? 0),
  percent: () => percent,
  text: (c: { max?: number }) => text(c.max ?? 500),
  choice: (c: { options?: Record<string, string> }) => optionalChoice(Object.keys(c.options ?? {}), "Choose one from the list"),
  states: () =>
    z.string().transform((t, ctx) => {
      const codes = t.split(/[\s,]+/).filter(Boolean).map((s) => s.toUpperCase());
      if (!codes.every(isState) || codes.length > 60) ctx.issues.push({ code: "custom", message: STATES_HINT, input: t });
      return blankList([...new Set(codes)]);
    }),
  // one entry per line
  list: () =>
    z.string().transform((t, ctx) => {
      const entries = t.split("\n").map((s) => s.trim()).filter(Boolean);
      if (entries.length > 50 || entries.some((e) => e.length > 120)) ctx.issues.push({ code: "custom", message: "Use up to 50 lines of 120 characters", input: t });
      return blankList([...new Set(entries)]);
    }),
  entity: () =>
    z
      .array(z.string())
      .refine((list) => list.every((e) => (ENTITY_TYPES as readonly string[]).includes(e)), "Choose entity types from the list")
      .transform((list) => blankList(ENTITY_TYPES.filter((e) => list.includes(e)))),
  documents: () =>
    z
      .array(z.string())
      .refine((list) => list.every((c) => (VAULT_CLASSES as readonly string[]).includes(c)), "Choose documents from the list")
      .transform((list) => blankList(VAULT_CLASSES.filter((c) => list.includes(c)))),
} as const;

const valueField = (c: (typeof CRITERIA)[number]) => {
  const field = VALUE_FIELDS[c.kind](c as never) as z.ZodType<unknown>;
  return z.preprocess((v) => v ?? (c.kind === "entity" || c.kind === "documents" ? [] : ""), field);
};
const CRITERION_KEYS = CRITERIA.map((c) => c.key);
// A source written as a web address (a scheme and "//", or www.) must be an https one.
// Starting with "http" counts too: the database refuses such a source unless it starts with https://.
const looksLikeAddress = (source: string) => /^([a-z][a-z0-9+.-]*:\/\/|www\.|http)/i.test(source);
const visible = /[^\s ]/;

const criteriaSchema = z
  .object({
    client_id: recordId(),
    lender_id: recordId(),
    product: z.enum(FUNDING_PRODUCTS, { error: "Choose a product from the list" }),
    values: z.object(Object.fromEntries(CRITERIA.map((c) => [c.key, valueField(c)])) as unknown as Record<CriterionKey, z.ZodType<unknown>>),
    sources: z.partialRecord(
      z.enum(CRITERION_KEYS),
      z.object({ source: z.string().max(500, "Use 500 characters or fewer"), verified_on: z.string(), url: z.string().optional() }),
    ),
  })
  .superRefine(({ values, sources }, ctx) => {
    const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
    for (const key of CRITERION_KEYS) {
      if (values[key] === null) continue;
      const entry = sources[key];
      const source = entry?.source.trim() ?? "";
      if (!visible.test(source)) issue(["sources", key], SOURCE_MISSING);
      else if (looksLikeAddress(source) && !source.startsWith("https://")) issue(["sources", key], "A web address here starts with https://");
      const checked = entry?.verified_on.trim() ?? "";
      if (!isDay(checked)) issue(["sources", key, "verified_on"], "Say the day you checked it");
      // a day not yet come is refused; tomorrow in UTC is allowed (it is already today for a client ahead of UTC)
      else if (checked > addDays(localDate(new Date(), "UTC"), 1)) issue(["sources", key, "verified_on"], "Use the day you checked it, today or earlier");
      if (entry?.url !== undefined && !/^https:\/\/\S+$/.test(entry.url)) issue(["sources", key], "A web address here starts with https://");
    }
    const above = (low: CriterionKey, high: CriterionKey) => values[low] !== null && values[high] !== null && Number(values[low]) > Number(values[high]);
    if (above("min_amount_cents", "max_amount_cents")) issue(["values", "max_amount_cents"], "The largest amount is at least the smallest");
    if (above("min_term_months", "max_term_months")) issue(["values", "max_term_months"], "The longest term is at least the shortest");
  });

// Saves one product's criteria for a lender (one row per lender and product): every criterion column is written, null when blank, and
// `sources` holds an entry for each stated one (the database's lender_criteria_sourced check refuses a stated criterion without it).
export async function saveCriteria(input: CriteriaInput): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(criteriaSchema, input);
    const stated = CRITERION_KEYS.filter((key) => data.values[key] !== null);
    const sources = Object.fromEntries(
      stated.map((key) => {
        const { source, verified_on, url } = data.sources[key]!;
        return [key, { source: source.trim(), verified_on: verified_on.trim(), ...(url ? { url } : {}) }];
      }),
    );
    // each value parsed by its criterion's kind above, so it has its column's type
    const row = { client_id: data.client_id, lender_id: data.lender_id, product: data.product, ...data.values, sources } as TablesInsert<"lender_criteria">;
    const { data: rows, error } = await supabase.from("lender_criteria").upsert(row, { onConflict: "client_id,lender_id,product" }).select("id");
    if (error?.code === "23514" && error.message?.includes("lender_criteria_sourced"))
      throw invalid(Object.fromEntries(stated.map((key) => [`sources.${key}`, SOURCE_MISSING])));
    return writtenId(rows, error, "save the criteria", "Lender not found.");
  });
}
