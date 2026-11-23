// Task RXb-2 (spec rx-receptionist-spec.md §8.4 text_link, §10.8; C2, NI3, Nm4): the receptionist's live text on a call. Code builds the
// text (the business, one line, the link) and sends it through the one-off path with the call's session, from the number the call came in
// on; the database records the yes and decides (receptionist_text_begin, message_begin, the send gate). Any hold or block: a team task with
// the request (receptionist_text_held), and the brain says the hold line; nothing is queued to send later.
import { globSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sms = vi.hoisted(() => ({ sent: [] as Record<string, unknown>[], fail: null as Error | null }));
vi.mock("@/lib/connectors/sms", () => ({
  smsSenderFor: () => ({
    send: async (message: Record<string, unknown>) => {
      if (sms.fail) throw sms.fail;
      sms.sent.push(message);
      return { providerId: `SM${"0".repeat(32)}` };
    },
  }),
}));

import { firstSmsText } from "@/lib/automation/first-sms";
import { sendOneOff } from "@/lib/automation/one-off";
import { ProviderError } from "@/lib/automation/errors";
import { LINES } from "@/lib/receptionist/lines";
import { TEXT_SAMPLE, textBody } from "@/lib/receptionist/texts";
import { executorsFor, runTool, type ToolRequest, type ToolSession } from "@/lib/receptionist/tools";
import type { ScopedDb } from "@/lib/sync/scoped-db";

const APP = "https://app.example.test";
const SESSION = "6f1c2a52-3c1e-4b7a-9f00-1a2b3c4d5e6f";
const BEGUN = { contact_id: 21, from: "+13125550100", business: "Harbor Air", timezone: "America/Chicago", pack_key: null, demo: false, path: "/b/harbor-air/visit", appointment_id: null };
type Answer = { data: unknown; error: { code: string } | null };

// the session's scopedDb: what each definer answers, every rpc recorded
function fakeDb(o: { begin?: Answer; gate?: Record<string, unknown>; held?: Answer; settings?: Record<string, unknown> | null } = {}) {
  const rpcs: { name: string; args: Record<string, unknown> }[] = [];
  const reads: string[] = [];
  const db = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args });
      if (name === "receptionist_text_begin") return o.begin ?? { data: BEGUN, error: null };
      if (name === "message_begin") return { data: o.gate ?? { go: true, message_id: 77, first_sms: true, to: "+13125550111" }, error: null };
      if (name === "receptionist_text_held") return o.held ?? { data: 501, error: null };
      if (name === "message_finish" || name === "booking_change_issue" || name === "booking_pay_issue") return { data: null, error: null };
      if (name === "link_key") return { data: "ab".repeat(32), error: null }; // SEC-1: the appointment's own key
      throw new Error(`unexpected ${name}`);
    },
    select: (table: string) => {
      reads.push(table);
      return { maybeSingle: async () => ({ data: o.settings === undefined ? { client_id: 1, sms_provider: "twilio" } : o.settings, error: null }) };
    },
    update: () => ({ eq: async () => ({ error: null }) }),
  };
  return { db: db as unknown as ScopedDb, rpcs, reads };
}
const live = (db: ScopedDb): ToolSession => ({ kind: "live", clientId: 1, sessionId: SESSION, gen: 2, db, zone: "America/Chicago", now: new Date("2026-11-02T18:00:00Z") });
const ask = (kind: "booking" | "reschedule" | "pay" = "booking", serviceId: number | null = null): ToolRequest =>
  ({ name: "text_link", input: { kind }, serviceId, value: "Yes, please." });
const names = (rpcs: { name: string }[]) => rpcs.map((r) => r.name);
const begun = (rpcs: { name: string; args: Record<string, unknown> }[]) => rpcs.find((r) => r.name === "message_begin")?.args.p_send as Record<string, unknown>;

beforeAll(() => {
  vi.stubEnv("APP_URL", APP);
  vi.stubEnv("LINK_TOKEN_SECRET", "x".repeat(40));
});
afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  sms.sent = [];
  sms.fail = null;
});

describe("the text: code's words, the call's session, the call's number", () => {
  it("records the yes (code's question, the caller's masked answer), then sends the booking page from the number the call came in on", async () => {
    const { db, rpcs } = fakeDb();
    await expect(runTool(ask("booking", 4), live(db))).resolves.toEqual({ ok: true, sent: true });
    expect(rpcs[0]).toEqual({
      name: "receptionist_text_begin",
      args: { p_session: SESSION, p_gen: 2, p_kind: "booking", p_service: 4, p_question: LINES.textConsent, p_answer: "Yes, please." },
    });
    expect(begun(rpcs)).toMatchObject({ channel: "sms", purpose: "transactional", user_id: null, receptionist_session: SESSION, from: "+13125550100", send_anyway: true });
    expect(begun(rpcs)).not.toHaveProperty("system");
    expect(begun(rpcs)).not.toHaveProperty("ai_assist");
    expect(rpcs.find((r) => r.name === "message_begin")!.args.p_contact_id).toBe(21);
    // the first text gets the business name and the STOP line; it goes to the number the gate checked, from the call's number
    expect(sms.sent).toEqual([expect.objectContaining({ to: "+13125550111", from: "+13125550100", body: `Harbor Air: here is the booking page you asked for: ${APP}/b/harbor-air/visit Reply STOP to opt out.` })]);
    expect(names(rpcs)).not.toContain("receptionist_text_held");
  });

  it("the words: the business, one line, the link; never a price, a vendor or the model's words", () => {
    expect(textBody("booking", "Harbor Air", "https://x.test/b/a/b")).toBe("Harbor Air: here is the booking page you asked for: https://x.test/b/a/b");
    expect(textBody("reschedule", "Harbor Air", "L")).toBe("Harbor Air: here is the link to change your visit: L");
    expect(textBody("pay", "Harbor Air", "L")).toBe("Harbor Air: here is the secure link to pay for your visit: L");
    expect(TEXT_SAMPLE("Harbor Air")).toBe(firstSmsText(textBody("booking", "Harbor Air", "[link]"), "Harbor Air"));
    expect(TEXT_SAMPLE("Harbor Air")).toBe("Harbor Air: here is the booking page you asked for: [link] Reply STOP to opt out.");
  });

  it("reschedule: the change link of the visit the database chose; pay: its pay page; a service names only a booking page", async () => {
    const reschedule = fakeDb({ begin: { data: { ...BEGUN, path: null, appointment_id: 9 }, error: null } });
    await expect(runTool(ask("reschedule", 4), live(reschedule.db))).resolves.toEqual({ ok: true, sent: true });
    expect(reschedule.rpcs[0]!.args).toMatchObject({ p_kind: "reschedule", p_service: null });
    expect(reschedule.rpcs.find((r) => r.name === "booking_change_issue")!.args).toMatchObject({ p_appointment_id: 9 });
    expect(sms.sent[0]!.body).toMatch(new RegExp(`^Harbor Air: here is the link to change your visit: ${APP}/b/reschedule/[A-Za-z0-9_-]{43} Reply STOP to opt out\\.$`));
    const pay = fakeDb({ begin: { data: { ...BEGUN, path: null, appointment_id: 9 }, error: null }, gate: { go: true, message_id: 78, first_sms: false, to: "+13125550111" } });
    await expect(runTool(ask("pay"), live(pay.db))).resolves.toEqual({ ok: true, sent: true });
    expect(sms.sent[1]!.body).toMatch(new RegExp(`^Harbor Air: here is the secure link to pay for your visit: ${APP}/b/pay/[A-Za-z0-9_-]{43}$`)); // SEC-1: the keyed pay link
  });

  it("a demo agency's text is recorded as sent and never reaches a phone", async () => {
    const { db } = fakeDb({ begin: { data: { ...BEGUN, demo: true }, error: null } });
    await expect(runTool(ask(), live(db))).resolves.toEqual({ ok: true, sent: true });
    expect(sms.sent).toEqual([]);
  });
});

describe("any hold or block: the team task, never a text later (NI3)", () => {
  it("the gate holds it (quiet hours, caps, consent, anything): the team task with the request, and sent is false", async () => {
    for (const gate of [{ go: false, decision: "hold", reason: "QUIET_HOURS", until: "2026-11-03T14:00:00Z" }, { go: false, decision: "block", reason: "NO_CONSENT" },
                        { go: false, decision: "hold", reason: "CAP_SMS" }]) {
      const { db, rpcs } = fakeDb({ gate });
      await expect(runTool(ask("booking", 4), live(db)), String(gate.reason)).resolves.toEqual({ ok: true, sent: false });
      expect(rpcs.at(-1)).toEqual({ name: "receptionist_text_held", args: { p_session: SESSION, p_gen: 2, p_kind: "booking", p_service: 4 } });
    }
    expect(sms.sent).toEqual([]);
  });

  it("the database refuses the yes (not verified, the campaign does not list calls, nothing to link): the team task, nothing sent", async () => {
    for (const code of ["RC027", "RC019", "RC028", "RC029", "RC021", "57014"]) {
      const { db, rpcs } = fakeDb({ begin: { data: null, error: { code } } });
      await expect(runTool(ask("pay"), live(db)), code).resolves.toEqual({ ok: true, sent: false });
      expect(names(rpcs), code).toEqual(["receptionist_text_begin", "receptionist_text_held"]);
    }
  });

  it("a provider that refuses or fails, or an outcome nobody knows: the team task too (nothing is promised)", async () => {
    sms.fail = new ProviderError("TWILIO_21211", 400, false, null);
    const refused = fakeDb();
    await expect(runTool(ask(), live(refused.db))).resolves.toEqual({ ok: true, sent: false });
    expect(names(refused.rpcs)).toEqual(["receptionist_text_begin", "message_begin", "message_finish", "receptionist_text_held"]);
    sms.fail = new Error("socket hang up");
    const lost = fakeDb();
    await expect(runTool(ask(), live(lost.db))).resolves.toEqual({ ok: true, sent: false });
    expect(names(lost.rpcs).at(-1)).toBe("receptionist_text_held");
  });

  it("an answer that names no link (no page, no visit): the team task, nothing sent", async () => {
    for (const kind of ["booking", "reschedule", "pay"] as const) {
      const { db, rpcs } = fakeDb({ begin: { data: { ...BEGUN, path: null, appointment_id: null }, error: null } });
      await expect(runTool(ask(kind), live(db)), kind).resolves.toEqual({ ok: true, sent: false });
      expect(names(rpcs), kind).toEqual(["receptionist_text_begin", "receptionist_text_held"]);
    }
    expect(sms.sent).toEqual([]);
  });

  it("K1 (EN559): texting switched off Twilio after the yes, or no sending rules at all: the team task, nothing sent through another account", async () => {
    for (const settings of [{ client_id: 1, sms_provider: "ghl" }, { client_id: 1, sms_provider: "telnyx" }, null]) {
      const { db, rpcs } = fakeDb({ settings });
      await expect(runTool(ask(), live(db)), JSON.stringify(settings)).resolves.toEqual({ ok: true, sent: false });
      expect(names(rpcs), JSON.stringify(settings)).toEqual(["receptionist_text_begin", "receptionist_text_held"]);
    }
    expect(sms.sent).toEqual([]);
  });

  it("a link that cannot be made (no address for the app): the team task", async () => {
    vi.stubEnv("APP_URL", "");
    const { db, rpcs } = fakeDb();
    await expect(runTool(ask(), live(db))).resolves.toEqual({ ok: true, sent: false });
    expect(names(rpcs)).toEqual(["receptionist_text_begin", "receptionist_text_held"]);
    vi.stubEnv("APP_URL", APP);
  });

  it("the call ended (RC023): nothing to say and nothing to do; a task that cannot be made is the brain's to hand over", async () => {
    const ended = fakeDb({ begin: { data: null, error: { code: "RC023" } } });
    await expect(runTool(ask(), live(ended.db))).resolves.toEqual({ ok: false, code: "RC023" });
    expect(names(ended.rpcs)).toEqual(["receptionist_text_begin"]);
    const noTask = fakeDb({ gate: { go: false, decision: "hold", reason: "QUIET_HOURS" }, held: { data: null, error: { code: "RC023" } } });
    await expect(runTool(ask(), live(noTask.db))).resolves.toEqual({ ok: false, code: "RC023" });
    const broken = fakeDb({ gate: { go: false, decision: "hold", reason: "QUIET_HOURS" }, held: { data: null, error: { code: "40P01" } } });
    await expect(runTool(ask(), live(broken.db))).resolves.toEqual({ ok: false, code: "db_error" });
  });

  it("a test session's text touches nothing (the dry run)", async () => {
    const { db, rpcs } = fakeDb();
    await expect(runTool(ask(), { ...live(db), kind: "test_call" })).resolves.toEqual({ ok: true, sent: true });
    expect(rpcs).toEqual([]);
    expect(Object.keys(executorsFor("live"))).toContain("text_link");
  });
});

describe("the session is set only by server code (§10.8, as `system` is)", () => {
  it("the one-off path passes the session and the call's number to message_begin; any other one-off message carries neither", async () => {
    const { db, rpcs } = fakeDb({ gate: { go: false, decision: "block", reason: "NO_CONSENT" } });
    const to = { clientId: 1, contactId: 21, client: { name: "Harbor Air", timezone: "America/Chicago", booking_url: null, review_url: null, pack_key: null, demo: true },
                 contact: { first_name: null, last_name: null, email: null }, location: null, settings: null };
    await sendOneOff(db, to, { channel: "sms", subject: "", body: "Hi", requestId: "8d1f6a52-3c1e-4b7a-9f00-1a2b3c4d5e6f", userId: null, rendered: true, from: "+13125550100", receptionistSession: SESSION });
    await sendOneOff(db, to, { channel: "sms", subject: "", body: "Hi", requestId: "9d1f6a52-3c1e-4b7a-9f00-1a2b3c4d5e6f", userId: null, rendered: true, from: "+13125550100" });
    const [first, second] = rpcs.filter((r) => r.name === "message_begin").map((r) => r.args.p_send as Record<string, unknown>);
    expect(first).toMatchObject({ receptionist_session: SESSION, from: "+13125550100" });
    expect(second).not.toHaveProperty("receptionist_session");
    expect(second).not.toHaveProperty("from");
  });

  it("only the receptionist's live text tool sets it: no action, route, workflow step or Auto-pilot does", () => {
    const setters = globSync("src/**/*.{ts,tsx}").map((f) => f.replaceAll("\\", "/"))
      .flatMap((f) => (readFileSync(f, "utf8").match(/\breceptionistSession\s*:|\breceptionist_session\b/g) ?? []).map((m) => `${f}: ${m.replace(/\s+/g, "")}`));
    expect(setters.sort()).toEqual([
      "src/lib/automation/one-off.ts: receptionist_session", // the key it passes to message_begin, from message.receptionistSession only
      "src/lib/receptionist/texts.ts: receptionistSession:", // the one place that sets it
    ]);
  }, 30_000);
});
