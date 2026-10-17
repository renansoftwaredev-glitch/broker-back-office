import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type LiveChange, type LiveClient, watchConversations } from "@/components/conversations/live";

// Task R4a-3 fix round 1 (review I-3): the inbox's Realtime subscription against a fake client and channel. The member's token is set
// before joining; every time the database confirms the subscription (the first join and each rejoin after a reconnect) the list reads
// everything once, because what changed while it was not listening was never heard; changes within 500 ms come as one batch; a failed
// subscription or a missing session stays silent; stopping removes the channel and nothing is heard after.

type Handler = (payload: unknown) => void;
function fakeClient({ session = true, failSession = false } = {}) {
  const handlers: Record<string, Handler> = {};
  let status: ((s: string) => void) | null = null;
  const order: string[] = [];
  const channel = {
    on(type: string, filter: unknown, cb: Handler) {
      handlers[type] = cb;
      if (type === "postgres_changes") order.push(`listen ${JSON.stringify(filter)}`);
      return channel;
    },
    subscribe(cb: (s: string) => void) {
      status = cb;
      order.push("subscribe");
      return channel;
    },
  };
  const client = {
    auth: {
      getSession: vi.fn(async () => {
        if (failSession) throw new Error("offline");
        return { data: { session: session ? { access_token: "member-token" } : null } };
      }),
    },
    realtime: { setAuth: vi.fn(async (token: string) => void order.push(`token ${token}`)) },
    channel: vi.fn((name: string) => {
      order.push(`channel ${name}`);
      return channel;
    }),
    removeChannel: vi.fn(async () => "ok"),
  };
  return {
    client: client as typeof client & LiveClient, // the fake's loose handler types, for the subscription's narrow ones
    order,
    system: (payload: { extension?: string; status?: string }) => handlers.system!(payload),
    change: (row: Record<string, unknown>) => handlers.postgres_changes!({ new: row }),
    status: (s: string) => status!(s),
  };
}
const row = (id: number) => ({ id, unread: 1, last_at: "2026-10-17T12:00:00Z", inbound_seq: 1, preview: "Hi", archived_at: null });
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

test("joins the client's channel with the member's token, filtered to that client", async () => {
  const fake = fakeClient();
  watchConversations(fake.client, 7, { changed: vi.fn(), live: vi.fn() });
  await settle();
  expect(fake.order).toEqual([
    "token member-token",
    "channel inbox:7",
    `listen {"event":"*","schema":"public","table":"conversations","filter":"client_id=eq.7"}`,
    "subscribe",
  ]);
});

test("each confirmation (the first join and every rejoin) reads everything once; an error in between says not live", async () => {
  const fake = fakeClient();
  const changed = vi.fn<(c: LiveChange) => void>();
  const live = vi.fn<(on: boolean) => void>();
  watchConversations(fake.client, 7, { changed, live });
  await settle();
  fake.system({ extension: "postgres_changes", status: "ok" });
  expect(changed.mock.calls).toEqual([["all"]]);
  expect(live).toHaveBeenLastCalledWith(true);
  fake.status("CHANNEL_ERROR"); // the socket dropped
  expect(live).toHaveBeenLastCalledWith(false);
  fake.status("SUBSCRIBED");
  fake.system({ extension: "postgres_changes", status: "ok" }); // rejoined: changes made meanwhile were never heard
  expect(changed.mock.calls).toEqual([["all"], ["all"]]);
  expect(live).toHaveBeenLastCalledWith(true);
  fake.system({ extension: "postgres_changes", status: "error" });
  expect(live).toHaveBeenLastCalledWith(false);
  expect(changed).toHaveBeenCalledTimes(2);
  fake.system({ extension: "broadcast", status: "ok" }); // another extension's message
  expect(changed).toHaveBeenCalledTimes(2);
});

test("changes within 500 ms come as one batch", async () => {
  const fake = fakeClient();
  const changed = vi.fn<(c: LiveChange) => void>();
  watchConversations(fake.client, 7, { changed, live: vi.fn() });
  await settle();
  fake.change(row(1));
  fake.change(row(2));
  await vi.advanceTimersByTimeAsync(499);
  expect(changed).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(changed.mock.calls).toEqual([[[row(1), row(2)]]]);
  fake.change(row(3));
  await vi.advanceTimersByTimeAsync(500);
  expect(changed.mock.calls.at(-1)).toEqual([[row(3)]]);
});

test("no session, or a failure to read it: no channel and nothing thrown", async () => {
  for (const options of [{ session: false }, { failSession: true }]) {
    const fake = fakeClient(options);
    const changed = vi.fn();
    expect(() => watchConversations(fake.client, 7, { changed, live: vi.fn() })).not.toThrow();
    await settle();
    expect(fake.client.channel).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  }
});

test("stopping removes the channel; nothing is heard after, and stopping before the join never joins", async () => {
  const fake = fakeClient();
  const changed = vi.fn();
  const stop = watchConversations(fake.client, 7, { changed, live: vi.fn() });
  await settle();
  fake.change(row(1));
  stop();
  expect(fake.client.removeChannel).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1000);
  fake.system({ extension: "postgres_changes", status: "ok" });
  expect(changed).not.toHaveBeenCalled();

  const early = fakeClient();
  watchConversations(early.client, 7, { changed: vi.fn(), live: vi.fn() })();
  await settle();
  expect(early.client.channel).not.toHaveBeenCalled();
});
