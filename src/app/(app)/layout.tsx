import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { TopBar } from "@/components/top-bar";
import { canManageBilling, getClaims, getDemoLineOpen, getDemoProspectClientIds, getShell, getTrifectaClientIds } from "@/lib/data/load";
import { NAV_COOKIE, readNavCookie } from "@/lib/nav";
import { toEntitlements } from "@/lib/plans/entitlements";
import { toSidebarClients } from "@/lib/shell";

// Defense in depth for full page loads: the proxy is only an optimistic gate. RLS (which also needs aal2) is the real control.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // The shell's reads (one rpc, Task 99) start with the claims check, not after it: they go through row-level security (which needs aal2), so
  // a session without full MFA reads nothing, and nothing is rendered before the redirects below. The pages of this render take their
  // client, roles and plan from the same answer (getShell).
  const [data, shell, jar] = await Promise.all([getClaims(), getShell(), cookies()]);
  if (!data) redirect("/login");
  if (data.claims.aal !== "aal2") redirect("/mfa");

  // The sidebar must not take the page down: (app)/error.tsx sits below this layout and cannot catch what it throws. A failed read (getShell
  // logs its code) leaves the sidebar with no clients (the Agency links still work), Plans and prices and Incidents out, and no counts.
  // `owner` shows the owners-only Incidents item. Each listed client carries what its plan turns on (a client with no plan row keeps only
  // its core items, so a gated item is hidden, never shown), the approvals waiting for this user there (engine Task 32), and the top bar the
  // user's open tasks (Task 96b; null when they could not be counted).
  const roles = shell?.roles ?? [];
  const offer = canManageBilling(roles);
  const owner = roles.some((member) => member.role === "owner");
  const clients = shell?.clients ?? [];
  // Task P-1 (EN867): the asks below go out together, one round trip instead of several.
  const [prospects, trifecta, demoLine] = await Promise.all([
    // Task DS-4: an owner's demo prospects' clients, which the switcher leaves out (only owners read the rows); a failed read is logged with
    // its code and marks none
    owner && clients.length > 0
      ? getDemoProspectClientIds().catch((error: unknown) => {
          console.error("could not mark the demo line's clients", { code: (error as { code?: string }).code ?? "UNEXPECTED" });
          return new Set<number>();
        })
      : new Set<number>(),
    // Task R6a-7: Trifecta's own account (its menu has Prospecting), in one ask, made only when an ai-agency account is listed; a failed ask
    // leaves Prospecting out
    // Task R6a-7 fix round 1 (EN462, R11): a failed read is logged with its code, as getShell's is; Prospecting then stays out (fail closed)
    clients.some((c) => c.pack_key === "ai-agency")
      ? getTrifectaClientIds().catch((error: unknown) => {
          console.error("could not mark Trifecta's own account", { code: (error as { code?: string }).code ?? "UNEXPECTED" });
          return new Set<number>();
        })
      : new Set<number>(),
    // AIO-1 fix round 1: the Demo line link only for an owner of our own agency (demo_line_open, as the page asks); a failed ask hides it
    owner ? getDemoLineOpen().catch(() => false) : false,
  ]);
  const listed = toSidebarClients(clients, shell?.packs ?? [], prospects);
  const entitlements = new Map((shell?.entitlements ?? []).map((row) => [row.client_id, toEntitlements(row)]));
  const approvals = new Map<number, number>();
  for (const clientId of shell?.approvals ?? []) approvals.set(clientId, (approvals.get(clientId) ?? 0) + 1);
  // The sidebar and the top bar are client components, so their props reach the browser: they get the module part only, never `usage`.
  // owner or admin of each client's own agency (the palette's owner-and-admin settings, Task 96 review M5)
  const agencyOf = new Map(clients.map((c) => [c.id, c.agency_id]));
  const navGroups = readNavCookie(jar.get(NAV_COOKIE)?.value);
  const sidebarClients = listed.map((client) => {
    const own = entitlements.get(client.id);
    const agency = agencyOf.get(client.id);
    const counted = { ...client, approvals: approvals.get(client.id) ?? 0, admin: agency !== undefined && canManageBilling(roles, agency), trifecta: trifecta.has(client.id) };
    return own ? { ...counted, entitlements: { all: own.all, modules: own.modules } } : counted;
  });

  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <div className="flex flex-1">
        {/* null: the shell read failed, so the list is unknown, not empty (a client page keeps its menu: QA-1 fix round 1, M2) */}
        {/* UI-1 (EN858): the menu's groups as the person folded or opened them */}
        <AppSidebar clients={shell ? sidebarClients : null} offer={offer} owner={owner} demoLine={demoLine} navGroups={navGroups} />
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar email={data.claims.email ?? "Account"} clients={shell ? sidebarClients : null} offer={offer} owner={owner} demoLine={demoLine} tasks={shell ? shell.open_tasks : null} navGroups={navGroups} />
          {/* A page with a button pinned to the bottom of a phone screen keeps its last line clear of it (Task 98-1). A utility, so it wins
              over pb-10 (as a component rule it never applied: QA-1 G20). */}
          <main id="main" tabIndex={-1} className="flex-1 px-4 pt-7 pb-10 outline-none max-md:has-[[data-pinned-bar]]:pb-24 md:px-8">
            {children}
          </main>
        </div>
      </div>
    </>
  );
}
