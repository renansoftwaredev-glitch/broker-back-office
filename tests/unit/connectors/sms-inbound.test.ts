// handleInboundSms's order for a reminder's C or R (engine Task 30, fix round 1 M3): the reply is queued before the reminder is answered,
// so a failure while answering it never loses the reply event too.
import { expect, test, vi } from "vitest";
import { handleInboundSms } from "@/lib/connectors/sms-inbound";
import type { ScopedDb } from "@/lib/sync/scoped-db";

vi.mock("server-only", () => ({}));

function fakeDb(appointments: { data: unknown; error: { code: string } | null }) {
  const calls: string[] = [];
  const chain = (result: { data: unknown; error: unknown }) => {
    const c: Record<string, unknown> = {};
    for (const name of ["eq", "in", "gt", "order", "limit"]) c[name] = () => c;
    c.maybeSingle = async () => result;
    return c;
  };
  const db = {
    select: (table: string) => {
      calls.push(`select ${table}`);
      return chain(table === "contacts" ? { data: { id: 4, first_name: "Ana" }, error: null } : appointments);
    },
    insert: async (table: string) => {
      calls.push(`insert ${table}`);
      return { error: null };
    },
    update: () => {
      calls.push("update");
      const c = { eq: () => c, then: (resolve: (r: { error: null }) => unknown) => Promise.resolve(resolve({ error: null })) };
      return c;
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push(`rpc ${name} ${String(args.p_kind ?? "")}`.trim());
      return { data: 1, error: null };
    },
  };
  return { db: db as unknown as ScopedDb, calls };
}

const text = { provider: "twilio" as const, from: "+12125550188", body: "C", providerId: "SM1", receivedAt: new Date().toISOString() };
const client = { id: 3, name: "Northside", deleted: false };

test("a C whose appointment cannot be read still queued the reply first", async () => {
  const { db, calls } = fakeDb({ data: null, error: { code: "XX000" } });
  await expect(handleInboundSms(db, text, client)).rejects.toMatchObject({ code: "XX000" });
  expect(calls).toContain("rpc engine_event_add message.replied");
  expect(calls.indexOf("rpc engine_event_add message.replied")).toBeLessThan(calls.indexOf("select appointments"));
});

// Task R4c-2: a reply queues its conversation for Auto-pilot or auto-suggest (after the 60 s settle time [A]); never a reminder's C or R, nor
// a text a poll reads late; a failure to queue never fails the text
test("a fresh reply is queued for an AI reply; a C, a late text and a failed queue are not", async () => {
  const fresh = fakeDb({ data: null, error: null });
  await handleInboundSms(fresh.db, { ...text, body: "Should I clear space?" }, client);
  expect(fresh.calls).toContain("rpc ai_reply_queue_add");

  const reminder = fakeDb({ data: null, error: null });
  await handleInboundSms(reminder.db, text, client);
  expect(reminder.calls).not.toContain("rpc ai_reply_queue_add");

  const late = fakeDb({ data: null, error: null });
  await handleInboundSms(late.db, { ...text, body: "Hello?", receivedAt: new Date(Date.now() - 11 * 60_000).toISOString() }, client);
  expect(late.calls).not.toContain("rpc ai_reply_queue_add");

  const failing = fakeDb({ data: null, error: null });
  const rpc = (failing.db as unknown as { rpc: (name: string, args: Record<string, unknown>) => Promise<unknown> }).rpc;
  (failing.db as unknown as { rpc: unknown }).rpc = async (name: string, args: Record<string, unknown>) =>
    name === "ai_reply_queue_add" ? { data: null, error: { code: "XX000" } } : rpc(name, args);
  const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  await expect(handleInboundSms(failing.db, { ...text, body: "Hi" }, client)).resolves.toBe("reply");
  expect(logged).toHaveBeenCalledWith("inbound text: not queued for a reply", { code: "DB_XX000", clientId: 3 });
  logged.mockRestore();
});
