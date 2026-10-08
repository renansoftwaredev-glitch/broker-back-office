import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { createServerSupabase } from "@/lib/supabase/server";

// Target of invite and password-recovery emails (see supabase/templates). Verifies the one-time token hash,
// which starts a session, then sends the user to choose a password. Only these two types, and a fixed destination.
export async function GET(request: NextRequest) {
  const tokenHash = request.nextUrl.searchParams.get("token_hash");
  const type = request.nextUrl.searchParams.get("type");
  if (tokenHash && (type === "invite" || type === "recovery")) {
    const supabase = await createServerSupabase();
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (!error) redirect("/set-password");
  }
  redirect("/login?link=expired");
}
