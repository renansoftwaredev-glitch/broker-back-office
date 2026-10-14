import { redirect } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { TopBar } from "@/components/top-bar";
import { canManageBilling, getClaims, getClients, getMemberRoles, getPackNames } from "@/lib/data/load";
import { loadEntitlements } from "@/lib/plans/entitlements";
import type { Entitlements } from "@/lib/plans/setup";
import { toSidebarClients } from "@/lib/shell";
import { createServerSupabase } from "@/lib/supabase/server";

// Defense in depth for full page loads: the proxy is only an optimistic gate. RLS (which also needs aal2) is the real control.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // The shell's reads start with the claims check, not after it: they go through row-level security (which needs aal2), so a session
  // without full MFA reads nothing, and nothing is rendered before the redirects below. getMemberRoles shares the claims (getClaims).
  const shell = Promise.all([getClients(), getPackNames(), getMemberRoles().catch(() => [])]);
  shell.catch(() => {}); // a redirect below leaves it unread: its failure must not surface as an unhandled rejection
  const [supabase, data] = await Promise.all([createServerSupabase(), getClaims()]);
  if (!data) redirect("/login");
  if (data.claims.aal !== "aal2") redirect("/mfa");

  // The sidebar must not take the page down: (app)/error.tsx sits below this layout and cannot catch what it throws. A failed read
  // leaves the sidebar with no clients (the Agency links still work). Only the error code is logged: the message can carry row values.
  // A failed roles read (getMemberRoles logs its code) leaves Plans and prices and Incidents out. `owner` shows the owners-only Incidents item.
  const [clients, packs, roles] = await shell;
  const offer = canManageBilling(roles);
  const owner = roles.some((member) => member.role === "owner");
  if (clients.error || packs.error) console.error("could not load the sidebar", { code: (clients.error ?? packs.error)?.code });
  const listed = toSidebarClients(clients.error ? [] : (clients.data ?? []), packs.error ? [] : (packs.data ?? []));
  // What each listed client's plan turns on, in one read. loadEntitlements logs a failed call's code and answers an empty map; a load that
  // throws is caught here as the roles read is. Either way every client keeps only its core items, so a gated item is hidden, never shown.
  // and the approvals each client has waiting for this user (engine Task 32: the sidebar's count; null = every client they reach). A failed
  // read shows no count, never a wrong one.
  // and the user's open tasks, for the top bar's My tasks (Task 96b; head only, a count)
  const [entitlements, waiting, openTasks] = await Promise.all([
    loadEntitlements(supabase, listed.map((client) => client.id)).catch((error: unknown) => {
      console.error("could not load the plans of the listed clients", { code: error instanceof Error ? error.name : "UNKNOWN" });
      return new Map<number, Entitlements>();
    }),
    supabase.rpc("approvals_waiting", {}).select("client_id"),
    supabase.from("tasks").select("id", { count: "exact", head: true }).eq("assignee_user_id", data.claims.sub).is("done_at", null),
  ]);
  if (waiting.error) console.error("could not count the approvals", { code: waiting.error.code });
  if (openTasks.error) console.error("could not count the open tasks", { code: openTasks.error.code });
  const approvals = new Map<number, number>();
  for (const { client_id } of waiting.data ?? []) approvals.set(client_id, (approvals.get(client_id) ?? 0) + 1);
  // The sidebar and the top bar are client components, so their props reach the browser: they get the module part only, never `usage`.
  // owner or admin of each client's own agency (the palette's owner-and-admin settings, Task 96 review M5)
  const agencyOf = new Map((clients.error ? [] : (clients.data ?? [])).map((c) => [c.id, c.agency_id]));
  const sidebarClients = listed.map((client) => {
    const own = entitlements.get(client.id);
    const agency = agencyOf.get(client.id);
    const counted = { ...client, approvals: approvals.get(client.id) ?? 0, admin: agency !== undefined && canManageBilling(roles, agency) };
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
        <AppSidebar clients={sidebarClients} offer={offer} owner={owner} />
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar email={data.claims.email ?? "Account"} clients={sidebarClients} offer={offer} owner={owner} tasks={openTasks.error ? null : (openTasks.count ?? 0)} />
          <main id="main" tabIndex={-1} className="flex-1 px-4 pt-7 pb-10 outline-none md:px-8">
            {children}
          </main>
        </div>
      </div>
    </>
  );
}
