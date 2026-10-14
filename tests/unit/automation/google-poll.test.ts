// The Google connection's one poll (engine Task 31, polls.ts googlePoll): Calendar's part and the Business Profile part run each on their
// own. Fix round 1 (review M4): a database failure of the reviews part never costs Calendar the cursor it just reached; it is logged by
// code only. A failure that is the connection's (a token or permission Google stopped) still goes up, so the connection is marked.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const reviews = vi.hoisted(() => ({ fail: null as unknown }));
vi.mock("@/lib/connectors/google/gbp", () => ({
  pollReviews: async () => {
    if (reviews.fail) throw reviews.fail;
  },
}));

import { DbError, ProviderError } from "@/lib/automation/errors";
import { googlePoll, type PollContext } from "@/lib/automation/polls";
import { googleCalendarPoll } from "@/lib/connectors/google/calendar";

const ctx = { connection: { id: 41, client_id: 7, poll_cursor: "old" } } as unknown as PollContext;
let logged: unknown[][] = [];

beforeEach(() => {
  reviews.fail = null;
  logged = [];
  vi.spyOn(googleCalendarPoll, "run").mockResolvedValue({ cursor: "new" });
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void logged.push(args));
});
afterEach(() => vi.restoreAllMocks());

test("Calendar's new cursor is kept when the reviews part fails in the database, and the failure is logged by code", async () => {
  reviews.fail = new DbError("record the reviews", "40001");
  await expect(googlePoll.run(ctx)).resolves.toEqual({ cursor: "new" });
  expect(logged).toEqual([["engine: the reviews part of a Google poll failed", { code: "DB_40001", connectionId: 41, clientId: 7 }]]);
});

test("a failure that is the connection's still goes up", async () => {
  reviews.fail = new ProviderError("GOOGLE_AUTH_REVOKED", 401, false, null);
  await expect(googlePoll.run(ctx)).rejects.toMatchObject({ code: "GOOGLE_AUTH_REVOKED" });
});

test("Calendar's own failure is the poll's, after the reviews part ran", async () => {
  vi.mocked(googleCalendarPoll.run).mockRejectedValue(new ProviderError("CALENDAR_HTTP_500", 500, true, null));
  await expect(googlePoll.run(ctx)).rejects.toMatchObject({ code: "CALENDAR_HTTP_500" });
});
