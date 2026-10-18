// The browser half of the error capture (engine Task 89, EN178): an uncaught error, an unhandled rejection or an error page's error goes
// to POST /api/errors, scrubbed first (scrub.ts: no message, no query, no token, no email address). At most 5 reports a page load [A], so
// an error in a loop cannot flood the app. Never throws.
import { errorShape, scrubRoute, scrubStack } from "./scrub";

let sent = 0;

export function reportBrowserError(error: unknown): void {
  if (sent >= 5 || typeof window === "undefined") return;
  sent += 1;
  try {
    const e = error instanceof Error ? error : null;
    const digest = (e as { digest?: unknown } | null)?.digest;
    const body = JSON.stringify({
      route: scrubRoute(window.location.pathname),
      name: e?.name ?? "Error",
      code: errorShape(e) ?? undefined, // its shape, never its message (Task C158)
      stack: scrubStack(e?.stack) ?? undefined,
      digest: typeof digest === "string" ? digest : undefined,
    });
    const queued = navigator.sendBeacon?.("/api/errors", new Blob([body], { type: "application/json" }));
    if (!queued) void fetch("/api/errors", { method: "POST", body, headers: { "content-type": "application/json" }, keepalive: true }).catch(() => {});
  } catch {
    // reporting must never break the page
  }
}
