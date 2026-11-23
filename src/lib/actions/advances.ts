"use server";

import { z } from "zod";
import { requireFundingClient } from "@/lib/data/lenders";
import { ADVANCE_SOURCES, ADVANCE_WORDS } from "@/lib/funding/advances";
import { PAYMENT_EVERY } from "@/lib/funding/offers";
import { isRecord } from "@/lib/record";
import { localDate } from "@/lib/time";
import { attempt, begin, blankText, dbFailure, fail, invalid, isDay, optionalDollars, recordId, requiredText, type Supabase, writtenId } from "./common";
import type { ActionResult } from "./result";

// Task F2-D (funding F-2 spec §7.2, §7.4): staff add, edit and mark paid off the deal's current advances and loans. Row-level security keeps
// each to the member's clients, the composite keys keep a row on its own deal, and the database's guard keeps our own funding's row Mark
// funded's; these check the input and the pack, and say each refusal in words.

const PACK_ONLY = "Current advances are for deals of clients on the funding pack.";
type Zone = { clients: { timezone: string } | null };

async function dealOf(supabase: Supabase, id: number) {
  const { data, error } = await supabase.from("opportunities").select("client_id, clients(timezone)").eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "check the deal");
  if (!data) throw fail("Deal not found.");
  await requireFundingClient(supabase, data.client_id, PACK_ONLY);
  return { clientId: data.client_id, today: localDate(new Date(), (data as Zone).clients?.timezone ?? "UTC") };
}

const advanceSchema = z
  .object({
    opportunity_id: recordId(),
    id: recordId().optional(),
    lender_name: requiredText("Enter the lender's name", 120),
    balance: optionalDollars("14200"),
    original: optionalDollars("20000"),
    payback: optionalDollars("27000"),
    payment: optionalDollars("389"),
    payment_every: z.enum([...PAYMENT_EVERY, ""], { error: "Choose how often from the list" }).transform((v) => v || null),
    terms_text: blankText(200),
    // left out only by an edit of our own funding's row, which keeps its source
    source: z.enum(ADVANCE_SOURCES, { error: "Choose where the figures came from" }).optional(),
    as_of: z.string().trim().refine(isDay, "Enter the day these figures are from"),
  })
  .superRefine((v, ctx) => {
    if (v.id === undefined && v.source === undefined) ctx.addIssue({ code: "custom", path: ["source"], message: "Choose where the figures came from" });
    // the client's and a lender's figures start from what is owed; the statements show payments, not a balance
    if (v.balance === null && (v.source === "client" || v.source === "lender")) ctx.addIssue({ code: "custom", path: ["balance"], message: ADVANCE_WORDS.balanceNeeded });
  });

export type AdvanceInput = { [K in keyof z.input<typeof advanceSchema>]: z.input<typeof advanceSchema>[K] };

// Adds a row to the deal, or saves one of its rows (by id), its figures as typed (dollars as cents, blank as not given), as of a day not
// after the client's today.
export async function saveAdvance(input: AdvanceInput): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(advanceSchema, input);
    const { clientId, today } = await dealOf(supabase, data.opportunity_id);
    if (data.as_of > today) throw invalid({ as_of: "Use today or an earlier day" });
    const figures = {
      lender_name: data.lender_name,
      balance_cents: data.balance,
      original_cents: data.original,
      payback_cents: data.payback,
      payment_cents: data.payment,
      payment_every: data.payment_every,
      terms_text: data.terms_text,
      ...(data.source && { source: data.source }),
      as_of: data.as_of,
    };
    const { data: rows, error } =
      data.id === undefined
        ? await supabase.from("funding_advances").insert({ client_id: clientId, opportunity_id: data.opportunity_id, ...figures, source: data.source! }).select("id")
        : await supabase.from("funding_advances").update(figures).eq("id", data.id).eq("opportunity_id", data.opportunity_id).select("id");
    return writtenId(rows, error, "save the advance", "Advance not found.");
  });
}

// The row's client, checked on the funding pack (Still open and Remove)
async function advanceOf(supabase: Supabase, id: number) {
  const { data, error } = await supabase.from("funding_advances").select("client_id").eq("id", id).maybeSingle();
  if (error) throw dbFailure(error, "check the advance");
  if (!data) throw fail("Advance not found.");
  await requireFundingClient(supabase, data.client_id, PACK_ONLY);
}

// EN918 (I1): Still open takes back a Mark paid off done by hand (as F2-2a's Undo); one Mark funded made (it names its offer) stays.
// F2-F fix round 1 (EN928, M2): our own funding's row goes back to the funded day too, so the balance it holds is not read as one the lender
// confirmed since (renewals read a balance dated after the funded day as the lender's figure).
export async function markAdvanceOpen(input: { id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ id: recordId() }), input);
    const { data: row, error: readError } = await supabase.from("funding_advances").select("client_id, source, opportunity_id, payback_cents").eq("id", data.id).maybeSingle();
    if (readError) throw dbFailure(readError, "check the advance");
    if (!row) throw fail("Advance not found.");
    await requireFundingClient(supabase, row.client_id, PACK_ONLY);
    let fundedOn: string | null = null;
    if (row.source === "funded_here") {
      const { data: deal, error: dealError } = await supabase.from("opportunities").select("custom").eq("id", row.opportunity_id).maybeSingle();
      if (dealError) throw dbFailure(dealError, "check the deal");
      const day = isRecord(deal?.custom) ? deal.custom.funded_on : null;
      fundedOn = isDay(day) ? day : null;
    }
    const { data: rows, error } = await supabase
      .from("funding_advances")
      // fix round 2 (EN929, 1): our row exactly as Mark funded left it: the payback as its balance (none without an offer), as of the funded day
      .update({ status: "open", ...(row.source === "funded_here" && { balance_cents: row.payback_cents, ...(fundedOn && { as_of: fundedOn }) }) })
      .eq("id", data.id)
      .eq("status", "paid_off")
      .is("paid_off_offer_id", null)
      .select("id");
    return writtenId(rows, error, "open the advance again", "Only an advance marked paid off by hand opens again.");
  });
}

// EN918 (I2): Remove, for a row a person added by mistake. The database's policy deletes only such a row (never the client's own, our
// funding's or one an offer pays off); any other matches nothing and is said in words.
export async function removeAdvance(input: { id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ id: recordId() }), input);
    await advanceOf(supabase, data.id);
    const { data: rows, error } = await supabase.from("funding_advances").delete().eq("id", data.id).select("id");
    return writtenId(rows, error, "remove the advance", "Only an advance a person added, that no offer pays off, can be removed.");
  });
}

// Mark paid off (§7.2, Minor 9: the other advance an offer pays off): the open row turns paid off as of the client's today.
export async function markAdvancePaidOff(input: { id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ id: recordId() }), input);
    const { data: row, error: readError } = await supabase.from("funding_advances").select("client_id, opportunity_id, clients(timezone)").eq("id", data.id).maybeSingle();
    if (readError) throw dbFailure(readError, "check the advance");
    if (!row) throw fail("Advance not found.");
    await requireFundingClient(supabase, row.client_id, PACK_ONLY);
    const today = localDate(new Date(), (row as Zone).clients?.timezone ?? "UTC");
    const { data: rows, error } = await supabase.from("funding_advances").update({ status: "paid_off", as_of: today }).eq("id", data.id).eq("status", "open").select("id");
    return writtenId(rows, error, "mark the advance paid off", "This advance is already paid off.");
  });
}
