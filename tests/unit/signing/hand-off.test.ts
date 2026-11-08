import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, expect, test } from "vitest";
import type { Database } from "@/lib/database.types";
import { handOffAllowed, type SigningLink } from "@/lib/signing/link";
import { scopedDb } from "@/lib/sync/scoped-db";
import { FakeSupabase } from "../actions/fake-supabase";

// Whether the signer page offers "Someone else should sign this" (Task 87). C429 (F1-2e): never on a funding application, whose signer
// is always the applicant (the database refuses the hand-off with SG020).
const fake = new FakeSupabase();
const db = () => scopedDb(fake.client() as unknown as SupabaseClient<Database>, 7);
const link = { signerId: 5, requestId: 9, inPerson: null } as unknown as SigningLink;

beforeEach(() => fake.reset());

test("a request of no partner, handed on fewer than 3 times, may be handed on", async () => {
  fake.ok("signing_requests.select", { template_id: null, purpose: null });
  expect(await handOffAllowed(db(), link)).toBe("ok");
});

test("C429: a funding application is never handed on", async () => {
  fake.ok("signing_requests.select", { template_id: null, purpose: "funding_application" });
  expect(await handOffAllowed(db(), link)).toBe("application");
  expect(fake.one("signing_requests.select").filters).toContainEqual(["eq", "id", 9]);
});
