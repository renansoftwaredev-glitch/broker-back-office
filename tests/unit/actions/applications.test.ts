import { randomBytes } from "node:crypto";
import { beforeEach, expect, test, vi } from "vitest";

process.env.VAULT_KEK_V1 ??= randomBytes(32).toString("base64"); // FC7: this run's own KEK

// Task F1-2d fix round 1 (EN674 M2): the staff send stores the composed PDF only when nothing is reused (hash first); when a reuse turns up
// after it was stored (two presses at once), the stored PDF goes again, so no contract is left in the vault that no request uses. The
// member's session and the service role are the same fake; Storage is a stand-in that records what it is given.
const storage = vi.hoisted(() => ({ uploaded: [] as string[], removed: [] as string[][] }));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("@/lib/supabase/admin", async () => {
  const { fake } = await import("./fake-supabase");
  return {
    createAdminSupabase: () => ({
      ...fake.client(),
      storage: { from: () => ({ upload: async (path: string) => (storage.uploaded.push(path), { error: null }), remove: async (paths: string[]) => (storage.removed.push(paths), { error: null }) }) },
    }),
  };
});
vi.mock("@/lib/connectors/email", () => ({ emailSenderFor: () => ({ send: async () => ({ providerId: "fake-1" }) }) }));

import { sendApplicationToSign } from "@/lib/actions/applications";
import { failure, fake } from "./fake-supabase";

const PATH = "7/0b6f2f6e-3f7c-4c1e-9a7e-2a1c3d4e5f60";

beforeEach(() => {
  fake.reset();
  storage.uploaded.length = 0;
  storage.removed.length = 0;
  // one row serves the member's read of the deal and the answers' read of it
  fake.ok("opportunities.select", { id: 21, status: "open", contact_id: 5, company_id: null, custom: {}, clients: { id: 7, name: "Trifecta Funding", pack_key: "funding", timezone: "America/New_York" } });
  fake.ok("contacts.select", { id: 5, first_name: "Dee", last_name: "Test", email: "dee@example.test", phone: null, custom: {}, company_id: null });
  fake.ok("vault_values.select", []);
  fake.ok("messaging_settings.select", { email_provider: "gmail" });
  fake.ok("connections.select", { status: "connected", account_ref: "office@trifecta.example" });
  fake.ok("rpc.vault_document_begin", [{ id: 41, storage_path: PATH, file_name: "contract-1.pdf" }]);
  fake.ok("vault_documents.delete", [{ storage_path: PATH }]);
});

test("a reuse found after the PDF was stored removes the stored PDF, row and file", async () => {
  fake.okOnce("rpc.funding_application_send", { request_id: null });
  fake.okOnce("rpc.funding_application_send", { request_id: 9, reused: true });
  await sendApplicationToSign({ opportunity_id: 21 });
  expect(storage.uploaded).toEqual([PATH]); // stored first: nothing was there to reuse at the first call
  expect(fake.all("rpc.funding_application_send").map((c) => (c.payload as { p_document_id: number | null }).p_document_id)).toEqual([null, 41]);
  expect(fake.one("vault_documents.delete").filters).toEqual(expect.arrayContaining([["eq", "id", 41]]));
  expect(storage.removed).toEqual([[PATH]]);
});

test("a reuse found at once stores nothing", async () => {
  fake.okOnce("rpc.funding_application_send", { request_id: 9, reused: true });
  await sendApplicationToSign({ opportunity_id: 21 });
  expect(storage.uploaded).toEqual([]);
  expect(fake.all("rpc.vault_document_begin")).toEqual([]);
});

// R1 (EN678): another sender's unsigned request is live and this member may not void it (signing_void's CR007 inside the send): the whole
// send is refused in plain words, and the PDF stored for it goes again
test("a send refused because an older request may not be voided says so and removes the stored PDF", async () => {
  fake.okOnce("rpc.funding_application_send", { request_id: null });
  fake.failOnce("rpc.funding_application_send", failure("CR007"));
  expect(await sendApplicationToSign({ opportunity_id: 21 })).toEqual({
    ok: false,
    error: "An earlier application sent by someone else is still waiting to be signed. Its sender, an owner or an admin can send this one.",
  });
  expect(storage.uploaded).toEqual([PATH]);
  expect(fake.one("vault_documents.delete").filters).toEqual(expect.arrayContaining([["eq", "id", 41]]));
  expect(storage.removed).toEqual([[PATH]]);
  expect(fake.all("rpc.signing_issue_token")).toEqual([]); // nothing emailed
});

// F2-H (Should fix 3): a demo client sends nothing, so the press says the demo words and makes nothing ("tried again within the hour" never)
test("F2-H: a demo client's Send the application to sign is refused in the demo words before anything is made", async () => {
  fake.ok("rpc.client_is_demo", true);
  expect(await sendApplicationToSign({ opportunity_id: 21 })).toEqual({ ok: false, error: "This is a typed demo client, so no calls or messages go out." });
  expect(fake.all("rpc.funding_application_send")).toEqual([]);
  expect(storage.uploaded).toEqual([]);
});
