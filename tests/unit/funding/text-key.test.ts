// The funding text rule's key (Task F1-1, funding spec §10, I1): message_begin passes p_send.template to the send gate, which texts a
// funding client's customer only a status_update or appointment_reminder. The key is the queued client message's own: sendOneOff sends it
// only from OneOff.queuedTemplate, and no file but client-messages.ts sets that, so no engine step, one-off, composer, Auto-pilot, booking,
// invoice or receptionist path carries one (the engine's own sends go through engine_begin, which passes the gate no key at all).
import { readdirSync, readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { type OneOff, type Recipient, sendOneOff } from "@/lib/automation/one-off";
import type { ScopedDb } from "@/lib/sync/scoped-db";

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []));
const SRC = sources("src").map((file) => ({ file, text: readFileSync(file, "utf8") }));

test("no file but client-messages.ts sets the key, and one-off.ts only hands it to message_begin", () => {
  expect(SRC.filter((s) => /\bqueuedTemplate\b/.test(s.text)).map((s) => s.file).sort()).toEqual([
    "src/lib/automation/one-off.ts",
    "src/lib/connectors/client-messages.ts",
  ]);
  const oneOff = SRC.find((s) => s.file === "src/lib/automation/one-off.ts")!.text;
  expect(oneOff.match(/\bqueuedTemplate\b/g)).toHaveLength(3); // the type's field, and the one line that copies it into p_send
  expect(oneOff).toContain("...(message.queuedTemplate && { template: message.queuedTemplate }),");
});

test("no other message_begin caller builds a template key", () => {
  const callers = SRC.filter((s) => s.text.includes('"message_begin"') && !s.file.endsWith("database.types.ts")).map((s) => s.file).sort();
  expect(callers).toEqual(["src/lib/automation/one-off.ts", "src/lib/outreach/answers.ts"]);
  expect(SRC.find((s) => s.file === "src/lib/outreach/answers.ts")!.text).not.toMatch(/\btemplate\s*:/);
});

const to: Recipient = {
  clientId: 3,
  contactId: 21,
  client: { name: "Trifecta Funding", timezone: "America/Chicago", booking_url: null, review_url: null, pack_key: "funding", demo: true },
  contact: { first_name: "Ana", last_name: null, email: "ana@example.test" },
  location: null,
  settings: null,
};
function begun() {
  const sends: Record<string, unknown>[] = [];
  const db = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name !== "message_begin") throw new Error(`unexpected ${name}`);
      sends.push(args.p_send as Record<string, unknown>);
      return { data: { go: false, decision: "block", reason: "FUNDING_TEXT_NOT_ALLOWED", fallback: "email" }, error: null };
    },
  };
  return { db: db as unknown as ScopedDb, sends };
}
const text = (extra: Partial<OneOff> = {}): OneOff => ({ channel: "sms", subject: "", body: "Hi Ana, an update.", requestId: "r-1", userId: null, rendered: true, ...extra });

test("sendOneOff passes the key only when its caller gives one", async () => {
  const keyed = begun();
  expect(await sendOneOff(keyed.db, to, text({ queuedTemplate: "status_update" }))).toMatchObject({ ok: false, code: "FUNDING_TEXT_NOT_ALLOWED", emailInstead: true });
  expect(keyed.sends[0]).toMatchObject({ channel: "sms", template: "status_update" });

  const plain = begun();
  await sendOneOff(plain.db, to, text({ userId: "u-1", rendered: false }));
  expect(plain.sends[0]).not.toHaveProperty("template");
});
