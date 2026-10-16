import "server-only";
import { cache } from "react";
import { CODE_MESSAGES, fail, type Supabase } from "@/lib/actions/common";
import { MODULE_KEYS, type ModuleKey } from "@/lib/proposals/modules";
import { isRecord } from "@/lib/record";
import { fromShell } from "@/lib/data/load";
import { createServerSupabase } from "@/lib/supabase/server";
import { type Entitlements, hasModule, isCore, noEntitlements, USAGE_METRIC_KEYS } from "./setup";

type Row = { client_id: number; all_modules: boolean; modules: string[]; usage: unknown };

const isModuleKey = (key: string): key is ModuleKey => (MODULE_KEYS as readonly string[]).includes(key);

// One answer of public.client_entitlements as the TypeScript shape. A module this code does not know is left out (it grants nothing here),
// and so is a usage entry that is not { used: number, included: number | null }: no entry means no notice.
export function toEntitlements(row: Row): Entitlements {
  const usage: Entitlements["usage"] = {};
  const counted = isRecord(row.usage) ? row.usage : {};
  for (const metric of USAGE_METRIC_KEYS) {
    const entry = counted[metric];
    if (isRecord(entry) && typeof entry.used === "number" && (entry.included === null || typeof entry.included === "number")) usage[metric] = { used: entry.used, included: entry.included };
  }
  return { client_id: row.client_id, all: row.all_modules, modules: row.modules.filter(isModuleKey), usage };
}

// What each client may use, one rpc for all of them. The database returns a row for each id the caller can reach and none for the rest. A
// failed call returns an empty map (the code is logged, never the message, which can carry row values), so a gated item stays hidden.
export async function loadEntitlements(supabase: Supabase, clientIds: number[]): Promise<Map<number, Entitlements>> {
  if (clientIds.length === 0) return new Map();
  const { data, error } = await supabase.rpc("client_entitlements", { p_client_ids: clientIds });
  if (error) {
    console.error("could not load the plans", { code: error.code });
    return new Map();
  }
  return new Map((data ?? []).map((row) => [row.client_id, toEntitlements(row)]));
}

// One read per render, none when the app shell (Task 99) lists the client; a server action pays one read per call (React's `cache` memoizes
// per render, not inside a server action body). The client layout's usage notice and every gated page of one render share it. A client
// with no row (or a failed read) has the core only.
export const getEntitlements = cache(
  (clientId: number): Promise<Entitlements> =>
    fromShell(
      (shell) => {
        const own = shell.entitlements.find((row) => row.client_id === clientId);
        if (own) return toEntitlements(own);
        return shell.clients.some((client) => client.id === clientId) ? noEntitlements(clientId) : undefined;
      },
      async () => (await loadEntitlements(await createServerSupabase(), [clientId])).get(clientId) ?? noEntitlements(clientId),
    ),
);

// For pages: whether the client's plan holds the module. A core key is true without asking the database.
export async function moduleOn(clientId: number, key: ModuleKey): Promise<boolean> {
  return isCore(key) || hasModule(await getEntitlements(clientId), key);
}

// For server actions, which a page's check does not cover: ends the action with PL001 when the module is off, or when the plan cannot be
// read (a failed read is the core only, so it refuses).
export async function requireModule(clientId: number, key: ModuleKey): Promise<void> {
  if (!(await moduleOn(clientId, key))) throw fail(CODE_MESSAGES.PL001!);
}
