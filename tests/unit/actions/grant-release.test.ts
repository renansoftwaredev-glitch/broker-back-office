// Grant writer Phase 4 Task 24 (carried from Task 23's re-review): releaseToClient refuses, before anything is read, built or stored, a
// note the move would refuse (its length counted in characters, as SQL's char_length counts, never in UTF-16 units) and a release whose
// sign-offs would carry a name the database refuses (the name the move records: the account's full name, else its email).
import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/cache", () => ({ refresh: () => undefined }));

import { CODE_MESSAGES } from "@/lib/actions/common";
import { recordSignoff, releaseToClient, type Signoff } from "@/lib/actions/grant-release";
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
  // final merge: begin reads the session with getClaims now (origin/main), so the release's own getUser is the first, and it fails
  const getUser = vi.fn().mockResolvedValueOnce({ data: { user: null }, error: { message: "Auth session missing!", status: 400 } });
  vi.spyOn(fake, "client").mockImplementationOnce(() => ({ ...real, auth: { ...real.auth, getUser } }));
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

// Fix wave FW-e S-Low L6: the name is checked as the move records it, its bidi controls taken out first
test("a number hidden by bidi controls in the account's name is found before anything is built", async () => {
  user({ full_name: "Olive 123-45‮-6789‏" });
  expect(await releaseToClient(7, 5, "Released after the internal review.")).toEqual({ ok: false, error: NAME });
  expect(built()).toEqual([]);
});

// Fix wave FW-e M4 (contract §8.2): every approval asks whether the research is current; a sign-off is one
test("recordSignoff: refused while the research is not current (GR101), before anything is recorded", async () => {
  fake.ok("grant_proposals.select", { id: 11, input_id: 21 });
  fake.ok("grant_writer_inputs.select", { origin: "phase3", superseded_at: "2026-11-20T10:00:00Z" }); // newer research supersedes it: not current
  const signoff: Signoff = { kind: "hand_checks_done", personName: "Sam Staff", personRole: "Staff", covers: ["plan:item:-1"], note: "Checked every listed item." };
  expect(await recordSignoff(7, 5, signoff)).toEqual({ ok: false, error: CODE_MESSAGES.GR101 });
  expect(fake.all("rpc.grant_writer_signoff_add")).toEqual([]);
  fake.ok("grant_writer_inputs.select", { origin: "fixture", superseded_at: null });
  fake.ok("rpc.grant_writer_signoff_add", 41);
  expect(await recordSignoff(7, 5, signoff)).toEqual({ ok: true, data: { signoff_id: 41 } });
});
