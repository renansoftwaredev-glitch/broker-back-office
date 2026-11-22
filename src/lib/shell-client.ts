import type { PaletteEntry } from "@/lib/palette";
import type { ShellRequest } from "@/lib/shell-reads";

// The browser's side of POST /api/shell (src/lib/shell-reads.ts): a plain fetch, so a read never waits in, or holds up, the queue of server
// actions (saves) and page changes. Throws on any answer that is not a 200 with JSON; callers show nothing rather than a wrong number.
async function ask<T>(body: ShellRequest): Promise<T> {
  const response = await fetch("/api/shell", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw new Error(`shell ${response.status}`);
  return (await response.json()) as T;
}

export const askAttention = async (clientId: number) => (await ask<{ count: number }>({ what: "attention", clientId })).count;
export const askUnread = async (clientId: number) => (await ask<{ count: number }>({ what: "unread", clientId })).count;
export const askProspecting = async (clientId: number) => (await ask<{ count: number }>({ what: "prospecting", clientId })).count;
export const askGrantReview = async (clientId: number) => (await ask<{ count: number }>({ what: "grantReview", clientId })).count;
export const askGrantPrograms = async (clientId: number) => (await ask<{ count: number }>({ what: "grantPrograms", clientId })).count;
export const askWorkflows = async (clientId: number) => (await ask<{ workflows: { id: number; name: string }[] }>({ what: "workflows", clientId })).workflows;
export const askSearch = async (clientId: number | null, q: string) => (await ask<{ entries: PaletteEntry[] }>({ what: "search", clientId, q })).entries;
