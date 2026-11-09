import { LINK_COPY } from "@/lib/funding/link-copy";

// The /d/ link page's one way to its routes (Funding Task 12; moved here in Task F1-5a so the page, its footer and the dead-link page share
// it): the routes are posted to under the page's own path, so the token is never a prop. Every failure, the network's included, comes back
// as one of the page's own strings (FC32), never the error's text.
const COPY = new Set<unknown>(Object.values(LINK_COPY));

// POSTs JSON to a route of this link. A 404 is a dead link; a 400 carries one of the page's own strings; anything else is `failed`. Task
// F1-4: a refusal also gives its status and, for a 400 or 409, the route's body and code (`error`), which the caller words from LINK_COPY.
export type PostResult = { ok: true; data: Record<string, unknown> } | { ok: false; message: string; status?: number; code?: string; body?: Record<string, unknown> };
export async function post(route: string, body: unknown, failed: string): Promise<PostResult> {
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
  if (response.status === 404) return { ok: false, message: LINK_COPY.unavailable, status: 404 };
  const reply = response.status === 400 || response.status === 409 ? ((await response.json().catch(() => null)) as Record<string, unknown> | null) : null;
  const error = reply?.error;
  const code = typeof error === "string" ? error : undefined;
  return { ok: false, message: response.status === 400 && COPY.has(error) ? (error as string) : failed, status: response.status, code, body: reply ?? undefined };
}
