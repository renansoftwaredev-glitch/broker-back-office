import { redirect } from "next/navigation";
import { AppLink } from "@/components/app-link";
import { SignOutButton } from "@/components/sign-out-button";
import { createServerSupabase } from "@/lib/supabase/server";

// Defense in depth for full page loads: the proxy is only an optimistic gate. RLS (which also needs aal2) is the real control.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createServerSupabase();
  const { data } = await supabase.auth.getClaims();
  if (!data) redirect("/login");
  if (data.claims.aal !== "aal2") redirect("/mfa");
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:rounded-md focus:bg-background focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <header className="border-b">
        <nav aria-label="Main" className="mx-auto flex w-full max-w-6xl items-center gap-6 px-6 py-2">
          <span className="font-semibold">AI CRM</span>
          <AppLink href="/clients">Clients</AppLink>
          <AppLink href="/tasks">My tasks</AppLink>
          <AppLink href="/packs">Packs</AppLink>
          <span className="ml-auto">
            <SignOutButton />
          </span>
        </nav>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 p-6 outline-none">
        {children}
      </main>
    </>
  );
}
