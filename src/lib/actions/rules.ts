"use server";

import { z } from "zod";
import { isFundingPack } from "@/lib/funding/authorizations";
import { renewsAfter, STATE_DEADLINES } from "@/lib/funding/deadlines";
import { NOTICE_RECIPIENTS, parseConsumers } from "@/lib/funding/incidents";
import { isState, REGISTRATION_KINDS, REGISTRATION_STATUSES, type RegistrationKind, type RegistrationStatus, STATE_RULES } from "@/lib/funding/rules";
import { anyDay, attempt, begin, blankText, dbFailure, fail, isDay, optionalDollars, recordId, requireAgencyAdmin, requireClientAdmin, type Supabase, writtenId } from "./common";
import type { ActionResult } from "./result";

// State rules, registrations and the incident register (Funding Task 17). State rules come from the research (CD §3.1) for the caller's
// agency; registrations only record a client's own state registrations and never block anything (ruling FR36); incidents are for owners
// only. The database enforces each rule; these actions check first so the message is plain.

const state = z
  .string()
  .trim()
  .refine((code) => isState(code), "Choose a state from the list");

// ---------------------------------------------------------------- state rules

// Loads the research's state rules into the caller's agency (owners and admins). Only the states the agency has no rule for are added, each
// with its source and the day it was verified; a rule already there (edited or not) is left as it is. `added` counts the new ones.
export async function seedStateRules(): Promise<ActionResult<{ added: number }>> {
  return attempt(async () => {
    const { supabase, userId } = await begin(z.object({}), {});
    const { agencyId } = await requireAgencyAdmin(supabase, userId);
    const { data: added, error } = await supabase
      .from("state_rules")
      .upsert(
        STATE_RULES.map((rule) => ({ ...rule, agency_id: agencyId })),
        { onConflict: "agency_id,state", ignoreDuplicates: true },
      )
      .select("id");
    if (error) throw dbFailure(error, "load the state rules");
    return { ok: true, data: { added: added?.length ?? 0 } };
  });
}

// ---------------------------------------------------------------- registrations (records only, FR36)

// The text of each form field, as typed. The bond is in dollars here and in cents in the database.
export type RegistrationInput = {
  client_id: number;
  id?: number; // absent: a new registration
  state: string;
  kind: RegistrationKind;
  number: string;
  status: RegistrationStatus;
  renews_on: string;
  bond: string;
  bond_expires_on: string;
};

const registrationSchema = z.object({
  client_id: recordId(),
  id: recordId().optional(),
  state,
  kind: z.enum(REGISTRATION_KINDS, { error: "Choose a kind from the list" }),
  number: blankText(100),
  status: z.enum(REGISTRATION_STATUSES, { error: "Choose a status from the list" }),
  renews_on: anyDay,
  bond: optionalDollars("10000"),
  bond_expires_on: anyDay,
});

// Registrations are for funding and credit-repair clients only (ruling FR7; the database refuses the rest too). Checked before anything
// else; a client the caller cannot see goes on to the role check, which refuses it.
async function requireFundingClient(supabase: Supabase, clientId: number): Promise<void> {
  const { data: client, error } = await supabase.from("clients").select("pack_key").eq("id", clientId).maybeSingle();
  if (error) throw dbFailure(error, "check the client");
  if (client && !isFundingPack(client.pack_key)) throw fail("Registrations are for clients on the funding or credit-repair packs.");
}

// Records a registration for the client, or saves one of its registrations (by id). Owners and admins.
export async function saveRegistration(input: RegistrationInput): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(registrationSchema, input);
    await requireFundingClient(supabase, data.client_id);
    await requireClientAdmin(supabase, userId, data.client_id);
    const fields = {
      state: data.state,
      kind: data.kind,
      number: data.number,
      status: data.status,
      renews_on: data.renews_on,
      bond_cents: data.bond,
      bond_expires_on: data.bond_expires_on,
    };
    const { data: rows, error } =
      data.id === undefined
        ? await supabase.from("registrations").insert({ client_id: data.client_id, ...fields }).select("id")
        : await supabase.from("registrations").update(fields).eq("client_id", data.client_id).eq("id", data.id).select("id");
    return writtenId(rows, error, "save the registration", "Registration not found.");
  });
}

// Removes one of the client's registrations. Owners and admins.
export async function removeRegistration(input: { client_id: number; id: number }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(z.object({ client_id: recordId(), id: recordId() }), input);
    await requireFundingClient(supabase, data.client_id);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { data: rows, error } = await supabase.from("registrations").delete().eq("client_id", data.client_id).eq("id", data.id).select("id");
    return writtenId(rows, error, "remove the registration", "Registration not found.");
  });
}

// ---------------------------------------------------------------- state deadlines (engine Task 90)

// Marks one of a funding client's state deadlines done from Funding HQ or Agency HQ: records the registration (or the filing) of that
// state and kind as active, with the next renewal date for a yearly duty. Owners and admins. The database keeps who (updated_by, from the
// session) and when (updated_at). `done` is false when the deadline was no longer listed (someone marked it a moment ago).
export async function markDeadlineDone(input: { client_id: number; state: string; kind: RegistrationKind }): Promise<ActionResult<{ done: boolean }>> {
  return attempt<{ done: boolean }>(async () => {
    const { data, supabase, userId } = await begin(
      z.object({ client_id: recordId(), state, kind: z.enum(REGISTRATION_KINDS, { error: "Choose a kind from the list" }) }),
      input,
    );
    await requireFundingClient(supabase, data.client_id);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { data: lines, error } = await supabase.rpc("state_deadlines_due", { p_client_id: data.client_id });
    if (error) throw dbFailure(error, "read the deadlines");
    const line = lines?.find((l) => l.state === data.state && l.kind === data.kind);
    const deadline = STATE_DEADLINES.find((d) => d.state === data.state && d.kind === data.kind);
    if (!line || !deadline) return { ok: true, data: { done: false } };
    const renews = renewsAfter(deadline, line.due_on);
    const { error: writeError } = await supabase
      .from("registrations")
      .upsert({ client_id: data.client_id, state: data.state, kind: data.kind, status: "active", ...(renews ? { renews_on: renews } : {}) }, { onConflict: "client_id,state,kind" })
      .select("id");
    if (writeError) throw dbFailure(writeError, "mark the deadline done");
    return { ok: true, data: { done: true } };
  });
}

// Says that one of a funding client's state deadlines does not apply to it (`skip` true), or undoes that (false), from Funding HQ or Agency
// HQ (ruling EN196). Owners and admins; the database records who and when, checks the role again (state_deadline_skip) and writes no
// registration. A skipped deadline is not listed and gets no alert or task. `changed` is false when it already was so.
export async function setDeadlineSkip(input: { client_id: number; state: string; kind: RegistrationKind; skip: boolean }): Promise<ActionResult<{ changed: boolean }>> {
  return attempt<{ changed: boolean }>(async () => {
    const { data, supabase, userId } = await begin(
      z.object({ client_id: recordId(), state, kind: z.enum(REGISTRATION_KINDS, { error: "Choose a kind from the list" }), skip: z.boolean() }),
      input,
    );
    await requireFundingClient(supabase, data.client_id);
    await requireClientAdmin(supabase, userId, data.client_id);
    const { data: changed, error } = await supabase.rpc("state_deadline_skip", { p_client_id: data.client_id, p_state: data.state, p_kind: data.kind, p_skip: data.skip });
    if (error) throw dbFailure(error, "save whether the deadline applies");
    return { ok: true, data: { changed: changed === true } };
  });
}

// ---------------------------------------------------------------- the incident register (owners only)

const OWNER_ONLY = "Only owners can do this.";

// The agency the caller owns. Admin and staff memberships do not count.
async function requireAgencyOwner(supabase: Supabase, userId: string): Promise<number> {
  const { data, error } = await supabase.from("agency_members").select("agency_id").eq("user_id", userId).eq("role", "owner");
  if (error) throw dbFailure(error, "check your role");
  if (!data?.length) throw fail(OWNER_ONLY);
  if (data.length > 1) throw fail("Your account owns more than one agency, which is not supported yet.");
  return data[0]!.agency_id;
}

export type IncidentInput = { id?: number; discovered_on: string; summary: string; consumers: string; texas_registrant: boolean };

const incidentSchema = z.object({
  id: recordId().optional(),
  discovered_on: z.string().trim().refine(isDay, "Use a date"),
  summary: z.string().trim().min(1, "Say what happened").max(2000, "Use 2000 characters or fewer"),
  consumers: z.string().transform((text, ctx) => {
    const parsed = parseConsumers(text);
    if (!parsed.ok) ctx.issues.push({ code: "custom", message: parsed.error, input: text });
    return parsed.ok ? parsed.value : {};
  }),
  texas_registrant: z.boolean(),
});

// Records an incident for the caller's agency, or saves one (by id). Owners only; the summary holds no consumer data, and the database
// refuses a sensitive number in it (CR020) and audits every write.
export async function saveIncident(input: IncidentInput): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(incidentSchema, input);
    const agencyId = await requireAgencyOwner(supabase, userId);
    const fields = { discovered_on: data.discovered_on, summary: data.summary, consumers_by_state: data.consumers, texas_registrant: data.texas_registrant };
    const { data: rows, error } =
      data.id === undefined
        ? await supabase.from("security_incidents").insert({ agency_id: agencyId, ...fields }).select("id")
        : await supabase.from("security_incidents").update(fields).eq("agency_id", agencyId).eq("id", data.id).select("id");
    return writtenId(rows, error, "save the incident", "Incident not found.");
  });
}

const noticesSchema = z.object({
  id: recordId(),
  // recipient → the day the notice was sent; blank clears it
  sent: z.partialRecord(
    z.enum(NOTICE_RECIPIENTS, { error: "Not a recipient of this register" }),
    z.string().trim().refine((text) => text === "" || isDay(text), "Use a date"),
  ),
});

// Records the day each notice of an incident was sent. Owners only. The merge happens in the database (save_incident_notices), so a save
// changes only the recipients it names.
export async function saveIncidentNotices(input: { id: number; sent: Record<string, string> }): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase, userId } = await begin(noticesSchema, input);
    await requireAgencyOwner(supabase, userId);
    const entries = Object.entries(data.sent);
    const { data: id, error } = await supabase.rpc("save_incident_notices", {
      p_id: data.id,
      p_set: Object.fromEntries(entries.filter(([, sentOn]) => sentOn)),
      p_cleared: entries.filter(([, sentOn]) => !sentOn).map(([recipient]) => recipient),
    });
    if (error) throw dbFailure(error, "save the notices");
    if (id === null) throw fail("Incident not found.");
    return { ok: true, data: { id } };
  });
}
