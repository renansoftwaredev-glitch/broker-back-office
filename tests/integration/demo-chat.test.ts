// Task DS-3 (demo-sprint-spec.md §2 D-c to D-h, §4.3, §4.4, §4.6, §5 Flow B, §9 DS-3): the typed demo chat end to end against the local
// Supabase, through its server actions as the signed-in member: the prospect read with the member's own session first (owners only), then
// the live session, the real brain, the live tools and the definers. The model is the Claude stand-in (tests/integration/mocks/anthropic.ts,
// pointed at by ANTHROPIC_BASE_URL with a test-only key: TEST_OVERRIDES), so no test reaches Anthropic. Nothing reaches Twilio or Resend.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";

const session = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => session.client }));

import { CODE_MESSAGES, planSetArgs } from "@/lib/actions/common";
import { endDemoChat, openDemoChat, sayDemoLine, startDemoChat } from "@/lib/actions/demo-chat";
import { summarizeCall, sweepTranscripts } from "@/lib/calls/transcripts";
import { scopedDb } from "@/lib/sync/scoped-db";
import type { ActionResult } from "@/lib/actions/result";
import { DEMO_WORDS } from "@/lib/demo/context";
import { TRADE_FACTS } from "@/lib/demo/trades";
import { LINES } from "@/lib/receptionist/lines";
import { asOwnAgency, dropTestTriggers, Fixture, localAdmin, type Member, ok, superuserExec, superuserQuery, trackTestTrigger } from "./db";
import { type AnthropicMock, startAnthropicMock } from "./mocks/anthropic";

const admin = localAdmin();
const ZONE = "America/New_York";
let fx: Fixture;
let owner: Member;
let claude: AnthropicMock;

const as = <T>(member: Member, run: () => Promise<T>): Promise<T> => {
  session.client = member.client;
  return run();
};
const data = <T>(result: ActionResult<T>): T => {
  if (!result.ok) throw new Error(`the action failed: ${result.error}`);
  return result.data;
};
const lastCaller = (body: Record<string, unknown>) => {
  const messages = (body.messages ?? []) as { role: string; content: unknown }[];
  const last = messages.findLast((m) => m.role === "user");
  return typeof last?.content === "string" ? last.content : "";
};
const streamed = (content: unknown[]) => ({
  status: 200,
  body: { id: `msg_${randomUUID()}`, type: "message", role: "assistant", model: "claude-haiku-5-5", content, stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 900, output_tokens: 40 } },
});
// the receptionist's turns (streamed): find_times for a visit, book the first time read, else one plain sentence; the summary (not streamed)
// takes the mock's default three lines
function receptionistModel(body: Record<string, unknown>) {
  if (body.stream !== true) return null;
  const said = lastCaller(body);
  if (/water heater/.test(said)) return streamed([{ type: "tool_use", id: "toolu_1", name: "find_times", input: {} }]);
  if (/first one/.test(said)) return streamed([{ type: "tool_use", id: "toolu_2", name: "book", input: { choice: 1 } }]);
  return streamed([{ type: "text", text: "Sure, I can help with that." }]);
}
const streamedCalls = () => claude.bodies.filter((raw) => (JSON.parse(raw) as { stream?: boolean }).stream === true).length;

type Demo = { prospectId: number; clientId: number; calendarId: number };
let restoreOwnAgency: () => void;
// A prospect as DS-4's Save leaves it, made with DS-2's own definers: a client marked as Trifecta's own with the AI tier (the owner's
// client_internal_set and client_plan_set), the "Service visits" calendar at the customer's address hosted by the owner on weekdays, and
// demo_prospect_save with that calendar (the receptionist settings, live). `open`: business hours on every day, else none (closed).
async function demoProspect(name: string, { open = true }: { open?: boolean } = {}): Promise<Demo> {
  const clientId = ok(await admin.from("clients").insert({ agency_id: fx.agencyId, name: `${name} (Demo) ${randomUUID().slice(0, 6)}`, timezone: ZONE }).select("id").single(), "make a client").id;
  expect((await owner.client.rpc("client_internal_set", { p_client_id: clientId, p_internal: true })).error).toBeNull();
  ok(await owner.client.rpc("client_plan_set", planSetArgs({ p_client_id: clientId, p_plan_key: "starter", p_addons: [], p_ai_tier: "growth", p_use_plan_fee: false })), "give it AI");
  superuserExec(`do $$ declare wk bigint; begin
    insert into public.availability_schedules (client_id, owner_user_id, name, timezone) values (${clientId}, '${owner.id}', 'Week', '${ZONE}') returning id into wk;
    insert into public.availability_rules (client_id, schedule_id, weekday, opens, closes) select ${clientId}, wk, d, '08:00', '17:00' from generate_series(1, 5) d;
    insert into public.calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, location_kind)
    values (${clientId}, 'Service visits', 'service-visits', 'service_menu', '${owner.id}', 60, 60, 0, 60, 'customer_address');
    insert into public.calendar_members (client_id, calendar_id, user_id, schedule_id) select k.client_id, k.id, '${owner.id}', wk from public.calendars k where k.client_id = ${clientId};
    ${open ? `insert into public.client_business_hours (client_id, weekday, opens, closes) select ${clientId}, d, '00:00', '23:59' from generate_series(0, 6) d;` : ""}
  end $$`);
  const calendarId = ok(await admin.from("calendars").select("id").eq("client_id", clientId).single(), "read the calendar").id;
  // C608: only our own agency's owner saves a demo prospect; C609: and only its prospects chat (the agency is ours for the whole file)
  const prospectId = ok(
    await owner.client.rpc("demo_prospect_save", {
      p_client_id: clientId, p_business_name: name, p_business_phone: "+16105551234", p_website: "https://comfort.example.com", p_trade: "hvac", p_area: "Allentown, PA",
      p_fee_cents: 8_900, p_fee_label: "diagnostic", p_urgent_words: [...TRADE_FACTS.hvac.urgent], p_on_call_phone: "+16105559876", p_timezone: ZONE, p_calendar_id: calendarId,
    }),
    "save the prospect",
  );
  return { prospectId, clientId, calendarId };
}
const start = (demo: Demo) => as(owner, () => startDemoChat({ prospectId: demo.prospectId })).then(data);
const say = (demo: Demo, chat: { session: string; gen: number }, text: string) => as(owner, () => sayDemoLine({ prospectId: demo.prospectId, ...chat, text }));
const sessionOf = async (id: string) =>
  ok(await admin.from("receptionist_sessions").select("ended_at, seconds, outcome, life_safety, handover_reason, actions, brain, ai_cost_microcents, call_id, contact_id, appointment_id").eq("id", id).single(), "read the session");
const sends = async (clientId: number) => (await admin.from("messages").select("id", { count: "exact", head: true }).eq("client_id", clientId)).count;

beforeAll(async () => {
  claude = await startAnthropicMock({ keepBodies: true });
  claude.reply = receptionistModel;
  fx = await Fixture.create(admin);
  owner = await fx.owner();
  restoreOwnAgency = asOwnAgency(fx.agencyId);
});
afterEach(async () => {
  dropTestTriggers();
  vi.unstubAllEnvs();
  claude.bodies.length = 0;
  claude.requests.length = 0;
  await fx.resetClients();
});
afterAll(async () => {
  restoreOwnAgency();
  await fx.cleanup();
  await claude.close();
});
const withModel = () => {
  vi.stubEnv("ANTHROPIC_BASE_URL", claude.url);
  vi.stubEnv("ANTHROPIC_API_KEY", "integration-test-key");
};

describe("the typed demo chat", () => {
  // AIO-1 Part B (B2): the receptionist reads the client's confirmed standing rules that are on first, in its system prompt's rules
  test("the receptionist reads the client's confirmed rules first; a proposed or off one never", async () => {
    withModel();
    const demo = await demoProspect("Ruled Comfort");
    superuserExec(`insert into public.ai_rules (client_id, body, status, active, confirmed_at) values
      (${demo.clientId}, 'Always ask for the best callback number.', 'confirmed', true, now()),
      (${demo.clientId}, 'Turned off rule.', 'confirmed', false, now()),
      (${demo.clientId}, 'Proposed rule.', 'proposed', true, null)`);
    const chat = await start(demo);
    expect(data(await say(demo, chat, "Which brands do you recommend?")).said).toEqual(["Sure, I can help with that."]);
    const asked = JSON.parse(claude.bodies.find((raw) => (JSON.parse(raw) as { stream?: boolean }).stream === true)!) as { system: { text: string }[] };
    const system = asked.system[0]!.text;
    expect(system).toContain("- Always ask for the best callback number.");
    expect(system).not.toMatch(/Turned off rule|Proposed rule/);
    expect(system.indexOf("Always ask for the best callback number.")).toBeLessThan(system.indexOf("The business, its script and its facts"));
  });
  // Task AIO-1 Part A (B3, B4): one press turns the client's AI off; each model call has its ledger row
  test("with AI turned off a line that needs the model is refused in plain words and calls nothing; back on, the call has its ledger row", async () => {
    withModel();
    const demo = await demoProspect("Switched Comfort");
    const chat = await start(demo);
    superuserExec(`insert into public.client_ai_off (client_id) values (${demo.clientId})`);
    await expect(say(demo, chat, "Which brands do you recommend?")).resolves.toEqual({ ok: false, error: DEMO_WORDS.aiOff });
    expect(streamedCalls()).toBe(0);
    expect(ok(await admin.from("ai_runs").select("id").eq("client_id", demo.clientId), "read the AI runs")).toEqual([]);
    expect(data(await say(demo, chat, "How much to fix a furnace?")).said).toEqual([LINES.feeQuote({ cents: 8_900, label: "diagnostic" })]);
    superuserExec(`delete from public.client_ai_off where client_id = ${demo.clientId}`);
    expect(data(await say(demo, chat, "Which brands do you recommend?")).said).toEqual(["Sure, I can help with that."]);
    expect(streamedCalls()).toBe(1);
    const runs = ok(await admin.from("ai_runs").select("door, status, cost_microcents").eq("client_id", demo.clientId), "read the AI runs");
    expect(runs).toEqual([{ door: "demo_chat", status: "ok", cost_microcents: expect.any(Number) }]);
    const usage = ok(await admin.from("ai_usage").select("cost_microcents").eq("client_id", demo.clientId).single(), "read the AI use");
    expect(Number(usage.cost_microcents)).toBe(Number(runs[0]!.cost_microcents));
  });

  test("a booking line books a real visit (booked_via ai) at the caller's address; End writes the transcript and the three summary lines; nothing is sent", async () => {
    withModel();
    const demo = await demoProspect("Comfort Air");
    const chat = await start(demo);
    expect(chat.lines.map((l) => l.text)).toEqual([LINES.notice("Comfort Air", { record: true, emergencies: false, lawFirm: false }), LINES.opener(null)]);
    const asked = data(await say(demo, chat, "Can someone come look at my water heater next week?"));
    expect(asked.said).not.toContain(LINES.urgentOffer); // C514: a booking line with no urgent word
    expect(asked.said[0]).toMatch(/^I have .+ or .+\.$/);
    expect(data(await say(demo, chat, "The first one works for me."))).toMatchObject({ said: [LINES.address], ended: false });
    const read = data(await say(demo, chat, "12 Main Street, Allentown"));
    expect(read.said[0]).toBe(LINES.thanks);
    expect(read.said[1]).toMatch(/^That's .+ for your visit, at 12 Main Street, Allentown\. Should I book it\?$/);
    expect(data(await say(demo, chat, "Yes"))).toMatchObject({ said: [expect.stringMatching(/^You're booked for /)], cards: [], ended: false });

    const after = data(await as(owner, () => endDemoChat({ prospectId: demo.prospectId, ...chat })));
    const row = await sessionOf(chat.session);
    expect(after).toMatchObject({ contactPath: `/clients/${demo.clientId}/contacts/${row.contact_id}`, summary: ["A visit for the upstairs AC, which blows warm air.", "A visit on Thursday between 8 and 10 am.", "Text the booking."], task: null });
    expect(after.visit).toEqual(expect.any(String));
    const visits = (await admin.from("appointments").select("id, contact_id, calendar_id, booked_via, location_text").eq("client_id", demo.clientId)).data!;
    expect(visits).toEqual([{ id: row.appointment_id, contact_id: row.contact_id, calendar_id: demo.calendarId, booked_via: "ai", location_text: "12 Main Street, Allentown" }]);
    expect(row).toMatchObject({ outcome: "booked", life_safety: false, brain: null, ended_at: expect.any(String) });
    expect(row.ai_cost_microcents).toBe(0); // DS-8: code reads the times, takes the pick and the yes; no model turn
    const call = ok(await admin.from("calls").select("provider, direction, outcome, duration_seconds, call_transcripts(origin, body, summary)").eq("id", row.call_id!).single(), "read the call");
    expect(call).toMatchObject({ provider: "demo", direction: "in", outcome: "booked", call_transcripts: [{ origin: "receptionist" }] });
    const transcript = call.call_transcripts[0]!;
    expect(transcript.body).toContain("Caller: Can someone come look at my water heater next week?");
    expect(transcript.body).toContain("Receptionist: You're booked for ");
    expect(transcript.summary!.split("\n")).toHaveLength(3);
    // §4.6: every model call counted on the demo client's month
    expect(ok(await admin.from("ai_usage").select("cost_microcents").eq("client_id", demo.clientId).single(), "read the AI use").cost_microcents).toBeGreaterThan(0);
    expect(streamedCalls()).toBe(0); // DS-8: no model turn (the summary is not streamed)
    // D-g: no message of any channel for the client (a booking's own events start nothing: the pack's workflows are off)
    expect(await sends(demo.clientId)).toBe(0);
    // an ended chat answers its panel again, and refuses another line
    expect(data(await as(owner, () => endDemoChat({ prospectId: demo.prospectId, ...chat })))).toEqual(after);
    await expect(say(demo, chat, "Hello?")).resolves.toEqual({ ok: false, error: DEMO_WORDS.ended });
  });

  test("closed: the robot's honest answer, a yes takes a message (a task, an alert); then gas: the safety line, life_safety, one gas alert, the message kept, nothing sent", async () => {
    const demo = await demoProspect("Harbor Heating", { open: false });
    const chat = await start(demo);
    expect(data(await say(demo, chat, "Are you a robot?"))).toEqual({ said: [LINES.ai("Harbor Heating")], cards: [], ended: false });
    expect(data(await say(demo, chat, "Yes"))).toEqual({ said: [LINES.message], cards: [{ kind: "message", name: "Demo caller" }], ended: false });
    const gas = data(await say(demo, chat, "I smell gas"));
    expect(gas).toMatchObject({ said: [LINES.gas, LINES.gas], cards: [{ kind: "gas" }] });
    expect(gas.ended).toBe(true);
    expect(data(await as(owner, () => endDemoChat({ prospectId: demo.prospectId, ...chat })))).toMatchObject({ task: "Call back Demo caller: left a message with the receptionist" });

    const row = await sessionOf(chat.session);
    expect(row).toMatchObject({ outcome: "emergency", life_safety: true, handover_reason: "life_safety", brain: null });
    // DS-2 concern 3: the end sends no actions, so the message's action is kept
    expect((row.actions as { tool: string }[]).map((a) => a.tool)).toEqual(["take_message"]);
    const alerts = (await admin.from("notifications").select("engine_key, link, user_id").eq("client_id", demo.clientId).order("id")).data!;
    expect(alerts).toEqual([
      { engine_key: `demo-chat:${chat.session}:message`, link: `/clients/${demo.clientId}/contacts/${row.contact_id}`, user_id: owner.id },
      { engine_key: `demo-chat:${chat.session}:gas`, link: `/clients/${demo.clientId}/contacts/${row.contact_id}`, user_id: owner.id },
    ]);
    const tasks = (await admin.from("tasks").select("title, assignee_user_id, contact_id").eq("client_id", demo.clientId)).data!;
    expect(tasks).toEqual([{ title: "Call back Demo caller: left a message with the receptionist", assignee_user_id: owner.id, contact_id: row.contact_id }]);
    expect(ok(await admin.from("calls").select("outcome").eq("id", row.call_id!).single(), "read the call").outcome).toBe("emergency");
    // D-g: no text, no email; no model call for these code-first lines (the summary's call is not streamed)
    expect(await sends(demo.clientId)).toBe(0);
    expect(streamedCalls()).toBe(0);
  });

  test("a staff member or an admin of the agency is refused before anything is written (D-c: owners only)", async () => {
    const demo = await demoProspect("Owners Only");
    for (const role of ["staff", "admin"] as const) {
      const member = await fx.member(role, [demo.clientId]);
      await expect(as(member, () => startDemoChat({ prospectId: demo.prospectId }))).resolves.toEqual({ ok: false, error: DEMO_WORDS.unavailable });
      await expect(as(member, () => openDemoChat({ prospectId: demo.prospectId }))).resolves.toEqual({ ok: false, error: DEMO_WORDS.unavailable });
    }
    const chat = await start(demo);
    const staff = await fx.member("staff", [demo.clientId]);
    await expect(as(staff, () => sayDemoLine({ prospectId: demo.prospectId, ...chat, text: "Hello" }))).resolves.toEqual({ ok: false, error: DEMO_WORDS.unavailable });
    await expect(as(staff, () => endDemoChat({ prospectId: demo.prospectId, ...chat }))).resolves.toEqual({ ok: false, error: DEMO_WORDS.unavailable });
    expect((await admin.from("receptionist_sessions").select("id").eq("client_id", demo.clientId)).data).toHaveLength(1);
    expect((await sessionOf(chat.session)).ended_at).toBeNull();
  });

  // AIO-1 fix round 1 (security side note): a chat opened while the prospect's agency was ours (or before C608) takes no line once it is not:
  // every action refuses it as demo_chat_begin does, before anything is read or saved. Our own agency has no monthly cap (EN970), so the
  // spent month changes nothing for it.
  test("outside our own agency a chat takes no line; with no key a line that needs the model is refused in plain words and nothing is saved; the code-first lines still work", async () => {
    withModel();
    const demo = await demoProspect("Capped Comfort");
    const month = `${new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit" }).format(new Date())}-01`;
    ok(await admin.from("ai_usage").upsert({ client_id: demo.clientId, month, cost_microcents: 1_000_000_000_000, calls: 1 }, { onConflict: "client_id,month" }).select("client_id"), "spend the cap");
    const chat = await start(demo);
    restoreOwnAgency();
    restoreOwnAgency = () => {};
    for (const action of [() => sayDemoLine({ prospectId: demo.prospectId, ...chat, text: "Which brands do you recommend?" }), () => openDemoChat({ prospectId: demo.prospectId }),
      () => startDemoChat({ prospectId: demo.prospectId }), () => endDemoChat({ prospectId: demo.prospectId, ...chat })] as (() => Promise<unknown>)[]) {
      await expect(as(owner, action)).resolves.toEqual({ ok: false, error: CODE_MESSAGES.DM005 });
    }
    expect(streamedCalls()).toBe(0);
    expect(((await sessionOf(chat.session)).brain as { state: { callerTurns: number } }).state.callerTurns).toBe(0);
    expect((await sessionOf(chat.session)).ended_at).toBeNull();
    restoreOwnAgency = asOwnAgency(fx.agencyId);
    expect(data(await say(demo, chat, "How much to fix a furnace?")).said).toEqual([LINES.feeQuote({ cents: 8_900, label: "diagnostic" })]);
    // no key: in its own words
    await admin.from("ai_usage").delete().eq("client_id", demo.clientId);
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    await expect(say(demo, chat, "I'd like a tune-up on my AC")).resolves.toEqual({ ok: false, error: DEMO_WORDS.aiKey });
    expect(data(await say(demo, chat, "No heat, it's 15 degrees")).said).toEqual([LINES.urgentOffer]);
    expect(streamedCalls()).toBe(0);
    // EN812 M6: a line over 500 characters is refused in plain words
    await expect(say(demo, chat, "a".repeat(501))).resolves.toMatchObject({ ok: false, fieldErrors: { text: DEMO_WORDS.tooLong } });
  });

  // DS-7 (C534, C535): staging's 400 gave "Please leave a message after the tone." in a typed chat, and a log with the status only. DS-9
  // (C541): the line promises a call back, so the chat leaves the task to call back, on the contact, in the owner's My tasks
  test("a model failure: the typed demo's own trouble line (no tone), the chat ends, a call-back task; the log holds the API's reason, never the key or the caller's words", async () => {
    withModel();
    const demo = await demoProspect("Trouble Heating");
    const chat = data(await as(owner, () => startDemoChat({ prospectId: demo.prospectId, firstName: "Dana" })));
    const typed = "Sorry, I'm having trouble right now. Someone from Trouble Heating will call you back.";
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    claude.reply = (body) =>
      body.stream === true ? { status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "This API key is not scoped to a workspace." } } } : null;
    try {
      expect(data(await say(demo, chat, "Which brands do you recommend?"))).toEqual({ said: [typed], cards: [], ended: true });
      const text = JSON.stringify(logged.mock.calls);
      expect(text).toContain("This API key is not scoped to a workspace.");
      expect(text).toContain("AI_HTTP_400");
      expect(text).not.toContain("integration-test-key");
      expect(text).not.toContain("brands");
    } finally {
      claude.reply = receptionistModel;
      logged.mockRestore();
    }
    expect(data(await as(owner, () => endDemoChat({ prospectId: demo.prospectId, ...chat }))).task).toBe("Call Dana back");
    const row = await sessionOf(chat.session);
    const body = ok(await admin.from("call_transcripts").select("body").eq("call_id", row.call_id!).single(), "read the transcript").body!;
    expect(body).toContain(`Receptionist: ${typed}`);
    expect(body).not.toContain(LINES.trouble);
    expect(row.ended_at).not.toBeNull();
    const tasks = ok(await admin.from("tasks").select("title, assignee_user_id, contact_id, engine_key").eq("client_id", demo.clientId), "read the tasks");
    expect(tasks).toEqual([{ title: "Call Dana back", assignee_user_id: owner.id, contact_id: row.contact_id, engine_key: `receptionist_message:${chat.session}` }]);
    // My tasks reads the member's own open tasks with their own session
    const mine = ok(await owner.client.from("tasks").select("title, contact_id").eq("assignee_user_id", owner.id).eq("client_id", demo.clientId).is("done_at", null), "read My tasks");
    expect(mine).toEqual([{ title: "Call Dana back", contact_id: row.contact_id }]);
    expect(await sends(demo.clientId)).toBe(0);
  });

  // DS-9 fix round 1 (EN846 M1, M7): with no name typed the task names "the caller" (the contact is stored as "Demo caller"); a chat that
  // already took a message keeps that one call-back task when the trouble line follows
  test("the trouble line's task with no name typed says 'the caller'; after a message taken, the trouble line adds no second task", async () => {
    withModel();
    const failing = (body: Record<string, unknown>) =>
      body.stream === true ? { status: 400, body: { type: "error", error: { type: "invalid_request_error", message: "This API key is not scoped to a workspace." } } } : null;
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const open = await demoProspect("Nameless Heating");
      const nameless = await start(open);
      claude.reply = failing;
      expect(data(await say(open, nameless, "Which brands do you recommend?")).ended).toBe(true);
      expect(data(await as(owner, () => endDemoChat({ prospectId: open.prospectId, ...nameless }))).task).toBe("Call the caller back");

      claude.reply = receptionistModel;
      const closed = await demoProspect("Message Heating", { open: false });
      const chat = await start(closed);
      data(await say(closed, chat, "Are you a robot?"));
      expect(data(await say(closed, chat, "Yes"))).toMatchObject({ said: [LINES.message] });
      claude.reply = failing;
      expect(data(await say(closed, chat, "Which brands do you recommend?")).ended).toBe(true);
      const tasks = ok(await admin.from("tasks").select("title, engine_key").eq("client_id", closed.clientId), "read the tasks");
      expect(tasks).toEqual([{ title: "Call back Demo caller: left a message with the receptionist", engine_key: `receptionist_message:${chat.session}` }]);
    } finally {
      claude.reply = receptionistModel;
      logged.mockRestore();
    }
  });

  test("EN815: a chat that asked the price is summarized from fee-free lines (the stored transcript keeps the fee); a summary with an amount is never shown", async () => {
    withModel();
    const demo = await demoProspect("Priced Heating");
    const fee = LINES.feeQuote({ cents: 8_900, label: "diagnostic" });
    const chat = await start(demo);
    expect(data(await say(demo, chat, "How much to fix a furnace?")).said).toEqual([fee]);
    const after = data(await as(owner, () => endDemoChat({ prospectId: demo.prospectId, ...chat })));
    expect(after.summary).toHaveLength(3);
    const summaryAsks = claude.bodies.filter((raw) => (JSON.parse(raw) as { stream?: boolean }).stream !== true);
    expect(summaryAsks).toHaveLength(1);
    expect(summaryAsks[0]).toContain("There is a diagnostic fee for the visit.");
    expect(summaryAsks[0]).not.toContain("$89");
    const row = await sessionOf(chat.session);
    expect(ok(await admin.from("call_transcripts").select("body").eq("call_id", row.call_id!).single(), "read the transcript").body).toContain(`Receptionist: ${fee}`);

    // the model writes an amount anyway: no summary is stored (AI_AMOUNT), and the panel shows none, in plain words
    const before = claude.answer;
    claude.answer = { wanted: "A furnace repair.", agreed: "The $89 visit.", next_step: "Book it." };
    try {
      const again = await start(demo);
      data(await say(demo, again, "How much to fix a furnace?"));
      const shown = data(await as(owner, () => endDemoChat({ prospectId: demo.prospectId, ...again })));
      expect(shown.summary).toBeNull();
      expect(JSON.stringify(shown)).not.toMatch(/\$\s?\d/);
    } finally {
      claude.answer = before;
    }
  });

  test("EN822 M1: the receptionist's last lines arrive at once when it ends the chat; the summary comes after, from End", async () => {
    withModel();
    const demo = await demoProspect("Quick Lines Heating");
    const chat = await start(demo);
    // a slow summary: the stand-in holds the summary's answer until the test lets it go
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    claude.reply = async (body) => (body.stream === true ? receptionistModel(body) : (await held, null));
    try {
      const saying = say(demo, chat, "I smell gas");
      const first = await Promise.race([saying.then(() => "lines"), new Promise((resolve) => setTimeout(() => resolve("summary first"), 5_000))]);
      expect(first).toBe("lines");
      expect(data(await saying)).toEqual({ said: [LINES.gas, LINES.gas], cards: [{ kind: "gas" }], ended: true });
      expect(claude.requests).toHaveLength(0); // no summary asked for yet
      const row = await sessionOf(chat.session);
      expect(row).toMatchObject({ outcome: "emergency", life_safety: true, brain: null });
      expect(ok(await admin.from("call_transcripts").select("summary").eq("call_id", row.call_id!).single(), "read the transcript").summary).toBeNull();
      // End: the summary is written now, and the panel gets its three lines
      const ending = as(owner, () => endDemoChat({ prospectId: demo.prospectId, ...chat }));
      await expect.poll(() => claude.requests.length).toBe(1);
      release();
      expect(data(await ending).summary).toHaveLength(3);
    } finally {
      release();
      claude.reply = receptionistModel;
    }
  });

  test("EN822 M7: the chat ends itself at 40 caller lines: the 40th gets its answer and the goodbye, the session ends, a 41st is refused", async () => {
    const demo = await demoProspect("Forty Lines Heating");
    const chat = await start(demo);
    const fee = LINES.feeQuote({ cents: 8_900, label: "diagnostic" });
    for (let n = 1; n < 40; n++) expect(data(await say(demo, chat, "How much to fix a furnace?")), `line ${n}`).toEqual({ said: [fee], cards: [], ended: false });
    expect(data(await say(demo, chat, "How much to fix a furnace?"))).toEqual({ said: [fee, LINES.goodbye("Forty Lines Heating")], cards: [], ended: true });
    const row = await sessionOf(chat.session);
    expect(row).toMatchObject({ outcome: "answered", brain: null, ended_at: expect.any(String) });
    const body = ok(await admin.from("call_transcripts").select("body").eq("call_id", row.call_id!).single(), "read the transcript").body!;
    expect(body.split("Caller: How much to fix a furnace?")).toHaveLength(41);
    expect(body.endsWith(`Receptionist: ${LINES.goodbye("Forty Lines Heating")}`)).toBe(true);
    await expect(say(demo, chat, "Hello?")).resolves.toEqual({ ok: false, error: DEMO_WORDS.ended });
  }, 120_000);

  test("EN822 M3: the end fails after the receptionist ended the chat; a later End writes the new state (the gas lines, life_safety, emergency)", async () => {
    const demo = await demoProspect("Failing End Heating");
    const chat = await start(demo);
    // the session's end fails once (as a dropped connection would), for this client only
    const fn = `test_demo_end_fail_${demo.clientId}`;
    trackTestTrigger(fn, "receptionist_sessions");
    superuserExec(`create or replace function public.${fn}() returns trigger language plpgsql as $f$ begin raise exception 'test' using errcode = '40001'; end $f$`);
    superuserExec(`create trigger ${fn} before update of ended_at on public.receptionist_sessions for each row when (new.client_id = ${demo.clientId} and new.ended_at is not null) execute function public.${fn}()`);
    const failed = await say(demo, chat, "I smell gas");
    expect(failed.ok).toBe(false);
    expect((await sessionOf(chat.session)).ended_at).toBeNull();
    dropTestTriggers();
    // EN825 N2: the same line sent again runs on no ended brain: the screen gets the ended answer, and End gives the panel
    await expect(say(demo, chat, "I smell gas")).resolves.toEqual({ ok: false, error: DEMO_WORDS.ended });
    expect((await sessionOf(chat.session)).ended_at).toBeNull();
    data(await as(owner, () => endDemoChat({ prospectId: demo.prospectId, ...chat })));
    const row = await sessionOf(chat.session);
    expect(row).toMatchObject({ outcome: "emergency", life_safety: true, handover_reason: "life_safety", brain: null });
    const body = ok(await admin.from("call_transcripts").select("body").eq("call_id", row.call_id!).single(), "read the transcript").body!;
    expect(body.split("Caller: I smell gas")).toHaveLength(2); // the line once, no line lost and none added
    expect(body.split(`Receptionist: ${LINES.gas}`)).toHaveLength(3); // the gas line, said twice
    expect(ok(await admin.from("calls").select("outcome").eq("id", row.call_id!).single(), "read the call").outcome).toBe("emergency");
  });

  test("EN822 M4: Say and End take only a typed chat: a live phone session of the same demo client is refused and left as it was", async () => {
    const demo = await demoProspect("Phone Line Heating");
    // a live receptionist session of a phone call (provider twilio) in the same client, as §10's demo number would make one
    const [phone] = superuserQuery(`with c as (insert into public.calls (client_id, provider, provider_call_id, direction, answered, handled_by)
        values (${demo.clientId}, 'twilio', 'CA${randomUUID().replaceAll("-", "")}', 'in', true, 'receptionist') returning id)
      insert into public.receptionist_sessions (client_id, call_id, kind, key_sha256, key_used_at, notice_sent_at, socket_gen)
      select ${demo.clientId}, c.id, 'live', extensions.gen_random_bytes(32), now(), now(), 1 from c returning id::text as id`) as { id: string }[];
    const chat = { session: phone!.id, gen: 1 };
    await expect(say(demo, chat, "How much to fix a furnace?")).resolves.toEqual({ ok: false, error: DEMO_WORDS.ended });
    await expect(as(owner, () => endDemoChat({ prospectId: demo.prospectId, ...chat }))).resolves.toEqual({ ok: false, error: DEMO_WORDS.unavailable });
    const row = await sessionOf(chat.session);
    expect(row).toMatchObject({ ended_at: null, outcome: null });
    expect((await admin.from("call_transcripts").select("call_id").eq("call_id", row.call_id!)).data).toEqual([]);
    // the open typed chats are the demo's own: Try it never resumes or ends the phone call's session
    expect(data(await as(owner, () => openDemoChat({ prospectId: demo.prospectId })))).toBeNull();
    expect((await sessionOf(chat.session)).ended_at).toBeNull();
  });

  test("EN822 M5: one fee-free rule for every summary: the sweep's summary of a typed chat never reads the fee; a recorded call's text reaches the model as stored", async () => {
    withModel();
    const demo = await demoProspect("Swept Heating");
    const fee = LINES.feeQuote({ cents: 8_900, label: "diagnostic" });
    const chat = await start(demo);
    expect(data(await say(demo, chat, "How much to fix a furnace?")).said).toEqual([fee]);
    // the chat ends with no summary written (the End action cut off before summarizeCall), and its text is 15 minutes old
    expect((await admin.rpc("receptionist_session_end", { p_client_id: demo.clientId, p_session: chat.session, p_gen: chat.gen, p_end: { outcome: "answered" } })).error).toBeNull();
    const row = await sessionOf(chat.session);
    superuserExec(`do $$ begin alter table public.call_transcripts disable trigger set_updated_at;
      update public.call_transcripts set updated_at = now() - interval '15 minutes' where call_id = ${row.call_id};
      alter table public.call_transcripts enable trigger set_updated_at; end $$`);
    claude.bodies.length = 0;
    await sweepTranscripts({ admin, deadline: Date.now() + 120_000 });
    const asked = claude.bodies.filter((raw) => raw.includes("call.transcript"));
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("There is a diagnostic fee for the visit");
    expect(asked[0]).not.toContain("$89");
    const stored = ok(await admin.from("call_transcripts").select("body, summary").eq("call_id", row.call_id!).single(), "read the transcript");
    expect(stored.body).toContain(`Receptionist: ${fee}`); // the stored text keeps the line as said
    expect(stored.summary!.split("\n")).toHaveLength(3);

    // a recorded phone call (origin recording): its text reaches the model exactly as stored, a fee in it included
    const body = "Contact: My AC blows warm air.\nTeam: Our diagnostic fee is $89. We can come Thursday.";
    const callId = Number(
      (superuserQuery(`insert into public.calls (client_id, provider, provider_call_id, direction, answered)
        values (${demo.clientId}, 'twilio', 'CA${randomUUID().replaceAll("-", "")}', 'in', true) returning id`)[0] as { id: number }).id,
    );
    ok(await admin.from("call_transcripts").insert({ call_id: callId, client_id: demo.clientId, origin: "recording", status: "done", source_ref: `RE${randomUUID().replaceAll("-", "")}`, body }).select("call_id").single(), "store a recorded call's text");
    claude.bodies.length = 0;
    await summarizeCall(scopedDb(admin, demo.clientId), callId, { statusOnly: false, funding: false });
    const sent = (JSON.parse(claude.bodies.find((raw) => raw.includes("call.transcript"))!) as { messages: { content: string }[] }).messages[0]!.content;
    expect(sent).toContain(JSON.stringify({ "call.transcript": body }).slice(1, -1));
  });

  test("a resumed chat keeps its state (the urgent offer's yes goes through, with the on-call card); an older open chat is ended from its saved turns, counted to its last line (EN812 M2, M3)", async () => {
    const demo = await demoProspect("Resume Heating");
    const old = await start(demo);
    data(await say(demo, old, "How much to fix a furnace?"));
    // the tab closed three hours ago, 75 seconds after the chat began
    // (its updated_at trigger off for this one write, inside the one statement's transaction)
    superuserExec(`do $$ begin alter table public.receptionist_sessions disable trigger set_updated_at;
      update public.receptionist_sessions set started_at = now() - interval '3 hours', updated_at = now() - interval '3 hours' + interval '75 seconds' where id = '${old.session}';
      alter table public.receptionist_sessions enable trigger set_updated_at; end $$`);
    expect(data(await as(owner, () => openDemoChat({ prospectId: demo.prospectId })))).toBeNull();
    const ended = await sessionOf(old.session);
    expect(ended).toMatchObject({ seconds: 75, brain: null, outcome: "answered" });
    expect(ok(await admin.from("calls").select("duration_seconds").eq("id", ended.call_id!).single(), "read the call").duration_seconds).toBe(75);
    expect(ok(await admin.from("call_transcripts").select("body").eq("call_id", ended.call_id!).single(), "read the transcript").body).toContain("Caller: How much to fix a furnace?");

    const chat = await start(demo);
    expect(data(await say(demo, chat, "No heat, it's 15 degrees")).said).toEqual([LINES.urgentOffer]);
    const resumed = data(await as(owner, () => openDemoChat({ prospectId: demo.prospectId })));
    expect(resumed).toMatchObject({ session: chat.session, gen: chat.gen });
    expect(resumed!.lines.map((l) => l.text).slice(-2)).toEqual(["No heat, it's 15 degrees", LINES.urgentOffer]);
    const yes = data(await say(demo, resumed!, "Yes"));
    expect(yes).toMatchObject({ said: [LINES.transferOnCall], cards: [{ kind: "on_call", last4: "9876" }] });
    expect(yes.ended).toBe(true);
    expect(await sessionOf(chat.session)).toMatchObject({ outcome: "transferred", brain: null });
    expect((await admin.from("notifications").select("engine_key").eq("client_id", demo.clientId)).data).toEqual([{ engine_key: `demo-chat:${chat.session}:on_call` }]);
    // Start chat ends any open chat of the prospect first: none is left open
    const next = await start(demo);
    expect((await admin.from("receptionist_sessions").select("id").eq("client_id", demo.clientId).is("ended_at", null)).data).toEqual([{ id: next.session }]);
  });
});
