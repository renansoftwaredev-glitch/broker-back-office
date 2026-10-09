import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/anon", async () => {
  const { fake } = await import("./fake-supabase");
  return { createAnonSupabase: () => fake.client() };
});

import { recordProposalView } from "@/lib/actions/proposal-view";
import { fake } from "./fake-supabase";

const token = "Trifecta_proposal-link_fixture_token_000001";

beforeEach(() => {
  fake.reset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("recordProposalView never calls the database for a malformed token", async () => {
  for (const t of ["", "x".repeat(42), `${"x".repeat(42)}=`]) await recordProposalView(t);
  await recordProposalView(null as unknown as string);
  expect(fake.all("rpc.proposal_view")).toHaveLength(0);
});

test("recordProposalView records with p_record true and logs only the code on failure", async () => {
  fake.ok("rpc.proposal_view", { content: { v: 1 }, valid_until: "2026-11-08" });
  await expect(recordProposalView(token)).resolves.toBeUndefined();
  expect(fake.one("rpc.proposal_view").payload).toEqual({ p_token: token, p_record: true });

  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("rpc.proposal_view", { code: "57014", message: `canceling statement for ${token}` });
  await expect(recordProposalView(token)).resolves.toBeUndefined();
  expect(spy.mock.calls).toEqual([["could not record a proposal view", { code: "57014" }]]);
});
