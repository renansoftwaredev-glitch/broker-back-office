"use server";

import { z } from "zod";
import { requireFundingClient } from "@/lib/data/lenders";
import { FUNDING_PRODUCTS } from "@/lib/funding/authorizations";
import { CLOSED_STATUSES } from "@/lib/funding/deal-facts";
import { CARD_PRODUCTS, PACKAGE_CHANNELS, type PackageChannel, SEND_WORDS } from "@/lib/funding/submissions";
import { requireModule } from "@/lib/plans/entitlements";
import { ActionError, attempt, begin, dbFailure, fail, recordId, type Supabase } from "./common";
import type { ActionResult } from "./result";

// Packaging a funding deal for a lender and recording it as sent (Funding Task 24, spec §5.4, §5.5). The database decides: package_check
// names what is missing (each also a task on the deal), submission_package refuses a package the check does not pass, or a stacking
// situation without the acknowledgement (CR022), and a lender whose package is already open on the deal, for a card the same issuer's
// (CR042, C572), and submission_mark_sent runs the check again at the send. Nothing here sends anything
// to a lender: the person submits on the lender's portal or from their own mailbox, then marks it submitted. Each needs the lender hub on
// the client's plan (plans spec §9.4: requireModule, PL001).

const ALREADY_SENT = "This submission was already sent.";
const PACK_ONLY = "Lender submissions are for deals of clients on the funding pack.";
const CARD_ISSUER = "Enter the card issuer: one package per issuer";

// fix round 1, M8: as the other lender actions, a client on another pack is refused before anything is called. A deal or submission the
// caller cannot see reads as no row and goes on to the function, which refuses it as it refuses any other (no oracle); so does a
// submission the plan hides (the row guard and package_check answer PL001). Returns the client's id, or null for no row.
async function fundingOnly(supabase: Supabase, of: { opportunity_id: number } | { submission_id: number }): Promise<number | null> {
  const { data, error } =
    "opportunity_id" in of
      ? await supabase.from("opportunities").select("client_id").eq("id", of.opportunity_id).maybeSingle()
      : await supabase.from("submissions").select("client_id").eq("id", of.submission_id).maybeSingle();
  if (error) throw dbFailure(error, "check the deal");
  if (!data) return null;
  await requireFundingClient(supabase, data.client_id, PACK_ONLY);
  return data.client_id;
}

const target22023 = (error: { code?: string }, what: string) =>
  error.code === "22023" ? fail("Choose one of this client's lenders and a funding product.") : dbFailure(error, what);

type Target = { opportunity_id: number; lender_id: number; product: string; issuer: string | null };
type Problem = { code: string; message: string };

// The check and the package themselves, for one lender (fix round 1, EN890 M6: the press is their one caller; the one-lender actions went
// with the one-lender form).
async function runCheck(supabase: Supabase, t: Target): Promise<{ ok: boolean; problems: Problem[] }> {
  const { data: check, error } = await supabase.rpc("package_check", {
    p_opportunity_id: t.opportunity_id,
    p_lender_id: t.lender_id,
    p_product: t.product,
    p_issuer: t.issuer as string, // the generated type cannot say a text argument may be null
  });
  if (error) throw target22023(error, "check the package");
  const result = check as { ok: boolean; problems: Problem[] };
  return { ok: result.ok, problems: result.problems.map(({ code, message }) => ({ code, message })) };
}

async function runPackage(supabase: Supabase, t: Target & { channel: PackageChannel; stacking_ack: boolean }): Promise<number> {
  const { data: id, error } = await supabase.rpc("submission_package", {
    p_opportunity_id: t.opportunity_id,
    p_lender_id: t.lender_id,
    p_product: t.product,
    p_issuer: t.issuer as string,
    p_channel: t.channel,
    p_stacking_ack: t.stacking_ack,
  });
  // C572: a press at the same moment already packaged this lender (the database's guard under the deal lock)
  if (error?.code === "CR042") throw fail(SEND_WORDS.alreadyOpen);
  if (error) throw target22023(error, "make the package");
  return id;
}

const pressSchema = z
  .object({
    opportunity_id: recordId(),
    product: z.enum(FUNDING_PRODUCTS, { error: "Choose the product from the list" }),
    card: z.boolean().optional(),
    stacking_ack: z.boolean({ error: "Say whether you acknowledge the stacking" }),
    lenders: z
      .array(
        z.object({
          lender_id: recordId(),
          channel: z.enum(PACKAGE_CHANNELS, { error: "Choose the lender portal or email" }),
          issuer: z.string().trim().max(120, "Use 120 characters or fewer").nullish().transform((v) => v || null),
        }),
      )
      .min(1, "Tick at least one lender")
      .max(20, "Package up to 20 lenders at a time")
      .refine((ls) => new Set(ls.map((l) => l.lender_id)).size === ls.length, "Tick each lender once"),
  })
  .superRefine((v, ctx) => {
    if (!(CARD_PRODUCTS.includes(v.product) || v.card)) return;
    v.lenders.forEach((l, i) => {
      if (l.issuer === null) ctx.addIssue({ code: "custom", path: ["lenders", i, "issuer"], message: CARD_ISSUER });
    });
  });

// id: the submission packaged. why, when it was not: "check" (package_check's problems, each also a task on the deal), "open" (a package is
// already open for that lender on this deal), "refused" (the database refused it: its message) or "consent" (F2-J: the client has not
// allowed this lender yet, so nothing was checked and no task made). consent (F2-H, Must fix 2): the client's application consent for this
// lender is missing, which "Ask Dana to allow these lenders" asks
export type PressResult = { lender_id: number; id: number | null; problems: string[]; why: "check" | "open" | "refused" | "consent" | null; consent: boolean };

const consentSchema = z.object({
  opportunity_id: recordId(),
  product: z.enum(FUNDING_PRODUCTS, { error: "Choose the product from the list" }),
  lender_ids: z.array(recordId()).min(1).max(20),
  issuer: z.string().trim().max(120).nullish().transform((v) => v || null),
});
async function consentsMissing(supabase: Supabase, d: z.output<typeof consentSchema>): Promise<number[]> {
  const { data, error } = await supabase.rpc("lender_consents_missing", { p_opportunity_id: d.opportunity_id, p_product: d.product, p_lender_ids: d.lender_ids, p_issuer: d.issuer as string });
  if (error) throw dbFailure(error, "read the client's consents");
  return data ?? [];
}

/**
 * F2-J (ruling EN941, 2): the lenders on the list the client has not allowed to receive this application yet (lender_consents_missing,
 * package_check's own rule; nothing written). The several-lenders dialog reads it first, so it leads with the consent ask.
 */
export async function lendersAwaitingConsent(input: { opportunity_id: number; product: string; lender_ids: number[]; issuer?: string | null }): Promise<ActionResult<{ lender_ids: number[] }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(consentSchema, input);
    const clientId = await fundingOnly(supabase, data);
    if (clientId !== null) await requireModule(clientId, "lender_hub");
    return { ok: true, data: { lender_ids: await consentsMissing(supabase, data) } };
  });
}

// F2-2b (F-2 spec §9.3): several lenders in one press. Today's check and package run for each lender in the order given, one after
// another (each locks the deal); each stands alone, so a lender that fails says why in words (the check's problems, each also a task, or the
// refusal's own message) and the others still package. Nothing is sent to any lender.
export async function packageSubmissions(input: {
  opportunity_id: number;
  product: string;
  card?: boolean;
  stacking_ack: boolean;
  lenders: { lender_id: number; channel: PackageChannel; issuer: string | null }[];
}): Promise<ActionResult<{ results: PressResult[] }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(pressSchema, input);
    const clientId = await fundingOnly(supabase, data);
    if (clientId !== null) await requireModule(clientId, "lender_hub");
    // fix round 1 (EN890, I1): a lender with a submission open on this deal gets no second package; read once before the press, and
    // submission_package refuses one under its deal lock too (C572, CR042), for two presses at the same moment. A card package is one per
    // issuer and card (Q-1 fix round 1, EN892), so for a card a lender's open package counts only for its own issuer.
    const { data: existing, error } = await supabase.from("submissions").select("lender_id, issuer, status").eq("opportunity_id", data.opportunity_id);
    if (error) throw dbFailure(error, "read the deal's submissions");
    const card = CARD_PRODUCTS.includes(data.product) || data.card === true;
    const open = (existing ?? []).filter((s) => !CLOSED_STATUSES.includes(s.status));
    // F2-J (ruling EN941, 2): the lenders the client has not allowed yet are read first and never checked, so the press makes no task for
    // them (a card's consent is per issuer, so read per lender there)
    const waiting = new Set<number>();
    for (const group of card ? data.lenders.map((l) => [l]) : [data.lenders]) {
      const ids = group.map((l) => l.lender_id);
      for (const id of await consentsMissing(supabase, { opportunity_id: data.opportunity_id, product: data.product, lender_ids: ids, issuer: group[0]!.issuer })) waiting.add(id);
    }
    const results: PressResult[] = [];
    for (const l of data.lenders) {
      if (open.some((s) => s.lender_id === l.lender_id && (!card || s.issuer === l.issuer))) {
        results.push({ lender_id: l.lender_id, id: null, problems: [SEND_WORDS.alreadyOpen], why: "open", consent: false });
        continue;
      }
      if (waiting.has(l.lender_id)) {
        results.push({ lender_id: l.lender_id, id: null, problems: [SEND_WORDS.notAllowed], why: "consent", consent: true });
        continue;
      }
      const t = { opportunity_id: data.opportunity_id, lender_id: l.lender_id, product: data.product, issuer: l.issuer };
      try {
        const check = await runCheck(supabase, t);
        results.push(
          check.ok
            ? { lender_id: l.lender_id, id: await runPackage(supabase, { ...t, channel: l.channel, stacking_ack: data.stacking_ack }), problems: [], why: null, consent: false }
            : { lender_id: l.lender_id, id: null, problems: check.problems.map((p) => p.message), why: "check", consent: check.problems.some((p) => p.code === "application") },
        );
      } catch (error) {
        if (!(error instanceof ActionError)) throw error;
        // C572: the database found the lender's open package (CR042), so the line reads as the read above would have made it
        const why = error.result.error === SEND_WORDS.alreadyOpen ? "open" : "refused";
        results.push({ lender_id: l.lender_id, id: null, problems: [error.result.error], why, consent: false });
      }
    }
    return { ok: true, data: { results } };
  });
}

const sentSchema = z.object({
  submission_id: recordId(),
  document_ids: z.array(recordId("Choose a stored document")).max(100, "Use 100 documents or fewer"),
  field_keys: z.array(z.string().trim().min(1, "Not an answer").max(100, "Not an answer")).max(200, "Use 200 answers or fewer"),
});

// Records the package as sent, with exactly the documents and answers used: the database checks again, sets the follow-up and moves the
// deal to Submitted.
export async function markSubmissionSent(input: { submission_id: number; document_ids: number[]; field_keys: string[] }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(sentSchema, input);
    const clientId = await fundingOnly(supabase, data);
    if (clientId !== null) await requireModule(clientId, "lender_hub");
    const { error } = await supabase.rpc("submission_mark_sent", {
      p_submission_id: data.submission_id,
      p_document_ids: data.document_ids,
      p_field_keys: data.field_keys,
    });
    // the function raises these two 22023 texts and no other
    if (error?.code === "22023") throw fail(error.message === ALREADY_SENT ? ALREADY_SENT : "A document is no longer on file. Reload the page and choose again.");
    if (error) throw dbFailure(error, "mark the submission sent");
    return { ok: true, data: { id: data.submission_id } };
  });
}

// Withdraws a submission while its status allows it (FR46: from packaged up to conditions requested; final).
export async function withdrawSubmission(input: { submission_id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(z.object({ submission_id: recordId() }), input);
    const clientId = await fundingOnly(supabase, data);
    if (clientId !== null) await requireModule(clientId, "lender_hub");
    const { error } = await supabase.rpc("submission_set_status", { p_submission_id: data.submission_id, p_status: "withdrawn", p_decline_code: null as unknown as string });
    if (error?.code === "22023") throw fail("This submission can no longer be withdrawn.");
    if (error) throw dbFailure(error, "withdraw the submission");
    return { ok: true, data: { id: data.submission_id } };
  });
}
