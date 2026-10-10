// Helpers for the admin scripts. Not importing src/lib/supabase/admin.ts: it imports "server-only", which throws outside Next.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

// Service-role client from NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (environment or .env.local).
export function serviceClient(): SupabaseClient<Database> {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // no .env.local: rely on the environment
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  return createClient<Database>(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
}

// True only for an address on this machine: localhost, 127.0.0.1 or [::1], exactly. Hosts that merely start with one of them
// ("localhost.example.com") and anything that is not a URL are not local.
export function isLocalUrl(url: string): boolean {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

// A port from the environment: `fallback` when the variable is unset or empty, else digits only from 1 to 65535. Anything else throws, so
// a typo cannot quietly fall back to the port another checkout uses.
export function parsePort(raw: string | undefined, fallback: number, name = "The port"): number {
  if (raw === undefined || raw === "") return fallback;
  const port = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!(port >= 1 && port <= 65535)) throw new Error(`${name} must be a port number from 1 to 65535, not "${raw}"`);
  return port;
}

// The app's address from the environment (APP_URL), as an origin: `fallback` when unset or empty, else an http(s) URL with a host, or
// it throws.
export function parseAppUrl(raw: string | undefined, fallback: string): string {
  const url = raw === undefined || raw === "" ? fallback : raw;
  const parsed = URL.canParse(url) ? new URL(url) : null;
  if (!parsed || !["http:", "https:"].includes(parsed.protocol) || parsed.hostname === "") {
    throw new Error(`APP_URL must be an http or https address with a host, not "${url}"`);
  }
  return parsed.origin;
}

// The port a URL points at, written out or the protocol's default.
export const portOf = (url: string): number => Number(new URL(url).port || (new URL(url).protocol === "https:" ? 443 : 80));

// The [api] port of supabase/config.toml, the port `supabase start` serves the API on; null when the setting is missing.
export function apiPortOf(toml: string): number | null {
  let section = "";
  for (const line of toml.split(/\r?\n/)) {
    const header = /^\s*\[([^\]]+)\]\s*(#.*)?$/.exec(line);
    if (header) section = header[1]!.trim();
    else if (section === "api") {
      const port = /^\s*port\s*=\s*(\d+)\s*(#.*)?$/.exec(line);
      if (port) return Number(port[1]);
    }
  }
  return null;
}

// Whether `url` is the local Supabase API: http (the local stack has no TLS) on localhost, 127.0.0.1 or [::1], at exactly `port`.
export function isLocalApiUrl(url: string, port: number): boolean {
  if (!URL.canParse(url)) return false;
  const parsed = new URL(url);
  return parsed.protocol === "http:" && isLocalUrl(url) && Number(parsed.port || 80) === port;
}

// Whether `key` is the service-role key of the running local stack, given the JSON of `supabase status -o json`: the legacy
// SERVICE_ROLE_KEY or the newer SECRET_KEY it prints. Neither key is ever returned or echoed.
export function keyMatchesStack(key: string, status: unknown): boolean {
  if (key === "" || typeof status !== "object" || status === null) return false;
  const printed = status as Record<string, unknown>;
  return [printed.SERVICE_ROLE_KEY, printed.SECRET_KEY].some((value) => typeof value === "string" && value === key);
}

// `supabase status -o json` of the local stack, or null when the CLI fails or the stack is not running. The command line is a constant.
function stackStatus(): unknown {
  const run = spawnSync("npx supabase status -o json", { shell: true, encoding: "utf8", timeout: 90_000, stdio: ["ignore", "pipe", "ignore"] });
  if (run.status !== 0) return null;
  try {
    return JSON.parse(run.stdout);
  } catch {
    return null;
  }
}

// serviceClient() for the scripts that write and delete a lot (the demo seed). It returns a client only when both of these hold, and it
// stops before any request is made otherwise:
//   1. NEXT_PUBLIC_SUPABASE_URL is http on localhost, 127.0.0.1 or [::1], at the API port of supabase/config.toml;
//   2. the local stack is running and prints this exact service-role key (so a hosted key behind a local-looking address is refused).
// What it cannot see: a tunnel or port forward that sends that exact local address, with the local stack's own key, on to another
// database. Messages name the host and the rule, never a key.
export function localServiceClient(): SupabaseClient<Database> {
  const client = serviceClient();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const port = apiPortOf(readFileSync("supabase/config.toml", "utf8"));
  if (port === null) throw new Error("Refusing to run: could not read the [api] port from supabase/config.toml. Nothing was changed.");
  if (!isLocalApiUrl(url, port)) {
    const host = URL.canParse(url) ? new URL(url).host : "an address that is not a URL";
    throw new Error(
      `Refusing to run: NEXT_PUBLIC_SUPABASE_URL points at ${host}. This script only runs against the local Supabase API (http://localhost, 127.0.0.1 or [::1] on port ${port}). Nothing was changed.`,
    );
  }
  if (!keyMatchesStack(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "", stackStatus())) {
    throw new Error(
      "Refusing to run: could not confirm that SUPABASE_SERVICE_ROLE_KEY belongs to the running local Supabase. Start local Supabase (npx supabase start) and make .env.local match npx supabase status. Nothing was changed.",
    );
  }
  return client;
}

// Moved to the team module, which the Team page shares; re-exported for the scripts and the e2e helpers.
export { findUserByEmail } from "@/lib/team/users";
