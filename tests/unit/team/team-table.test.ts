import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

// The table only renders here: no router and no server actions are needed.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/actions/team", () => ({ changeMemberRole: vi.fn(), inviteMember: vi.fn(), removeMember: vi.fn(), setAssignments: vi.fn() }));

import { RoleForm, type MemberRow, TeamTable } from "@/components/team-table";

const member = (memberId: number, email: string, role: MemberRow["role"], confirmed = true): MemberRow => ({ memberId, email, role, clientIds: [], confirmed });
const OWNER = member(1, "owner@example.com", "owner");
const ME = member(2, "me@example.com", "admin");
const STAFF = member(3, "staff@example.com", "staff", false);
const clients = [{ id: 7, name: "Acme" }];

// The cells of the row whose header is `email`.
const row = (html: string, email: string) => new RegExp(`<tr><th scope="row"[^>]*>${email.replaceAll(".", "\\.")}</th>.*?</tr>`).exec(html)?.[0] ?? "";
const table = (props: Partial<Parameters<typeof TeamTable>[0]> = {}) =>
  renderToStaticMarkup(createElement(TeamTable, { members: [OWNER, ME, STAFF], clients, canGiveOwner: false, selfMemberId: ME.memberId, ...props }));

test("the change-role select starts on Choose a role, never on Owner, even for an owner changing staff", () => {
  for (const canGiveOwner of [true, false]) {
    const html = renderToStaticMarkup(createElement(RoleForm, { member: STAFF, clients, canGiveOwner, onDone: () => {}, onCancel: () => {} }));
    expect(html).toMatch(/<option value="" selected="">Choose a role<\/option>/);
    expect(html).not.toMatch(/<option value="owner" selected/);
    expect(html.includes('<option value="owner">Owner</option>')).toBe(canGiveOwner);
    expect(html).not.toContain('value="staff"'); // never the current role (TR7)
    expect(html).not.toContain("Clients they can see"); // asked only once Staff is chosen
  }
});

test("the caller's own row says so and offers no control (TR8)", () => {
  const mine = row(table(), ME.email);
  expect(mine).toContain("This is you. Another owner or admin can change your role.");
  expect(mine).not.toContain("<button");
  // the other rows: an owner row an admin cannot touch says why; a staff row has its controls and Invite again
  expect(row(table(), OWNER.email)).toContain("Only an owner can change or remove an owner.");
  const staff = row(table(), STAFF.email);
  for (const name of [`Change role of ${STAFF.email}`, `Assign clients to ${STAFF.email}`, `Remove ${STAFF.email}`, `Invite again: ${STAFF.email}`])
    expect(staff).toContain(`aria-label="${name}"`);
});

test("an owner sees the last owner's row locked, and their own row as theirs", () => {
  const html = table({ canGiveOwner: true, selfMemberId: OWNER.memberId });
  expect(row(html, OWNER.email)).toContain("This is you.");
  expect(row(html, ME.email)).toContain(`aria-label="Change role of ${ME.email}"`);
  const second = member(4, "second@example.com", "owner");
  expect(row(table({ members: [OWNER, second, ME], canGiveOwner: true, selfMemberId: OWNER.memberId }), second.email)).toContain(
    `aria-label="Remove ${second.email}"`,
  );
  expect(row(table({ members: [second, ME], canGiveOwner: true, selfMemberId: ME.memberId }), second.email)).toContain("The agency needs at least one owner.");
});
