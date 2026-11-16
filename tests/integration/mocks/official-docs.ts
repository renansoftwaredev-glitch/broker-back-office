// A stand-in for the official hosts a grant's documents live on (Phase 3 Task 7), so no test reaches a real site. With GRANT_DOCS_BASE_URL
// set to its url (tests only; refused in production), the fetcher sends each document's path and query here, whatever its host. `pages`
// answers by path and query: a page's body with its type, ETag and Last-Modified (a request whose If-None-Match is the page's ETag gets a
// 304), or `status` alone (a 404, say); a path with no page is a 404. `requests` keeps each request's path and conditional headers.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type OfficialPage = { status?: number; type?: string; body?: Uint8Array | string; etag?: string; lastModified?: string };
export type OfficialDocsMock = {
  url: string;
  pages: Map<string, OfficialPage>;
  requests: { path: string; ifNoneMatch: string | null; ifModifiedSince: string | null }[];
  close(): Promise<void>;
};

export async function startOfficialDocsMock(): Promise<OfficialDocsMock> {
  const holder: { server?: Server } = {};
  const mock: OfficialDocsMock = {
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
    const header = (name: string) => (typeof request.headers[name] === "string" ? (request.headers[name] as string) : null);
    mock.requests.push({ path, ifNoneMatch: header("if-none-match"), ifModifiedSince: header("if-modified-since") });
    const page = mock.pages.get(path);
    if (!page || (page.status && page.status !== 200)) {
      response.writeHead(page?.status ?? 404, { "content-type": "text/plain" });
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
  await new Promise<void>((resolve) => holder.server!.listen(0, "127.0.0.1", resolve));
  mock.url = `http://127.0.0.1:${(holder.server.address() as AddressInfo).port}`;
  return mock;
}
