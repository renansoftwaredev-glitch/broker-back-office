import { beforeEach, expect, it, vi } from "vitest";

// Broker P0 Task 7: a signed-in member lands on the funding desk of the lowest-id funding client they reach, or on setup when there is none
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { getDeskPath } from "@/lib/broker/desk";
import { fake } from "../actions/fake-supabase";

beforeEach(() => fake.reset());

it("lands on the funding desk of the lowest-id funding client, deleted clients left out", async () => {
  fake.ok("clients.select", [{ id: 7, pack_key: "hvac" }, { id: 9, pack_key: "funding" }, { id: 12, pack_key: "funding" }]);
  expect(await getDeskPath()).toBe("/clients/9/funding");
  expect(fake.one("clients.select").filters).toEqual(expect.arrayContaining([["is", "deleted_at", null], ["order", "id"]]));
});

it("sends a copy with no funding client to setup", async () => {
  fake.ok("clients.select", [{ id: 7, pack_key: "hvac" }]);
  expect(await getDeskPath()).toBe("/clients/new");
  fake.ok("clients.select", []);
  expect(await getDeskPath()).toBe("/clients/new");
});

it("fails loudly when the clients cannot be read", async () => {
  fake.failOnce("clients.select", { code: "PGRST301" });
  await expect(getDeskPath()).rejects.toMatchObject({ code: "PGRST301" });
});
