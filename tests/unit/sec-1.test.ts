// Task SEC-1 (Rulings EN965, EN966): the app-side fixes of the security audit. Server actions run only for a full MFA session (aal2,
// from the session's verified claims), before anything else is read; the signing actions refuse a typed demo client first; logs carry
// error codes and ids, never a database's or provider's text.
import { beforeEach, expect, test, vi } from "vitest";
import { z } from "zod";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("@/lib/supabase/admin", async () => {
  const { fake } = await import("./actions/fake-supabase");
  return { createAdminSupabase: () => fake.client() };
});

import { begin, dbFailure } from "@/lib/actions/common";
import { replaceSigner, sendSigningAgain, voidSigning } from "@/lib/actions/signing";
import { logCode, ProviderError } from "@/lib/automation/errors";
import { DEMO_WORDS } from "@/lib/demo/words";
import { fake, failure } from "./actions/fake-supabase";

const MFA = "Sign in again with the code from your authenticator app, then try again.";

beforeEach(() => fake.reset());

test("an action needs a full MFA session: a password-only one is refused before anything is read", async () => {
  fake.aal = "aal1";
  await expect(begin(z.object({}), {})).rejects.toMatchObject({ result: { ok: false, error: MFA } });
  expect(fake.calls).toEqual([]);
  fake.user = null;
  await expect(begin(z.object({}), {})).rejects.toMatchObject({ result: { ok: false, error: "Sign in to continue." } });
  fake.reset();
  await expect(begin(z.object({ id: z.number() }), { id: 3 })).resolves.toMatchObject({ data: { id: 3 }, userId: "user-1" });
});

test("the signing actions refuse a typed demo client before anything else", async () => {
  fake.ok("rpc.client_is_demo", true);
  const refused = { ok: false, error: DEMO_WORDS.refused };
  expect(await sendSigningAgain({ client_id: 7, request_id: 3 })).toEqual(refused);
  expect(await voidSigning({ client_id: 7, request_id: 3, reason: "" })).toEqual(refused);
  expect(await replaceSigner({ client_id: 7, signer_id: 4, name: "Bo Lee", email: "bo@example.test", reason: "Moved on" })).toEqual(refused);
  expect(fake.calls.map((c) => c.key)).toEqual(["rpc.client_is_demo", "rpc.client_is_demo", "rpc.client_is_demo"]);
});

test("a database failure is logged by its code, never its text", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  dbFailure(failure("XX000", "duplicate key (ann@example.test)"), "save it");
  expect(JSON.stringify(log.mock.calls)).toContain("XX000");
  expect(JSON.stringify(log.mock.calls)).not.toContain("ann@example.test");
  log.mockRestore();
});

test("logCode: a code, never a message that could quote a row or a provider's reply", () => {
  expect(logCode({ code: "23505", message: "Key (email)=(ann@example.test) already exists." })).toBe("23505");
  expect(logCode(new ProviderError("TWILIO_21610", 400, true, null))).toBe("TWILIO_21610");
  expect(logCode(new Error("LINK_SECRET_MISSING"))).toBe("LINK_SECRET_MISSING"); // our own code-shaped message
  expect(logCode(new Error("connect ECONNREFUSED 10.0.0.1:5432 user ann@example.test"))).toBe("UNEXPECTED");
  expect(logCode(Object.assign(new Error("Could not read"), { code: 42 }))).toBe("UNEXPECTED");
  expect(logCode("text")).toBe("UNEXPECTED");
  expect(logCode(null)).toBe("UNEXPECTED");
});
