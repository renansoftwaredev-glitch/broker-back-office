import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { setClientGrant } from "@/lib/actions/grants";
import { fake } from "./fake-supabase";

const S = "44444444-4444-4444-4444-444444444444";
const failure = (code: string) => ({ code, message: `raw database text for ${code}` });

beforeEach(() => {
  fake.reset();
});

test("sends the grant change for the session's client", async () => {
  expect(await setClientGrant({ client_id: 7, user_id: S, grant: "vault", on: true })).toEqual({ ok: true, data: { client_id: 7 } });
  expect(fake.one("rpc.grant_set").payload).toEqual({ p_client_id: 7, p_user_id: S, p_grant: "vault", p_on: true });
});

test("an unassigned person gets the Team page message", async () => {
  fake.fail("rpc.grant_set", failure("23503"));
  expect(await setClientGrant({ client_id: 7, user_id: S, grant: "money", on: true })).toEqual({
    ok: false,
    error: "Assign this person to the client on the Team page first.",
  });
});

test("an owner or admin gets the full-access message", async () => {
  fake.fail("rpc.grant_set", failure("22023"));
  expect(await setClientGrant({ client_id: 7, user_id: S, grant: "money", on: true })).toEqual({
    ok: false,
    error: "Owners and admins already have this access.",
  });
});

test("staff get the owners-and-admins message, never the database text", async () => {
  fake.fail("rpc.grant_set", failure("CR007"));
  expect(await setClientGrant({ client_id: 7, user_id: S, grant: "vault", on: false })).toEqual({ ok: false, error: "Only owners and admins can do this." });
});

test("a grant other than money or vault is refused before any call", async () => {
  const result = await setClientGrant({ client_id: 7, user_id: S, grant: "admin" as "money", on: true });
  expect(result).toMatchObject({ ok: false, fieldErrors: { grant: expect.any(String) } });
  expect(fake.calls).toEqual([]);
});
