// Task DS-4 (demo-sprint-spec.md §2 D-c to D-e, §4.5, §5 Flow A) against the local Supabase: the demo line's actions as an owner's own
// session runs them. Start makes the "{Business} (Demo)" client (the trade's pack, Trifecta's own account, the AI tier), its prospect row
// (not live), and reads the website (the site mock): the home page and two of its own pages, saved as knowledge pages, then the facts the
// Claude stand-in picked out, kept as the pre-fill. Save writes the hours, the services (the pack's left out turned off), the "Service
// visits" calendar on a schedule of those hours hosted by the owner, the service-area note and the receptionist settings, and makes the
// prospect live; Save again adds nothing. Make live switches back. Admins and staff are refused before anything is made.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));
vi.mock("next/cache", () => ({ refresh: () => undefined, revalidatePath: () => undefined })); // no page here

import { makeProspectLive, saveProspect, startProspect } from "@/lib/actions/demo-prospects";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { TRADE_FACTS } from "@/lib/demo/trades";
import { type AnthropicMock, startAnthropicMock } from "./mocks/anthropic";
import { type SiteMock, startSiteMock } from "./mocks/site";
import { asOwnAgency, Fixture, localAdmin, type Member, ok } from "./db";

const admin = localAdmin();
const stamp = randomUUID().slice(0, 8);
const HOST = `valley-${stamp}.example`;
const HOURS = [
  { weekday: 1, opens: "08:00", closes: "17:00" },
  { weekday: 2, opens: "08:00", closes: "17:00" },
  { weekday: 6, opens: "09:00", closes: "12:00" },
];
// what the stand-in answers: two good services and one with a price (dropped), a bad time (dropped), the area
const FACTS = {
  hours: [...HOURS.map(({ weekday, ...h }) => ({ day: weekday, ...h })), { day: 3, opens: "9am", closes: "5pm" }],
  services: ["Furnace repair", "AC tune-up", "Duct cleaning from $99"],
  area: "Allentown, Bethlehem and Easton",
};
let fx: Fixture;
let owner: Member;
let adminMember: Member;
let staff: Member;
let site: SiteMock;
let claude: AnthropicMock;
let restoreOwn: (() => void) | undefined;

const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
const must = <T>(result: { ok: true; data: T } | { ok: false; error: string; fieldErrors?: Record<string, string> }): T => {
  if (!result.ok) throw new Error(`the action failed: ${result.error} ${JSON.stringify(result.fieldErrors ?? {})}`);
  return result.data;
};
const start = (name: string, website: string | null = `https://${HOST}/`) => ({
  businessName: name, businessPhone: "(610) 555-0142", website: website ?? "", trade: "hvac" as const, area: "Allentown", timeZone: "America/New_York",
});
const counts = async (clientId: number) => {
  const count = async (table: "services" | "calendars" | "availability_schedules" | "receptionist_knowledge" | "client_business_hours" | "calendar_members") => {
    const { count: n, error } = await admin.from(table).select("*", { count: "exact", head: true }).eq("client_id", clientId);
    if (error) throw new Error(error.code);
    return n;
  };
  return {
    services: await count("services"), calendars: await count("calendars"), schedules: await count("availability_schedules"), knowledge: await count("receptionist_knowledge"),
    hours: await count("client_business_hours"), members: await count("calendar_members"),
  };
};

beforeAll(async () => {
  site = await startSiteMock();
  claude = await startAnthropicMock({ keepBodies: true });
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  adminMember = await fx.member("admin");
  staff = await fx.member("staff");
  restoreOwn = asOwnAgency(fx.agencyId); // C608: the demo line is our own agency's only
});
afterAll(async () => {
  restoreOwn?.();
  await fx?.cleanup();
  await site?.close();
  await claude?.close();
});
beforeEach(() => {
  vi.stubEnv("AUDIT_SITE_BASE_URL", site.url);
  vi.stubEnv("ANTHROPIC_BASE_URL", claude.url);
  vi.stubEnv("ANTHROPIC_API_KEY", "integration-anthropic-mock-only");
  site.pages.clear();
  site.asked.length = 0;
  claude.requests.length = 0;
  claude.bodies.length = 0;
  claude.answer = FACTS as unknown as Record<string, string>;
  site.html(`https://${HOST}/`, `<title>Valley Heating</title><nav><a href="/services">Services</a><a href="/contact-us">Contact</a><a href="/blog">Blog</a>
    <a href="https://facebook.com/valley">Find us</a></nav><main><p>Heating and cooling for the Lehigh Valley.</p></main>`);
  site.html(`https://${HOST}/services`, "<title>Services</title><main><p>Furnace repair and AC tune-ups. A visit is $89.</p></main>");
  site.html(`https://${HOST}/contact-us`, "<title>Contact</title><main><p>Open Monday to Friday 8 to 5, Saturday 9 to noon.</p></main>");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("Start makes the demo client, its row and three knowledge pages, and pre-fills the form; Save sets it up live; Save again adds nothing", { timeout: 60_000 }, async () => {
  const name = `Valley Heating ${stamp}`;
  const started = must(await as(owner, () => startProspect(start(name))));

  // the client: the trade's pack, Trifecta's own account with the AI tier, in the owner's agency
  const client = ok(await admin.from("clients").select("id, name, agency_id, pack_key, timezone").eq("id", started.clientId).single(), "read the client");
  expect(client).toMatchObject({ name: `${name} (Demo)`, agency_id: fx.agencyId, pack_key: "hvac", timezone: "America/New_York" });
  expect(ok(await admin.from("client_plans").select("internal").eq("client_id", client.id).single(), "read the plan").internal).toBe(true);
  const facts = ok(await admin.rpc("ai_step_facts", { p_client_id: client.id }), "read the AI facts") as { addon: boolean; used_microcents: number };
  expect(facts.addon).toBe(true);
  expect(facts.used_microcents).toBeGreaterThan(0); // the pre-fill's call was counted on the demo client

  // the row, not live yet, with the trade's urgent words
  const row = ok(await admin.from("demo_prospects").select("*").eq("id", started.prospectId).single(), "read the prospect");
  expect(row).toMatchObject({ client_id: client.id, business_name: name, business_phone: "+16105550142", website: `https://${HOST}/`, trade: "hvac", area: "Allentown", live: false });
  expect(row.urgent_words).toEqual([...TRADE_FACTS.hvac.urgent]);

  // three pages of the site's own, nothing of another site, the price left out of the page
  const pages = ok(await admin.from("receptionist_knowledge").select("kind, source_url, body").eq("client_id", client.id).order("id"), "read the knowledge");
  expect(pages.map((p) => [p.kind, p.source_url])).toEqual([["page", `https://${HOST}/`], ["page", `https://${HOST}/services`], ["page", `https://${HOST}/contact-us`]]);
  expect(pages.map((p) => p.body).join(" ")).not.toContain("$89");
  expect(site.asked.every((a) => new URL(a.url).host === HOST)).toBe(true);
  expect(claude.requests).toEqual([{ model: "claude-haiku-5-5" }]);
  expect(claude.bodies[0]).toContain("Open Monday to Friday");

  // the pre-fill: the kept facts, the price and the bad time dropped
  expect(started.form).toMatchObject({ businessName: name, area: FACTS.area, hours: HOURS, services: ["Furnace repair", "AC tune-up"], feeKind: "none" });
  expect(started.notice).toEqual({ read: true, words: "From the website: check these." });

  const form = { ...started.form, services: ["Furnace repair", "AC tune-up", "Diagnostic visit"], feeKind: "diagnostic" as const, fee: "89", urgentWords: ["no heat", "furnace stopped"], onCallPhone: "610-555-0199" };
  // EN817 (DS-4 review I1): the hvac pack's own "Book a visit" is on until Save, which turns it off
  const packCalendar = async () => ok(await admin.from("calendars").select("active").eq("client_id", client.id).eq("slug", "book-a-visit").single(), "read Book a visit").active;
  expect(await packCalendar()).toBe(true);
  must(await as(owner, () => saveProspect(form)));
  expect(await packCalendar()).toBe(false);

  const hours = ok(await admin.from("client_business_hours").select("weekday, opens, closes").eq("client_id", client.id).order("weekday"), "read the hours");
  expect(hours.map((h) => ({ ...h, opens: h.opens.slice(0, 5), closes: h.closes.slice(0, 5) }))).toEqual(HOURS);
  const services = ok(await admin.from("services").select("name, active, duration_min, price_cents, sort").eq("client_id", client.id).order("sort").order("name"), "read the services");
  expect(services.filter((s) => s.active).map((s) => [s.name, s.sort, s.price_cents])).toEqual([["Furnace repair", 0, null], ["AC tune-up", 1, null], ["Diagnostic visit", 2, null]]);
  expect(services.filter((s) => !s.active).map((s) => s.name).sort()).toEqual(["Install estimate", "Maintenance tune-up"]); // the pack's, not listed
  const calendar = ok(await admin.from("calendars").select("id, name, type, location_kind, active").eq("client_id", client.id).eq("slug", "service-visits").single(), "read the calendar");
  expect(calendar).toMatchObject({ name: "Service visits", type: "service_menu", location_kind: "customer_address", active: true });
  const members = ok(await admin.from("calendar_members").select("user_id, schedule_id").eq("calendar_id", calendar.id), "read the hosts");
  expect(members.map((m) => m.user_id)).toEqual([owner.id]);
  const rules = ok(await admin.from("availability_rules").select("weekday, opens, closes").eq("schedule_id", members[0]!.schedule_id).order("weekday"), "read the schedule");
  expect(rules.map((h) => ({ ...h, opens: h.opens.slice(0, 5), closes: h.closes.slice(0, 5) }))).toEqual(HOURS);
  const settings = ok(await admin.from("receptionist_settings").select("status, template_key, allowed_calendars, allowed_fields, on_call, message_to").eq("client_id", client.id).single(), "read the settings");
  expect(settings).toEqual({ status: "draft", template_key: "hvac", allowed_calendars: [calendar.id], allowed_fields: ["contact.first_name", "contact.last_name"], on_call: [owner.id], message_to: owner.id });
  const notes = ok(await admin.from("receptionist_knowledge").select("title, body").eq("client_id", client.id).eq("kind", "note"), "read the notes");
  expect(notes).toEqual([{ title: "Service area", body: FACTS.area }]);
  expect(ok(await admin.from("demo_prospects").select("live, fee_cents, fee_label, urgent_words, on_call_phone, area").eq("id", started.prospectId).single(), "read the prospect")).toEqual({
    live: true, fee_cents: 8900, fee_label: "diagnostic", urgent_words: ["no heat", "furnace stopped"], on_call_phone: "+16105550199", area: FACTS.area,
  });

  // Save again: nothing new, the same calendar and schedule
  const before = await counts(client.id);
  must(await as(owner, () => saveProspect(form)));
  expect(await counts(client.id)).toEqual(before);
  expect(ok(await admin.from("calendar_members").select("schedule_id").eq("calendar_id", calendar.id), "read the hosts")).toEqual([{ schedule_id: members[0]!.schedule_id }]);
});

test("a second prospect saved goes live and the first goes off; Make live on the first switches back", { timeout: 60_000 }, async () => {
  const save = async (name: string) => {
    const started = must(await as(owner, () => startProspect(start(name, null))));
    must(await as(owner, () => saveProspect({ ...started.form, hours: HOURS, services: ["Furnace repair"] })));
    return started.prospectId;
  };
  const first = await save(`First ${stamp}`);
  const second = await save(`Second ${stamp}`);
  const live = async () => ok(await admin.from("demo_prospects").select("id").eq("agency_id", fx.agencyId).eq("live", true), "read the live one").map((p) => p.id);
  expect(await live()).toEqual([second]);
  must(await as(owner, () => makeProspectLive({ prospectId: first })));
  expect(await live()).toEqual([first]);
});

test("EN817: an electrical prospect, whose pack has no services and no calendar, Starts and Saves", { timeout: 60_000 }, async () => {
  const started = must(await as(owner, () => startProspect({ ...start(`Spark Electric ${stamp}`, null), trade: "electrical" })));
  expect(ok(await admin.from("clients").select("pack_key").eq("id", started.clientId).single(), "read the client").pack_key).toBe("job-estimate");
  expect(started.form).toMatchObject({ trade: "electrical", services: [], hours: [] });
  expect(ok(await admin.from("calendars").select("slug").eq("client_id", started.clientId), "read the calendars")).toEqual([]);
  must(await as(owner, () => saveProspect({ ...started.form, hours: HOURS, services: ["Panel upgrade", "Outlet repair"] })));
  const services = ok(await admin.from("services").select("name, active, duration_min").eq("client_id", started.clientId).order("sort"), "read the services");
  expect(services).toEqual([{ name: "Panel upgrade", active: true, duration_min: 60 }, { name: "Outlet repair", active: true, duration_min: 60 }]);
  const calendars = ok(await admin.from("calendars").select("id, slug, active").eq("client_id", started.clientId), "read the calendars");
  expect(calendars.map((c) => [c.slug, c.active])).toEqual([["service-visits", true]]);
  const settings = ok(await admin.from("receptionist_settings").select("template_key, allowed_calendars").eq("client_id", started.clientId).single(), "read the settings");
  expect(settings).toEqual({ template_key: "generic", allowed_calendars: [calendars[0]!.id] });
  expect(ok(await admin.from("demo_prospects").select("live").eq("id", started.prospectId).single(), "read the prospect").live).toBe(true);
});

test("a website that can't be read leaves the form to fill in, with the pack's services and the reason", { timeout: 60_000 }, async () => {
  site.pages.set(`https://${HOST}/robots.txt`, { status: 200, headers: { "content-type": "text/plain" }, body: "User-agent: *\nDisallow: /\n" });
  const started = must(await as(owner, () => startProspect(start(`Closed Site ${stamp}`))));
  expect(started.form).toMatchObject({ hours: [], services: ["Diagnostic visit", "Maintenance tune-up", "Install estimate"], area: "Allentown" });
  expect(started.notice).toEqual({ read: false, words: "Couldn't read the website: The site's robots.txt file asks readers to stay off this page." });
  expect(claude.requests).toEqual([]);
  expect(ok(await admin.from("receptionist_knowledge").select("id").eq("client_id", started.clientId), "read the knowledge")).toEqual([]);
});

test("admins and staff are refused before anything is made, and cannot save or switch an owner's prospect", { timeout: 60_000 }, async () => {
  const started = must(await as(owner, () => startProspect(start(`Owners Only ${stamp}`, null))));
  for (const member of [adminMember, staff]) {
    const name = `Not Theirs ${stamp} ${member.id.slice(0, 4)}`;
    expect(await as(member, () => startProspect(start(name)))).toEqual({ ok: false, error: CODE_MESSAGES.DM001 });
    expect(ok(await admin.from("clients").select("id").eq("agency_id", fx.agencyId).like("name", `${name}%`), "look for the client")).toEqual([]);
    expect(await as(member, () => saveProspect({ ...started.form, hours: HOURS, services: ["Furnace repair"] }))).toEqual({ ok: false, error: CODE_MESSAGES.DM001 });
    expect(await as(member, () => makeProspectLive({ prospectId: started.prospectId }))).toEqual({ ok: false, error: CODE_MESSAGES.DM001 });
  }
  expect(site.asked).toEqual([]);
  // EN812 M8: a prospect stopped after step 1 has no calendar, so even its owner cannot make it live (the list offers Finish setup)
  expect(await as(owner, () => makeProspectLive({ prospectId: started.prospectId }))).toEqual({ ok: false, error: "Finish this prospect's setup first: open it and save the form." });
  expect(ok(await admin.from("demo_prospects").select("live").eq("id", started.prospectId).single(), "read the prospect").live).toBe(false);
  expect(ok(await admin.from("calendars").select("id").eq("client_id", started.clientId).eq("slug", "service-visits"), "look for the calendar")).toEqual([]);
});
