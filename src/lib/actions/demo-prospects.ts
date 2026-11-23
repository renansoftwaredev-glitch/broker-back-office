"use server";

// Task DS-4 (demo-sprint-spec.md §2 D-a, D-c to D-e, §4.5, §5 Flow A): the owner's demo line. Server actions are public POST endpoints, so
// each one first signs the member in and checks they own their agency (DM001 for anyone else, before anything is read or made), then reads
// the prospect with the member's own session (row-level security: owners of its agency only), then checks the input with zod. The only
// service-role call is the website pre-fill's AI guard and count, after all of that (EN812 M7). Every write goes through the app's own
// functions with the member's session, as the demo seed calls them.
//  * Start: the "{Business} (Demo)" client (create_client_with_pack, the trade's pack), Trifecta's own account (client_internal_set) with
//    the AI tier (client_plan_set), the prospect row, not live (demo_prospect_save); then up to 3 pages of the website, read into the form.
//  * Save: the hours (business_hours_set), the top services (service_save, matched by name; the client's others turned off), a schedule of
//    those hours and the "Service visits" service-menu calendar at the customer's address hosted by the owner (schedule_save, calendar_save,
//    calendar_members_set; found again by name and link name), the "Service area" note (receptionist_knowledge_save), then the row with
//    the calendar, which writes the receptionist settings and makes it the agency's live prospect. Save again adds nothing.
//  * Make live: demo_prospect_live, for a prospect saved with its calendar (EN812 M8).
// shortcut: Start and Save are several calls, not one transaction. Save again repairs a half-made Save; a Start stopped after the client was
// made leaves a "(Demo)" client with no row (delete it from All clients). Upgrade: one definer per step if that happens in practice.
import { refresh, revalidatePath } from "next/cache";
import { z } from "zod";
import type { HoursRow } from "@/components/business-hours-form";
import { stripBidi } from "@/lib/bidi";
import type { Json } from "@/lib/database.types";
import { normaliseAuditUrl } from "@/lib/business-audit/parse";
import { formatPhone } from "@/lib/contacts/phone";
import { prefillFromSite, type Prefill } from "@/lib/demo/prefill";
import { loadProspect, type Prospect } from "@/lib/demo/prospect";
import { TRADE_FACTS, TRADES, type Trade } from "@/lib/demo/trades";
import { toCents } from "@/lib/money";
import { wordProblem } from "@/lib/receptionist/checks";
import { createServerSupabase } from "@/lib/supabase/server";
import { attempt, CODE_MESSAGES, dbFailure, fail, invalid, phone, planSetArgs, recordId, sessionUserId, type Supabase, timeZone } from "./common";
import type { ActionResult } from "./result";

const CALENDAR = { name: "Service visits", slug: "service-visits" }; // D-e 2
const SCHEDULE = "Service visits hours";
const PACK_CALENDAR = "book-a-visit"; // the service-menu calendar apply_pack_services makes for the hvac, plumbing and roofing packs
const AREA_NOTE = "Service area";
const NOT_FOUND = "That prospect is no longer there. Reload the page.";
const SERVICE_MINUTES = 60; // D-e 2: a new service's length

export type FeeKind = "none" | "diagnostic" | "trip";
/** The full form's values (Start's pre-fill, or the edit page's stored ones); Save takes them back. */
export type ProspectForm = {
  prospectId: number;
  businessName: string;
  businessPhone: string;
  website: string;
  trade: Trade;
  area: string;
  hours: HoursRow[];
  services: string[];
  feeKind: FeeKind;
  fee: string;
  urgentWords: string[];
  onCallPhone: string;
};
/** What the form says about the website at the top: `read` when its facts filled the form. */
export type SiteNotice = { read: boolean; words: string };

// ---------------------------------------------------------------- the checks, in this order (D-c)

// The signed-in member and the one agency they own. Anyone else (admin, staff, no MFA: row-level security then shows no membership) gets
// DM001's words before anything else is read or made.
async function ownerSession(): Promise<{ supabase: Supabase; userId: string; agencyId: number }> {
  const supabase = await createServerSupabase();
  const userId = await sessionUserId(supabase); // SEC-1: a full MFA session (aal2)
  const { data, error } = await supabase.from("agency_members").select("agency_id").eq("user_id", userId).eq("role", "owner");
  if (error) throw dbFailure(error, "check your role");
  if (!data?.length) throw fail(CODE_MESSAGES.DM001!);
  if (data.length > 1) throw fail("Your account owns more than one agency, which is not supported yet.");
  return { supabase, userId, agencyId: data[0]!.agency_id };
}

// The prospect, read with the member's own session: none unless they own its agency.
async function ownProspect(supabase: Supabase, agencyId: number, id: number): Promise<Prospect> {
  const prospect = await loadProspect(supabase, id);
  if (!prospect || prospect.agency_id !== agencyId) throw fail(NOT_FOUND);
  return prospect;
}

function parsed<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fieldErrors: Record<string, string> = {};
  for (const issue of result.error.issues) fieldErrors[issue.path.join(".")] ??= issue.message;
  throw invalid(fieldErrors);
}

const prospectRef = z.object({ prospectId: recordId(NOT_FOUND) });

// ---------------------------------------------------------------- the fields

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const PLAIN = "Use one line of plain text, with no tabs or special characters"; // EN812 M5
const oneLine = (empty: string, max: number) =>
  z.string().overwrite(stripBidi).refine((v) => !CONTROL.test(v), PLAIN).overwrite((v) => v.trim()).min(1, empty).max(max, `Use ${max} characters or fewer`);
const businessName = oneLine("Enter the business's name", 120);
const area = oneLine("Enter the town or area it serves", 160);
const businessPhone = phone.refine((v) => !!v, "Enter the business's phone number, like (610) 555-0142");
const website = z
  .string()
  .trim()
  .max(2000, "Use a shorter address")
  .transform((v, ctx) => {
    if (!v) return null;
    const url = normaliseAuditUrl(v);
    if (!url) ctx.issues.push({ code: "custom", message: "Enter the website's address, like valleyheating.com", input: v });
    return url;
  });

const startSchema = z.object({ businessName, businessPhone, website, trade: z.enum(TRADES, "Choose the trade"), area, timeZone });

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a time");
const DAY_RANGES = 3; // business_hours_set's [A]
const hours = z
  .array(z.object({ weekday: z.int().min(0).max(6), opens: clock, closes: clock }))
  .max(7 * DAY_RANGES)
  .superRefine((list, ctx) => {
    if (list.length === 0) ctx.addIssue({ code: "custom", message: "Open at least one day, so visits can be booked" });
    list.forEach((range, i) => {
      if (range.closes <= range.opens) ctx.addIssue({ code: "custom", path: [i, "closes"], message: "Close after it opens" });
      else if (list.some((other, j) => j < i && other.weekday === range.weekday && other.opens < range.closes && range.opens < other.closes))
        ctx.addIssue({ code: "custom", path: [i, "opens"], message: "These hours overlap other hours that day" });
    });
    for (let day = 0; day < 7; day++) if (list.filter((h) => h.weekday === day).length > DAY_RANGES) ctx.addIssue({ code: "custom", message: `Use ${DAY_RANGES} ranges a day or fewer` });
  });
// one phrase or name a line: trimmed, blanks dropped
const lines = (max: number, chars: number, tooMany: string) =>
  z
    .array(z.string().overwrite((v) => stripBidi(v).trim()))
    .transform((list) => list.filter(Boolean))
    .refine((list) => list.length <= max, tooMany)
    .refine((list) => list.every((v) => v.length <= chars && !CONTROL.test(v)), `Keep each line to ${chars} characters of plain text`);
const services = lines(8, 60, "List 8 services or fewer")
  .refine((list) => list.length > 0, "List at least one service, so visits can be booked")
  .refine((list) => new Set(list.map((v) => v.toLowerCase())).size === list.length, "List each service once");

const saveSchema = z
  .object({
    prospectId: recordId(NOT_FOUND),
    businessName,
    businessPhone,
    website,
    area,
    hours,
    services,
    feeKind: z.enum(["none", "diagnostic", "trip"], "Choose the fee"),
    fee: z.string().trim().max(20),
    urgentWords: lines(20, 60, "Use 20 phrases or fewer"),
    onCallPhone: phone,
  })
  .transform((v, ctx) => {
    const cents = v.feeKind === "none" ? null : toCents(v.fee.replace(/^\$/, "").replaceAll(",", ""));
    if (v.feeKind !== "none" && (cents === null || cents < 1 || cents > 100_000)) ctx.issues.push({ code: "custom", path: ["fee"], message: "Enter the fee in dollars, from 1 to 1,000, like 89", input: v.fee });
    return { ...v, feeCents: cents };
  });

// The words the receptionist reads (the services and the area) pass its word checks, as every stored fact does (RC009).
function checkWords(data: { services: string[]; area: string }, business: string): void {
  const errors: Record<string, string> = {};
  // C600 fix 2b: a demo prospect is never a funding client (the demo line refuses one), so a bare figure ("50k BTU") is plain words
  if (data.services.some((s) => wordProblem(s, business, true, false))) errors.services = "Use plain service names: no prices, offers, links, phone numbers or promises";
  if (wordProblem(data.area, business, true, false)) errors.area = "Use plain words for the area: no prices, offers, links, phone numbers or promises";
  if (Object.keys(errors).length > 0) throw invalid(errors);
}

// ---------------------------------------------------------------- the steps

type Rpc = { error: { code?: string; message?: string } | null };
function step<T extends Rpc>(result: T, what: string): T {
  if (result.error) throw dbFailure(result.error, what);
  return result;
}

// The owner's checked cell from My alerts (verified_cell), the on-call number's default; null without one.
async function ownerCell(supabase: Supabase, userId: string): Promise<string | null> {
  const { data, error } = await supabase.from("user_alert_settings").select("verified_cell").eq("user_id", userId).maybeSingle();
  if (error) throw dbFailure(error, "read your cell");
  return data?.verified_cell ?? null;
}

async function activeServices(supabase: Supabase, clientId: number): Promise<string[]> {
  const { data } = step(await supabase.from("services").select("name").eq("client_id", clientId).eq("active", true).order("sort").order("name"), "read the services");
  return (data ?? []).slice(0, 8).map((s) => s.name);
}

// The row (demo_prospect_save). With a calendar it also writes the receptionist settings and makes the row the agency's live one.
async function saveRow(
  supabase: Supabase,
  clientId: number,
  r: { name: string; phone: string | null; website: string | null; trade: Trade; area: string; feeCents: number | null; feeLabel: FeeKind; urgent: string[]; onCall: string | null; zone: string; calendarId: number | null },
): Promise<number> {
  const { data } = step(
    await supabase.rpc("demo_prospect_save", {
      p_client_id: clientId,
      p_business_name: r.name,
      p_business_phone: r.phone ?? "", // blank is stored as none
      p_website: r.website ?? "",
      p_trade: r.trade,
      p_area: r.area,
      // the generated types call every argument non-null; both null is no fee (the row's check: both or neither)
      p_fee_cents: (r.feeLabel === "none" ? null : r.feeCents) as number,
      p_fee_label: (r.feeLabel === "none" ? null : r.feeLabel) as string,
      p_urgent_words: r.urgent,
      p_on_call_phone: r.onCall ?? "",
      p_timezone: r.zone,
      p_calendar_id: r.calendarId as number,
    }),
    "save the prospect",
  );
  return data as number;
}

const siteNotice = (website: string | null, site: Prefill | null): SiteNotice =>
  !website || !site
    ? { read: false, words: "No website given: fill in the hours and services." }
    : site.facts
      ? { read: true, words: "From the website: check these." }
      : { read: false, words: `Couldn't read the website: ${site.problem ?? "nothing could be used."}` };

/** Step 1 of Flow A: makes the prospect's demo client and row, reads the website, and returns the full form pre-filled. */
export async function startProspect(input: z.input<typeof startSchema>): Promise<ActionResult<{ prospectId: number; clientId: number; form: ProspectForm; notice: SiteNotice }>> {
  return attempt(async () => {
    const { supabase, userId, agencyId } = await ownerSession();
    // C609: our own agency only, before anything is read or made (demo_prospect_save refuses anyone else too, but after the client exists)
    const open = await supabase.rpc("demo_line_open");
    if (open.error) throw dbFailure(open.error, "check the demo line");
    if (open.data !== true) throw fail(CODE_MESSAGES.DM006!);
    const data = parsed(startSchema, input);
    const trade = TRADE_FACTS[data.trade];
    const pack = step(await supabase.from("packs").select("version").eq("key", trade.pack).order("version", { ascending: false }).limit(1).maybeSingle(), "read the trade's pack");
    if (!pack.data) throw fail("The trade's industry pack is not installed.");
    const made = step(
      await supabase.rpc("create_client_with_pack", {
        p_agency_id: agencyId,
        p_name: `${data.businessName} (Demo)`,
        p_timezone: data.timeZone,
        p_location: { name: "Main office", address: null, phone: data.businessPhone },
        p_pack_key: trade.pack,
        p_pack_version: pack.data.version,
      }),
      "make the demo account",
    );
    const clientId = made.data as number;
    // D-a: Trifecta's own account (never billed, never in recurring revenue), with the AI tier so the receptionist answers
    step(await supabase.rpc("client_internal_set", { p_client_id: clientId, p_internal: true }), "mark the demo account as your own");
    step(await supabase.rpc("client_plan_set", planSetArgs({ p_client_id: clientId, p_plan_key: "starter", p_addons: [], p_ai_tier: "growth", p_use_plan_fee: false })), "turn on the demo account's assistant");
    const cell = await ownerCell(supabase, userId);
    const id = await saveRow(supabase, clientId, {
      name: data.businessName, phone: data.businessPhone ?? null, website: data.website, trade: data.trade, area: data.area, feeCents: null, feeLabel: "none",
      urgent: [...trade.urgent], onCall: cell, zone: data.timeZone, calendarId: null,
    });
    // EN812 M7: the row read back with the member's own session before the pre-fill reaches the service role
    const prospect = await ownProspect(supabase, agencyId, id);
    let site: Prefill | null = null;
    if (prospect.website) {
      try {
        site = await prefillFromSite({ supabase, clientId, agencyId, business: prospect.business_name, website: prospect.website });
      } catch (error) {
        console.error("demo pre-fill failed", { code: (error as { code?: string }).code ?? "UNEXPECTED", clientId });
        site = { facts: null, pages: 0, problem: "Something went wrong while reading it." };
      }
    }
    const form: ProspectForm = {
      prospectId: id,
      businessName: prospect.business_name,
      businessPhone: formatPhone(prospect.business_phone),
      website: prospect.website ?? "",
      trade: data.trade,
      area: site?.facts?.area ?? prospect.area ?? data.area,
      hours: site?.facts?.hours ?? [],
      services: site?.facts?.services.length ? site.facts.services : await activeServices(supabase, clientId),
      feeKind: "none",
      fee: "",
      urgentWords: prospect.urgent_words,
      onCallPhone: formatPhone(prospect.on_call_phone),
    };
    return { ok: true, data: { prospectId: id, clientId, form, notice: siteNotice(prospect.website, site) } };
  });
}

/** Step 2 of Flow A, and Edit: writes everything the receptionist needs and makes the prospect live. Save again adds nothing. */
export async function saveProspect(input: z.input<typeof saveSchema>): Promise<ActionResult<{ prospectId: number }>> {
  return attempt(async () => {
    const { supabase, userId, agencyId } = await ownerSession();
    const prospect = await ownProspect(supabase, agencyId, parsed(prospectRef, input).prospectId);
    const data = parsed(saveSchema, input);
    checkWords(data, data.businessName);
    const clientId = prospect.client_id;

    step(await supabase.rpc("business_hours_set", { p_client_id: clientId, p_hours: data.hours }), "save the hours");

    // the top services, matched by name (any case): each on, in the form's order; the client's others turned off (never deleted: visits
    // may point at them)
    const { data: stored } = step(
      await supabase.from("services").select("id, name, description, duration_min, price_cents, deposit_percent_bp, deposit_cents, active, sort").eq("client_id", clientId),
      "read the services",
    );
    const all = stored ?? [];
    const named = (name: string) => all.find((s) => s.name.toLowerCase() === name.toLowerCase());
    const write = async (id: number | null, service: Json) =>
      step(await supabase.rpc("service_save", { p_client_id: clientId, p_id: id as number, p_service: service }), "save the services");
    for (const [sort, name] of data.services.entries()) {
      const same = named(name);
      if (!same) await write(null, { name, duration_min: SERVICE_MINUTES, price_cents: null, active: true, sort });
      else if (same.name !== name || !same.active || same.sort !== sort) {
        const { id, ...kept } = same;
        await write(id, { ...kept, name, active: true, sort });
      }
    }
    for (const { id, ...kept } of all) if (kept.active && !data.services.some((name) => name.toLowerCase() === kept.name.toLowerCase())) await write(id, { ...kept, active: false });

    // the calendar's hours (a schedule of the business, found again by its name) and the calendar (by its link name), hosted by the owner
    const { data: schedule } = step(
      await supabase.from("availability_schedules").select("id").eq("client_id", clientId).eq("name", SCHEDULE).is("owner_user_id", null).order("id").limit(1).maybeSingle(),
      "read the calendar's hours",
    );
    const scheduleId = step(
      await supabase.rpc("schedule_save", { p_client_id: clientId, p_id: (schedule?.id ?? null) as number, p_schedule: { name: SCHEDULE, timezone: prospect.timezone, owner_user_id: null, rules: data.hours } }),
      "save the calendar's hours",
    ).data as number;
    // "Service visits" and the pack's own "Book a visit" (hvac, plumbing and roofing make one), read together
    const { data: calendars } = step(
      await supabase.from("calendars").select("id, slug, active").eq("client_id", clientId).in("slug", [CALENDAR.slug, PACK_CALENDAR]),
      "read the calendar",
    );
    const calendar = calendars?.find((c) => c.slug === CALENDAR.slug);
    const calendarId = step(
      await supabase.rpc("calendar_save", {
        p_client_id: clientId,
        p_id: (calendar?.id ?? null) as number,
        p_calendar: { ...CALENDAR, type: "service_menu", duration_min: SERVICE_MINUTES, slot_interval_min: SERVICE_MINUTES, location_kind: "customer_address", active: true, color: "blue" },
      }),
      "save the calendar",
    ).data as number;
    step(await supabase.rpc("calendar_members_set", { p_calendar: calendarId, p_members: [{ user_id: userId, schedule_id: scheduleId, priority: 1 }] }), "put you on the calendar");
    // EN817 (DS-4 review I1): the pack's own "Book a visit" goes off, so the receptionist offers only "Service visits", the one calendar
    // it may book (as scripts/seed-demo.ts does)
    const packCalendar = calendars?.find((c) => c.slug === PACK_CALENDAR && c.active);
    if (packCalendar) step(await supabase.rpc("calendar_archive", { p_id: packCalendar.id, p_archived: true }), "turn off the pack's calendar");

    // the service-area note (D-e 2), found again by its title
    const { data: note } = step(
      await supabase.from("receptionist_knowledge").select("id").eq("client_id", clientId).eq("kind", "note").eq("title", AREA_NOTE).order("id").limit(1).maybeSingle(),
      "read the service-area note",
    );
    step(
      await supabase.rpc("receptionist_knowledge_save", {
        p_client_id: clientId,
        p_id: (note?.id ?? null) as number,
        p_kind: "note",
        p_title: AREA_NOTE,
        p_question: null as unknown as string,
        p_body: data.area,
        p_source_url: null as unknown as string,
        p_refresh: null as unknown as string,
        p_on: true,
      }),
      "save the service-area note",
    );

    await saveRow(supabase, clientId, {
      name: data.businessName, phone: data.businessPhone ?? null, website: data.website, trade: prospect.trade as Trade, area: data.area, feeCents: data.feeCents,
      feeLabel: data.feeKind, urgent: data.urgentWords, onCall: data.onCallPhone ?? null, zone: prospect.timezone, calendarId,
    });
    revalidatePath("/", "layout"); // the list, and the sidebar's marks for a client made at Start
    return { ok: true, data: { prospectId: prospect.id } };
  });
}

/** Makes a prospect saved with its calendar the agency's live one again; the others go off. Nothing else changes. */
export async function makeProspectLive(input: z.input<typeof prospectRef>): Promise<ActionResult<true>> {
  return attempt(async () => {
    const { supabase, agencyId } = await ownerSession();
    const prospect = await ownProspect(supabase, agencyId, parsed(prospectRef, input).prospectId);
    const { data: settings } = step(await supabase.from("receptionist_settings").select("client_id").eq("client_id", prospect.client_id).maybeSingle(), "read the prospect's setup");
    if (!settings) throw fail("Finish this prospect's setup first: open it and save the form.");
    step(await supabase.rpc("demo_prospect_live", { p_client_id: prospect.client_id }), "make the prospect live");
    refresh();
    return { ok: true, data: true as const };
  });
}
