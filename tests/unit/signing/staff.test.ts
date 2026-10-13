import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("@/lib/supabase/admin", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createAdminSupabase: () => fake.client() };
});

import { SendForSignatureForm } from "@/components/send-for-signature-form";
import { startInPerson } from "@/lib/actions/signing";
import { fake } from "../actions/fake-supabase";

// Task 85a fix round 1: the staff side's in-person start (M1) and the send form for a contact with no email (M10).
const M = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  fake.reset();
  fake.user = { id: M };
  fake.ok("clients.select", { id: 7, name: "Bright Plumbing", pack_key: "hvac", timezone: "America/Chicago" });
});

test("a failed in-person issue clears the session the member started, and the token goes to that member only", async () => {
  fake.ok("rpc.signing_in_person_start", "2026-10-13T16:00:00Z");
  fake.fail("rpc.signing_in_person_issue", { code: "22023" });
  fake.ok("rpc.signing_in_person_cancel", null);
  const result = await startInPerson({ client_id: 7, signer_id: 3 });
  expect(result.ok).toBe(false);
  expect(fake.all("rpc.signing_in_person_issue")[0]!.payload).toMatchObject({ p_client_id: 7, p_signer_id: 3, p_actor: M });
  expect(fake.all("rpc.signing_in_person_cancel")[0]!.payload).toEqual({ p_client_id: 7, p_signer_id: 3, p_actor: M });
});

test("the send form shows for a contact with no email, with a team member signing first", () => {
  const html = renderToStaticMarkup(
    createElement(SendForSignatureForm, {
      clientId: 7,
      contactId: 5,
      contact: { name: "Nob", email: null },
      deals: [],
      dealId: null,
      contracts: [],
      excluded: [],
      team: [{ userId: M, email: "mia@example.com" }],
    }),
  );
  expect(html).toContain("Send for signature");
  expect(html).toMatch(/<option value="contact" disabled="">This contact \(Nob\) has no email address<\/option>/);
  expect(html).toMatch(new RegExp(`<option value="user:${M}" selected="">Team member: mia@example.com</option>`));
});
