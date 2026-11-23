// A stand-in for the official sites whose pages the monitor watches (Phase 3 Task 50), so no test reaches a real site. With GRANT_DOCS_BASE_URL
// set to its url (tests only; refused in production), fetchOfficial sends each request's path and query here, whatever its host. `pages`
// answers by path and query: a status, a type, headers (a Location for a redirect, a Retry-After) and a body; a path with no page is a 404.
// `requests` keeps each request's path, its User-Agent and when it came (Date.now(), so fake timers date it too).
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type WatchedSitePage = { status?: number; type?: string; headers?: Record<string, string>; body?: string };
export type WatchedSiteMock = {
  url: string;
  pages: Map<string, WatchedSitePage>;
  requests: { path: string; userAgent: string | null; at: number }[];
  close(): Promise<void>;
};

export async function startWatchedSiteMock(): Promise<WatchedSiteMock> {
  const holder: { server?: Server } = {};
  const mock: WatchedSiteMock = {
    url: "",
    pages: new Map(),
    requests: [],
    close: () => new Promise((resolve) => {
      holder.server!.close(() => resolve());
      holder.server!.closeAllConnections();
    }),
  };
  holder.server = createServer((request, response) => {
    const path = request.url ?? "/";
    const agent = request.headers["user-agent"];
    mock.requests.push({ path, userAgent: typeof agent === "string" ? agent : null, at: Date.now() });
    const page = mock.pages.get(path);
    response.writeHead(page?.status ?? (page ? 200 : 404), { "content-type": page?.type ?? "text/html; charset=utf-8", ...page?.headers });
    response.end(page?.body ?? (page ? "" : "not found"));
  });
  await new Promise<void>((resolve, reject) => holder.server!.once("error", reject).listen(0, "127.0.0.1", resolve));
  mock.url = `http://127.0.0.1:${(holder.server.address() as AddressInfo).port}`;
  return mock;
}
