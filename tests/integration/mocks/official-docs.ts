// A stand-in for the official hosts a grant's documents live on (Phase 3 Task 7), so no test reaches a real site. With GRANT_DOCS_BASE_URL
// set to its url (tests only; refused in production), the fetcher sends each document's path and query here, whatever its host. `pages`
// answers by path and query: a page's body with its type, ETag and Last-Modified (a request whose If-None-Match is the page's ETag gets a
// 304), or `status` alone (a 404, say), with `location` for a redirect (FR-2 fix round 1); a path with no page is a 404. `requests` keeps each request's path and conditional headers, and
// `agents` its user agent at the same index (FR-2 L-2). `port`: the e2e run's fixed one (tests/e2e/global-setup.ts, Phase 3 Task 16); any free
// port otherwise.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type OfficialPage = { status?: number; type?: string; body?: Uint8Array | string; etag?: string; lastModified?: string; location?: string };
export type OfficialDocsMock = {
  url: string;
  pages: Map<string, OfficialPage>;
  requests: { path: string; ifNoneMatch: string | null; ifModifiedSince: string | null }[];
  agents: (string | null)[];
  close(): Promise<void>;
};

export async function startOfficialDocsMock({ port = 0 }: { port?: number } = {}): Promise<OfficialDocsMock> {
  const holder: { server?: Server } = {};
  const mock: OfficialDocsMock = {
    url: "",
    pages: new Map(),
    requests: [],
    agents: [],
    close: () => new Promise((resolve) => {
      holder.server!.close(() => resolve());
      holder.server!.closeAllConnections();
    }),
  };
  holder.server = createServer((request, response) => {
    const path = request.url ?? "/";
    const header = (name: string) => (typeof request.headers[name] === "string" ? (request.headers[name] as string) : null);
    mock.requests.push({ path, ifNoneMatch: header("if-none-match"), ifModifiedSince: header("if-modified-since") });
    mock.agents.push(header("user-agent"));
    const page = mock.pages.get(path);
    if (!page || (page.status && page.status !== 200)) {
      response.writeHead(page?.status ?? 404, { "content-type": "text/plain", ...(page?.location ? { location: page.location } : {}) });
      return void response.end("not found");
    }
    const headers = { ...(page.etag ? { etag: page.etag } : {}), ...(page.lastModified ? { "last-modified": page.lastModified } : {}) };
    if (page.etag && header("if-none-match") === page.etag) {
      response.writeHead(304, headers);
      return void response.end();
    }
    response.writeHead(200, { "content-type": page.type ?? "application/pdf", ...headers });
    response.end(page.body ?? "");
  });
  // a fixed port already taken fails here, named, instead of waiting forever
  await new Promise<void>((resolve, reject) => holder.server!.once("error", reject).listen(port, "127.0.0.1", resolve));
  mock.url = `http://127.0.0.1:${(holder.server.address() as AddressInfo).port}`;
  return mock;
}
