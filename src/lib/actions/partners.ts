"use server";

import { z } from "zod";
import { requireFundingClient } from "@/lib/data/lenders";
import { PARTNER_KINDS, PROGRAM_KINDS } from "@/lib/partners/auth";
import { sendPartnerLink, sendSignupDeclined } from "@/lib/partners/mail";
import { newLinkToken } from "@/lib/proposals/token";
import { businessEmail } from "@/lib/signing/mail";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { scopedDb } from "@/lib/sync/scoped-db";
import { attempt, begin, dbFailure, fail, recordId, requireClientAdmin, requiredText, type Supabase } from "./common";
import type { ActionResult } from "./result";
import { sendPartnerDocument } from "./signing";

// The partner portal's staff actions (Task 94a; spec §3, §5). Owners and admins of a funding client's agency run the program and its
// partners; every change goes through a definer that checks the role again (CR007; aal2) and writes the audit row. "Send a sign-in link"
// is the server's own (EN153: only the server holds a link's token): the role is checked here, then the service role stores the token's
// hash (partner_link_issue, audited with the member) and the email goes through the client's own sender.

const plain = (label: string, max: number) =>
  requiredText(`Enter the ${label}`, max).refine((t) => !/[\u0000-\u001f\u007f]/.test(t), "Use letters, numbers and punctuation only");
const kind = z.enum(PARTNER_KINDS.map(([k]) => k) as [string, ...string[]], { error: "Choose a type from the list" });
const email = z
  .string()
  .trim()
  .toLowerCase()
  .refine((t) => t.length <= 254 && z.email().safeParse(t).success, "Enter a valid email address");

// What the email outcome reads as on the staff screens
export type LinkOutcome = "sent" | "no_sender" | "failed";

const programSchema = z.object({
  client_id: recordId(),
  name: plain("program's name", 120),
  kind: z.enum(PROGRAM_KINDS.map(([k]) => k) as [string, ...string[]], { error: "Choose a program type from the list" }),
});

/** Starts the funding client's partner program, or changes its name or type. */
export async function savePartnerProgram(input: z.input<typeof programSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(programSchema, input);
    await requireFundingClient(supabase, data.client_id, "Partner programs are for clients on the funding pack.");
    const { data: id, error } = await supabase.rpc("partner_program_save", { p_client_id: data.client_id, p_name: data.name, p_kind: data.kind });
    if (error) throw dbFailure(error, "save the partner program");
    return { ok: true, data: { id: id as number } };
  });
}

async function programCode(supabase: Supabase, clientId: number): Promise<string> {
  const { data: program, error } = await supabase.from("partner_programs").select("code").eq("client_id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "read the partner program");
  if (!program) throw fail("Start the partner program first.");
  return program.code;
}

// Issues a fresh sign-in link for the person (the service role, after the admin check) and emails it. partner_link_issue keeps its limits
// (an active partner only, PD002; at most 3 live links per person, PD007): those refusals come back as words for the caller to handle.
async function issueAndMail(clientId: number, code: string, userId: number, actor: string, invite: boolean): Promise<LinkOutcome | "PD002" | "PD007"> {
  const { token, hash } = newLinkToken();
  const { data, error } = await createAdminSupabase().rpc("partner_link_issue", { p_client_id: clientId, p_user_id: userId, p_token_hash: hash, p_actor: actor });
  if (error?.code === "PD002" || error?.code === "PD007") return error.code;
  if (error) throw dbFailure(error, "make a sign-in link");
  const issued = data as { to: string; name: string; program: string };
  const mail = await sendPartnerLink({ clientId, to: issued.to, name: issued.name, program: issued.program, code, token, invite });
  return mail.sent ? "sent" : mail.code === "NO_EMAIL_SENDER" ? "no_sender" : "failed";
}

async function emailLink(supabase: Supabase, clientId: number, userId: number, actor: string, invite: boolean): Promise<LinkOutcome> {
  const outcome = await issueAndMail(clientId, await programCode(supabase, clientId), userId, actor, invite);
  if (outcome === "PD002" || outcome === "PD007") throw dbFailure({ code: outcome }, "make a sign-in link");
  return outcome;
}

const addSchema = z.object({
  client_id: recordId(),
  name: plain("partner's name", 200),
  kind,
  person: plain("person's name", 200),
  email,
  // EN212b: the form starts on No; owners and admins say Yes per partner
  earns_commission: z.boolean({ error: "Choose whether this partner earns commission" }),
});

/** Adds a partner and the person who signs in for it, then emails that person a sign-in link. */
export async function addPartner(input: z.input<typeof addSchema>): Promise<ActionResult<{ id: number; email: LinkOutcome }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(addSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { data: made, error } = await supabase.rpc("partner_add", {
      p_client_id: data.client_id,
      p_name: data.name,
      p_kind: data.kind,
      p_person_name: data.person,
      p_email: data.email,
      p_earns_commission: data.earns_commission,
    });
    if (error) throw dbFailure(error, "add the partner");
    const ids = made as { partner_id: number; user_id: number };
    let outcome: LinkOutcome;
    try {
      outcome = await emailLink(supabase, data.client_id, ids.user_id, userId, true);
    } catch {
      outcome = "failed"; // the partner is added; Send a sign-in link tries again
    }
    return { ok: true, data: { id: ids.partner_id, email: outcome } };
  });
}

// Broker P1 Task 3 (spec 6.1): the "Let agents sign up" switch and the decision on a waiting signup request.
const signupSchema = z.object({ client_id: recordId(), on: z.boolean() });

/** Turns agent self-signup (/partners/<code>/join) on or off. Owners and admins only (partner_signup_set checks again). */
export async function setPartnerSignup(input: z.input<typeof signupSchema>): Promise<ActionResult<{ on: boolean }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(signupSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { error } = await supabase.rpc("partner_signup_set", { p_client_id: data.client_id, p_on: data.on });
    if (error) throw dbFailure(error, "save the signup setting");
    return { ok: true, data: { on: data.on } };
  });
}

const decideSchema = z.object({ client_id: recordId(), id: recordId(), approve: z.boolean() });

/**
 * Approves or declines a waiting signup request. Approve adds the partner (partner_application_decide runs partner_add), emails the invite
 * with a sign-in link, then sends the partner agreement and the W-9 (the agent earns commission). documents: both went; when one could not
 * (no templates chosen, no email sender) the partner is still added and the owner sends them from the partner's page. Decline emails a
 * short no.
 */
type Decided = { approved: boolean; email: LinkOutcome; documents: boolean };
export async function decidePartnerApplication(input: z.input<typeof decideSchema>): Promise<ActionResult<Decided>> {
  return attempt(async (): Promise<ActionResult<Decided>> => {
    const { data, supabase, userId } = await begin(decideSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { data: decided, error } = await supabase.rpc("partner_application_decide", { p_application_id: data.id, p_approve: data.approve });
    if (error) throw dbFailure(error, "decide the request");
    const result = decided as { approved: boolean; partner_id: number | null; user_id: number | null; to: string; name: string; program: string };
    if (!result.approved) {
      const mail = await sendSignupDeclined({ clientId: data.client_id, to: result.to, name: result.name, program: result.program });
      return { ok: true, data: { approved: false, email: mail.sent ? "sent" : mail.code === "NO_EMAIL_SENDER" ? "no_sender" : "failed", documents: false } };
    }
    let email: LinkOutcome;
    try {
      email = await emailLink(supabase, data.client_id, result.user_id!, userId, true);
    } catch {
      email = "failed"; // the partner is added; Send a sign-in link tries again
    }
    let documents = true;
    for (const kind of ["agreement", "w9"] as const) {
      const sent = await sendPartnerDocument({ client_id: data.client_id, partner_id: result.partner_id!, kind });
      if (!sent.ok) documents = false;
    }
    return { ok: true, data: { approved: true, email, documents } };
  });
}

const updateSchema = z.object({ client_id: recordId(), id: recordId(), name: plain("partner's name", 200), kind });

/** Renames a partner or changes its type. */
export async function updatePartner(input: z.input<typeof updateSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(updateSchema, input);
    const { error } = await supabase.rpc("partner_update", { p_client_id: data.client_id, p_partner_id: data.id, p_name: data.name, p_kind: data.kind });
    if (error) throw dbFailure(error, "save the partner");
    return { ok: true, data: { id: data.id } }; // data, never null: useSubmit reads null as a failure
  });
}

const personSchema = z.object({ client_id: recordId(), id: recordId(), name: plain("person's name", 200), email });

/** Changes the name or email of the person who signs in. A new email signs them out. */
export async function updatePartnerPerson(input: z.input<typeof personSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(personSchema, input);
    const { error } = await supabase.rpc("partner_user_update", { p_client_id: data.client_id, p_user_id: data.id, p_name: data.name, p_email: data.email });
    if (error) throw dbFailure(error, "save the person");
    return { ok: true, data: { id: data.id } }; // data, never null: useSubmit reads null as a failure
  });
}

const statusSchema = z.object({ client_id: recordId(), id: recordId(), status: z.enum(["active", "paused"]) });

/** Pauses a partner (everyone signed in for it is signed out) or resumes it. */
export async function setPartnerStatus(input: z.input<typeof statusSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(statusSchema, input);
    const { error } = await supabase.rpc("partner_set_status", { p_client_id: data.client_id, p_partner_id: data.id, p_status: data.status });
    if (error) throw dbFailure(error, "change the partner's status");
    return { ok: true, data: { id: data.id } }; // data, never null: useSubmit reads null as a failure
  });
}

const linkSchema = z.object({ client_id: recordId(), user_id: recordId() });

/** "Send a sign-in link": a fresh 15-minute link by email to the person. */
export async function sendPartnerSignInLink(input: z.input<typeof linkSchema>): Promise<ActionResult<{ email: LinkOutcome }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(linkSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    return { ok: true, data: { email: await emailLink(supabase, data.client_id, data.user_id, userId, false) } };
  });
}

const clientSchema = z.object({ client_id: recordId() });

/** What "Send a sign-in link to all active partners" did: counts only, never who. */
export type BulkLinks = { sent: number; limited: number; failed: number; noSender: boolean; noPerson: number };

/** "Send a sign-in link to all active partners" (EN222; owners and admins, after one confirm): one fresh link to the person of each active
 *  partner, with partner_link_issue's own limits (a person who has 3 links that still work gets none). With no email account connected,
 *  nothing is issued. */
export async function sendAllPartnerSignInLinks(input: z.input<typeof clientSchema>): Promise<ActionResult<BulkLinks>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(clientSchema, input);
    await requireClientAdmin(supabase, userId, data.client_id);
    const code = await programCode(supabase, data.client_id);
    const result: BulkLinks = { sent: 0, limited: 0, failed: 0, noSender: false, noPerson: 0 };
    if (!(await businessEmail(scopedDb(createAdminSupabase(), data.client_id))).sender) return { ok: true, data: { ...result, noSender: true } };
    const { data: partners, error } = await supabase
      .from("partners")
      .select("id, partner_users(id)")
      .eq("client_id", data.client_id)
      .eq("status", "active")
      .order("id");
    if (error) throw dbFailure(error, "load the partners");
    // ponytail: one email after another inside the request; a background job if a program ever has hundreds of active partners
    for (const partner of partners) {
      const person = partner.partner_users.map((u) => u.id).sort((a, b) => a - b)[0]; // one link per partner
      if (person === undefined) {
        result.noPerson++; // Task 92-7 (C60): counted, so "Sent 3" under "4 active partners" says why
        continue;
      }
      let outcome: Awaited<ReturnType<typeof issueAndMail>>;
      try {
        outcome = await issueAndMail(data.client_id, code, person, userId, false);
      } catch {
        outcome = "failed";
      }
      if (outcome === "sent") result.sent++;
      else if (outcome === "PD007") result.limited++;
      else if (outcome !== "PD002") result.failed++; // paused since the list was read: not active any more, nothing to send
    }
    return { ok: true, data: result };
  });
}

const claimSchema = z.object({ client_id: recordId(), id: recordId(), approve: z.boolean() });

/** A referral of a contact the client already had (Task 94b; spec §9.3): give the partner credit (the contact's open deal in the program
 *  pipeline, or a new one, becomes theirs) or none. Owners and admins; audited by the definer. */
export async function decidePartnerClaim(input: z.input<typeof claimSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(claimSchema, input);
    const { error } = await supabase.rpc("partner_claim_decide", { p_client_id: data.client_id, p_referral_id: data.id, p_approve: data.approve });
    if (error) throw dbFailure(error, "decide the referral");
    return { ok: true, data: { id: data.id } }; // data, never null: useSubmit reads null as a failure
  });
}

const documentsSchema = z.object({
  client_id: recordId(),
  agreement_template_id: recordId().nullable(),
  w9_template_id: recordId().nullable(),
  unpaid_agreement_template_id: recordId().nullable(),
});

/** The templates the program sends as the partner agreement and the W-9 (Task 94c): owners and admins; none leaves it unset. Audited. */
export async function savePartnerDocuments(input: z.input<typeof documentsSchema>): Promise<ActionResult<{ saved: true }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(documentsSchema, input);
    const { error } = await supabase.rpc("partner_documents_save", {
      p_client_id: data.client_id,
      p_agreement_template_id: data.agreement_template_id as number, // null unsets it (the generated type cannot say a bigint argument may be null)
      p_w9_template_id: data.w9_template_id as number,
      p_unpaid_agreement_template_id: data.unpaid_agreement_template_id as number,
    });
    if (error?.code === "22023") throw fail("Choose one of this client's templates.");
    if (error) throw dbFailure(error, "save the partner documents");
    return { ok: true, data: { saved: true } };
  });
}

const commissionSchema = z.object({ client_id: recordId(), id: recordId(), earns_commission: z.boolean({ error: "Choose Yes or No" }) });

/** Whether a partner earns commission (EN212; owners and admins; audited). No: no W-9 is asked for, and the agreement has no pay clause. */
export async function setPartnerCommission(input: z.input<typeof commissionSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(commissionSchema, input);
    const { error } = await supabase.rpc("partner_set_commission", { p_client_id: data.client_id, p_partner_id: data.id, p_earns: data.earns_commission });
    if (error) throw dbFailure(error, "change whether the partner earns commission");
    return { ok: true, data: { id: data.id } }; // data, never null: useSubmit reads null as a failure
  });
}
