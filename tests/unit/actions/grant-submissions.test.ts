// Grant platform Phase 5 Tasks 9 and 10: recordSubmission, recordFunderEvent, recordOutcome and recordCloseout check their input before any
// query, send what the database writer reads, and say each database refusal in the house words, read by its code.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { recordCloseout, recordFunderEvent, recordOutcome, recordSubmission } from "@/lib/actions/grant-submissions";
import { failure, fake } from "./fake-supabase";

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("grant_application_versions.select", { client_id: 7 });
  fake.ok("grant_submissions.select", { client_id: 7 });
  fake.ok("grant_applications.select", { client_id: 7 });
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
  // stage 2 (T9 M4): a withdrawn version is told so, not given the stage words
  fake.okOnce("grant_application_versions.select", { client_id: 7 });
  fake.okOnce("grant_application_versions.select", { status: "withdrawn" });
  fake.fail("rpc.grant_submission_record", failure("22023"));
  expect(await recordSubmission(SUBMISSION)).toEqual({ ok: false, error: expect.stringContaining("This version was withdrawn") });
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
  fake.fail("rpc.grant_funder_event_record", failure("GR519")); // stage 2 (T9 M3)
  expect(await recordFunderEvent(EVENT)).toMatchObject({ ok: false, fieldErrors: { followUpDueAt: CODE_MESSAGES.GR519 } });
});

const AWARD = {
  submissionId: 31,
  decision: "awarded" as const,
  decidedOn: "2026-11-12",
  noticeDocumentId: 12,
  amountAwarded: "150,000",
};

test("recordOutcome: bad input is refused before any query, the GR510 and GR511 rules included", async () => {
  expect(
    await recordOutcome({
      ...AWARD,
      submissionId: 0,
      decision: "won" as never,
      decidedOn: "2026-13-40",
      feedbackSummary: "x".repeat(4001),
      feedbackScoreText: "x".repeat(101),
    }),
  ).toMatchObject({
    ok: false,
    fieldErrors: {
      submissionId: expect.any(String),
      decision: expect.any(String),
      decidedOn: expect.any(String),
      feedbackSummary: expect.any(String),
      feedbackScoreText: expect.any(String),
    },
  });
  expect(await recordOutcome({ ...AWARD, periodStart: "2026-12-01", periodEnd: "2026-11-30" })).toMatchObject({
    ok: false,
    fieldErrors: { periodEnd: expect.stringContaining("before") },
  });
  expect(await recordOutcome({ ...AWARD, noticeDocumentId: null })).toMatchObject({ ok: false, fieldErrors: { noticeDocumentId: CODE_MESSAGES.GR510 } });
  expect(await recordOutcome({ ...AWARD, decision: "declined", noticeDocumentId: null })).toMatchObject({
    ok: false,
    fieldErrors: { noticeDocumentId: CODE_MESSAGES.GR510 },
  });
  expect(await recordOutcome({ ...AWARD, amountAwarded: "0" })).toMatchObject({ ok: false, fieldErrors: { amountAwarded: CODE_MESSAGES.GR511 } });
  expect(await recordOutcome({ ...AWARD, amountAwarded: " " })).toMatchObject({ ok: false, fieldErrors: { amountAwarded: CODE_MESSAGES.GR511 } });
  expect(await recordOutcome({ ...AWARD, supersedesId: 40, correctionNote: "Too short" })).toMatchObject({
    ok: false,
    fieldErrors: { correctionNote: expect.any(String) },
  });
  expect(await recordOutcome({ ...AWARD, supersedesId: 40 })).toMatchObject({ ok: false, fieldErrors: { correctionNote: expect.any(String) } });
  expect(fake.all("rpc.grant_outcome_record")).toHaveLength(0);
});

test("recordOutcome: sends the decision with dollars as cents, the score as text, and nulls for what is left out", async () => {
  fake.ok("rpc.grant_outcome_record", 51);
  expect(
    await recordOutcome({
      ...AWARD,
      awardNumber: " RBDG-2026-0042 ",
      periodStart: "2026-12-01",
      periodEnd: "2027-11-30",
      matchRequired: "$5,000",
      feedbackSummary: "  Strong local need.  ",
      feedbackScoreText: "82 of 100",
      feedbackDocumentId: 13,
    }),
  ).toEqual({ ok: true, data: { outcomeId: 51 } });
  // a withdrawal needs no notice; an amount on anything but an award is not sent
  expect(await recordOutcome({ submissionId: 31, decision: "withdrawn", decidedOn: "2026-11-12", amountAwarded: "100" })).toEqual({
    ok: true,
    data: { outcomeId: 51 },
  });
  expect(await recordOutcome({ ...AWARD, supersedesId: 50, correctionNote: " The letter says $140,000. " })).toEqual({ ok: true, data: { outcomeId: 51 } });
  expect(fake.all("rpc.grant_outcome_record").map((c) => c.payload)).toEqual([
    {
      p: {
        submission_id: 31, decision: "awarded", decided_on: "2026-11-12", notice_document_id: 12, amount_awarded_cents: 15_000_000,
        award_number: "RBDG-2026-0042", period_start: "2026-12-01", period_end: "2027-11-30", match_required_cents: 500_000,
        feedback_summary: "Strong local need.", feedback_score_text: "82 of 100", feedback_document_id: 13, supersedes_id: null, correction_note: null,
      },
    },
    {
      p: {
        submission_id: 31, decision: "withdrawn", decided_on: "2026-11-12", notice_document_id: null, amount_awarded_cents: null, award_number: null,
        period_start: null, period_end: null, match_required_cents: null, feedback_summary: null, feedback_score_text: null,
        feedback_document_id: null, supersedes_id: null, correction_note: null,
      },
    },
    {
      p: {
        submission_id: 31, decision: "awarded", decided_on: "2026-11-12", notice_document_id: 12, amount_awarded_cents: 15_000_000, award_number: null,
        period_start: null, period_end: null, match_required_cents: null, feedback_summary: null, feedback_score_text: null,
        feedback_document_id: null, supersedes_id: 50, correction_note: "The letter says $140,000.",
      },
    },
  ]);
});

test("recordOutcome: each refusal is said in its words, by its code", async () => {
  for (const code of ["GR004", "GR509", "GR510", "GR511", "GR014", "CR020"]) {
    fake.fail("rpc.grant_outcome_record", failure(code, "any text"));
    expect(await recordOutcome(AWARD)).toEqual({ ok: false, error: CODE_MESSAGES[code] });
  }
  fake.fail("rpc.grant_outcome_record", failure("42501"));
  expect(await recordOutcome(AWARD)).toEqual({ ok: false, error: expect.stringContaining("submission was not found") });
  fake.fail("rpc.grant_outcome_record", failure("22008"));
  expect(await recordOutcome(AWARD)).toMatchObject({ ok: false, fieldErrors: { decidedOn: expect.stringContaining("future") } });
  fake.fail("rpc.grant_outcome_record", failure("23503"));
  expect(await recordOutcome(AWARD)).toEqual({ ok: false, error: expect.stringContaining("grant documents") });
  fake.fail("rpc.grant_outcome_record", failure("55000"));
  expect(await recordOutcome(AWARD)).toEqual({ ok: false, error: expect.stringContaining("uploading") });
  fake.fail("rpc.grant_outcome_record", failure("P0002"));
  expect(await recordOutcome(AWARD)).toMatchObject({ ok: false, fieldErrors: { supersedesId: expect.stringContaining("current decision") } });
  fake.fail("rpc.grant_outcome_record", failure("22023"));
  expect(await recordOutcome(AWARD)).toEqual({ ok: false, error: expect.stringContaining("corrects") });
});

test("recordOutcome: a submission this person cannot read is not found, and nothing is written", async () => {
  fake.ok("grant_submissions.select", null);
  expect(await recordOutcome(AWARD)).toEqual({ ok: false, error: expect.stringContaining("submission was not found") });
  expect(fake.all("rpc.grant_outcome_record")).toHaveLength(0);
});

const CLOSEOUT = { applicationId: 21, finalReportOn: "2026-10-30" };

test("recordCloseout: bad input is refused before any query", async () => {
  expect(await recordCloseout({ applicationId: 0, finalReportOn: "2026-02-30", note: "Short" })).toMatchObject({
    ok: false,
    fieldErrors: { applicationId: expect.any(String), finalReportOn: expect.any(String), note: expect.any(String) },
  });
  expect(await recordCloseout({ applicationId: 21, finalReportOn: " ", closedOutOn: "" })).toMatchObject({
    ok: false,
    fieldErrors: { finalReportOn: expect.stringContaining("closeout date") },
  });
  expect(fake.all("rpc.grant_closeout_record")).toHaveLength(0);
});

test("recordCloseout: sends the dates and nulls for what is left out, and returns the closeout", async () => {
  fake.ok("rpc.grant_closeout_record", 61);
  expect(await recordCloseout(CLOSEOUT)).toEqual({ ok: true, data: { closeoutId: 61 } });
  expect(
    await recordCloseout({ applicationId: 21, closedOutOn: "2026-11-02", closeoutDocumentId: 14, note: "  The funder's closeout letter came today.  " }),
  ).toEqual({ ok: true, data: { closeoutId: 61 } });
  expect(fake.all("rpc.grant_closeout_record").map((c) => c.payload)).toEqual([
    { p: { application_id: 21, final_report_on: "2026-10-30", closed_out_on: null, closeout_document_id: null, note: null } },
    {
      p: {
        application_id: 21, final_report_on: null, closed_out_on: "2026-11-02", closeout_document_id: 14,
        note: "The funder's closeout letter came today.",
      },
    },
  ]);
});

test("recordCloseout: each refusal is said in its words, by its code", async () => {
  for (const code of ["GR004", "GR014", "GR517", "CR020"]) {
    fake.fail("rpc.grant_closeout_record", failure(code, "any text"));
    expect(await recordCloseout(CLOSEOUT)).toEqual({ ok: false, error: CODE_MESSAGES[code] });
  }
  expect(CODE_MESSAGES.GR517).toBe("A closeout needs the award recorded first.");
  fake.fail("rpc.grant_closeout_record", failure("42501"));
  expect(await recordCloseout(CLOSEOUT)).toEqual({ ok: false, error: expect.stringContaining("application was not found") });
  fake.fail("rpc.grant_closeout_record", failure("22008"));
  expect(await recordCloseout(CLOSEOUT)).toEqual({ ok: false, error: expect.stringContaining("future") });
  fake.fail("rpc.grant_closeout_record", failure("23503"));
  expect(await recordCloseout(CLOSEOUT)).toMatchObject({ ok: false, fieldErrors: { closeoutDocumentId: expect.any(String) } });
  fake.fail("rpc.grant_closeout_record", failure("55000"));
  expect(await recordCloseout(CLOSEOUT)).toMatchObject({ ok: false, fieldErrors: { closeoutDocumentId: expect.stringContaining("uploading") } });
});

test("recordCloseout: an application this person cannot read is not found, and nothing is written", async () => {
  fake.ok("grant_applications.select", null);
  expect(await recordCloseout(CLOSEOUT)).toEqual({ ok: false, error: expect.stringContaining("application was not found") });
  expect(fake.all("rpc.grant_closeout_record")).toHaveLength(0);
});
