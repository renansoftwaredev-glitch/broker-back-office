// Grant platform Phase 5 Task 1: setApplicationLead checks its input before any query and says each database refusal in the house words,
// read by its code.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { setApplicationLead } from "@/lib/actions/grant-ops";
import { failure, fake } from "./fake-supabase";

const LEAD = "44444444-4444-4444-4444-444444444444";

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("grant_applications.select", { client_id: 7 });
});

test("setApplicationLead: a non-numeric id is the house invalid result, and nothing is asked of the database", async () => {
  expect(await setApplicationLead({ applicationId: "5" as unknown as number, userId: LEAD })).toMatchObject({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { applicationId: expect.any(String) },
  });
  expect(fake.all("rpc.grant_application_lead_set")).toHaveLength(0);
});

test("setApplicationLead: the database code is said in its words, whatever the text", async () => {
  fake.fail("rpc.grant_application_lead_set", failure("GR501", "any text"));
  expect(await setApplicationLead({ applicationId: 5, userId: LEAD })).toEqual({ ok: false, error: CODE_MESSAGES.GR501 });
  expect(CODE_MESSAGES.GR501).toBe("Choose a person who works on this customer's grants.");
  fake.fail("rpc.grant_application_lead_set", failure("GR004", "raw"));
  expect(await setApplicationLead({ applicationId: 5, userId: LEAD })).toEqual({ ok: false, error: CODE_MESSAGES.GR004 });
  fake.fail("rpc.grant_application_lead_set", failure("42501", "application not found"));
  expect(await setApplicationLead({ applicationId: 5, userId: LEAD })).toEqual({
    ok: false,
    error: "This grant application was not found. Open the workspace's applications again.",
  });
});

test("setApplicationLead: a lead set returns the application", async () => {
  fake.ok("rpc.grant_application_lead_set", null);
  expect(await setApplicationLead({ applicationId: 5, userId: LEAD })).toEqual({ ok: true, data: { application_id: 5 } });
  expect(fake.all("rpc.grant_application_lead_set")[0]?.payload).toEqual({ p_application_id: 5, p_user_id: LEAD });
});
