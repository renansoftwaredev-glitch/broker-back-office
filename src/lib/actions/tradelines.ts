"use server";

import { z } from "zod";
import { one } from "@/lib/data/load";
import { BUREAU_LABELS, BUREAUS, type Bureau, TRADELINE_TYPES, TRADELINE_WORDS, type TradelineType } from "@/lib/funding/tradelines";
import { MAX_VALUE_CENTS, toCents } from "@/lib/money";
import { localDate } from "@/lib/time";
import { attempt, begin, dbFailure, fail, invalid, recordId, requiredText, type Supabase, writtenId } from "./common";
import type { ActionResult } from "./result";

// Tradelines on a business credit deal (Funding Task 14, spec §4.3). The vendor's claim and the verified reports are separate writes to
// separate tables; nothing here turns a claim into a verification. The database adds the file-check task when a tradeline is approved
// and closes it on the first verified report (tradeline_check_task, tradeline_report_closes_check). A verified report names its source
// (FR34); only owners and admins remove a tradeline or a report, and the database records each removal (FR35).

// The text of each form field, as typed. Money is in dollars here and in cents in the database.
export type TradelineInput = {
  client_id: number;
  opportunity_id: number;
  id?: number; // absent: a new tradeline
  vendor: string;
  type: TradelineType;
  applied_on: string;
  approved_on: string;
  limit: string;
  terms: string;
  fee: string;
  renewal_on: string;
  due_on: string;
  paid_on: string;
  claimed_bureaus: Bureau[];
  claim_source: string;
};

// A real calendar day, as the date column reads it (the column has no year 0).
const isDay = (text: string) => text >= "0001-01-01" && z.iso.date().safeParse(text).success;
// Blank is null.
const day = z
  .string()
  .trim()
  .refine((text) => text === "" || isDay(text), "Use a date")
  .transform((text) => text || null);
// Blank is null; "5,000" and "$5000.50" read as dollars.
const dollars = z
  .string()
  .trim()
  .transform((text, ctx) => {
    if (text === "") return null;
    const cents = toCents(text.replace(/^\$/, "").replaceAll(",", ""));
    if (cents === null || cents > MAX_VALUE_CENTS) ctx.issues.push({ code: "custom", message: "Enter an amount like 5000 or 5000.50", input: text });
    return cents;
  });
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use ${max} characters or fewer`)
    .transform((text) => text || null);

const tradelineSchema = z.object({
  client_id: recordId(),
  opportunity_id: recordId(),
  id: recordId().optional(),
  vendor: requiredText("Enter the vendor", 120),
  type: z.enum(TRADELINE_TYPES, { error: "Choose a type from the list" }),
  applied_on: day,
  approved_on: day,
  limit: dollars,
  terms: optional(200),
  fee: dollars,
  renewal_on: day,
  due_on: day,
  paid_on: day,
  // once each, in a fixed order
  claimed_bureaus: z
    .array(z.enum(BUREAUS, { error: "Choose D&B, Experian or Equifax" }))
    .max(10)
    .transform((list) => BUREAUS.filter((bureau) => list.includes(bureau))),
  claim_source: optional(200),
});

// Adds a tradeline to the deal, or saves one of its tradelines (by id). The deal and the client never change on a save, and
// check_task_id is never sent: only the database sets it.
export async function saveTradeline(input: TradelineInput): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(tradelineSchema, input);
    const fields = {
      vendor: data.vendor,
      type: data.type,
      applied_on: data.applied_on,
      approved_on: data.approved_on,
      limit_cents: data.limit,
      terms: data.terms,
      fee_cents: data.fee,
      renewal_on: data.renewal_on,
      due_on: data.due_on,
      paid_on: data.paid_on,
      claimed_bureaus: data.claimed_bureaus,
      claim_source: data.claim_source,
    };
    const { data: rows, error } =
      data.id === undefined
        ? await supabase.from("tradelines").insert({ client_id: data.client_id, opportunity_id: data.opportunity_id, ...fields }).select("id")
        : await supabase
            .from("tradelines")
            .update(fields)
            .eq("client_id", data.client_id)
            .eq("opportunity_id", data.opportunity_id)
            .eq("id", data.id)
            .select("id");
    return writtenId(rows, error, "save the tradeline", "Tradeline not found.");
  });
}

const reportSchema = z
  .object({
    tradeline_id: recordId(),
    bureau: z.enum(BUREAUS, { error: "Choose D&B, Experian or Equifax" }),
    seen_on: z.string().trim().refine(isDay, "Use a date"),
    vault_document_id: recordId().nullable(),
    source_note: optional(200),
  })
  // FR34: the report it was seen on, or where it was seen
  .refine((r) => r.vault_document_id !== null || r.source_note !== null, { path: ["source_note"], error: TRADELINE_WORDS.sourceMissing });

// Records that the tradeline was seen on a bureau's file: the bureau, the date it was seen (today or earlier, in the client's time zone)
// and its source: the credit report it was seen on (a stored credit report of the same deal), or a note saying where. One row per bureau;
// a report is never edited (removed and recorded again).
export async function recordTradelineReport(input: {
  tradeline_id: number;
  bureau: "dnb" | "experian" | "equifax";
  seen_on: string;
  vault_document_id: number | null;
  source_note: string;
}): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(reportSchema, input);
    const { data: tradeline, error } = await supabase
      .from("tradelines")
      .select("id, client_id, opportunity_id, clients(timezone)")
      .eq("id", data.tradeline_id)
      .maybeSingle();
    if (error) throw dbFailure(error, "read the tradeline");
    const client = one(tradeline?.clients);
    if (!tradeline || !client) throw fail("Tradeline not found.");
    if (data.seen_on > localDate(new Date(), client.timezone)) throw invalid({ seen_on: "Use the date you saw it, today or earlier" });

    if (data.vault_document_id !== null) {
      const { data: document, error: documentError } = await supabase
        .from("vault_documents")
        .select("id")
        .eq("client_id", tradeline.client_id)
        .eq("opportunity_id", tradeline.opportunity_id)
        .eq("id", data.vault_document_id)
        .eq("class", "credit_report")
        .eq("status", "stored")
        .maybeSingle();
      if (documentError) throw dbFailure(documentError, "read the credit report");
      if (!document) throw invalid({ vault_document_id: "Choose a stored credit report from this deal's documents" });
    }

    const { data: rows, error: writeError } = await supabase
      .from("tradeline_reports")
      .insert({
        client_id: tradeline.client_id,
        tradeline_id: tradeline.id,
        bureau: data.bureau,
        seen_on: data.seen_on,
        vault_document_id: data.vault_document_id,
        source_note: data.source_note,
      })
      .select("id");
    if (writeError?.code === "23505") throw fail(`${BUREAU_LABELS[data.bureau]} is already verified for this tradeline.`);
    return writtenId(rows, writeError, "record the verified report", "Tradeline not found.");
  });
}

// ---------------------------------------------------------------- removing (FR35)

const removeSchema = z.object({ client_id: recordId(), id: recordId() });

// Owners and admins only (the database's delete policy says the same); the removal trigger writes the audit row. A tradeline's verified
// reports go with it; when a tradeline's last report goes, its file-check task opens again.
async function remove(supabase: Supabase, table: "tradelines" | "tradeline_reports", clientId: number, id: number, onlyAdmins: string) {
  const { data: powers, error } = await supabase.rpc("client_powers", { p_client_id: clientId });
  if (error) throw dbFailure(error, "check your role");
  if (!powers?.[0]?.admin) throw fail(onlyAdmins);
  const { data: rows, error: deleteError } = await supabase.from(table).delete().match({ client_id: clientId, id }).select("id");
  return writtenId(rows, deleteError, "remove it", "Not found.");
}

export async function removeTradeline(input: { client_id: number; id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(removeSchema, input);
    return remove(supabase, "tradelines", data.client_id, data.id, TRADELINE_WORDS.onlyAdminsTradeline);
  });
}

export async function removeTradelineReport(input: { client_id: number; id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(removeSchema, input);
    return remove(supabase, "tradeline_reports", data.client_id, data.id, TRADELINE_WORDS.onlyAdminsReport);
  });
}
