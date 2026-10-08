import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { positiveInt } from "@/lib/ids";
import { createServerSupabase } from "@/lib/supabase/server";

// A route id ("12") as a number; anything else is a 404.
export const parseId = (raw: string): number => positiveInt(raw) ?? notFound();

type Result<T> = { data: T; error: { code?: string } | null };

// A failed query becomes an error page. Only the error code is logged: the message can carry row values.
function ok<T>(result: Result<T>, what: string): T {
  if (result.error) {
    console.error(`could not ${what}`, { code: result.error.code });
    throw new Error(`Could not ${what}.`);
  }
  return result.data;
}

export const rows = <T>(result: Result<T[] | null>, what: string): T[] => ok(result, what) ?? [];
export const row = <R>(result: Result<R>, what: string): R => ok(result, what);

// A to-one embed ("clients(name)") arrives as an object; the generated types also allow a list.
export const one = <T>(value: T | T[] | null | undefined): T | null => (Array.isArray(value) ? (value[0] ?? null) : (value ?? null));

// The signed-in user's id, from the session's verified claims. The (app) layout has already required a full MFA session.
export const getUserId = cache(async () => {
  const supabase = await createServerSupabase();
  const { data } = await supabase.auth.getClaims();
  return data?.claims.sub ?? redirect("/login");
});

// Shared by the client layout and its pages: one query per request. A client the user cannot see is a 404.
export const getClient = cache(async (clientId: number) => {
  const supabase = await createServerSupabase();
  const client = row(
    await supabase.from("clients").select("id, name, timezone, pack_key, pack_version, tag_options").eq("id", clientId).maybeSingle(),
    "load the client",
  );
  return client ?? notFound();
});

// The clients the user can see, by name. One query per request, shared by the app shell's sidebar and the client list. The raw result is
// returned so that each caller decides what a failure means: the list shows the error page, the sidebar goes on with no clients.
export const getClients = cache(async () => {
  const supabase = await createServerSupabase();
  return supabase.from("clients").select("id, name, timezone, pack_key, pack_version, status").order("name");
});

// Pack names for the sidebar, newest version first (so the first name seen for a key is the current one).
export const getPackNames = cache(async () => {
  const supabase = await createServerSupabase();
  return supabase.from("packs").select("key, name").order("version", { ascending: false });
});
