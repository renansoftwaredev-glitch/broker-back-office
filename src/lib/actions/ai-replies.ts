"use server";

// Task R4c-2 (EN339): Settings, Business hours and AI replies. Owners and admins save the week (business_hours_set replaces it) and turn
// "Auto-pilot for texts" and "Suggest a reply when a text comes in" on or off (ai_replies_set: never for a client they are not for,
// Auto-pilot only at 20 suggested replies sent). Both are definer functions the member's own session calls; they check the member again.
import { refresh } from "next/cache";
import { z } from "zod";
import { AI_JOBS, type AiJob } from "@/lib/ai/activity-words";
import { attempt, begin, dbFailure, invalid, recordId } from "./common";
import type { ActionResult } from "./result";

const MAX_RANGES = 3; // [A] ranges a day
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a time");
const hoursSchema = z
  .object({ clientId: recordId(), hours: z.array(z.object({ weekday: z.int().min(0).max(6), opens: time, closes: time })).max(7 * MAX_RANGES) })
  .superRefine(({ hours }, ctx) => {
    hours.forEach((range, i) => {
      if (range.closes <= range.opens) ctx.addIssue({ code: "custom", path: ["hours", i, "closes"], message: "Close after it opens" });
      else if (hours.some((other, j) => j < i && other.weekday === range.weekday && other.opens < range.closes && range.opens < other.closes))
        ctx.addIssue({ code: "custom", path: ["hours", i, "opens"], message: "These hours overlap other hours that day" });
    });
    for (let day = 0; day < 7; day++) if (hours.filter((h) => h.weekday === day).length > MAX_RANGES) ctx.addIssue({ code: "custom", path: ["hours"], message: `Use ${MAX_RANGES} ranges a day or fewer` });
  });

/** Saves the week's hours (each weekday: closed, or up to 3 ranges), replacing what was there. */
export async function saveBusinessHours(input: z.input<typeof hoursSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(hoursSchema, input);
    const { error } = await supabase.rpc("business_hours_set", { p_client_id: data.clientId, p_hours: data.hours });
    if (error) throw error.code === "AR003" ? invalid({ hours: "Check the hours: each one closes after it opens, and hours on the same day do not overlap." }) : dbFailure(error, "save the business hours");
    refresh();
    return { ok: true, data: true };
  });
}

const switchSchema = z.object({ clientId: recordId(), autoPilot: z.boolean(), autoSuggest: z.boolean() });

/** Turns Auto-pilot and auto-suggest on or off for the client. */
export async function setAiReplies(input: z.input<typeof switchSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(switchSchema, input);
    const { error } = await supabase.rpc("ai_replies_set", { p_client_id: data.clientId, p_auto_pilot: data.autoPilot, p_auto_suggest: data.autoSuggest });
    if (error) throw dbFailure(error, "change AI replies");
    refresh();
    return { ok: true, data: true };
  });
}

const aiSwitchSchema = z.object({ clientId: recordId(), on: z.boolean() });

/** AIO-1 B3: all AI for the client off (on false) or back on, with one press; owners and admins only (ai_switch_set checks it again and
 *  audits who did it). Every model door refuses while it is off. Nothing is sent to the client's contacts about it. */
export async function setAiSwitch(input: z.input<typeof aiSwitchSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(aiSwitchSchema, input);
    const { error } = await supabase.rpc("ai_switch_set", { p_client_id: data.clientId, p_on: data.on });
    if (error) throw dbFailure(error, data.on ? "turn AI back on" : "turn AI off");
    refresh();
    return { ok: true, data: true };
  });
}

const aiJobSchema = z.object({ clientId: recordId(), job: z.enum(Object.keys(AI_JOBS).filter((job) => job !== "autopilot") as [AiJob, ...AiJob[]]), on: z.boolean() });

/** AIO-1 fix round 1, item 12: one AI job off or back on for the client; owners and admins only (ai_job_set checks it again and audits who
 *  and which job). Auto-pilot's job is setAiReplies' own switch. The all-off switch above still wins. */
export async function setAiJob(input: z.input<typeof aiJobSchema>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { data, supabase } = await begin(aiJobSchema, input);
    const { error } = await supabase.rpc("ai_job_set", { p_client_id: data.clientId, p_job: data.job, p_on: data.on });
    if (error) throw dbFailure(error, data.on ? `turn ${AI_JOBS[data.job].name} back on` : `turn ${AI_JOBS[data.job].name} off`);
    refresh();
    return { ok: true, data: true };
  });
}
