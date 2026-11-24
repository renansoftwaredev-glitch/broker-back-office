// @vitest-environment happy-dom
import { act, createElement, type ReactElement, type ReactNode, isValidElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import type { Shell } from "@/lib/data/load";

// Grant intelligence Task 25 (ruling T25-b; the Task 8 minor): the sidebar of a person who is an admin of agency A and staff of agency B. The
// (app) layout marks each client admin by the client's own agency, and the sidebar it renders gives Review, Sources and Retention on A's
// funding client only. The real layout and the real sidebar in a DOM; the shell read, the router and the shell's counts are stand-ins.
const path = vi.hoisted(() => ({ current: "/clients/3" }));
const shell = vi.hoisted(() => ({ value: null as Shell | null }));
// only the reads are stand-ins: the agency rule under test is the real canManageBilling
vi.mock("@/lib/data/load", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/data/load")>()),
  getClaims: async () => ({ claims: { aal: "aal2", email: "me@example.com" } }),
  getShell: async () => shell.value,
  getTrifectaClientIds: async () => new Set<number>(),
  getDemoProspectClientIds: async () => new Set<number>(),
}));
// UI-1: the layout reads the folded groups' cookie; none is set here
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => path.current, useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => createElement("a", { href, ...Object.fromEntries(Object.entries(rest).filter(([k]) => k !== "prefetch")) }, children),
}));
vi.mock("next/image", () => ({ default: ({ alt }: { alt: string }) => createElement("img", { alt }) }));
vi.mock("@/lib/shell-client", () => ({ askAttention: async () => 0, askUnread: async () => 0, askProspecting: async () => 0, askGrantReview: async () => 0, askGrantPrograms: async () => 0 }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import AppLayout from "@/app/(app)/layout";
import { AppSidebar } from "@/components/app-sidebar";

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

function find(node: ReactNode, type: unknown): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) return node.map((child) => find(child, type)).find(Boolean);
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  return node.type === type ? node : find(node.props.children as ReactNode, type);
}

const client = (id: number, agency: number, name: string) =>
  ({ id, name, agency_id: agency, timezone: "America/Chicago", pack_key: "funding", pack_version: 1, status: "active", tag_options: [], agencies: null }) as Shell["clients"][number];
const grantDesk = (clientId: number) => ({ client_id: clientId, all_modules: false, modules: ["grant_desk"], usage: {} }) as unknown as Shell["entitlements"][number];

test("an admin of agency A and staff of agency B gets Review, Sources and Retention on A's funding client only", async () => {
  shell.value = {
    clients: [client(3, 1, "Alpha Funding"), client(4, 2, "Beta Funding")], packs: [{ key: "funding", name: "Funding" }],
    roles: [{ agency_id: 1, role: "admin" }, { agency_id: 2, role: "staff" }] as Shell["roles"], entitlements: [grantDesk(3), grantDesk(4)], approvals: [], open_tasks: 0,
  };
  const props = find(await AppLayout({ children: "page" }), AppSidebar)!.props as Parameters<typeof AppSidebar>[0];
  expect(props.clients?.map((c) => [c.id, c.admin])).toEqual([[3, true], [4, false]]);

  const links = (at: string) => {
    path.current = at;
    act(() => root?.unmount());
    const host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    act(() => root!.render(createElement(AppSidebar, props)));
    return [...host.querySelectorAll("nav[aria-label=Main] a")].map((a) => a.getAttribute("href"));
  };
  const alpha = links("/clients/3");
  expect(alpha).toEqual(expect.arrayContaining(["/clients/3/grants", "/clients/3/grants/customers", "/clients/3/grants/review", "/clients/3/grants/sources", "/clients/3/grants/retention"]));
  const beta = links("/clients/4");
  expect(beta).toEqual(expect.arrayContaining(["/clients/4/grants", "/clients/4/grants/customers"]));
  for (const page of ["review", "sources", "retention"]) expect(beta).not.toContain(`/clients/4/grants/${page}`);
});
