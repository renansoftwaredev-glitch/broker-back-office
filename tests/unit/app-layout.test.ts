import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Shell } from "@/lib/data/load";

// The layout's reads come in one answer (getShell, public.app_shell, Task 99); getShell logs a failed call's code and answers null.
const read = vi.hoisted(() => ({
  shell: null as Shell | null,
  shellCalls: 0,
  claims: { claims: { aal: "aal2", email: "me@example.com" } } as { claims: { aal: string; email: string } } | null,
  claimsCalls: 0,
  own: [] as number[] | Error, // Task R6a-7: getTrifectaClientIds' answer (an Error: the ask failed)
  ownAsks: 0,
  prospects: [] as number[] | Error, // Task DS-4: getDemoProspectClientIds' answer (an Error: the read failed)
  prospectAsks: 0,
  demoLine: true as boolean | Error, // AIO-1 fix round 1: getDemoLineOpen's answer (an Error: the ask failed)
  demoLineAsks: 0,
  navCookie: undefined as string | undefined, // UI-1: the nav-groups cookie's value
  log: [] as string[], // Task P-1: when each of the two asks above starts and ends
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (name === "nav-groups" && read.navCookie !== undefined ? { name, value: read.navCookie } : undefined) }) }));

vi.mock("@/lib/data/load", () => ({
  getClaims: async () => {
    read.claimsCalls++;
    return read.claims;
  },
  getShell: async () => {
    read.shellCalls++;
    return read.shell;
  },
  getTrifectaClientIds: async () => {
    read.ownAsks++;
    read.log.push("own asked");
    await null;
    read.log.push("own answered");
    if (read.own instanceof Error) throw read.own;
    return new Set(read.own);
  },
  getDemoProspectClientIds: async () => {
    read.prospectAsks++;
    read.log.push("prospects asked");
    await null;
    read.log.push("prospects answered");
    if (read.prospects instanceof Error) throw read.prospects;
    return new Set(read.prospects);
  },
  getDemoLineOpen: async () => {
    read.demoLineAsks++;
    if (read.demoLine instanceof Error) throw read.demoLine;
    return read.demoLine;
  },
  canManageBilling: (roles: { agency_id: number; role: string }[], agencyId?: number) =>
    roles.some((m) => (agencyId === undefined || m.agency_id === agencyId) && (m.role === "owner" || m.role === "admin")),
}));

import AppLayout from "@/app/(app)/layout";
import { AppSidebar } from "@/components/app-sidebar";
import { TopBar } from "@/components/top-bar";
import { clientNav, type SidebarClient } from "@/lib/shell";

// The first element of this component type in a rendered tree (the layout is an async server component: awaiting it gives the tree).
function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) return node.map((child) => find(child, type)).find(Boolean);
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return node.type === type ? node : find(node.props.children as ReactNode, type);
}

const acme = { agency_id: 1, timezone: "America/Chicago", pack_key: "hvac", pack_version: 1, status: "active", tag_options: [], agencies: null };
const shell = (parts: Partial<Shell> = {}): Shell => ({
  clients: [],
  packs: [],
  roles: [{ agency_id: 1, role: "owner" }],
  entitlements: [],
  approvals: [],
  open_tasks: 0,
  ...parts,
});
const plan = (clientId: number, modules: string[], usage: unknown = {}) => ({ client_id: clientId, all_modules: false, modules, usage });

beforeEach(() => {
  read.shell = shell();
  read.shellCalls = 0;
  read.claims = { claims: { aal: "aal2", email: "me@example.com" } };
  read.claimsCalls = 0;
  read.own = [];
  read.ownAsks = 0;
  read.prospects = [];
  read.prospectAsks = 0;
  read.demoLine = true;
  read.demoLineAsks = 0;
  read.log = [];
});
afterEach(() => vi.restoreAllMocks());

// Defense in depth behind the proxy: no session goes to /login, a password-only session to /mfa, and neither gets the shell. The claims
// are checked once per layout render (getClaims, which getUserId shares).
test("no session redirects to /login and a session without MFA to /mfa, before the shell renders", async () => {
  read.claims = null;
  await expect(AppLayout({ children: "page" })).rejects.toMatchObject({ digest: expect.stringContaining(";/login;") });
  read.claims = { claims: { aal: "aal1", email: "me@example.com" } };
  await expect(AppLayout({ children: "page" })).rejects.toMatchObject({ digest: expect.stringContaining(";/mfa;") });
  expect(read.claimsCalls).toBe(2);
});

// (app)/error.tsx sits below this layout and cannot catch what the layout throws, so a failed read must not throw from it.
// QA-1 fix round 1, M2: the client list is unknown (null), not empty, so a client page keeps its own menu (menuClientId)
test("a failed shell read still renders the shell, with an unknown client list, no Plans and prices or Incidents, and no counts", async () => {
  read.shell = null;
  const tree = await AppLayout({ children: "page" });
  expect(find(tree, AppSidebar)?.props).toMatchObject({ clients: null, offer: false, owner: false, navGroups: {} });
  expect(find(tree, TopBar)?.props).toMatchObject({ email: "me@example.com", clients: null, offer: false, owner: false, tasks: null, navGroups: {} });
});

test("the clients come in one read with their pack names; a pack with no name is named by its key", async () => {
  read.shell = shell({
    clients: [
      { ...acme, id: 3, name: "Acme" },
      { ...acme, id: 4, name: "Beta", pack_key: "roofing" },
    ],
    packs: [{ key: "hvac", name: "HVAC" }],
  });
  const tree = await AppLayout({ children: "page" });
  expect(find(tree, AppSidebar)?.props.clients).toEqual([
    { id: 3, name: "Acme", city: "Chicago", pack: "HVAC", packKey: "hvac", demo: false, approvals: 0, admin: true, trifecta: false },
    { id: 4, name: "Beta", city: "Chicago", pack: "roofing", packKey: "roofing", demo: false, approvals: 0, admin: true, trifecta: false },
  ]);
  expect(read.shellCalls).toBe(1);
});

// Task R6a-7 (EN458): Trifecta's own account carries `trifecta` (its menu has Prospecting), from one ask (trifecta_client_ids) made only when an
// ai-agency account is listed; a failed ask leaves Prospecting out
test("Trifecta's own account is marked for Prospecting, from one ask made only with an ai-agency account listed; a failed ask marks none", async () => {
  read.shell = shell({
    clients: [{ ...acme, id: 3, name: "Acme" }, { ...acme, id: 5, name: "Trifecta", pack_key: "ai-agency" }, { ...acme, id: 6, name: "An AI agency", pack_key: "ai-agency" }],
  });
  read.own = [5];
  const marked = async () => (find(await AppLayout({ children: "page" }), AppSidebar)?.props.clients as SidebarClient[]).map((c) => [c.id, c.trifecta]);
  expect(await marked()).toEqual([[3, false], [5, true], [6, false]]);
  expect(read.ownAsks).toBe(1);
  // fix round 1 (EN462, R11): the failed ask is logged with its code, and still marks none (fail closed)
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  read.own = Object.assign(new Error("could not check the accounts (PGRST301)"), { code: "PGRST301" });
  expect(await marked()).toEqual([[3, false], [5, false], [6, false]]);
  expect(logged).toHaveBeenCalledWith("could not mark Trifecta's own account", { code: "PGRST301" });
  read.shell = shell({ clients: [{ ...acme, id: 3, name: "Acme" }] });
  read.ownAsks = 0;
  await AppLayout({ children: "page" });
  expect(read.ownAsks).toBe(0); // no ai-agency account: nothing asked
});

// Task DS-4 (demo-sprint-spec.md §8): an owner's demo prospects' clients are marked, so the switcher leaves them out; the rows are owners'
// only, so no one else asks. A failed read is logged with its code and marks none.
test("an owner's demo prospects' clients are marked for the switcher, from one read made for owners only; a failed read marks none", async () => {
  read.shell = shell({ clients: [{ ...acme, id: 3, name: "Acme" }, { ...acme, id: 7, name: "Valley Heating (Demo)" }] });
  read.prospects = [7];
  const marked = async () => (find(await AppLayout({ children: "page" }), AppSidebar)?.props.clients as SidebarClient[]).map((c) => [c.id, c.prospect === true]);
  expect(await marked()).toEqual([[3, false], [7, true]]);
  expect(read.prospectAsks).toBe(1);
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  read.prospects = Object.assign(new Error("could not read the demo line (PGRST301)"), { code: "PGRST301" });
  expect(await marked()).toEqual([[3, false], [7, false]]);
  expect(logged).toHaveBeenCalledWith("could not mark the demo line's clients", { code: "PGRST301" });
  read.shell = shell({ clients: [{ ...acme, id: 7, name: "Valley Heating (Demo)" }], roles: [{ agency_id: 1, role: "admin" }] });
  read.prospectAsks = 0;
  await AppLayout({ children: "page" });
  expect(read.prospectAsks).toBe(0);
});

// Task P-1 (EN867): the two asks go out together, so the layout waits for one round trip, not two
test("an owner's demo line and Trifecta's own account are asked together", async () => {
  read.shell = shell({ clients: [{ ...acme, id: 5, name: "Trifecta", pack_key: "ai-agency" }, { ...acme, id: 7, name: "Valley Heating (Demo)" }] });
  read.own = [5];
  read.prospects = [7];
  const clients = find(await AppLayout({ children: "page" }), AppSidebar)?.props.clients as SidebarClient[];
  // each is asked before the other answers, in either order
  expect(read.log.indexOf("own asked")).toBeLessThan(read.log.indexOf("prospects answered"));
  expect(read.log.indexOf("prospects asked")).toBeLessThan(read.log.indexOf("own answered"));
  expect(clients.map((c) => [c.id, c.trifecta, c.prospect === true])).toEqual([[5, true, false], [7, false, true]]);
});

// Task 32: the sidebar's "Approvals" count, per client
test("each client carries the approvals waiting for the user", async () => {
  read.shell = shell({ clients: [{ ...acme, id: 3, name: "Acme" }, { ...acme, id: 4, name: "Real Co" }], approvals: [3, 3] });
  const clients = find(await AppLayout({ children: "page" }), AppSidebar)?.props.clients as SidebarClient[];
  expect(clients.map((c) => [c.id, c.approvals])).toEqual([[3, 2], [4, 0]]);
});

test("each client carries whether its agency is the demo workspace, to the sidebar and the top bar", async () => {
  read.shell = shell({ clients: [{ ...acme, id: 3, name: "Acme (Demo)", agencies: { is_demo: true } }, { ...acme, id: 4, name: "Real Co", agencies: { is_demo: false } }] });
  const tree = await AppLayout({ children: "page" });
  const flags = (props: Record<string, unknown> | undefined) => (props?.clients as { id: number; demo: boolean }[]).map((c) => [c.id, c.demo]);
  expect(flags(find(tree, AppSidebar)?.props)).toEqual([[3, true], [4, false]]);
  expect(flags(find(tree, TopBar)?.props)).toEqual([[3, true], [4, false]]);
});

// `owner` shows the owners-only Incidents item (Funding Task 17); an admin keeps the `offer` items without it, staff get neither.
test("the owner flag goes to the sidebar and the top bar for owners only", async () => {
  const flags = async () => {
    const tree = await AppLayout({ children: "page" });
    return [find(tree, AppSidebar)?.props.owner, find(tree, TopBar)?.props.owner, find(tree, AppSidebar)?.props.offer, find(tree, TopBar)?.props.offer];
  };
  expect(await flags()).toEqual([true, true, true, true]);
  read.shell = shell({ roles: [{ agency_id: 1, role: "admin" }] });
  expect(await flags()).toEqual([false, false, true, true]);
  read.shell = shell({ roles: [{ agency_id: 1, role: "staff" }] });
  expect(await flags()).toEqual([false, false, false, false]);
});

// AIO-1 fix round 1 (security side note): the Demo line link only for an owner of our own agency (demo_line_open), asked for owners only;
// a failed ask hides it
test("the Demo line flag goes to the sidebar and the top bar for owners of our own agency only; a failed ask hides it", async () => {
  const flags = async () => {
    const tree = await AppLayout({ children: "page" });
    return [find(tree, AppSidebar)?.props.demoLine, find(tree, TopBar)?.props.demoLine];
  };
  expect(await flags()).toEqual([true, true]);
  read.demoLine = false;
  expect(await flags()).toEqual([false, false]);
  read.demoLine = new Error("down");
  expect(await flags()).toEqual([false, false]);
  const asked = read.demoLineAsks;
  read.demoLine = true;
  read.shell = shell({ roles: [{ agency_id: 1, role: "admin" }] });
  expect(await flags()).toEqual([false, false]);
  expect(read.demoLineAsks).toBe(asked); // never asked for someone who owns no agency
});

test("each listed client carries its entitlements, in the sidebar and the top bar; one with no plan row keeps the core items", async () => {
  read.shell = shell({ clients: [{ ...acme, id: 3, name: "Acme" }, { ...acme, id: 4, name: "Beta" }], entitlements: [plan(3, ["automations", "calendar", "crm", "made_up"])] });
  const tree = await AppLayout({ children: "page" });
  for (const props of [find(tree, AppSidebar)?.props, find(tree, TopBar)?.props]) {
    const listed = props?.clients as SidebarClient[];
    expect(listed[0]!.entitlements).toEqual({ all: false, modules: ["automations", "calendar", "crm"] }); // a module this code does not know grants nothing
    expect(listed[1]!.entitlements).toBeUndefined();
    const items = [{ label: "Contacts" }, { label: "Lenders", module: "lender_hub" as const }];
    expect(clientNav(items, listed[1]).map((item) => item.label)).toEqual(["Contacts"]);
  }
});

// The sidebar and the top bar are client components: their props reach the browser. Staff read the notice text (spec §7.3), never the
// raw used and cap counts, so only the module part of each client's entitlements may get that far.
test("the sidebar and the top bar get the modules of each client and never its usage counts", async () => {
  const usage = { ai_messages: { used: 1234, included: 4321 }, ai_voice_minutes: { used: 7, included: null } };
  read.shell = shell({ clients: [{ ...acme, id: 3, name: "Acme" }], entitlements: [{ ...plan(3, ["automations", "crm"], usage), all_modules: true }] });
  const tree = await AppLayout({ children: "page" });
  for (const props of [find(tree, AppSidebar)?.props, find(tree, TopBar)?.props]) {
    const listed = props?.clients as SidebarClient[];
    expect(listed[0]!.entitlements).toEqual({ all: true, modules: ["automations", "crm"] });
    const sent = JSON.stringify(props);
    for (const leak of ["usage", "1234", "4321", "ai_messages"]) expect(sent).not.toContain(leak);
  }
});

test("the top bar gets the user's open tasks", async () => {
  read.shell = shell({ open_tasks: 3 });
  expect(find(await AppLayout({ children: "page" }), TopBar)?.props.tasks).toBe(3);
});

test("each client says whether the user is an owner or admin of that client's own agency (Task 96 review M5)", async () => {
  read.shell = shell({ clients: [{ ...acme, id: 3, name: "A", agency_id: 1 }, { ...acme, id: 4, name: "B", agency_id: 2 }] });
  const clients = find(await AppLayout({ children: "page" }), AppSidebar)?.props.clients as SidebarClient[];
  expect(clients.map((c) => [c.id, c.admin])).toEqual([[3, true], [4, false]]);
});

// UI-1 (EN858): the menu's groups as the person left them, from the nav-groups cookie, to both menus (the sidebar and the sheet)
test("the folded and opened groups reach the sidebar and the sheet from the cookie; a bad cookie is no choice", async () => {
  read.navCookie = encodeURIComponent(JSON.stringify({ Automate: true, Funding: false }));
  let tree = await AppLayout({ children: "page" });
  for (const props of [find(tree, AppSidebar)?.props, find(tree, TopBar)?.props]) expect(props?.navGroups).toEqual({ Automate: true, Funding: false });
  read.navCookie = "%7Bbroken";
  tree = await AppLayout({ children: "page" });
  expect(find(tree, AppSidebar)?.props.navGroups).toEqual({});
  read.navCookie = undefined;
});
