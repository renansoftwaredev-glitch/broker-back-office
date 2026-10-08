import { notFound } from "next/navigation";
import { cache } from "react";
import { createServerSupabase } from "@/lib/supabase/server";

// A route id ("12") as a number; anything else is a 404.
export function parseId(raw: string): number {
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  return id;
}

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

// Shared by the client layout and its pages: one query per request. A client the user cannot see is a 404.
export const getClient = cache(async (clientId: number) => {
  const supabase = await createServerSupabase();
  const client = row(
    await supabase.from("clients").select("id, name, timezone, pack_key, pack_version, tag_options").eq("id", clientId).maybeSingle(),
    "load the client",
  );
  return client ?? notFound();
});
