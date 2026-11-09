import { expect, test } from "vitest";
import { figuresWaitingFrom } from "@/lib/funding/hq";

// Task F1-3b (funding spec §17.6, F1-10's card): Funding HQ's "numbers waiting to be confirmed", the data only. A deal waits while it has a
// saved statement read and fewer than its six numbers were confirmed since its newest read was saved or discarded.

const read = (opportunity_id: number, read_at: string, over: Partial<{ status: string; discarded_at: string | null; name: string }> = {}) => ({
  opportunity_id,
  name: `Deal ${opportunity_id}`,
  status: "read",
  read_at,
  discarded_at: null,
  ...over,
});
const confirmed = (opportunity_id: number, confirmed_at: string, times = 1) => Array.from({ length: times }, () => ({ opportunity_id, confirmed_at }));

test("a deal with a saved read and nothing confirmed waits for all six numbers", () => {
  expect(figuresWaitingFrom([read(1, "2026-11-02T10:00:00+00:00")], [])).toEqual([{ opportunity_id: 1, name: "Deal 1", waiting: 6, since: "2026-11-02T10:00:00+00:00" }]);
});

test("numbers confirmed after the newest read count; all six confirmed: not waiting", () => {
  const reads = [read(1, "2026-11-02T10:00:00+00:00"), read(1, "2026-11-03T10:00:00+00:00")];
  expect(figuresWaitingFrom(reads, confirmed(1, "2026-11-03T11:00:00+00:00", 4))).toEqual([{ opportunity_id: 1, name: "Deal 1", waiting: 2, since: "2026-11-03T10:00:00+00:00" }]);
  expect(figuresWaitingFrom(reads, confirmed(1, "2026-11-03T11:00:00+00:00", 6))).toEqual([]);
});

test("a newer read or a discard after the confirms makes the deal wait again", () => {
  const confirms = confirmed(1, "2026-11-03T11:00:00+00:00", 6);
  expect(figuresWaitingFrom([read(1, "2026-11-02T10:00:00+00:00"), read(1, "2026-11-04T10:00:00+00:00")], confirms)).toMatchObject([{ waiting: 6 }]);
  const discarded = read(1, "2026-11-02T09:00:00+00:00", { status: "discarded", discarded_at: "2026-11-05T08:00:00+00:00" });
  expect(figuresWaitingFrom([read(1, "2026-11-02T10:00:00+00:00"), discarded], confirms)).toEqual([
    { opportunity_id: 1, name: "Deal 1", waiting: 6, since: "2026-11-05T08:00:00+00:00" },
  ]);
});

test("a deal whose reads are all discarded has nothing to confirm; the oldest wait comes first", () => {
  const gone = read(2, "2026-11-01T10:00:00+00:00", { status: "discarded", discarded_at: "2026-11-02T10:00:00+00:00" });
  expect(figuresWaitingFrom([read(3, "2026-11-06T10:00:00+00:00"), gone, read(1, "2026-11-04T10:00:00+00:00")], []).map((d) => d.opportunity_id)).toEqual([1, 3]);
});
