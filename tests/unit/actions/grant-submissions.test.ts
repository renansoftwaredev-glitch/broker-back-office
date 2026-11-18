// Grant platform Phase 5 Task 9: recordSubmission and recordFunderEvent check their input before any query, send what the database writer
// reads, and say each database refusal in the house words, read by its code.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { recordFunderEvent, recordSubmission } from "@/lib/actions/grant-submissions";
import { failure, fake } from "./fake-supabase";

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("grant_application_versions.select", { client_id: 7 });
  fake.ok("grant_submissions.select", { client_id: 7 });
});

const SUBMISSION = {
  versionId: 5,
  submittedAt: "2026-11-10T21:58:00Z",
  submittedTz: "America/New_York",
  submittedByName: " Dana Xylo ",
  channel: "grants_gov" as const,
  confirmationNumber: "GRANT12345678",
};

test("recordSubmission: bad input is refused before any query, the GR508 rule included", async () => {
  expect(
    await recordSubmission({
      ...SUBMISSION,
      versionId: "5" as unknown as number,
      channel: "fax" as never,
      submittedAt: "2026-11-10T21:58",
      submittedByName: " ",
      requestedAmount: "0",
    }),
  ).toMatchObject({
    ok: false,
    fieldErrors: {
      versionId: expect.any(String),
      channel: expect.any(String),
      submittedAt: expect.any(String),
      submittedByName: expect.any(String),
      requestedAmount: expect.any(String),
    },
  });
  expect(await recordSubmission({ ...SUBMISSION, submittedAt: new Date(Date.now() + 86_400_000).toISOString() })).toMatchObject({
    ok: false,
    fieldErrors: { submittedAt: expect.stringContaining("future") },
  });
  expect(await recordSubmission({ ...SUBMISSION, confirmationNumber: "  " })).toMatchObject({
    ok: false,
    fieldErrors: { confirmationNumber: CODE_MESSAGES.GR508 },
  });
  expect(fake.all("rpc.grant_submission_record")).toHaveLength(0);
});

test("recordSubmission: sends the trimmed text, dollars as cents and nulls for what is left out, and returns the submission", async () => {
  fake.ok("rpc.grant_submission_record", 31);
  expect(await recordSubmission({ ...SUBMISSION, requestedAmount: "$250,000", note: "  Dana sent the receipt by email.  " })).toEqual({
    ok: true,
    data: { submissionId: 31 },
  });
  expect(await recordSubmission({ ...SUBMISSION, confirmationNumber: null, confirmationDocumentId: 12, supersedesId: 30 })).toEqual({
    ok: true,
    data: { submissionId: 31 },
  });
  expect(fake.all("rpc.grant_submission_record").map((c) => c.payload)).toEqual([
    {
      p: {
        version_id: 5, submitted_at: "2026-11-10T21:58:00Z", submitted_tz: "America/New_York", submitted_by_name: "Dana Xylo", channel: "grants_gov",
        confirmation_number: "GRANT12345678", confirmation_document_id: null, requested_cents: 25_000_000, supersedes_id: null,
        note: "Dana sent the receipt by email.",
      },
    },
    {
      p: {
        version_id: 5, submitted_at: "2026-11-10T21:58:00Z", submitted_tz: "America/New_York", submitted_by_name: "Dana Xylo", channel: "grants_gov",
        confirmation_number: null, confirmation_document_id: 12, requested_cents: null, supersedes_id: 30, note: null,
      },
    },
  ]);
});

test("recordSubmission: each refusal is said in its words, by its code", async () => {
  for (const code of ["GR505", "GR508", "GR504", "GR513", "GR014", "CR020"]) {
    fake.fail("rpc.grant_submission_record", failure(code, "any text"));
    expect(await recordSubmission(SUBMISSION)).toEqual({ ok: false, error: CODE_MESSAGES[code] });
  }
  expect(CODE_MESSAGES.GR505).toBe("The client must approve this exact version in writing before it can be submitted.");
  fake.fail("rpc.grant_submission_record", failure("42501"));
  expect(await recordSubmission(SUBMISSION)).toEqual({ ok: false, error: expect.stringContaining("version was not found") });
  fake.fail("rpc.grant_submission_record", failure("22008"));
  expect(await recordSubmission(SUBMISSION)).toMatchObject({ ok: false, fieldErrors: { submittedAt: expect.stringContaining("approved") } });
  fake.fail("rpc.grant_submission_record", failure("23503"));
  expect(await recordSubmission(SUBMISSION)).toMatchObject({ ok: false, fieldErrors: { confirmationDocumentId: expect.any(String) } });
  fake.fail("rpc.grant_submission_record", failure("55000"));
  expect(await recordSubmission(SUBMISSION)).toMatchObject({ ok: false, fieldErrors: { confirmationDocumentId: expect.stringContaining("uploading") } });
  fake.fail("rpc.grant_submission_record", failure("P0002"));
  expect(await recordSubmission(SUBMISSION)).toMatchObject({ ok: false, fieldErrors: { supersedesId: expect.stringContaining("newest") } });
  fake.fail("rpc.grant_submission_record", failure("22023"));
  expect(await recordSubmission(SUBMISSION)).toEqual({ ok: false, error: expect.stringContaining("ready to submit") });
});

test("recordSubmission: a version this person cannot read is not found, and nothing is written", async () => {
  fake.ok("grant_application_versions.select", null);
  expect(await recordSubmission(SUBMISSION)).toEqual({ ok: false, error: expect.stringContaining("version was not found") });
  expect(fake.all("rpc.grant_submission_record")).toHaveLength(0);
});

const EVENT = {
  submissionId: 31,
  kind: "information_requested" as const,
  occurredAt: "2026-11-12T15:00:00Z",
  occurredTz: "America/New_York",
  channel: "email" as const,
};

test("recordFunderEvent: bad input is refused before any query", async () => {
  expect(
    await recordFunderEvent({
      ...EVENT,
      submissionId: 0,
      kind: "won" as never,
      channel: "fax" as never,
      occurredTz: "Mars/Base",
      summary: "x".repeat(1001),
      followUpDueAt: "2026-11-20",
    }),
  ).toMatchObject({
    ok: false,
    fieldErrors: {
      submissionId: expect.any(String),
      kind: expect.any(String),
      channel: expect.any(String),
      occurredTz: expect.any(String),
      summary: expect.any(String),
      followUpDueAt: expect.any(String),
    },
  });
  expect(await recordFunderEvent({ ...EVENT, occurredAt: new Date(Date.now() + 86_400_000).toISOString() })).toMatchObject({
    ok: false,
    fieldErrors: { occurredAt: expect.stringContaining("future") },
  });
  expect(fake.all("rpc.grant_funder_event_record")).toHaveLength(0);
});

test("recordFunderEvent: sends the update with its follow-up date and returns it", async () => {
  fake.ok("rpc.grant_funder_event_record", 44);
  expect(
    await recordFunderEvent({ ...EVENT, summary: " The funder asks for the balance sheet. ", documentId: 9, followUpDueAt: "2026-11-20T22:00:00Z" }),
  ).toEqual({ ok: true, data: { eventId: 44 } });
  expect(await recordFunderEvent({ ...EVENT, kind: "rejected_technical", summary: "  " })).toEqual({ ok: true, data: { eventId: 44 } });
  expect(fake.all("rpc.grant_funder_event_record").map((c) => c.payload)).toEqual([
    {
      p: {
        submission_id: 31, kind: "information_requested", occurred_at: "2026-11-12T15:00:00Z", occurred_tz: "America/New_York", channel: "email",
        summary: "The funder asks for the balance sheet.", document_id: 9, follow_up_due_at: "2026-11-20T22:00:00Z",
      },
    },
    {
      p: {
        submission_id: 31, kind: "rejected_technical", occurred_at: "2026-11-12T15:00:00Z", occurred_tz: "America/New_York", channel: "email",
        summary: null, document_id: null, follow_up_due_at: null,
      },
    },
  ]);
});

test("recordFunderEvent: each refusal is said in its words, by its code", async () => {
  for (const code of ["GR014", "CR020"]) {
    fake.fail("rpc.grant_funder_event_record", failure(code, "any text"));
    expect(await recordFunderEvent(EVENT)).toEqual({ ok: false, error: CODE_MESSAGES[code] });
  }
  fake.fail("rpc.grant_funder_event_record", failure("42501"));
  expect(await recordFunderEvent(EVENT)).toEqual({ ok: false, error: expect.stringContaining("submission was not found") });
  fake.fail("rpc.grant_funder_event_record", failure("23503"));
  expect(await recordFunderEvent(EVENT)).toMatchObject({ ok: false, fieldErrors: { documentId: expect.any(String) } });
  fake.fail("rpc.grant_funder_event_record", failure("55000"));
  expect(await recordFunderEvent(EVENT)).toMatchObject({ ok: false, fieldErrors: { documentId: expect.stringContaining("uploading") } });
  fake.fail("rpc.grant_funder_event_record", failure("P0002"));
  expect(await recordFunderEvent(EVENT)).toEqual({ ok: false, error: expect.stringContaining("no primary contact") });
  fake.fail("rpc.grant_funder_event_record", failure("22023"));
  expect(await recordFunderEvent(EVENT)).toEqual({ ok: false, error: expect.stringContaining("newest submission") });
});
