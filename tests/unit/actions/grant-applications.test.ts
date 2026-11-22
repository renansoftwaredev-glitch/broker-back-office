// Grant intelligence fix wave C (controller addition 1): startApplication and withdrawApplication read each database refusal by its code
// (SQLSTATE or GR code), never by its message text. A changed message changes nothing the person reads.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));
vi.mock("@/lib/grants/check-service", () => ({ runCheck: vi.fn() }));
vi.mock("@/lib/grants/jobs/queue", () => ({ enqueueGrantJob: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: vi.fn() }));
vi.mock("@/lib/grants/assess/run", () => ({ runAssessment: vi.fn() }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { startApplication, withdrawApplication } from "@/lib/actions/grant-applications";
import { runAssessment } from "@/lib/grants/assess/run";
import { runCheck } from "@/lib/grants/check-service";
import { enqueueGrantJob } from "@/lib/grants/jobs/queue";
import { failure, fake } from "./fake-supabase";

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("grant_workspaces.select", { client_id: 7 });
  fake.ok("grant_applications.select", { client_id: 7 });
});

test("startApplication: a grant the agency does not read is GR021, a workspace it does not reach 42501, whatever the text", async () => {
  fake.fail("rpc.grant_application_start", failure("GR021", "any text"));
  expect(await startApplication({ workspace_id: 3, opportunity_id: 4 })).toEqual({ ok: false, error: "This grant was not found. Open the Grant Finder again." });
  fake.fail("rpc.grant_application_start", failure("42501", "grant not found"));
  expect(await startApplication({ workspace_id: 3, opportunity_id: 4 })).toEqual({ ok: false, error: "This grant workspace was not found. Open Grant customers again." });
  fake.fail("rpc.grant_application_start", failure("GR006", "raw"));
  expect(await startApplication({ workspace_id: 3, opportunity_id: 4 })).toEqual({ ok: false, error: CODE_MESSAGES.GR006 });
});

test("withdrawApplication: a refused note is GR022, an ended application 22023, whatever the text", async () => {
  fake.fail("rpc.grant_application_withdraw", failure("GR022", "any text"));
  expect(await withdrawApplication({ application_id: 5, note: "Not a fit" })).toMatchObject({ ok: false, fieldErrors: { note: "Say why in up to 500 characters, with no ID or card number." } });
  fake.fail("rpc.grant_application_withdraw", failure("22023", "Say why the customer is withdrawing, in up to 500 characters and with no ID or card number."));
  expect(await withdrawApplication({ application_id: 5, note: "Not a fit" })).toEqual({ ok: false, error: "This application has ended, so it cannot be withdrawn." });
  fake.fail("rpc.grant_application_withdraw", failure("42501", "raw"));
  expect(await withdrawApplication({ application_id: 5, note: "Not a fit" })).toEqual({ ok: false, error: "This grant application was not found. Open the workspace's applications again." });
});

// Task 31 fix round 1 (I-1, ruling T31-a): every check startApplication saves is assessed. When the assessment fails, the check stands: the
// result is still the check's, the application's re-check is queued (it assesses again), and the log holds the code only.
test("startApplication: an assessment that fails queues the application's re-check and still returns the check", async () => {
  fake.ok("rpc.grant_application_start", 11);
  vi.mocked(runCheck).mockResolvedValue({ checkId: 90, decision: "needs_verification" });
  vi.mocked(runAssessment).mockRejectedValue(new Error("Could not save the assessment (database error 57014)"));
  vi.mocked(enqueueGrantJob).mockResolvedValue(undefined as never);
  expect(await startApplication({ workspace_id: 3, opportunity_id: 4 })).toEqual({ ok: true, data: { application_id: 11, decision: "needs_verification" } });
  expect(runAssessment).toHaveBeenCalledWith(undefined, 11); // the service-role client createAdminSupabase gives (mocked here)
  expect(enqueueGrantJob).toHaveBeenCalledWith(undefined, {
    kind: "recheck", payload: { application_id: 11, trigger: "manual" }, clientId: 7, dedupeKey: "recheck:application:11",
  });
  expect(console.error).toHaveBeenCalledWith("could not assess a grant application", { applicationId: 11, code: "DB_57014" });
  // the re-check cannot be queued either: the check still stands, and both codes are logged
  vi.mocked(enqueueGrantJob).mockRejectedValue(new Error("Could not queue the grant job (database error 08006)"));
  expect(await startApplication({ workspace_id: 3, opportunity_id: 4 })).toEqual({ ok: true, data: { application_id: 11, decision: "needs_verification" } });
  expect(console.error).toHaveBeenCalledWith("could not queue a grant re-check", { applicationId: 11, code: "DB_08006" });
});
