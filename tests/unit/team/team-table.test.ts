import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

// The table only renders here: no router and no server actions are needed.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/actions/team", () => ({ changeMemberRole: vi.fn(), inviteMember: vi.fn(), removeMember: vi.fn(), setAssignments: vi.fn() }));

import { ClientChecklist } from "@/components/client-checklist";
import { RoleForm, type MemberRow, TeamTable } from "@/components/team-table";

const member = (memberId: number, email: string, role: MemberRow["role"], confirmed = true): MemberRow => ({ memberId, email, role, clientIds: [], confirmed });
const OWNER = member(1, "owner@example.com", "owner");
const ME = member(2, "me@example.com", "admin");
const STAFF = member(3, "staff@example.com", "staff", false);
const clients = [{ id: 7, name: "Acme" }];

// The cells of the row whose header is `email`.
// Task 98-1d: the table is a DataList (its roles in the markup, the email in a span).
const row = (html: string, email: string) =>
  new RegExp(`<tr[^>]*><th scope="row"[^>]*><span[^>]*>${email.replaceAll(".", "\\.")}</span></th>.*?</tr>`).exec(html)?.[0] ?? "";
const head = { title: "Team", intro: "Who works on your clients.", meta: "3 members" };
const table = (props: Partial<Parameters<typeof TeamTable>[0]> = {}) =>
  renderToStaticMarkup(createElement(TeamTable, { members: [OWNER, ME, STAFF], clients, canGiveOwner: false, selfMemberId: ME.memberId, head, ...props }));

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
  // Task 98-4: Remove waits in the row's ⋮
  for (const name of [`Change role of ${STAFF.email}`, `Assign clients to ${STAFF.email}`, `More actions for ${STAFF.email}`, `Invite again: ${STAFF.email}`])
    expect(staff).toContain(`aria-label="${name}"`);
});

test("an owner sees the last owner's row locked, and their own row as theirs", () => {
  const html = table({ canGiveOwner: true, selfMemberId: OWNER.memberId });
  expect(row(html, OWNER.email)).toContain("This is you.");
  expect(row(html, ME.email)).toContain(`aria-label="Change role of ${ME.email}"`);
  const second = member(4, "second@example.com", "owner");
  expect(row(table({ members: [OWNER, second, ME], canGiveOwner: true, selfMemberId: OWNER.memberId }), second.email)).toContain(
    `aria-label="More actions for ${second.email}"`,
  );
  expect(row(table({ members: [second, ME], canGiveOwner: true, selfMemberId: ME.memberId }), second.email)).toContain("The agency needs at least one owner.");
});

test("the checklist marks the agency's own ai-agency client with a hint, and names each box by its client only", () => {
  const own = (id: number, name: string) => ({ id, name, pack_key: "ai-agency" });
  const html = renderToStaticMarkup(
    createElement(ClientChecklist, { id: "c", clients: [{ id: 7, name: "Acme", pack_key: "hvac" }, own(8, "Trifecta"), own(9, "Trifecta 2")] }),
  );
  const box = (id: number) => new RegExp(`<li><label[^>]*><input ([^>]*value="${id}"[^>]*)/>.*?</li>`).exec(html);
  expect(box(8)?.[0]).toContain("Your agency&#x27;s own client (holds your fees).");
  expect(box(8)?.[1]).toContain('aria-describedby="c-own-8"'); // one id per client: an agency may hold more than one ai-agency client
  expect(box(9)?.[0]).toContain('<p id="c-own-9"');
  expect(box(8)?.[0]).toContain('<span class="min-w-0 break-words">Trifecta</span></label>'); // the hint is outside the label
  expect(box(7)?.[0]).not.toContain("own client");
  expect(box(7)?.[1]).not.toContain("aria-describedby");
});
