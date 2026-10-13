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
import { confirmOffWords, dndFrom, dndSwitches, textsStillBlocked } from "@/lib/contacts/dnd";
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
    expect(await setDnd(5, ["sms", "email"], true)).toEqual({ ok: true, data: true });
    expect(fake.one("rpc.contact_dnd_set").payload).toEqual({ p_contact_id: 5, p_channels: ["sms", "email"], p_on: true });
    expect(await setDnd(5, ["sms", "email", "voice"], false)).toEqual({ ok: true, data: true });
    expect(fake.all("rpc.contact_dnd_set")[1]?.payload).toEqual({ p_contact_id: 5, p_channels: ["sms", "email", "voice"], p_on: false });
    expect(fake.calls.map((c) => c.key)).toEqual(["rpc.contact_dnd_set", "rpc.contact_dnd_set"]);
  });

  test("refuses unknown channels, no channel and a bad id before any query", async () => {
    expect(await setDnd(5, ["fax" as never], true)).toMatchObject({ ok: false });
    expect(await setDnd(5, [], true)).toMatchObject({ ok: false });
    expect(await setDnd(0, ["sms"], true)).toMatchObject({ ok: false });
    expect(await setDnd(5, ["sms"], "yes" as never)).toMatchObject({ ok: false });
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
    expect(dndFrom({ channel: "email", source: "unsubscribe_link", set_at: "2026-10-02T10:00:00Z", set_by: null }, when, nameOf)).toBe(
      "They unsubscribed by email link on 2026-10-02",
    );
    expect(dndFrom({ channel: "voice", source: "manual", set_at: "2026-10-03T10:00:00Z", set_by: "u-1" }, when, nameOf)).toBe("Turned on by pat@example.test on 2026-10-03");
    expect(dndFrom({ channel: "voice", source: "manual", set_at: "2026-10-03T10:00:00Z", set_by: "gone" }, when, nameOf)).toBe("Turned on by a former team member on 2026-10-03");
    expect(dndFrom({ channel: "voice", source: "manual", set_at: "2026-10-03T10:00:00Z", set_by: null }, when, nameOf)).toBe("Turned on by a former team member on 2026-10-03");
    expect(dndFrom({ channel: "voice", source: "workflow", set_at: "2026-10-04T10:00:00Z", set_by: null }, when, nameOf)).toBe("Turned on by a workflow on 2026-10-04");
    expect(dndFrom({ channel: "email", source: "ghl", set_at: "2026-10-05T10:00:00Z", set_by: null }, when, nameOf)).toBe("From GoHighLevel import");
  });

  test("one switch per channel, in order, off when there is no row", () => {
    const switches = dndSwitches([{ channel: "email", source: "unsubscribe_link", set_at: "2026-10-02T10:00:00Z", set_by: null }], when, nameOf);
    expect(switches).toEqual([
      { channel: "sms", label: "Texts", on: false, from: null, optedOut: null },
      { channel: "email", label: "Email", on: true, from: "They unsubscribed by email link on 2026-10-02", optedOut: "on 2026-10-02" },
      { channel: "voice", label: "Calls", on: false, from: null, optedOut: null },
    ]);
  });

  test("turning off an opt-out asks first, in plain words; anything else needs no question", () => {
    const rows = [
      { channel: "sms", source: "sms_stop", set_at: "2026-10-01T10:00:00Z", set_by: null },
      { channel: "email", source: "unsubscribe_link", set_at: "2026-10-02T10:00:00Z", set_by: null },
      { channel: "voice", source: "manual", set_at: "2026-10-03T10:00:00Z", set_by: "u-1" },
    ];
    const switches = dndSwitches(rows, when, nameOf);
    expect(confirmOffWords(switches.filter((s) => s.channel === "voice"))).toBeNull();
    expect(confirmOffWords(switches.filter((s) => s.channel === "sms"))).toBe(
      "They opted out themselves on 2026-10-01. Turning this off can bring fines if they did not ask you to. Turn it off?",
    );
    expect(confirmOffWords(switches)).toBe(
      "They opted out themselves (texts on 2026-10-01, email on 2026-10-02). Turning this off can bring fines if they did not ask you to. Turn it off?",
    );
  });

  test("texts still blocked by a STOP say so when the texts switch is off", () => {
    const stop = [{ channel: "sms", purpose: "transactional", status: "revoked", source: "sms_stop" }];
    expect(textsStillBlocked(stop)).toBe("Texts are still blocked: they texted STOP. They can text START to allow them again.");
    expect(textsStillBlocked([{ channel: "sms", purpose: "marketing", status: "revoked", source: "carrier_opt_out" }])).toBe(
      "Texts are still blocked: their phone carrier reported they opted out. They can text START to allow them again.",
    );
    expect(textsStillBlocked([{ channel: "sms", purpose: "marketing", status: "granted", source: "sms_start" }])).toBeNull();
    expect(textsStillBlocked([{ channel: "email", purpose: "marketing", status: "revoked", source: "unsubscribe_link" }])).toBeNull();
  });
});

describe("the card", () => {
  const render = (rows: Parameters<typeof dndSwitches>[0], blocked: string | null = null) =>
    renderToStaticMarkup(createElement(ContactDnd, { contactId: 5, switches: dndSwitches(rows, when, nameOf), textsBlocked: blocked }));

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

  test("texts still blocked after the switch is off: the sentence shows", () => {
    expect(render([], "Texts are still blocked: they texted STOP. They can text START to allow them again.")).toContain("They can text START to allow them again.");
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
  });

  test("DND and the opt-outs a workflow removed have words; the done line names the one removed", () => {
    expect(reasonText("DND")).toBe("Do not disturb is on for this channel");
    expect(DND_REMOVED).toEqual({
      sms_stop: "it turned off the Do not disturb they set by texting stop",
      carrier_opt_out: "it turned off the Do not disturb their phone carrier set when they opted out",
      unsubscribe_link: "it turned off the Do not disturb they set with the email unsubscribe link",
    });
    expect(AUDIT_LABELS["contact.dnd_on"]).toBe("Turned Do not disturb on");
    expect(AUDIT_LABELS["contact.dnd_off"]).toBe("Turned Do not disturb off");
    const line = { kind: "step_done", reason_code: null, detail: { kind: "dnd_set", dnd_removed: "sms_stop" }, node_id: "n_dnd001", created_at: "2026-10-13T15:00:00Z", test: false } as const;
    expect(describeEvent(line, { stepLabel: () => "Turn Do not disturb off for texts", zone: "America/Chicago" })).toBe(
      "Done: Turn Do not disturb off for texts (it turned off the Do not disturb they set by texting stop)",
    );
  });
});
