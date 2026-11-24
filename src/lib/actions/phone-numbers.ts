"use server";

// Settings > Phone numbers (Task R4b-4, Ruling EN345): a number's name and the client's default number, through the member's own session
// (phone_number_label_set and phone_number_default_set check owner or admin, and give one refusal for a number that is missing or another
// client's). Searching and buying a number stay with the Twilio actions (connections.ts). Task RXd-4: Bring your own number, the porting
// checklist (number_port_start and number_port_step_set check owner or admin, the pack, the cancel lock, and store the note masked).
import { refresh } from "next/cache";
import { z } from "zod";
import { PORT_STEP_KEYS, type PortStep } from "@/lib/calls/porting";
import { normalizePhone } from "@/lib/contacts/phone";
import { attempt, begin, dbFailure, recordId } from "./common";
import type { ActionResult } from "./result";

const labelSchema = z.object({ phoneNumberId: recordId(), label: z.string().trim().max(60, "Use 60 characters or fewer.") });

/** Names a number ("Front desk"); blank clears the name. */
export async function setNumberLabel(input: z.input<typeof labelSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(labelSchema, input);
    const { error } = await supabase.rpc("phone_number_label_set", { p_phone_number_id: data.phoneNumberId, p_label: data.label });
    if (error) throw dbFailure(error, "save the number's name");
    refresh();
    return { ok: true, data: { id: data.phoneNumberId } };
  });
}

const abroadSchema = z.object({ client_id: recordId(), on: z.boolean("Choose on or off") });

/** Task C174 (C169): "Allow calls to other countries" for the client (owners only: calls_abroad_set refuses anyone else with CL012, and
 *  the settings trigger audits the change). */
export async function setCallsAbroad(input: z.input<typeof abroadSchema>): Promise<ActionResult<{ on: boolean }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(abroadSchema, input);
    const { error } = await supabase.rpc("calls_abroad_set", { p_client_id: data.client_id, p_on: data.on });
    if (error) throw dbFailure(error, "change calls to other countries");
    refresh();
    return { ok: true, data: { on: data.on } };
  });
}

const memberSchema = z.object({ phoneNumberId: recordId(), userId: z.uuid("Choose someone on this business's team.").nullable() });

/** F2-O (EN963): gives the number to one team member (their calls and texts go out from it, calls and texts to it reach them), or makes it
 *  shared (null). phone_number_member_set checks owner or admin and that the member reaches the client (PN005), and audits it. */
export async function setNumberMember(input: z.input<typeof memberSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(memberSchema, input);
    const { error } = await supabase.rpc("phone_number_member_set", { p_phone_number_id: data.phoneNumberId, p_user_id: data.userId as string }); // null: shared
    if (error) throw dbFailure(error, "give the number to a team member");
    refresh();
    return { ok: true, data: { id: data.phoneNumberId } };
  });
}

const defaultSchema = z.object({ phoneNumberId: recordId() });

/** Makes the number the client's default: calls and new conversations go from it when nothing else picks a number. */
export async function makeNumberDefault(input: z.input<typeof defaultSchema>): Promise<ActionResult<{ id: number }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(defaultSchema, input);
    const { error } = await supabase.rpc("phone_number_default_set", { p_phone_number_id: data.phoneNumberId });
    if (error) throw dbFailure(error, "make the number the default");
    refresh();
    return { ok: true, data: { id: data.phoneNumberId } };
  });
}

const portSchema = z.object({
  clientId: recordId(),
  number: z
    .string()
    .trim()
    .min(1, "Enter the number to bring.")
    .transform((value, ctx) => {
      const e164 = normalizePhone(value);
      if (!e164) ctx.issues.push({ code: "custom", message: "Enter a phone number, like (813) 555-0142.", input: value });
      return e164 ?? "";
    }),
});

/** Task RXd-4: starts the porting checklist for a number the business already has (starting it again changes nothing). */
export async function startNumberPort(input: z.input<typeof portSchema>): Promise<ActionResult<{ number: string }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(portSchema, input);
    const { error } = await supabase.rpc("number_port_start", { p_client_id: data.clientId, p_number: data.number });
    if (error) throw dbFailure(error, "start the checklist");
    refresh();
    return { ok: true, data: { number: data.number } };
  });
}

const stepSchema = z.object({
  clientId: recordId(),
  number: z.string().regex(/^\+[1-9]\d{7,14}$/, "Not a phone number"),
  step: z.enum(PORT_STEP_KEYS),
  // fix round 2, R3 (EN557): no done keeps the stored mark (the note form sends none, so a page loaded earlier never undoes another admin's)
  done: z.boolean("Choose done or not done").nullish().transform((v) => v ?? null),
  // fix round 1, M2 (EN553): no note keeps the stored one (a toggle sends none, so a page loaded earlier never reverts another admin's
  // note); an empty one clears it
  note: z.string().trim().max(300, "Use 300 characters or fewer").nullish().transform((v) => v ?? null),
});

/** Task RXd-4: marks a step done or not done when that is given, and sets its note when one is given (empty clears it; the database stores
 *  it masked). */
export async function setPortStep(input: z.input<typeof stepSchema>): Promise<ActionResult<{ step: PortStep }>> {
  return attempt(async () => {
    const { data, supabase } = await begin(stepSchema, input);
    const { error } = await supabase.rpc("number_port_step_set", {
      p_client_id: data.clientId, p_number: data.number, p_step: data.step,
      p_done: data.done as boolean, // null keeps the stored mark (the generated types call it a boolean)
      p_note: data.note as string, // null keeps the stored note (the generated types call it a string)
    });
    if (error) throw dbFailure(error, "save the step");
    refresh();
    return { ok: true, data: { step: data.step } };
  });
}
