"use server";

import { z } from "zod";
import { requireFundingClient } from "@/lib/data/lenders";
import { FUNDING_PRODUCTS } from "@/lib/funding/authorizations";
import { CARD_PRODUCTS, PACKAGE_CHANNELS, type PackageChannel } from "@/lib/funding/submissions";
import { requireModule } from "@/lib/plans/entitlements";
import { ActionError, attempt, begin, dbFailure, fail, recordId, type Supabase } from "./common";
import type { ActionResult } from "./result";

// Packaging a funding deal for a lender and recording it as sent (Funding Task 24, spec §5.4, §5.5). The database decides: package_check
// names what is missing (each also a task on the deal), submission_package refuses a package the check does not pass, or a stacking
// situation without the acknowledgement (CR022), and submission_mark_sent runs the check again at the send. Nothing here sends anything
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

const target = z
  .object({
    opportunity_id: recordId(),
    lender_id: recordId(),
    product: z.enum(FUNDING_PRODUCTS, { error: "Choose the product from the list" }),
    issuer: z.string().trim().max(120, "Use 120 characters or fewer").nullish().transform((v) => v || null),
    // the deal's card_product flag (package_check treats such a deal as a card too); it only words the error, the database decides
    card: z.boolean().optional(),
  })
  // one application authorization per card issuer (package_check matches it), so a card package names its issuer
  .refine((v) => !(CARD_PRODUCTS.includes(v.product) || v.card) || v.issuer !== null, { path: ["issuer"], message: CARD_ISSUER });

const packageSchema = target.and(
  z.object({
    channel: z.enum(PACKAGE_CHANNELS, { error: "Choose the lender portal or email" }),
    stacking_ack: z.boolean({ error: "Say whether you acknowledge the stacking" }),
  }),
);

const target22023 = (error: { code?: string }, what: string) =>
  error.code === "22023" ? fail("Choose one of this client's lenders and a funding product.") : dbFailure(error, what);

type Target = { opportunity_id: number; lender_id: number; product: string; issuer: string | null };
type CheckInput = Target & { card?: boolean };
type Problem = { code: string; message: string };

// The check and the package themselves, for one lender: the one-lender actions and the press share them.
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
  if (error) throw target22023(error, "make the package");
  return id;
}

// What is missing before this deal goes to this lender, in words (the database adds one open task per problem).
export async function checkPackage(input: CheckInput): Promise<ActionResult<{ ok: boolean; problems: Problem[] }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(target, input);
    const clientId = await fundingOnly(supabase, data);
    if (clientId !== null) await requireModule(clientId, "lender_hub");
    return { ok: true, data: await runCheck(supabase, data) };
  });
}

// Packages the submission: CR022 (the check did not pass, or a stacking situation was not acknowledged) shows its own message.
export async function packageSubmission(input: CheckInput & { channel: PackageChannel; stacking_ack: boolean }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(packageSchema, input);
    const clientId = await fundingOnly(supabase, data);
    if (clientId !== null) await requireModule(clientId, "lender_hub");
    return { ok: true, data: { id: await runPackage(supabase, data) } };
  });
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

export type PressResult = { lender_id: number; id: number | null; problems: string[] }; // id: the submission packaged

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
    const results: PressResult[] = [];
    for (const l of data.lenders) {
      const t = { opportunity_id: data.opportunity_id, lender_id: l.lender_id, product: data.product, issuer: l.issuer };
      try {
        const check = await runCheck(supabase, t);
        results.push(
          check.ok
            ? { lender_id: l.lender_id, id: await runPackage(supabase, { ...t, channel: l.channel, stacking_ack: data.stacking_ack }), problems: [] }
            : { lender_id: l.lender_id, id: null, problems: check.problems.map((p) => p.message) },
        );
      } catch (error) {
        if (!(error instanceof ActionError)) throw error;
        results.push({ lender_id: l.lender_id, id: null, problems: [error.result.error] });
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
