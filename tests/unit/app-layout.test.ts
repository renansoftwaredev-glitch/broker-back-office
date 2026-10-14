import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const read = vi.hoisted(() => ({
  clients: { data: null, error: { code: "XX000", message: 'permission denied for table "clients"' } } as { data: unknown[] | null; error: { code: string; message: string } | null },
  packs: { data: [] as unknown[], error: null as { code: string; message: string } | null },
  rolesFail: false,
  role: "owner",
  entitlements: new Map<number, unknown>(),
  entitlementsFail: false,
  asked: [] as number[][],
  claims: { claims: { aal: "aal2", email: "me@example.com" } } as { claims: { aal: string; email: string } } | null,
  claimsCalls: 0,
  approvals: { data: [] as { client_id: number }[] | null, error: null as { code: string } | null },
  tasks: { count: 0 as number | null, error: null as { code: string } | null },
}));

// the reads the layout makes itself: the approvals waiting for the user (Task 32) and their open tasks (Task 96b, a head count)
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabase: async () => ({
    rpc: () => ({ select: async () => read.approvals }),
    from: () => ({ select: () => ({ eq: () => ({ is: async () => read.tasks }) }) }),
  }),
}));
vi.mock("@/lib/data/load", () => ({
  getClaims: async () => {
    read.claimsCalls++;
    return read.claims;
  },
  getClients: async () => read.clients,
  getPackNames: async () => read.packs,
  getMemberRoles: async () => {
    if (read.rolesFail) throw new Error("boom");
    return [{ agency_id: 1, role: read.role }];
  },
  canManageBilling: (roles: { agency_id: number; role: string }[], agencyId?: number) =>
    roles.some((m) => (agencyId === undefined || m.agency_id === agencyId) && (m.role === "owner" || m.role === "admin")),
}));

// The entitlements helper imports server-only, and this file's Supabase mock has no rpc: the read is mocked as a whole.
vi.mock("@/lib/plans/entitlements", () => ({
  loadEntitlements: async (_supabase: unknown, ids: number[]) => {
    read.asked.push(ids);
    if (read.entitlementsFail) throw new Error("boom");
    return read.entitlements;
  },
}));

import AppLayout from "@/app/(app)/layout";
import { AppSidebar } from "@/components/app-sidebar";
import { TopBar } from "@/components/top-bar";
import { noEntitlements } from "@/lib/plans/setup";
import { clientNav, type SidebarClient } from "@/lib/shell";

// The first element of this component type in a rendered tree (the layout is an async server component: awaiting it gives the tree).
function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) return node.map((child) => find(child, type)).find(Boolean);
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return node.type === type ? node : find(node.props.children as ReactNode, type);
}

beforeEach(() => {
  read.clients = { data: null, error: { code: "XX000", message: 'permission denied for table "clients"' } };
  read.packs = { data: [], error: null };
  read.rolesFail = false;
  read.role = "owner";
  read.entitlements = new Map();
  read.entitlementsFail = false;
  read.asked = [];
  read.claims = { claims: { aal: "aal2", email: "me@example.com" } };
  read.claimsCalls = 0;
  read.approvals = { data: [], error: null };
  read.tasks = { count: 0, error: null };
});
afterEach(() => vi.restoreAllMocks());

// Defense in depth behind the proxy: no session goes to /login, a password-only session to /mfa, and neither gets the shell. The claims
// are checked once per layout render (getClaims, which getUserId shares).
test("no session redirects to /login and a session without MFA to /mfa, before the shell renders", async () => {
  read.claims = null;
  await expect(AppLayout({ children: "page" })).rejects.toMatchObject({ digest: expect.stringContaining(";/login;") });
  read.claims = { claims: { aal: "aal1", email: "me@example.com" } };
  await expect(AppLayout({ children: "page" })).rejects.toMatchObject({ digest: expect.stringContaining(";/mfa;") });
  expect(read.asked).toEqual([]); // stopped before the entitlements read
  expect(read.claimsCalls).toBe(2);
});

// (app)/error.tsx sits below this layout and cannot catch what the layout throws, so a failed read must not throw from it.
test("a failed clients read still renders the shell, with no clients, and logs only the error code", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const tree = await AppLayout({ children: "page" });
  expect(find(tree, AppSidebar)?.props.clients).toEqual([]);
  expect(find(tree, TopBar)?.props).toMatchObject({ email: "me@example.com", clients: [] });
  expect(log).toHaveBeenCalledOnce();
  expect(log).toHaveBeenCalledWith("could not load the sidebar", { code: "XX000" });
  expect(JSON.stringify(log.mock.calls)).not.toContain("permission denied"); // the message can carry row values
});

test("a failed pack read keeps the clients and names their packs by key", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  read.clients = { data: [{ id: 3, name: "Acme", timezone: "America/Chicago", pack_key: "hvac", pack_version: 1, status: "active" }], error: null };
  read.packs = { data: [], error: { code: "XX000", message: "boom" } };
  const tree = await AppLayout({ children: "page" });
  expect(find(tree, AppSidebar)?.props.clients).toEqual([{ id: 3, name: "Acme", city: "Chicago", pack: "hvac pack v1", packKey: "hvac", demo: false, approvals: 0, admin: false }]);
});

test("with both reads working, nothing is logged and the clients come with their pack names", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  read.clients = { data: [{ id: 3, name: "Acme", timezone: "America/Chicago", pack_key: "hvac", pack_version: 1, status: "active" }], error: null };
  read.packs = { data: [{ key: "hvac", name: "HVAC" }], error: null };
  const tree = await AppLayout({ children: "page" });
  expect(find(tree, AppSidebar)?.props.clients).toEqual([{ id: 3, name: "Acme", city: "Chicago", pack: "HVAC pack v1", packKey: "hvac", demo: false, approvals: 0, admin: false }]);
  expect(log).not.toHaveBeenCalled();
});

// Task 32: the sidebar's "Approvals" count, per client, from one read; a failed read logs its code and shows no count
test("each client carries the approvals waiting for the user, and a failed read shows none", async () => {
  const client = { id: 3, name: "Acme", timezone: "America/Chicago", pack_key: "hvac", pack_version: 1, status: "active" };
  read.clients = { data: [client, { ...client, id: 4, name: "Real Co" }], error: null };
  read.approvals = { data: [{ client_id: 3 }, { client_id: 3 }], error: null };
  const counts = async () => (find(await AppLayout({ children: "page" }), AppSidebar)?.props.clients as SidebarClient[]).map((c) => [c.id, c.approvals]);
  expect(await counts()).toEqual([[3, 2], [4, 0]]);
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  read.approvals = { data: null, error: { code: "XX000" } };
  expect(await counts()).toEqual([[3, 0], [4, 0]]);
  expect(log).toHaveBeenCalledWith("could not count the approvals", { code: "XX000" });
});

test("each client carries whether its agency is the demo workspace, to the sidebar and the top bar", async () => {
  const client = { id: 3, name: "Acme (Demo)", timezone: "America/Chicago", pack_key: "hvac", pack_version: 1, status: "active" };
  read.clients = { data: [{ ...client, agencies: { is_demo: true } }, { ...client, id: 4, name: "Real Co", agencies: { is_demo: false } }], error: null };
  const tree = await AppLayout({ children: "page" });
  const flags = (props: Record<string, unknown> | undefined) => (props?.clients as { id: number; demo: boolean }[]).map((c) => [c.id, c.demo]);
  expect(flags(find(tree, AppSidebar)?.props)).toEqual([[3, true], [4, false]]);
  expect(flags(find(tree, TopBar)?.props)).toEqual([[3, true], [4, false]]);
});

test("a failed roles read hides Plans and prices and still renders", async () => {
  read.clients = { data: [], error: null };
  read.rolesFail = true;
  const tree = await AppLayout({ children: "page" });
  expect(find(tree, AppSidebar)?.props.offer).toBe(false);
  expect(find(tree, TopBar)?.props.offer).toBe(false);
  read.rolesFail = false;
  expect(find(await AppLayout({ children: "page" }), AppSidebar)?.props.offer).toBe(true);
});

// `owner` shows the owners-only Incidents item (Funding Task 17); an admin keeps the `offer` items without it, and a failed read gives neither.
test("the owner flag goes to the sidebar and the top bar for owners only", async () => {
  read.clients = { data: [], error: null };
  const flags = async () => {
    const tree = await AppLayout({ children: "page" });
    return [find(tree, AppSidebar)?.props.owner, find(tree, TopBar)?.props.owner, find(tree, AppSidebar)?.props.offer];
  };
  expect(await flags()).toEqual([true, true, true]);
  read.role = "admin";
  expect(await flags()).toEqual([false, false, true]);
  read.rolesFail = true;
  expect(await flags()).toEqual([false, false, false]);
});

const acme = { timezone: "America/Chicago", pack_key: "hvac", pack_version: 1, status: "active" };

test("each listed client carries its entitlements from one read for the listed clients, in the sidebar and the top bar", async () => {
  read.clients = { data: [{ ...acme, id: 3, name: "Acme" }, { ...acme, id: 4, name: "Beta" }], error: null };
  const calendar = { ...noEntitlements(3), modules: ["crm" as const, "automations" as const, "calendar" as const] };
  read.entitlements = new Map([[3, calendar]]); // client 4 has no row in the answer
  const tree = await AppLayout({ children: "page" });
  expect(read.asked).toEqual([[3, 4]]);
  for (const props of [find(tree, AppSidebar)?.props, find(tree, TopBar)?.props]) {
    const listed = props?.clients as SidebarClient[];
    expect(listed[0]!.entitlements).toEqual({ all: false, modules: ["crm", "automations", "calendar"] });
    expect(listed[1]!.entitlements).toBeUndefined();
  }
});

// The sidebar and the top bar are client components: their props reach the browser. Staff read the notice text (spec §7.3), never the
// raw used and cap counts, so only the module part of each client's entitlements may get that far.
test("the sidebar and the top bar get the modules of each client and never its usage counts", async () => {
  read.clients = { data: [{ ...acme, id: 3, name: "Acme" }], error: null };
  read.entitlements = new Map([[3, { ...noEntitlements(3), all: true, usage: { ai_messages: { used: 1234, included: 4321 }, ai_voice_minutes: { used: 7, included: null } } }]]);
  const tree = await AppLayout({ children: "page" });
  for (const props of [find(tree, AppSidebar)?.props, find(tree, TopBar)?.props]) {
    const listed = props?.clients as SidebarClient[];
    expect(listed[0]!.entitlements).toEqual({ all: true, modules: ["crm", "automations"] });
    expect(Object.keys(listed[0]!.entitlements!).sort()).toEqual(["all", "modules"]);
    const sent = JSON.stringify(props);
    for (const leak of ["usage", "1234", "4321", "ai_messages"]) expect(sent).not.toContain(leak);
  }
});

// A load that throws must not take the shell down (error.tsx cannot catch it); the clients stay, with no entitlements.
test("a failed entitlements read leaves the sidebar with core client items only", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  read.clients = { data: [{ ...acme, id: 3, name: "Acme" }], error: null };
  read.entitlementsFail = true;
  const tree = await AppLayout({ children: "page" });
  const listed = find(tree, AppSidebar)?.props.clients as SidebarClient[];
  expect(listed.map((client) => client.id)).toEqual([3]);
  expect(listed[0]!.entitlements).toBeUndefined();
  expect(find(tree, TopBar)?.props.clients).toEqual(listed);
  const items = [{ label: "Contacts" }, { label: "Lenders", module: "lender_hub" as const }];
  expect(clientNav(items, listed[0]).map((item) => item.label)).toEqual(["Contacts"]);
  expect(log).toHaveBeenCalledOnce();
  expect(log).toHaveBeenCalledWith("could not load the plans of the listed clients", { code: "Error" });
  expect(JSON.stringify(log.mock.calls)).not.toContain("boom");
});

test("the top bar gets the user's open tasks, and nothing when they cannot be counted", async () => {
  read.clients = { data: [], error: null };
  read.tasks = { count: 3, error: null };
  expect(find(await AppLayout({ children: "page" }), TopBar)?.props.tasks).toBe(3);
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  read.tasks = { count: null, error: { code: "XX000" } };
  expect(find(await AppLayout({ children: "page" }), TopBar)?.props.tasks).toBeNull();
  expect(log).toHaveBeenCalledWith("could not count the open tasks", { code: "XX000" });
});

test("each client says whether the user is an owner or admin of that client's own agency (Task 96 review M5)", async () => {
  const row = { name: "A", timezone: "America/Chicago", pack_key: null, pack_version: null, status: "active" };
  read.clients = { data: [{ ...row, id: 3, agency_id: 1 }, { ...row, id: 4, agency_id: 2 }], error: null };
  const clients = find(await AppLayout({ children: "page" }), AppSidebar)?.props.clients as SidebarClient[];
  expect(clients.map((c) => [c.id, c.admin])).toEqual([[3, true], [4, false]]);
});
