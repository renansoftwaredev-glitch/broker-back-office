import { redirect } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { TopBar } from "@/components/top-bar";
import { getClients, getPackNames } from "@/lib/data/load";
import { inDemoAgency, toSidebarClients } from "@/lib/shell";
import { createServerSupabase } from "@/lib/supabase/server";

// Defense in depth for full page loads: the proxy is only an optimistic gate. RLS (which also needs aal2) is the real control.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createServerSupabase();
  const { data } = await supabase.auth.getClaims();
  if (!data) redirect("/login");
  if (data.claims.aal !== "aal2") redirect("/mfa");

  // The sidebar must not take the page down: (app)/error.tsx sits below this layout and cannot catch what it throws. A failed read
  // leaves the sidebar with no clients (the Agency links still work). Only the error code is logged: the message can carry row values.
  const [clients, packs] = await Promise.all([getClients(), getPackNames()]);
  if (clients.error || packs.error) console.error("could not load the sidebar", { code: (clients.error ?? packs.error)?.code });
  const sidebarClients = toSidebarClients(clients.error ? [] : (clients.data ?? []), packs.error ? [] : (packs.data ?? []));
  const demo = !clients.error && inDemoAgency(clients.data ?? []);

  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <div className="flex flex-1">
        <AppSidebar clients={sidebarClients} />
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar email={data.claims.email ?? "Account"} clients={sidebarClients} demo={demo} />
          <main id="main" tabIndex={-1} className="flex-1 px-4 pt-7 pb-10 outline-none md:px-8">
            {children}
          </main>
        </div>
      </div>
    </>
  );
}
