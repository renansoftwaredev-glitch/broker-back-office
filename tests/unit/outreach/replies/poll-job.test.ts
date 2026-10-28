// Task R6d-1 (the plan's job table: poll, every 5 minutes; EN428 C13): the poll job reads each mailbox outreach_poll_due lists, through scopedDb
// for its client; one mailbox's failure is its own (logged by code, the next one read); the run stops at its deadline.
import { afterEach, expect, test, vi } from "vitest";

vi.mock("@/lib/outreach/replies/poll", () => ({ pollMailbox: vi.fn() }));

import { type Admin, JOBS } from "@/lib/outreach/jobs";
import { pollMailbox } from "@/lib/outreach/replies/poll";

afterEach(() => vi.mocked(pollMailbox).mockReset());

const adminWith = (rows: { client_id: number; mailbox_id: number }[]) => {
  const rpc = vi.fn(async () => ({ data: rows, error: null }));
  return { admin: { rpc, from: vi.fn() } as unknown as Admin, rpc };
};

test("due at every run: the database lists the mailboxes not read for 4.5 minutes", async () => {
  expect(await JOBS.poll!.due(new Date("2026-10-27T14:03:00Z"), {} as Admin)).toBe(true);
  const { admin, rpc } = adminWith([]);
  expect(await JOBS.poll!.run(admin, new Date("2026-10-27T14:03:00Z"), Date.now() + 60_000)).toEqual({ mailboxes: 0, read: 0, bounces: 0, stops: 0, failed: 0 });
  expect(rpc).toHaveBeenCalledWith("outreach_poll_due", { p_at: "2026-10-27T14:03:00.000Z" });
});

test("each mailbox is read for its own client; a failure is that mailbox's alone, logged by its code", async () => {
  const { admin } = adminWith([{ client_id: 7, mailbox_id: 1 }, { client_id: 7, mailbox_id: 2 }, { client_id: 8, mailbox_id: 3 }]);
  const { ProviderError } = await import("@/lib/automation/errors");
  vi.mocked(pollMailbox)
    .mockResolvedValueOnce({ read: 2, bounces: 1, stops: 1 })
    .mockRejectedValueOnce(new ProviderError("GMAIL_HTTP_500", 500, true, null))
    .mockResolvedValueOnce({ read: 1, bounces: 0, stops: 0 });
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const deadline = Date.now() + 60_000;
  expect(await JOBS.poll!.run(admin, new Date(), deadline)).toEqual({ mailboxes: 2, read: 3, bounces: 1, stops: 1, failed: 1 });
  expect(vi.mocked(pollMailbox).mock.calls.map((c) => c[1])).toEqual([1, 2, 3]);
  expect(vi.mocked(pollMailbox).mock.calls[2]![2]).toMatchObject({ deadline });
  expect(errors).toHaveBeenCalledWith("mailbox poll failed", { code: "GMAIL_HTTP_500", clientId: 7, mailboxId: 2 });
  errors.mockRestore();
});

test("past its deadline nothing more is read", async () => {
  const { admin } = adminWith([{ client_id: 7, mailbox_id: 1 }]);
  expect(await JOBS.poll!.run(admin, new Date(), Date.now() - 1)).toEqual({ mailboxes: 0, read: 0, bounces: 0, stops: 0, failed: 0 });
  expect(pollMailbox).not.toHaveBeenCalled();
});
