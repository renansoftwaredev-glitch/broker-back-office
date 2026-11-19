// Grant writer Phase 4 Task 24 (carried from Task 23's re-review): releaseToClient refuses, before anything is read, built or stored, a
// note the move would refuse (its length counted in characters, as SQL's char_length counts, never in UTF-16 units) and a release whose
// sign-offs would carry a name the database refuses (the name the move records: the account's full name, else its email).
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { releaseToClient } from "@/lib/actions/grant-release";
import { FakeSupabase, fake } from "./fake-supabase";

const NAME = "The release records your name, and the name on your account holds a number that looks like an ID, card or tax number. Change your name in your account settings, then release it again.";
const user = (meta: Record<string, unknown>, email = "olive@example.com") => {
  (fake as unknown as { user: unknown }).user = { id: "user-1", email, user_metadata: meta };
};
const built = () => [...fake.all("rpc.grant_export_create"), ...fake.all("grant_proposals.select"), ...fake.all("grant_proposal_sections.select")];

beforeEach(() => {
  fake.reset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.allModulesOn(7);
  fake.ok("grant_applications.select", { client_id: 7, stage: "drafting" }); // read twice: reach, then the stage (not at internal review)
  fake.ok("clients.select", { agency_id: 3 });
  fake.ok("agency_members.select", { role: "owner" });
});

test("an emoji-only note is counted in characters, as SQL counts it, before anything is read", async () => {
  expect(await releaseToClient(7, 5, "😀".repeat(6))).toMatchObject({ ok: false, fieldErrors: { note: "Use 10 characters or more" } }); // 12 UTF-16 units
  expect(await releaseToClient(7, 5, "😀".repeat(501))).toMatchObject({ ok: false, fieldErrors: { note: "Use 500 characters or fewer" } });
  expect(fake.calls).toEqual([]);
  // 300 characters (600 UTF-16 units) is a note SQL takes: the release goes on to its next check
  expect(await releaseToClient(7, 5, "😀".repeat(300))).toEqual({ ok: false, error: "Only an application at internal review is released to the client. Open the Writing page again." });
});

// fix round 1 (M4): a failed read of the account is never taken as "no name": the release stops in the not-signed-in words
test("a failed read of the signed-in account refuses the release before anything is built", async () => {
  const real = FakeSupabase.prototype.client.call(fake);
  const getUser = vi.fn().mockResolvedValueOnce({ data: { user: { id: "user-1" } }, error: null }) // begin's read
    .mockResolvedValueOnce({ data: { user: null }, error: { message: "Auth session missing!", status: 400 } });
  vi.spyOn(fake, "client").mockImplementationOnce(() => ({ ...real, auth: { getUser } }));
  expect(await releaseToClient(7, 5, "Released after the internal review.")).toEqual({ ok: false, error: "Sign in to continue." });
  expect(built()).toEqual([]);
});

test("the name the release records is checked before anything is built", async () => {
  user({ full_name: "Olive 123-45-6789" });
  expect(await releaseToClient(7, 5, "Released after the internal review.")).toEqual({ ok: false, error: NAME });
  expect(built()).toEqual([]);
  user({ full_name: "   " }, "123-45-6789@example.com"); // no name: the move records the email
  expect(await releaseToClient(7, 5, "Released after the internal review.")).toEqual({ ok: false, error: NAME });
  // the move keeps the first 200 characters of the name: a number past them is never stored
  user({ full_name: `${"O".repeat(195)} 123-45-6789` });
  expect(await releaseToClient(7, 5, "Released after the internal review.")).not.toEqual({ ok: false, error: NAME });
  user({ full_name: "Olive Owner" });
  expect(await releaseToClient(7, 5, "Released after the internal review.")).toEqual({ ok: false, error: "Only an application at internal review is released to the client. Open the Writing page again." });
});
