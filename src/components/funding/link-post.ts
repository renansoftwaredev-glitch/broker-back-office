import { LINK_COPY } from "@/lib/funding/link-copy";

// The /d/ link page's one way to its routes (Funding Task 12; moved here in Task F1-5a so the page, its footer and the dead-link page share
// it): the routes are posted to under the page's own path, so the token is never a prop. Every failure, the network's included, comes back
// as one of the page's own strings (FC32), never the error's text.
const COPY = new Set<unknown>(Object.values(LINK_COPY));

// POSTs JSON to a route of this link. A 404 is a dead link; a 400 carries one of the page's own strings; anything else is `failed`.
export async function post(route: string, body: unknown, failed: string): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; message: string }> {
  let response: Response;
  try {
    response = await fetch(`${window.location.pathname.replace(/\/+$/, "")}${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    return { ok: false, message: LINK_COPY.network };
  }
  if (response.ok) return { ok: true, data: (await response.json()) as Record<string, unknown> };
  if (response.status === 404) return { ok: false, message: LINK_COPY.unavailable };
  const error = response.status === 400 ? ((await response.json().catch(() => null)) as { error?: unknown } | null)?.error : null;
  return { ok: false, message: COPY.has(error) ? (error as string) : failed };
}
