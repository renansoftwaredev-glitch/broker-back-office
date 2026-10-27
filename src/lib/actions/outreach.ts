"use server";

// Task R6a-1 (lead engine spec rev 8 "How a run moves" and "RLS"; EN416, EN419, EN428 C7, C29): save and move a run, keep or skip a lead,
// erase one, block an address, a domain or a number, and turn the Texas and Florida settings on or off. Thin: zod first, then the member's
// own session calls the definer functions, which check the member again and answer with a code (OB001-OB005, OB017, CR007, CR038, PL001),
// shown in words (CODE_MESSAGES). The canonical address form and the block rules live in SQL (private.outreach_block_write).
import { refresh } from "next/cache";
import { z } from "zod";
import { normalizePhone } from "@/lib/contacts/phone";
import type { Json } from "@/lib/database.types";
import { isFreeMail } from "@/lib/outreach/free-mail";
import { BLOCK_KINDS, EMAIL_MODES, RUN_KINDS, RUN_SOURCES, RUN_STATUSES, SKIP_REASONS, STATE_SETTINGS } from "@/lib/outreach/types";
import { bannedWordIn } from "@/lib/outreach/words";
import { attempt, begin, blankText, dbFailure, fail, optionalDay, recordId, requiredText } from "./common";
import type { ActionResult } from "./result";

const done = <T>(data: T): ActionResult<T> => {
  refresh();
  return { ok: true, data };
};

// The generated types call every argument non-null; null is "none" to these functions.
const orNull = <T>(value: T | null | undefined) => (value ?? null) as T;

// Task R6a-4 (EN424, EN428 C16): an area's name can fill intro_local ("around {area}"), so it may hold no word outreach never uses
const AREA_WORD = `This name has a word outreach never uses. Use the county's name instead, for example "Hillsborough County".`;
const area = z.object({
  key: z.string().regex(/^[a-z0-9-]{1,60}$/, "Choose an area"),
  name: requiredText("Name the area", 100).refine((name) => bannedWordIn(name) === null, AREA_WORD),
  state: z.string().regex(/^[A-Z]{2}$/, "Choose the area's state"),
});

const saveSchema = z.object({
  clientId: recordId(),
  id: recordId().nullish(),
  kind: z.enum(RUN_KINDS, { error: "Choose prospecting or win-back" }),
  name: requiredText("Name the run", 100),
  trades: z.array(z.string().regex(/^[a-z_]{1,40}$/, "Choose a trade")).max(10, "Choose 10 trades or fewer").default([]),
  areas: z.array(area).max(50, "Use 50 areas or fewer").default([]),
  sources: z.array(z.enum(RUN_SOURCES, { error: "Choose a source" })).default([]),
  weeklyTarget: z.int({ error: "Enter a whole number" }).min(1, "Use 1 to 1,000").max(1000, "Use 1 to 1,000").nullish(),
  minStrength: z.int({ error: "Choose a strength from 1 to 5" }).min(1, "Choose a strength from 1 to 5").max(5, "Choose a strength from 1 to 5").default(3),
  emailMode: z.enum(EMAIL_MODES, { error: "Choose how email goes" }).default("by_hand"),
  dailyCap: z.int({ error: "Enter a whole number" }).min(1, "Use 1 to 100").max(100, "Use 1 to 100").nullish(),
  workflowId: recordId().nullish(),
  calendarId: recordId().nullish(),
  reviewers: z.array(z.guid({ error: "Not a team member" })).max(10, "Choose 10 people or fewer").default([]),
  endsOn: optionalDay.nullish(),
});

/** Saves a run (a new one starts as a draft). Returns its id. */
export async function saveRun(input: z.input<typeof saveSchema>): Promise<ActionResult<{ runId: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(saveSchema, input);
    const run = {
      id: data.id ?? null,
      kind: data.kind,
      name: data.name,
      trades: data.trades,
      coverage_plan: { areas: data.areas }, // the plan's current area and supply stay as the database has them
      sources: data.sources,
      weekly_target: data.weeklyTarget ?? null,
      min_strength: data.minStrength,
      email_mode: data.emailMode,
      daily_cap: data.dailyCap ?? null,
      workflow_id: data.workflowId ?? null,
      calendar_id: data.calendarId ?? null,
      reviewers: data.reviewers,
      ends_on: data.endsOn ?? null,
    };
    const { data: id, error } = await supabase.rpc("outbound_run_save", { p_client_id: data.clientId, p_run: run as Json });
    if (error) throw dbFailure(error, "save the run");
    return done({ runId: id as number });
  });
}

const moveSchema = z.object({ clientId: recordId(), runId: recordId(), to: z.enum(RUN_STATUSES, { error: "Choose where the run goes" }) });

/** Moves a run: Draft and Review for anyone on the client; Start, pause, resume and stop for owners and admins. */
export async function moveRun(input: z.input<typeof moveSchema>): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(moveSchema, input);
    const { error } = await supabase.rpc("outbound_run_move", { p_client_id: data.clientId, p_run_id: data.runId, p_to: data.to });
    if (error) throw dbFailure(error, "move the run");
    return done(null);
  });
}

const LICENCE = "Enter the board and the licence number";
const decideSchema = z
  .object({
    clientId: recordId(),
    leadId: recordId(),
    decision: z.enum(["keep", "skip"], { error: "Choose keep or skip" }),
    reason: z.enum(SKIP_REASONS, { error: "Choose why" }).nullish(),
    note: blankText(300).nullish(),
    licenceBoard: blankText(100).nullish(),
    licenceNumber: blankText(40).refine((n) => n === null || /^[A-Za-z0-9-]+$/.test(n), "Use letters, digits and dashes").nullish(),
  })
  .refine((d) => d.decision === "keep" || d.reason, { error: "Choose why", path: ["reason"] })
  .refine((d) => d.decision === "keep" || d.reason !== "other" || d.note, { error: "Say why", path: ["note"] })
  .refine((d) => d.decision === "skip" || !d.licenceBoard === !d.licenceNumber, { error: LICENCE, path: ["licenceNumber"] });

/** Keeps a flagged lead (with the licence the person checked, when given) or skips a lead with a reason. */
export async function decideLead(input: z.input<typeof decideSchema>): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(decideSchema, input);
    const keep = data.decision === "keep";
    const { error } = await supabase.rpc("outbound_lead_decide", {
      p_client_id: data.clientId,
      p_lead_id: data.leadId,
      p_decision: data.decision,
      p_reason: orNull(keep ? null : data.reason),
      p_note: orNull(keep ? null : data.note),
      p_licence_board: orNull(keep ? data.licenceBoard : null),
      p_licence_number: orNull(keep ? data.licenceNumber : null),
    });
    // 55000: someone else decided it first
    if (error?.code === "55000") throw fail("This lead was decided already. Reload to see where it is now.");
    if (error) throw dbFailure(error, "save the decision");
    return done(null);
  });
}

const eraseSchema = z.object({ clientId: recordId(), leadId: recordId(), removeCrm: z.boolean().default(false) });

/**
 * Erases a lead (owners and admins): its data goes, and its address is blocked for every client. Task R6a-7 (EN434 M1): `removeCrm`, the
 * person's choice, removes the contact and company the lead made too, when nothing else points at them; the erasure is in the audit log.
 * Fix round 1 (EN462, R2): and why each that stayed stays (outbound_lead_erase's reason code; null when it went or there was none).
 */
export async function eraseLead(input: z.input<typeof eraseSchema>): Promise<ActionResult<{
  contactRemoved: boolean; companyRemoved: boolean; contactKept: string | null; companyKept: string | null;
}>> {
  return attempt(async () => {
    const { data, supabase } = await begin(eraseSchema, input);
    const { data: removed, error } = await supabase.rpc("outbound_lead_erase", { p_client_id: data.clientId, p_lead_id: data.leadId, p_remove_crm: data.removeCrm });
    if (error) throw dbFailure(error, "erase the lead");
    const what = (removed ?? {}) as { contact_removed?: boolean; company_removed?: boolean; contact_kept?: unknown; company_kept?: unknown };
    const code = (v: unknown) => (typeof v === "string" && /^[a-z_]{1,40}$/.test(v) ? v : null);
    return done({ contactRemoved: what.contact_removed === true, companyRemoved: what.company_removed === true, contactKept: code(what.contact_kept), companyKept: code(what.company_kept) });
  });
}

const FREE_MAIL = "Free email domains like gmail.com are never blocked whole. Block the address instead.";
const blockSchema = z
  .object({ clientId: recordId(), kind: z.enum(BLOCK_KINDS, { error: "Choose what to block" }), value: requiredText("Enter what to block", 254) })
  .transform((b, ctx) => {
    const issue = (message: string) => ctx.issues.push({ code: "custom", message, input: b.value, path: ["value"] });
    if (b.kind === "phone") {
      const e164 = normalizePhone(b.value);
      if (!e164) issue("Phone not valid");
      return { ...b, value: e164 ?? b.value };
    }
    if (b.kind === "email" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.value)) issue("Email not valid");
    if (b.kind === "domain" && !b.value.includes("@") && isFreeMail(b.value)) issue(FREE_MAIL);
    return b;
  });

/** Blocks an address, a domain (a free-mail address's domain blocks the address) or a number in this client. Blocks are never removed. */
export async function addBlock(input: z.input<typeof blockSchema>): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(blockSchema, input);
    const { error } = await supabase.rpc("outbound_block_add", { p_client_id: data.clientId, p_kind: data.kind, p_value: data.value });
    if (error) throw dbFailure(error, "add the block");
    return done(null);
  });
}

const stateSchema = z
  .object({ clientId: recordId(), setting: z.enum(STATE_SETTINGS, { error: "Choose a setting" }), on: z.boolean(), documentId: recordId().nullish() })
  .refine((s) => !s.on || s.documentId, { error: "Attach the registration, licence or counsel's letter", path: ["documentId"] });

/** Turns Texas prospecting or Florida sales calls on (with the document that allows it) or off. Owners only. */
export async function saveStateSetting(input: z.input<typeof stateSchema>): Promise<ActionResult<null>> {
  return attempt(async () => {
    const { data, supabase } = await begin(stateSchema, input);
    const { error } = await supabase.rpc("state_setting_save", {
      p_client_id: data.clientId,
      p_setting: data.setting,
      p_on: data.on,
      p_document_id: orNull(data.on ? data.documentId : null),
    });
    if (error?.code === "CR007") throw fail("Only an owner can change the state settings.");
    if (error) throw dbFailure(error, "save the setting");
    return done(null);
  });
}
