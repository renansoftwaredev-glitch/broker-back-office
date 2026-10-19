import { expect, test } from "vitest";
import { type BulkItem, bulkCounts, bulkItemState } from "@/lib/signing/bulk";
import { handoffWords, signingState } from "@/lib/signing/state";

// Task 87: a bulk send's progress in words (each contact's status, the groups the progress bar counts) and a hand-off in the history.
const NOW = Date.parse("2026-10-14T15:00:00Z");
const item = (over: Partial<BulkItem> = {}): BulkItem => ({
  id: 1,
  contact_id: 7,
  contact: "Ann Lee",
  status: "queued",
  reason: null,
  not_before: "2026-10-14T14:00:00Z",
  request_id: null,
  request_status: null,
  email: null,
  ...over,
});
const made = (email: BulkItem["email"], request_status = "sent") => item({ status: "made", request_id: 9, request_status, email });

test("each contact's status reads in words, in the group the progress bar counts", () => {
  expect(bulkItemState(item(), NOW)).toEqual({ group: "queued", words: "Waiting to go", why: null, at: null });
  expect(bulkItemState(item({ not_before: "2026-10-15T14:00:00Z", reason: "SEND_WINDOW" }), NOW)).toEqual({
    group: "window",
    words: "Waiting for the send window",
    why: "Outside this send's hours",
    at: "2026-10-15T14:00:00Z",
  });
  expect(bulkItemState(item({ not_before: "2026-10-15T14:00:00Z", reason: "CLOSED_DAY" }), NOW).why).toBe("The business is closed that day");
  expect(bulkItemState(item({ status: "skipped", reason: "NO_EMAIL" }), NOW)).toMatchObject({ group: "skipped", words: "Skipped", why: "They have no email address" });
  expect(bulkItemState(item({ status: "skipped", reason: "DUPLICATE" }), NOW).why).toBe("They already have this document open");
  expect(bulkItemState(item({ status: "failed", reason: "OPTED_OUT" }), NOW)).toMatchObject({ group: "failed", words: "Not sent", why: "They opted out" });
  expect(bulkItemState(item({ status: "failed", reason: "INTERRUPTED" }), NOW).group).toBe("failed");
  // made: the request's email
  expect(bulkItemState(made(null), NOW)).toMatchObject({ group: "queued", words: "Sending" });
  expect(bulkItemState(made({ emailed: true, last_kind: "email_sent", last_code: null, last_decision: null }), NOW)).toMatchObject({ group: "sent", words: "Sent" });
  expect(bulkItemState(made({ emailed: false, last_kind: "email_blocked", last_code: "CLOSED_DAY", last_decision: "hold" }), NOW)).toMatchObject({ group: "window", words: "Waiting for the send window" });
  expect(bulkItemState(made({ emailed: false, last_kind: "email_blocked", last_code: "OPTED_OUT", last_decision: "block" }), NOW)).toMatchObject({ group: "failed", words: "Not sent", why: "They opted out" });
  expect(bulkItemState(made({ emailed: false, last_kind: "email_unknown", last_code: "OUTCOME_UNKNOWN", last_decision: null }), NOW)).toMatchObject({ group: "failed", words: "Not known whether it went" });
  // after it went, the request's own outcome
  expect(bulkItemState(made({ emailed: true, last_kind: "email_sent", last_code: null, last_decision: null }, "signed"), NOW)).toMatchObject({ group: "sent", words: "Signed" });
  expect(bulkItemState(made({ emailed: true, last_kind: "email_sent", last_code: null, last_decision: null }, "declined"), NOW)).toMatchObject({ group: "sent", words: "Declined" });
});

test("the progress counts every item once", () => {
  const items = [item(), item({ status: "skipped", reason: "NO_EMAIL" }), made({ emailed: true, last_kind: "email_sent", last_code: null, last_decision: null }), item({ status: "failed", reason: "DEMO" })];
  expect(bulkCounts(items, NOW)).toEqual({ sent: 1, window: 0, queued: 1, failed: 1, skipped: 1 });
});

test("a hand-off reads who handed it to whom and why", () => {
  expect(handoffWords({ by: "signer", by_name: "Robin Signer", to_name: "Jo Lane", to_email: "jo@example.com", reason: "Jo signs for us" })).toBe(
    "Robin Signer handed it to Jo Lane (jo@example.com): Jo signs for us",
  );
  expect(handoffWords({ by: "sender", by_name: "Mia Owner", from_name: "Bo Boss", to_name: "Cy Dale", to_email: "cy@example.com", reason: "Bo left" })).toBe(
    "Mia Owner replaced Bo Boss with Cy Dale (cy@example.com): Bo left",
  );
  expect(handoffWords("not a detail")).toBe("Handed to someone else");
});

test("a contact that will not be tried again never reads 'so it tries again'; one on hold still does (C142 a)", () => {
  expect(bulkItemState(item({ status: "failed", reason: "DB_40001" }), NOW).why).toBe("The database was busy");
  expect(bulkItemState(item({ status: "skipped", reason: "GHL_UNREACHABLE" }), NOW).why).toBe("GoHighLevel could not be reached");
  expect(bulkItemState(made({ emailed: false, last_kind: "email_blocked", last_code: "DB_40001", last_decision: "block" }), NOW).why).toBe("The database was busy");
  expect(bulkItemState(made({ emailed: false, last_kind: "email_blocked", last_code: "DB_40001", last_decision: "hold" }), NOW).why).toBe(
    "The database was busy, so it tries again. It is tried again within the hour.",
  );
  const blocked = { emailed: false, last_kind: "email_blocked", last_code: "DB_40001" };
  expect(signingState("sent", { ...blocked, last_decision: "block" }).words).toBe("Not sent yet: the database was busy. It is not tried again until you send it again.");
  expect(signingState("sent", { ...blocked, last_decision: "hold" }).words).toBe("Not sent yet: the database was busy, so it tries again");
});
