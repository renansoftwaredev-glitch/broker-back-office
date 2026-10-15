import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { appUrl } from "@/lib/app-url";
import { isLinkToken, tokenHash } from "@/lib/proposals/token";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { csrfFor, isProgramCode, partnerPath, SESSION_COOKIE } from "./auth";

// The partner portal's server side (Task 94a): the program by its public code, and who is signed in. Partners have no CRM login; every
// read goes through a service-role definer that filters by the session's own partner (partner_session_read). Nothing here logs a cookie,
// a token, an address or a name.

export const appOrigin = () => new URL(appUrl("/")).origin;

/** The program at /partners/<code> with its client's time zone, or null (malformed, unknown, or its client in Deleted). */
export const programByCode = cache(async (code: string): Promise<{ name: string; timezone: string } | null> => {
  if (!isProgramCode(code)) return null;
  const { data, error } = await createAdminSupabase()
    .from("partner_programs")
    .select("name, clients!inner(deleted_at, timezone)")
    .eq("code", code)
    .is("clients.deleted_at", null)
    .maybeSingle();
  if (error) throw Object.assign(new Error("Could not read the partner program"), { code: error.code });
  return data ? { name: data.name, timezone: data.clients.timezone } : null; // the client's time zone: dates on the partner's pages
});

// earns: whether the partner earns commission (Task 94d: the portal's Earnings link)
export type PartnerSession = { person: string; email: string; partner: string; partnerCode: string; program: string; earns: boolean; csrf: string };

/** Who is signed in on this program (the cookie's session), or null. */
export const readSession = cache(async (code: string): Promise<PartnerSession | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!isProgramCode(code) || !isLinkToken(token)) return null;
  const { data, error } = await createAdminSupabase().rpc("partner_session_read", { p_code: code, p_session_hash: tokenHash(token) });
  if (error) throw Object.assign(new Error("Could not read the partner session"), { code: error.code });
  const row = data as { person: string; email: string; partner: string; partner_code: string; program: string; earns: boolean } | null;
  return row
    ? { person: row.person, email: row.email, partner: row.partner, partnerCode: row.partner_code, program: row.program, earns: row.earns === true, csrf: csrfFor(token) }
    : null;
});

/** The session cookie's token as sent (checked by the definer that reads with it), or "". */
export const cookieToken = async (): Promise<string> => (await cookies()).get(SESSION_COOKIE)?.value ?? "";

/** A 303 to a path of the portal (a path, so the browser resolves it on the app's own origin), optionally with a Set-Cookie. */
export function seeOther(path: string, ...cookies: string[]): Response {
  const headers = new Headers({ Location: path, "Cache-Control": "no-store" });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}

export const forbidden = () => new Response("Forbidden", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export const signInPath = (code: string, query = "") => partnerPath(code, `/sign-in${query}`);
