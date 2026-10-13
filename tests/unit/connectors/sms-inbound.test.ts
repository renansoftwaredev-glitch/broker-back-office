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
