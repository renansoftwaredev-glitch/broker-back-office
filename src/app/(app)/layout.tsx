import { redirect } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { TopBar } from "@/components/top-bar";
import { canManageBilling, getClients, getMemberRoles, getPackNames } from "@/lib/data/load";
import { toSidebarClients } from "@/lib/shell";
import { createServerSupabase } from "@/lib/supabase/server";

// Defense in depth for full page loads: the proxy is only an optimistic gate. RLS (which also needs aal2) is the real control.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createServerSupabase();
  const { data } = await supabase.auth.getClaims();
  if (!data) redirect("/login");
  if (data.claims.aal !== "aal2") redirect("/mfa");

  // The sidebar must not take the page down: (app)/error.tsx sits below this layout and cannot catch what it throws. A failed read
  // leaves the sidebar with no clients (the Agency links still work). Only the error code is logged: the message can carry row values.
  // A failed roles read (getMemberRoles logs its code) leaves Plans and prices and Incidents out. `owner` shows the owners-only Incidents item.
  const [clients, packs, roles] = await Promise.all([getClients(), getPackNames(), getMemberRoles().catch(() => [])]);
  const offer = canManageBilling(roles);
  const owner = roles.some((member) => member.role === "owner");
  if (clients.error || packs.error) console.error("could not load the sidebar", { code: (clients.error ?? packs.error)?.code });
  const sidebarClients = toSidebarClients(clients.error ? [] : (clients.data ?? []), packs.error ? [] : (packs.data ?? []));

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
          <TopBar email={data.claims.email ?? "Account"} clients={sidebarClients} offer={offer} owner={owner} />
          <main id="main" tabIndex={-1} className="flex-1 px-4 pt-7 pb-10 outline-none md:px-8">
            {children}
          </main>
        </div>
      </div>
    </>
  );
}
