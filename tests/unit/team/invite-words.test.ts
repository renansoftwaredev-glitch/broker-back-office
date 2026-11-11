import { expect, test, vi } from "vitest";

vi.mock("@/lib/actions/team", () => ({ inviteMember: vi.fn() }));
const { inviteMessage } = await import("@/components/invite-member-form");

// QF-3 SA1: the Team page says the same words for every invite that goes through, whether the address is new, has an account, or belongs
// to another agency (nothing is added then), so an invite never tells the inviter whether an account exists.
test("an invite that goes through reads the same for every address", () => {
  expect(inviteMessage("ann@example.com", { outcome: "invited" })).toBe(
    "ann@example.com is invited. Someone new gets an email to set a password. Someone with an account signs in with it.",
  );
  expect(inviteMessage("ann@example.com", { outcome: "invited" })).not.toMatch(/existing password|was added|Invite sent to/);
});

test("an invite again and a member already on the team keep their words", () => {
  expect(inviteMessage("ann@example.com", { outcome: "again" })).toBe("Invite sent again to ann@example.com.");
  expect(inviteMessage("ann@example.com", { outcome: "member" })).toBe("ann@example.com is already on the team.");
});
