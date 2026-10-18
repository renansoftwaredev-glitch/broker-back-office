import { isValidElement, type ReactNode } from "react";
import { beforeEach, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({
  roles: [] as { agency_id: number; role: string }[],
  team: vi.fn(),
}));
vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("@/lib/data/load", async (load) => ({
  ...(await load<typeof import("@/lib/data/load")>()),
  getMemberRoles: async () => state.roles,
  getUserId: async () => ME,
}));
vi.mock("@/lib/data/team", () => ({ getAgencyTeam: state.team }));

import AuditLogPage from "@/app/(app)/agency/audit/page";
import TeamPage from "@/app/(app)/agency/team/page";
import { EmptyState } from "@/components/empty-state";
import { TeamTable } from "@/components/team-table";
import { AppLink } from "@/components/app-link";
import { DataList } from "@/components/ui/data-list";
import { fake } from "../actions/fake-supabase";

const ME = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";

// The pages are async server components: awaiting one gives its tree, read here without rendering the client parts.
const text = (node: ReactNode): string =>
  Array.isArray(node) ? node.map(text).join("") : typeof node === "string" || typeof node === "number" ? String(node) : isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : "";
function find(node: ReactNode, type: unknown): { props: Record<string, unknown> } | undefined {
  if (Array.isArray(node)) return node.map((child) => find(child, type)).find(Boolean);
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return node.type === type ? node : find(node.props.children as ReactNode, type);
}
const audit = (query: Record<string, string> = {}) => AuditLogPage({ searchParams: Promise.resolve(query) } as Parameters<typeof AuditLogPage>[0]);
// Task 98-4c: the entries are a DataList, so a row's words are its cells' words (and its day's heading); the code is the action's tooltip
type List = { rows: unknown[]; columns: { cell: (row: unknown) => ReactNode }[]; group?: (row: unknown) => string };
const entries = (tree: ReactNode) => {
  const list = find(tree, DataList)?.props as List | undefined;
  return (list?.rows ?? []).map((row) => [list!.group?.(row) ?? "", ...list!.columns.map((column) => text(column.cell(row)))].join(" | ")).join("\n");
};
const codes = (tree: ReactNode) => {
  const list = find(tree, DataList)?.props as List | undefined;
  return (list?.rows ?? []).map((row) => (list!.columns[0]!.cell(row) as { props: Record<string, unknown> }).props);
};

beforeEach(() => {
  fake.reset();
  state.roles = [{ agency_id: 3, role: "admin" }];
  state.team.mockReset();
  state.team.mockResolvedValue({
    agencyId: 3,
    members: [
      { memberId: 21, userId: OTHER, email: "owner@example.com", role: "owner", clientIds: [], confirmed: true },
      { memberId: 22, userId: ME, email: "me@example.com", role: "admin", clientIds: [], confirmed: true },
    ],
  });
  fake.ok("clients.select", [{ id: 7, name: "Acme" }]);
});

test("an owner or admin of more than one agency gets a plain notice on both pages, and the team is never read", async () => {
  state.roles = [
    { agency_id: 3, role: "admin" },
    { agency_id: 4, role: "owner" },
    { agency_id: 5, role: "staff" },
  ];
  for (const page of [await TeamPage(), await audit()]) {
    expect(find(page, EmptyState)?.props.title).toBe("Your account manages more than one agency");
    expect(text(page)).toContain("This page works for one agency at a time");
  }
  expect(state.team).not.toHaveBeenCalled();
  expect(fake.calls).toEqual([]);
});

test("staff of any number of agencies get a 404 on both pages", async () => {
  state.roles = [
    { agency_id: 3, role: "staff" },
    { agency_id: 4, role: "staff" },
  ];
  await expect(TeamPage()).rejects.toThrow();
  await expect(audit()).rejects.toThrow();
  expect(state.team).not.toHaveBeenCalled();
});

test("the Team page passes the caller's own member id and, for an admin, no Owner role (TR8)", async () => {
  const table = find(await TeamPage(), TeamTable);
  expect(table?.props.selfMemberId).toBe(22);
  expect(table?.props.canGiveOwner).toBe(false);
  state.roles = [{ agency_id: 3, role: "owner" }];
  expect(find(await TeamPage(), TeamTable)?.props.canGiveOwner).toBe(true);
});

test("the Audit log names each action in words with its code, and lists the changes of every Settings-area row (the token is checked end to end in team.spec.ts)", async () => {
  const row = (id: number, action: string, before: unknown, after: unknown) => ({
    id, created_at: "2026-10-09T12:00:00Z", actor_user_id: ME, client_id: 7, action, object_type: "x", object_id: String(id), before, after,
  });
  fake.ok("audit_log.select", [
    row(1, "ghl.connection_saved", { ghl_location_id: "loc-old" }, { ghl_location_id: "loc-new" }),
    row(2, "client.updated", { id: 7, name: "Acme", tag_options: ["a"], updated_at: "x" }, { id: 7, name: "Acme", tag_options: ["a", "b"], updated_at: "y" }),
    row(3, "settings.pipelines.update", { name: "Sales" }, { name: "Sales 2" }),
    row(4, "member.invited", null, { user_id: OTHER, role: "staff", client_ids: [7] }),
    row(5, "settings.client_billing.update", { client_id: 7, monthly_fee_cents: 50000 }, { client_id: 7, monthly_fee_cents: 60000 }),
    { ...row(6, "settings.agency_offer.update", { annual_discount_bp: 1000 }, { annual_discount_bp: 1500 }), client_id: null },
  ]);
  const tree = await audit();
  const page = entries(tree);
  for (const words of ["Saved the GoHighLevel connection", "Changed a client", "Changed a pipeline", "Invited a member", "Changed billing", "Changed plans and prices"])
    expect(page).toContain(words);
  // the code is never words on the page, nor a tooltip (Task 98-4c, fix round 1 N2): data-code only
  const actions = ["ghl.connection_saved", "client.updated", "settings.pipelines.update", "member.invited", "settings.client_billing.update", "settings.agency_offer.update"];
  expect(codes(tree).map((props) => props.title)).toEqual(actions.map(() => undefined));
  expect(codes(tree).map((props) => props["data-code"])).toEqual(actions);
  for (const code of actions) expect(page + text(tree)).not.toContain(code);
  expect(page).toContain("Oct 9, 2026"); // the rows sit under their UTC day
  expect(page).toContain("12:00 PM"); // the time alone on the row
  expect(page).toContain("monthly_fee_cents: 50000 → 60000");
  expect(page).toContain("annual_discount_bp: 1000 → 1500");
  expect(page).toContain("ghl_location_id: loc-old → loc-new");
  expect(page).toContain('tag_options: ["a"] → ["a","b"]');
  expect(page).toContain("name: Sales → Sales 2");
  expect(page).not.toContain("role:"); // a team row is not expanded
  expect(state.team).toHaveBeenCalledOnce();
});

// Fix round 1 (M2): the settings trigger writes a client's own rows with the table's name, "clients"; About names and links the client
test("a row about a client links to it, whether its type is client or clients", async () => {
  const at = (id: number, action: string, type: string) => ({
    id, created_at: "2026-10-09T12:00:00Z", actor_user_id: ME, client_id: 7, action, object_type: type, object_id: "7", before: null, after: null,
  });
  fake.ok("audit_log.select", [at(1, "client.updated", "clients"), at(2, "client.delete", "client")]);
  const tree = await audit();
  const about = (row: number) => {
    const list = find(tree, DataList)?.props as List;
    return list.columns[4]!.cell(list.rows[row]) as ReactNode;
  };
  for (const row of [0, 1]) {
    const link = find(about(row), AppLink);
    expect(link?.props.href, String(row)).toBe("/clients/7");
    expect(text(about(row)), String(row)).toBe("Acme");
  }
});

test("a grant row names the member and the grant, never the bare user id (Funding Task 1)", async () => {
  const grant = (id: number, action: string, user: string, before: unknown, after: unknown) => ({
    id, created_at: "2026-10-09T12:00:00Z", actor_user_id: ME, client_id: 7, action, object_type: "client_grant", object_id: user, before, after,
  });
  const GONE = "99999999-9999-9999-9999-999999999999";
  fake.ok("audit_log.select", [grant(1, "grant.added", OTHER, null, { grant: "vault" }), grant(2, "grant.removed", GONE, { grant: "money" }, null)]);
  const page = entries(await audit());
  for (const words of ["Gave access", "Removed access", "owner@example.com (Vault)", "Former member (Money)"]) expect(page).toContain(words);
  expect(page).not.toContain(GONE);
});

test("the Team area lists member and grant actions only", async () => {
  fake.ok("audit_log.select", []);
  await audit({ area: "team" });
  const filter = fake.one("audit_log.select").filters.find(([method, column]) => (method === "filter" || method === "like") && column === "action");
  expect(filter?.slice(0, 3)).toEqual(["filter", "action", "match"]);
  const team = new RegExp(String(filter?.[3]));
  for (const code of ["member.invited", "member.removed", "grant.added", "grant.removed"]) expect(team.test(code), code).toBe(true);
  for (const code of ["settings.pipelines.update", "client.updated", "ghl.connection_saved", "xmember.invited", "grants.added"]) expect(team.test(code), code).toBe(false);
});
