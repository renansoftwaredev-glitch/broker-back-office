// Do not disturb (engine Task 28b, rulings EN127 and EN128): the members' action, the card's words and its states, and the workflow
// step's words.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));

import { ContactDnd } from "@/components/contact-dnd";
import { setDnd } from "@/lib/actions/dnd";
import { AUDIT_LABELS } from "@/lib/audit/labels";
import { actionSpec } from "@/lib/automation/catalog";
import { describeEvent, DND_REMOVED, reasonText } from "@/lib/automation/describe";
import { CONFIRM_ANY, confirmOffWords, dndFrom, dndSwitches, emailUnsubscribed, textsNotes } from "@/lib/contacts/dnd";
import { fake } from "./fake-supabase";

const when = (iso: string) => `on ${iso.slice(0, 10)}`;
const team = new Map([["u-1", "pat@example.test"]]);
const nameOf = (id: string) => team.get(id);

describe("setDnd", () => {
  beforeEach(() => {
    fake.reset();
    fake.ok("rpc.contact_dnd_set", null);
  });
  afterEach(() => vi.restoreAllMocks());

  test("turns channels on or off through contact_dnd_set, nothing else", async () => {
    expect(await setDnd(5, ["sms", "email"], true)).toEqual({ ok: true, data: "done" });
    expect(fake.one("rpc.contact_dnd_set").payload).toEqual({ p_contact_id: 5, p_channels: ["sms", "email"], p_on: true, p_confirmed: false });
    expect(await setDnd(5, ["sms", "email", "voice"], false, true)).toEqual({ ok: true, data: "done" });
    expect(fake.all("rpc.contact_dnd_set")[1]?.payload).toEqual({ p_contact_id: 5, p_channels: ["sms", "email", "voice"], p_on: false, p_confirmed: true });
    expect(fake.calls.map((c) => c.key)).toEqual(["rpc.contact_dnd_set", "rpc.contact_dnd_set"]);
  });

  test("an opt-out's switch the page did not know about asks to confirm (review M2)", async () => {
    fake.fail("rpc.contact_dnd_set", { code: "CR037", message: "They opted out themselves. Confirm to turn this off." });
    expect(await setDnd(5, ["sms"], false)).toEqual({ ok: true, data: "confirm" });
  });

  test("refuses unknown channels, no channel and a bad id before any query", async () => {
    expect(await setDnd(5, ["fax" as never], true)).toMatchObject({ ok: false });
    expect(await setDnd(5, [], true)).toMatchObject({ ok: false });
    expect(await setDnd(0, ["sms"], true)).toMatchObject({ ok: false });
    expect(await setDnd(5, ["sms"], "yes" as never)).toMatchObject({ ok: false });
    expect(await setDnd(5, ["sms"], false, "yes" as never)).toMatchObject({ ok: false });
    expect(fake.calls).toHaveLength(0);
  });

  test("maps the database's refusals to plain words", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fake.fail("rpc.contact_dnd_set", { code: "42501", message: "client not found" });
    expect(await setDnd(5, ["sms"], true)).toEqual({ ok: false, error: "You do not have access to this client. Sign in again with MFA and retry." });
    fake.fail("rpc.contact_dnd_set", { code: "XX000", message: "secret" });
    expect(await setDnd(5, ["sms"], true)).toEqual({ ok: false, error: "Could not change Do not disturb. Please try again." });
    expect(log).toHaveBeenCalledOnce();
  });
});

describe("the card's words", () => {
  test("say where each switch came from", () => {
    expect(dndFrom({ channel: "sms", source: "sms_stop", set_at: "2026-10-01T10:00:00Z", set_by: null }, when, nameOf)).toBe("They texted STOP on 2026-10-01");
    expect(dndFrom({ channel: "sms", source: "carrier_opt_out", set_at: "2026-10-01T10:00:00Z", set_by: null }, when, nameOf)).toBe(
      "Their phone carrier reported they opted out on 2026-10-01",
    );
    expect(dndFrom({ channel: "voice", source: "manual", set_at: "2026-10-03T10:00:00Z", set_by: "u-1" }, when, nameOf)).toBe("Turned on by pat@example.test on 2026-10-03");
    expect(dndFrom({ channel: "voice", source: "manual", set_at: "2026-10-03T10:00:00Z", set_by: "gone" }, when, nameOf)).toBe("Turned on by a former team member on 2026-10-03");
    expect(dndFrom({ channel: "voice", source: "manual", set_at: "2026-10-03T10:00:00Z", set_by: null }, when, nameOf)).toBe("Turned on by a former team member on 2026-10-03");
    expect(dndFrom({ channel: "voice", source: "workflow", set_at: "2026-10-04T10:00:00Z", set_by: null }, when, nameOf)).toBe("Turned on by a workflow on 2026-10-04");
    expect(dndFrom({ channel: "email", source: "ghl", set_at: "2026-10-05T10:00:00Z", set_by: null }, when, nameOf)).toBe("From GoHighLevel import");
  });

  test("one switch per channel, in order, off when there is no row", () => {
    const rows = [
      { channel: "sms", source: "carrier_opt_out", set_at: "2026-10-02T10:00:00Z", set_by: null },
      { channel: "email", source: "ghl", set_at: "2026-10-02T10:00:00Z", set_by: null },
    ];
    expect(dndSwitches(rows, when, nameOf)).toEqual([
      { channel: "sms", label: "Texts", on: true, from: "Their phone carrier reported they opted out on 2026-10-02", optedOut: "on 2026-10-02" },
      { channel: "email", label: "Email", on: true, from: "From GoHighLevel import", optedOut: null },
      { channel: "voice", label: "Calls", on: false, from: null, optedOut: null },
    ]);
  });

  test("turning off an opt-out asks first, in plain words; anything else needs no question", () => {
    const rows = [
      { channel: "sms", source: "sms_stop", set_at: "2026-10-01T10:00:00Z", set_by: null },
      { channel: "voice", source: "manual", set_at: "2026-10-03T10:00:00Z", set_by: "u-1" },
    ];
    const switches = dndSwitches(rows, when, nameOf);
    expect(confirmOffWords(switches.filter((s) => s.channel === "voice"))).toBeNull();
    expect(confirmOffWords(switches.filter((s) => s.channel === "sms"))).toBe(
      "They opted out themselves on 2026-10-01. Turning this off can bring fines if they did not ask you to. Turn it off?",
    );
    expect(confirmOffWords(switches)).toBe(
      "They opted out themselves on 2026-10-01. Turning this off can bring fines if they did not ask you to. Turn it off?",
    );
    // the database asked (a STOP that came after the page loaded, review M2): the general question
    expect(CONFIRM_ANY).toBe("They opted out themselves. Turning this off can bring fines if they did not ask you to. Turn it off?");
  });

  test("the STOP in force for their number gives two notes: when it came, and that texts are still blocked (review M1, EN130)", () => {
    expect(textsNotes([{ source: "sms_stop", stopped_at: "2026-10-01T10:00:00Z" }], when)).toEqual({
      on: "They texted STOP on 2026-10-01",
      off: "Texts are still blocked: they texted STOP. They can text START to allow them again.",
    });
    expect(textsNotes([{ source: "carrier_opt_out", stopped_at: "2026-10-01T10:00:00Z" }], when)).toEqual({
      on: "Their phone carrier reported they opted out on 2026-10-01",
      off: "Texts are still blocked: their phone carrier reported they opted out. They can text START to allow them again.",
    });
    expect(textsNotes([], when)).toBeNull(); // after START, or never stopped
  });

  test("an email unsubscribe is a note beside the email switch, from the consent in force (EN129)", () => {
    const link = { channel: "email", purpose: "marketing", status: "revoked", source: "unsubscribe_link", captured_at: "2026-10-02T10:00:00Z" };
    expect(emailUnsubscribed([link], when)).toBe("Unsubscribed from marketing email on 2026-10-02");
    expect(emailUnsubscribed([{ ...link, status: "granted", source: "form" }], when)).toBeNull();
    expect(emailUnsubscribed([{ ...link, purpose: "transactional" }], when)).toBeNull();
  });
});

describe("the card", () => {
  const STOP = { on: "They texted STOP on 2026-10-01", off: "Texts are still blocked: they texted STOP. They can text START to allow them again." };
  const render = (rows: Parameters<typeof dndSwitches>[0], stop: typeof STOP | null = null, emailNote: string | null = null) =>
    renderToStaticMarkup(createElement(ContactDnd, { contactId: 5, switches: dndSwitches(rows, when, nameOf), stop, emailNote }));

  test("all off: four native switches with labels in words, a post form and a live region", () => {
    const html = render([]);
    expect(html).toMatch(/<form[^>]*method="post"/);
    for (const label of ["All channels", "Texts", "Email", "Calls"]) expect(html).toMatch(new RegExp(`<label[^>]*>${label}</label>`));
    expect(html.match(/<input[^>]*type="checkbox"[^>]*role="switch"/g)).toHaveLength(4);
    expect(html).not.toMatch(/checked=""/);
    expect(html).toMatch(/role="status"/);
  });

  test("a STOP shows the texts switch on with where it came from; all channels on only when all three are", () => {
    const html = render([{ channel: "sms", source: "sms_stop", set_at: "2026-10-01T10:00:00Z", set_by: null }]);
    expect(html.match(/checked=""/g)).toHaveLength(1);
    expect(html).toContain("They texted STOP on 2026-10-01");
    const all = render([
      { channel: "sms", source: "manual", set_at: "2026-10-01T10:00:00Z", set_by: "u-1" },
      { channel: "email", source: "manual", set_at: "2026-10-01T10:00:00Z", set_by: "u-1" },
      { channel: "voice", source: "manual", set_at: "2026-10-01T10:00:00Z", set_by: "u-1" },
    ]);
    expect(all.match(/checked=""/g)).toHaveLength(4);
  });

  test("the STOP's notes: a member's switch on says when it came; texts off say they are still blocked", () => {
    const manual = render([{ channel: "sms", source: "manual", set_at: "2026-09-01T10:00:00Z", set_by: "u-1" }], STOP);
    expect(manual).toContain("Turned on by pat@example.test on 2026-09-01");
    expect(manual).toContain(STOP.on);
    expect(manual).not.toContain("still blocked");
    const off = render([], STOP);
    expect(off).toContain(STOP.off);
    expect(off).not.toContain(STOP.on);
    const own = render([{ channel: "sms", source: "sms_stop", set_at: "2026-10-01T10:00:00Z", set_by: null }], STOP);
    expect(own.split(STOP.on)).toHaveLength(2); // said once, by the switch itself
  });

  test("an email unsubscribe shows beside the email switch and leaves it off", () => {
    const html = render([], null, "Unsubscribed from marketing email on 2026-10-02");
    expect(html).toContain("Unsubscribed from marketing email on 2026-10-02");
    expect(html).not.toMatch(/checked=""/);
  });
});

describe("the workflow step and the run log", () => {
  test("the step's sentence and its params", () => {
    const spec = actionSpec("contact.set_dnd")!;
    expect(spec.label).toBe("Turn Do not disturb on or off");
    expect(spec.describe({ channels: ["sms", "email", "voice"], on: true })).toBe("Turn Do not disturb on for all channels");
    expect(spec.describe({ channels: ["sms"], on: false })).toBe("Turn Do not disturb off for texts");
    expect(spec.describe({ channels: ["email", "voice"], on: true })).toBe("Turn Do not disturb on for email and calls");
    expect(spec.params.safeParse({ channels: ["sms"], on: true }).success).toBe(true);
    expect(spec.params.safeParse({ channels: [], on: true }).success).toBe(false);
    expect(spec.params.safeParse({ channels: ["fax"], on: true }).success).toBe(false);
    expect(spec.params.safeParse({ channels: ["sms", "sms"], on: true }).success).toBe(false);
    // review I2: a step left as it was added turns Do not disturb on, never off; its tick starts ticked
    expect(spec.params.parse({ channels: ["sms"] })).toEqual({ channels: ["sms"], on: true });
    expect(spec.describe({ channels: ["sms"] })).toBe("Turn Do not disturb on for texts");
    expect(spec.fields.find((f) => f.key === "on")).toMatchObject({ input: "checkbox", checked: true });
  });

  test("DND and the opt-outs a workflow removed have words; the done line names the one removed", () => {
    expect(reasonText("DND")).toBe("Do not disturb is on for this channel");
    expect(DND_REMOVED).toEqual({
      sms_stop: "it turned off the Do not disturb they set by texting stop",
      carrier_opt_out: "it turned off the Do not disturb their phone carrier set when they opted out",
    });
    expect(AUDIT_LABELS["contact.dnd_on"]).toBe("Turned Do not disturb on");
    expect(AUDIT_LABELS["contact.dnd_off"]).toBe("Turned Do not disturb off");
    const line = { kind: "step_done", reason_code: null, detail: { kind: "dnd_set", dnd_removed: "sms_stop" }, node_id: "n_dnd001", created_at: "2026-10-13T15:00:00Z", test: false } as const;
    expect(describeEvent(line, { stepLabel: () => "Turn Do not disturb off for texts", zone: "America/Chicago" })).toBe(
      "Done: Turn Do not disturb off for texts (it turned off the Do not disturb they set by texting stop)",
    );
  });
});
