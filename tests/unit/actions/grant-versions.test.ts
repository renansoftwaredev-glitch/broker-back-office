// Grant platform Phase 5 (review T4 M3): registerVersion says each refusal in words that fit its path.
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => { throw new Error("the service role is not used on these paths"); } }));
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { registerVersion } from "@/lib/actions/grant-versions";
import { failure, fake } from "./fake-supabase";

const INPUT = { applicationId: 5, grantDocumentId: 9, source: "outside_upload" as const };

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("grant_applications.select", { client_id: 7 });
});

test("registerVersion: 55000 says the file is not stored, which covers a removed file as well as an unfinished upload", async () => {
  fake.fail("rpc.grant_version_begin", failure("55000", "raw"));
  expect(await registerVersion(INPUT)).toMatchObject({
    ok: false,
    fieldErrors: { grantDocumentId: "This file is not stored: its upload did not finish, or it was removed. Upload it again, then register it." },
  });
});

test("registerVersion: once the version exists, a failed read of it says to try again (GR503), not that it could not be read", async () => {
  fake.ok("rpc.grant_version_begin", 31);
  fake.fail("grant_application_versions.select", failure("XX000", "raw"));
  expect(await registerVersion(INPUT)).toEqual({ ok: false, error: CODE_MESSAGES.GR503 });
});
