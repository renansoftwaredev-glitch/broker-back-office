"use server";

import { z } from "zod";
import { AUTH_KIND_LABELS, type AuthKind, DATA_CLASS_WORDS, FUNDING_PRODUCTS, inForce, LENDER_CLASS_WORDS } from "@/lib/funding/authorizations";
import { claimProblems } from "@/lib/funding/claims";
import { AGREEMENT_KEYS, isAgreementScope } from "@/lib/funding/fee-agreement";
import { getFeeAgreement } from "@/lib/funding/fee-agreement-server";
import { isItemKey } from "@/lib/funding/items";
import { CARD_PRODUCTS } from "@/lib/funding/submissions";
import { DOCS_REMINDER_DAYS, LINK_EXPIRY_DAYS, LINK_MAX_ITEMS } from "@/lib/funding/thresholds";
import { MAX_VALUE_CENTS } from "@/lib/money";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { DAY_MS } from "@/lib/time";
import { LINK_CLASSES, type VaultClass } from "@/lib/vault/files";
import { documentLinkPath, issueDocumentLink } from "@/lib/vault/link";
import { newLinkToken } from "@/lib/proposals/token";
import { copyLinkReason } from "@/lib/funding/copy-link";
import { attempt, begin, dbFailure, fail, idOnly, invalid, NO_AGREEMENT, recordId, requiredText, type Supabase, writtenId } from "./common";
import type { ActionResult } from "./result";

// The staff side of the client's document link (Funding Task 13, spec §7): make a link that asks for documents and authorizations, review
// what the client uploads, turn a link off, record a client's revocation. Row-level security limits each call to members who reach the
// client, after MFA. The link's token leaves once, in the path returned to the member who made it; only its hash is stored, and it is
// never logged. The member's session makes the link; the server alone issues its token (Ruling EN153: issueDocumentLink, service role). The database adds the one reminder task ("Documents still missing: N of N", FC34).

const NOT_IN_FORCE = "This authorization is no longer in force, so there is nothing to revoke.";
// FX-0 (FR59): the fee in a fee consent is chosen by someone who may set the client's fee (the database's CR007)
const FEE_MONEY_ONLY = "Only owners, admins and staff with money access set the client's fee. Leave Fee terms out, or ask one of them.";

// Staff type these and the client reads them (FC32): no promise, no tool name.
const claims = (text: string, ctx: z.RefinementCtx) => {
  const problem = claimProblems(text)[0];
  if (problem) ctx.addIssue({ code: "custom", message: problem });
};

// ---------------------------------------------------------------- what a box covers, typed per kind (FR27, FR28)

// Every scope value as the database checks it (Task 11 fix round 2), and as the /d/ page can say it in words (Task 12): a scope with a key
// it does not take, or without the recipient it must name (AUTH_SCOPE_REQUIRED), is refused here first.
const scope = <S extends z.ZodRawShape>(shape: S) =>
  z.strictObject(shape, {
    error: (issue) => (issue.code === "unrecognized_keys" ? "This authorization does not take that detail." : "Enter this authorization's details."),
  });
const chosen = <T extends readonly [string, ...string[]]>(words: T, missing: string) =>
  z
    .array(z.enum(words, { error: "Choose from the list" }), { error: missing })
    .min(1, missing)
    .max(words.length)
    .transform((list) => [...new Set(list)]);
const cents = z
  .int({ error: "Enter an amount in dollars, such as 4500.00" })
  .min(0, "Enter an amount of 0 or more")
  .max(MAX_VALUE_CENTS, "Enter a smaller amount");

// Task 24 (carry 5): a lender-sharing box may name the client's own lenders, by id and by the name the client reads, one name per id
// (the database checks each is that lender's name; createDocumentLink checks it first). Both or neither.
const LENDERS_AGAIN = "Choose the lenders again: one is not a lender of this client.";
const named = {
  lender_ids: z.array(recordId(LENDERS_AGAIN), { error: LENDERS_AGAIN }).min(1, LENDERS_AGAIN).max(LINK_MAX_ITEMS).optional(),
  // the client reads each name before the tick (FC32): staff typed it on the lender form, so it passes the claims check like the issuer;
  // the message names the lender, as the picker shows it for the whole list
  lender_names: z
    .array(
      z.string().min(1).max(200).superRefine((name, ctx) => {
        const problem = claimProblems(name)[0];
        if (problem) ctx.addIssue({ code: "custom", message: `${name}: ${problem}` });
      }),
      { error: LENDERS_AGAIN },
    )
    .optional(),
};
type Named = { lender_ids?: number[]; lender_names?: string[] };
const pairs = (v: Named, ctx: z.RefinementCtx) => {
  if ((v.lender_ids === undefined) !== (v.lender_names === undefined) || (v.lender_ids && v.lender_ids.length !== v.lender_names!.length)) {
    ctx.addIssue({ code: "custom", path: ["lender_ids"], message: LENDERS_AGAIN });
  }
};

const SCOPES = {
  e_records: scope({}),
  data_sharing: scope({
    lender_classes: chosen(LENDER_CLASS_WORDS, "Choose at least one kind of lender").optional(),
    data_classes: chosen(DATA_CLASS_WORDS, "Choose what is shared").optional(),
    ...named,
  }).superRefine((v, ctx) => {
    pairs(v, ctx);
    if (!v.lender_classes && !v.lender_ids) ctx.addIssue({ code: "custom", path: ["lender_classes"], message: "Choose at least one lender or kind of lender" });
  }),
  credit_pull: scope({ pull_type: z.enum(["soft", "hard"], { error: "Choose a soft or a hard pull" }), ...named }).superRefine(pairs),
  application: scope({
    // FR29: the client reads the issuer as typed, so it passes the claims check; it may name any product (FR36, FR37)
    issuer: z
      .string({ error: "Enter who receives the application" })
      .trim()
      .min(1, "Enter who receives the application")
      .max(120, "Use 120 characters or fewer")
      .superRefine(claims)
      .optional(),
    product: z.enum(FUNDING_PRODUCTS, { error: "Choose the product from the list" }),
    attested: scope({ monthly_revenue_stated: cents.optional(), annual_income_stated: cents.optional(), monthly_debt_stated: cents.optional() })
      .refine((figures) => Object.keys(figures).length > 0, "Enter at least one figure, or leave them all blank")
      .optional(),
    ...named,
  }).superRefine((v, ctx) => {
    pairs(v, ctx);
    // the package check matches a card's application on its issuer (one per issuer)
    const card = CARD_PRODUCTS.includes(v.product);
    if (!v.issuer && (!v.lender_ids || card)) {
      ctx.addIssue({ code: "custom", path: ["issuer"], message: card ? "Enter the card issuer: one application per issuer" : "Enter who receives the application" });
    }
  }),
  // FX-0 (C397, C398): the fee the client agrees to, set for this client before the consent is sent: an amount, or a percent (0 to 50) of
  // the amount funded or of the net disbursed. The client reads it as the fee for each deal, billed only after that deal is funded (describeScope).
  // F2-B (§5.2 (b)): or the fee agreement, its exact terms (the 4 keys bounded as authorization_scope_valid bounds them, and only there);
  // broker P0 Task 13: the published agreement's terms are checked against the raw input in createDocumentLink, before any database call
  fee_terms: scope({
    fee_cents: cents.optional(),
    fee_bp: z.int({ error: "Enter a percent from 0 to 50, like 3 or 2.5" }).min(0, "Enter a percent from 0 to 50").max(5000, "Enter a percent from 0 to 50").optional(),
    fee_basis: z.enum(["funded_amount", "net_disbursed"], { error: "Choose what the percent is of" }).optional(),
    due_business_days: z.int().min(0).max(30).optional(),
    late_cents_per_business_day: z.int().min(1).max(100_000).optional(),
    late_max_business_days: z.int().min(1).max(365).optional(),
    agreement_version: z.int().min(1).optional(),
  }).superRefine((v, ctx) => {
    if (AGREEMENT_KEYS.some((k) => v[k] !== undefined)) return; // the agreement: held to the published terms before parsing
    if (v.fee_cents !== undefined) {
      if (v.fee_bp !== undefined || v.fee_basis !== undefined) ctx.addIssue({ code: "custom", path: ["fee_cents"], message: "Enter an amount or a percent, not both" });
    } else if (v.fee_bp === undefined) {
      ctx.addIssue({ code: "custom", path: ["fee_cents"], message: "Enter the fee: an amount, or a percent and what it is of" });
    } else if (v.fee_basis === undefined) {
      ctx.addIssue({ code: "custom", path: ["fee_basis"], message: "Choose what the percent is of" });
    }
  }),
  texts: scope({}),
  privacy_notice: scope({}),
  report_import: scope({}),
  // FR28: the receiving business's name as shown, checked against that client below and by the database
  share_summary: scope({
    target_client_id: recordId("Choose the business that receives the summary"),
    target_name: z.string({ error: "Choose the business that receives the summary" }).min(1).max(200),
    reports: z.boolean({ error: "Say whether credit reports are shared" }),
  }),
} satisfies Record<AuthKind, z.ZodType>;

const box = <K extends AuthKind>(kind: K) => z.object({ kind: z.literal(kind), scope: SCOPES[kind] });
const authorizationItem = z.discriminatedUnion(
  "kind",
  [
    box("e_records"),
    box("data_sharing"),
    box("credit_pull"),
    box("application"),
    box("fee_terms"),
    box("texts"),
    box("privacy_notice"),
    box("report_import"),
    box("share_summary"),
  ],
  { error: "Choose an authorization" },
);

const createSchema = z
  .object({
    client_id: recordId(),
    contact_id: recordId("Choose a contact"),
    opportunity_id: recordId().nullable(),
    documents: z
      .array(
        z.object({
          title: requiredText("Enter what the client should upload").superRefine(claims),
          class: z.enum(LINK_CLASSES, { error: "Choose a type" }),
          // Task F1-2b (§14.2, §14.3): the catalogue's item it asks for, so an upload meets what the file is missing; never the identity
          // numbers, which are given on their secure step, not uploaded
          // F2-B (EN901, M12): nor the fee agreement, which is signed on its own request, never uploaded
          item_key: z
            .string()
            .refine((key) => key !== "details" && key !== "fee_agreement" && key !== "owner_sign" && isItemKey(key), "Choose an item from the list, or none")
            .optional(),
        }),
      )
      .max(LINK_MAX_ITEMS),
    authorizations: z.array(authorizationItem).max(LINK_MAX_ITEMS),
  })
  .superRefine((input, ctx) => {
    const total = input.documents.length + input.authorizations.length;
    if (total === 0) ctx.addIssue({ code: "custom", path: ["documents"], message: "Choose at least one document or authorization" });
    if (total > LINK_MAX_ITEMS) ctx.addIssue({ code: "custom", path: ["documents"], message: `A link asks for at most ${LINK_MAX_ITEMS} items` });
    input.authorizations.forEach((item, i) => {
      if (item.kind === "application" && item.scope.attested && input.opportunity_id === null) {
        ctx.addIssue({ code: "custom", path: ["authorizations", i, "scope", "attested"], message: "Attested figures need a deal: make the link from the deal." });
      }
      if (item.kind === "share_summary" && item.scope.target_client_id === input.client_id) {
        ctx.addIssue({ code: "custom", path: ["authorizations", i, "scope", "target_client_id"], message: "Choose another business." });
      }
    });
  });

// Makes a link for the contact (and the deal, when there is one) that asks for these documents and authorizations, live LINK_EXPIRY_DAYS,
// with its reminder task due in DOCS_REMINDER_DAYS. Returns the link's path, the only time its token is shown.
export async function createDocumentLink(input: {
  client_id: number;
  contact_id: number;
  opportunity_id: number | null;
  documents: { title: string; class: VaultClass; item_key?: string }[];
  authorizations: { kind: AuthKind; scope: Record<string, unknown> }[];
}): Promise<ActionResult<{ link: string }>> {
  return attempt(async () => {
    // Broker P0 Task 13: a fee box with any of the agreement's keys asks for the fee agreement, and must be the published terms exactly
    const asked = (input.authorizations ?? []).flatMap((item, i) =>
      item?.kind === "fee_terms" && item.scope && AGREEMENT_KEYS.some((k) => Object.hasOwn(item.scope, k)) ? [{ i, scope: item.scope }] : [],
    );
    if (asked.length > 0) {
      const agreement = await getFeeAgreement();
      if (!agreement) throw fail(NO_AGREEMENT);
      const off = asked.find(({ scope }) => !isAgreementScope(scope, agreement.terms));
      if (off) throw invalid({ [`authorizations.${off.i}.scope.agreement_version`]: "Choose the fee agreement as it is, or another fee without its terms" });
    }
    const { data, supabase } = await begin(createSchema, input);
    if (data.authorizations.length > 0) {
      // the database refuses a kind with no published text too (22023); this names it
      const { data: texts, error } = await supabase.from("authorization_texts").select("kind").eq("client_id", data.client_id);
      if (error) throw dbFailure(error, "check the authorization texts");
      const published = new Set((texts ?? []).map((t) => t.kind));
      // F2-B: a fee box's text is the database's to choose (the agreement's own, made on first use, else another fee's or FN011); EN901 (M8):
      // a member without the money grant does not read another fee's text, and the database answers them (CR007)
      const missing = data.authorizations.flatMap((item, i) =>
        published.has(item.kind) || item.kind === "fee_terms"
          ? []
          : [[`authorizations.${i}.kind`, `Publish the ${AUTH_KIND_LABELS[item.kind]} text first, under Settings, Authorizations.`]],
      );
      if (missing.length > 0) throw invalid(Object.fromEntries(missing));
    }
    // the lenders a box names are this client's, under the names they have now (the database checks the same, 22023)
    const naming = data.authorizations.flatMap((item, i) => ("lender_ids" in item.scope && item.scope.lender_ids ? [{ i, ids: item.scope.lender_ids, given: item.scope.lender_names! }] : []));
    if (naming.length > 0) {
      const { data: lenders, error } = await supabase.from("lenders").select("id, name").eq("client_id", data.client_id).in("id", [...new Set(naming.flatMap((n) => n.ids))]);
      if (error) throw dbFailure(error, "check the lenders");
      const names = new Map((lenders ?? []).map((l) => [l.id, l.name]));
      for (const { i, ids, given } of naming) {
        const field = `authorizations.${i}.scope.lender_ids`;
        if (ids.some((id) => !names.has(id))) throw invalid({ [field]: LENDERS_AGAIN });
        if (ids.some((id, n) => names.get(id) !== given[n])) throw invalid({ [field]: "Choose the lenders again: a name has changed." });
      }
    }
    for (const [i, item] of data.authorizations.entries()) {
      if (item.kind !== "share_summary") continue;
      const { data: target, error } = await supabase
        .from("clients")
        .select("name")
        .eq("id", item.scope.target_client_id)
        .eq("pack_key", "funding")
        .maybeSingle();
      if (error) throw dbFailure(error, "check the business that receives the summary");
      const field = `authorizations.${i}.scope.target_client_id`;
      if (!target) throw invalid({ [field]: "Choose a business you work with." });
      if (target.name !== item.scope.target_name) throw invalid({ [field]: "Choose the business again: its name has changed." });
    }

    const now = Date.now();
    const expiresAt = new Date(now + LINK_EXPIRY_DAYS * DAY_MS).toISOString();
    const { data: linkId, error } = await supabase.rpc("document_link_create", {
      p_client_id: data.client_id,
      p_contact_id: data.contact_id,
      p_opportunity_id: data.opportunity_id as number, // the generated type says number; null makes a link with no deal
      p_expires_at: expiresAt,
      p_items: [
        ...data.documents.map((d) => ({ kind: "document", title: d.title, class: d.class, ...(d.item_key && { item_key: d.item_key }) })),
        ...data.authorizations.map((a) => ({ kind: "authorization", authorization_kind: a.kind, scope: a.scope })),
      ],
      p_due_at: new Date(now + DOCS_REMINDER_DAYS * DAY_MS).toISOString(),
    });
    if (error?.code === "22023") throw fail("The link could not be made. Check the deal, the contact and each authorization's details, then try again.");
    if (error?.code === "CR007") throw fail(FEE_MONEY_ONLY);
    if (error) throw dbFailure(error, "make the link");
    const link = await issueDocumentLink(scopedDb(createAdminSupabase(), data.client_id), linkId, expiresAt);
    if (link === null) throw fail("The link could not be made, so it was turned off. Try again."); // EN154
    return { ok: true, data: { link } };
  });
}

// Turns a link off for good: the client's page then shows that the link is not active. A new link is a new token.
export async function turnOffDocumentLink(input: { id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(idOnly, input);
    const { data: rows, error } = await supabase
      .from("document_links")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", data.id)
      .is("revoked_at", null)
      .select("id");
    return writtenId(rows, error, "turn off the link", "The link is already off.");
  });
}

const reviewSchema = z
  .object({
    id: recordId(),
    status: z.enum(["accepted", "replace"], { error: "Choose Accept or Please replace" }),
    reason: z.string().trim().max(300, "Use 300 characters or fewer").superRefine(claims), // the client reads it (FC32)
  })
  .superRefine((input, ctx) => {
    if (input.status === "replace" && !input.reason) ctx.addIssue({ code: "custom", path: ["reason"], message: "Say what to replace and why" });
  });

// Accepts a file the client uploaded, or asks for a new one with a reason the client sees on the link's page.
export async function reviewDocumentRequest(input: { id: number; status: "accepted" | "replace"; reason: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(reviewSchema, input);
    const { error } = await supabase.rpc("document_request_review", { p_request_id: data.id, p_status: data.status, p_reason: data.reason });
    if (error?.code === "22023") throw fail("Only a file the client has finished uploading can be accepted or sent back.");
    // FR32: only owners, admins and staff with the vault grant review a file, as they can open it
    if (error?.code === "CR007") throw fail("Only owners, admins and staff with vault access can review files.");
    if (error) throw dbFailure(error, "save the review");
    return { ok: true, data: { id: data.id } };
  });
}

const revokeSchema = z.object({ id: recordId(), note: z.string().trim().max(300, "Use 300 characters or fewer") });
// scope (EN901, I1): a fee consent's sort, the fee agreement's or another fee's, which FR25 now reads
const GRANT_COLUMNS = "id, client_id, contact_id, kind, status, revokes_id, captured_at, scope";

// Records the client's revocation of an authorization. Only a grant still in force (FR25): revoking one a later revocation already
// withdrew would withdraw every grant given since. The database refuses it too.
export async function revokeAuthorization(input: { id: number; note: string }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(revokeSchema, input);
    const { data: grant, error } = await supabase.from("authorizations").select(GRANT_COLUMNS).eq("id", data.id).maybeSingle();
    if (error) throw dbFailure(error, "check the authorization");
    if (!grant) throw fail("Authorization not found.");
    if (grant.contact_id === null) throw fail(NOT_IN_FORCE);
    const { data: revocations, error: readError } = await supabase
      .from("authorizations")
      .select(GRANT_COLUMNS)
      .match({ client_id: grant.client_id, contact_id: grant.contact_id, kind: grant.kind, status: "revoked" });
    if (readError) throw dbFailure(readError, "check the authorization");
    if (!inForce(grant, revocations ?? [])) throw fail(NOT_IN_FORCE);
    const { data: id, error: revokeError } = await supabase.rpc("authorization_revoke", { p_authorization_id: grant.id, p_note: data.note });
    if (revokeError?.code === "22023") throw fail(NOT_IN_FORCE);
    // EN901 (M8): another fee's consent is money: only a holder of the money grant records its revocation
    if (revokeError?.code === "CR007") throw fail("Only owners, admins and staff with money access record a change to the client's fee.");
    if (revokeError) throw dbFailure(revokeError, "revoke the authorization");
    return { ok: true, data: { id } };
  });
}

// ---------------------------------------------------------------- F2-B: the fee agreement's Ask, and the applicant link on a demo client

const dealOnly = z.object({ opportunity_id: recordId(), copy: z.boolean().optional() });

// A token of its own for an open link of the deal, shown once (a token row, so any link sent before keeps working); only where no client
// email can go: a demo client, which sends nothing (G5, spec §16; EN938: a typed demo or a demo agency's client), or (EN904) a client
// without the lender hub, whose emails to clients the approval refuses (client_message_approve). The person sends the link from their own
// email or phone, or opens it themselves.
const COPY_REFUSED = "Copy link is for demo clients and clients without the lender hub. Send the email instead.";
const copyAllowed = async (clientId: number) => (await copyLinkReason(clientId)) !== null; // EN938: the deal page's own rule
async function copyPath(clientId: number, linkId: number): Promise<string> {
  if (!(await copyAllowed(clientId))) throw fail(COPY_REFUSED);
  const { token, hash } = newLinkToken();
  const { error } = await scopedDb(createAdminSupabase(), clientId).rpc("link_token_add", { p_link_id: linkId, p_token_hash: hash, p_reason: "staff" });
  if (error) throw dbFailure(error, "make a link to copy");
  return documentLinkPath(token);
}

/**
 * The Missing band's Ask (funding F-2 spec §5.2 (b)): any member asks the deal's own contact to sign the fee agreement (fee_agreement_ask:
 * exactly its request on the deal's newest open link, or a link of its own); the Send dialog then approves fee_agreement_ready. With
 * `copy` (a demo client, or EN904 one without the lender hub), the link's path instead, shown once.
 */
export async function askFeeAgreement(input: { opportunity_id: number; copy?: boolean }): Promise<ActionResult<{ link: string | null }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(dealOnly, input);
    // EN901 (M11): Copy link's rule (a demo client, or EN904 no lender hub), checked before anything is asked
    let clientId: number | null = null;
    if (data.copy) {
      const { data: deal, error: readError } = await supabase.from("opportunities").select("client_id").eq("id", data.opportunity_id).maybeSingle();
      if (readError) throw dbFailure(readError, "read the deal");
      if (!deal) throw fail("Deal not found.");
      if (!(await copyAllowed(deal.client_id))) throw fail(COPY_REFUSED);
      clientId = deal.client_id;
    }
    const { data: linkId, error } = await supabase.rpc("fee_agreement_ask", { p_opportunity_id: data.opportunity_id });
    // its refusals are plain words: no contact, already signed, not an open business funding file
    if (error?.code === "22023") throw fail(error.message);
    if (error?.code === "42501") throw fail("Deal not found.");
    if (error) throw dbFailure(error, "ask for the fee agreement");
    return { ok: true, data: { link: clientId === null ? null : await copyPath(clientId, linkId) } };
  });
}

const ownerOnly = z.object({ opportunity_id: recordId(), contact_id: recordId("Choose the owner"), copy: z.boolean().optional() });

/**
 * Ask Luis (funding F-2 spec §6.3, §6.4): any member asks an owner with 20% or more to add their details and sign their own copy
 * (owner_link_ask: their open link of the deal, or a link of its own); the Send dialog then approves owner_sign_ready to that owner. With
 * `copy` (a demo client, or one without the lender hub), the link's path instead, shown once.
 */
export async function askOwnerToSign(input: { opportunity_id: number; contact_id: number; copy?: boolean }): Promise<ActionResult<{ link: string | null }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(ownerOnly, input);
    let clientId: number | null = null;
    if (data.copy) {
      const { data: deal, error: readError } = await supabase.from("opportunities").select("client_id").eq("id", data.opportunity_id).maybeSingle();
      if (readError) throw dbFailure(readError, "read the deal");
      if (!deal) throw fail("Deal not found.");
      if (!(await copyAllowed(deal.client_id))) throw fail(COPY_REFUSED);
      clientId = deal.client_id;
    }
    const { data: linkId, error } = await supabase.rpc("owner_link_ask", { p_opportunity_id: data.opportunity_id, p_contact_id: data.contact_id });
    // its refusals are plain words: not an owner with 20% or more, no email, already signed, not an open business funding file
    if (error?.code === "22023") throw fail(error.message);
    if (error?.code === "42501") throw fail("Deal not found.");
    if (error) throw dbFailure(error, "ask the owner");
    return { ok: true, data: { link: clientId === null ? null : await copyPath(clientId, linkId) } };
  });
}

// The deal's client, read as the member (no row: a deal they do not reach); with `copy`, Copy link's rule first (EN901 M11, EN904).
async function dealClient(supabase: Supabase, opportunityId: number, copy: boolean | undefined): Promise<number> {
  const { data: deal, error } = await supabase.from("opportunities").select("client_id").eq("id", opportunityId).maybeSingle();
  if (error) throw dbFailure(error, "read the deal");
  if (!deal) throw fail("Deal not found.");
  if (copy && !(await copyAllowed(deal.client_id))) throw fail(COPY_REFUSED);
  return deal.client_id;
}

/**
 * Send the application (F2-H, Must fix 1): any member asks the deal's own contact on the applicant's link (application_ask: its open link
 * whose application still waits, else one made now as the online application makes one). A link not issued yet is issued by the server at
 * once (EN153, EN154: a token nobody holds, as the online application's own link), so it stays the file's open link for the Send dialog,
 * Ask Dana and the lenders' consent after the minute. The Send dialog then approves application_ready. With `copy` (a demo client, or one
 * without the lender hub), the link's path instead, shown once. The staff form calls it when it saves a deal; Start the renewal, for the
 * link the renewal made.
 */
export async function askApplication(input: { opportunity_id: number; copy?: boolean }): Promise<ActionResult<{ link: string | null }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(dealOnly, input);
    const clientId = await dealClient(supabase, data.opportunity_id, data.copy);
    const { data: linkId, error } = await supabase.rpc("application_ask", { p_opportunity_id: data.opportunity_id });
    // its refusals are plain words: no contact, not an open business funding file
    if (error?.code === "22023") throw fail(error.message);
    if (error?.code === "42501") throw fail("Deal not found.");
    if (error) throw dbFailure(error, "make the application's link");
    if (!data.copy) {
      const db = scopedDb(createAdminSupabase(), clientId);
      const { data: made, error: readError } = await db.select("document_links", "issued_at, expires_at").eq("id", linkId).maybeSingle();
      if (readError) throw dbFailure(readError, "read the application's link");
      const row = made as { issued_at: string | null; expires_at: string } | null;
      if (row?.issued_at === null && (await issueDocumentLink(db, linkId, row.expires_at)) === null) throw fail("The link could not be made, so it was turned off. Try again.");
    }
    return { ok: true, data: { link: data.copy ? await copyPath(clientId, linkId) : null } };
  });
}

// F2-H (Must fix 2): the lenders packaging refused for want of the application consent, each with the issuer it was packaged for (a card's)
const consentSchema = z.object({
  opportunity_id: recordId(),
  product: z.enum(FUNDING_PRODUCTS, { error: "Choose the product from the list" }),
  card: z.boolean().optional(), // the deal is a card product (its own flag), as packageSubmissions takes it
  lenders: z
    .array(z.object({ lender_id: recordId(LENDERS_AGAIN), issuer: z.string().trim().max(120, "Use 120 characters or fewer").superRefine(claims).nullish().transform((v) => v || null) }))
    .min(1, LENDERS_AGAIN)
    .max(20, "Ask for up to 20 lenders at a time"),
  copy: z.boolean().optional(),
});

/**
 * "Ask Dana to allow these lenders" (F2-H, Must fix 2): one press asks the deal's contact for the application consent of every lender
 * packaging refused for it (lenders_consent_ask: one request naming them all, one per issuer for a card, on the deal's newest open link, or
 * a link of its own). The Send dialog then approves lenders_consent_ready. With `copy`, the link's path instead, shown once.
 */
export async function askLenderConsent(input: {
  opportunity_id: number;
  product: string;
  card?: boolean;
  lenders: { lender_id: number; issuer: string | null }[];
  copy?: boolean;
}): Promise<ActionResult<{ link: string | null }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(consentSchema, input);
    const clientId = await dealClient(supabase, data.opportunity_id, data.copy);
    const card = CARD_PRODUCTS.includes(data.product) || data.card === true;
    const groups = new Map<string | null, number[]>();
    for (const l of data.lenders) groups.set(card ? l.issuer : null, [...(groups.get(card ? l.issuer : null) ?? []), l.lender_id]);
    let linkId = 0;
    for (const [issuer, ids] of groups) {
      const { data: id, error } = await supabase.rpc("lenders_consent_ask", {
        p_opportunity_id: data.opportunity_id,
        p_product: data.product,
        p_lender_ids: ids,
        p_issuer: issuer as string, // the generated type cannot say a text argument may be null
      });
      // its refusals are plain words: a lender not the client's, a card's issuer, no application text, no contact, a closed file
      if (error?.code === "22023") throw fail(error.message);
      if (error?.code === "42501") throw fail("Deal not found.");
      if (error) throw dbFailure(error, "ask for the lenders");
      linkId = id;
    }
    return { ok: true, data: { link: data.copy ? await copyPath(clientId, linkId) : null } };
  });
}
