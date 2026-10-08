import { redirect } from "next/navigation";
import { createServerSupabase } from "@/lib/supabase/server";

// Defense in depth for full page loads: the proxy is only an optimistic gate. RLS (which also needs aal2) is the real control.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createServerSupabase();
  const { data } = await supabase.auth.getClaims();
  if (!data) redirect("/login");
  if (data.claims.aal !== "aal2") redirect("/mfa");
  return children;
}
