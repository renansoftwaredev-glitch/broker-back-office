// A stand-in for the public websites the audit reads (Audit Task 7), so no test reaches a real site. With AUDIT_SITE_BASE_URL set (tests
// and the e2e run only; refused in production), the reader sends each request to GET /__site?url=<the address it would have read> here,
// with the headers it would have sent. `pages` holds each address's answer; an address it does not hold answers 404 (so a robots.txt that
// is not set allows everything, RFC 9309). `asked` records every address asked for, with its user agent, in order.
// Integration tests: startSiteMock() listens on port 0. E2E: the spec passes the port playwright.config.ts gave the app (AUDIT_SITE_MOCK_PORT).
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

// `hang`: the address never answers, so the reader's own timeout ends the request (re-review 1 R1)
export type SitePage = { status: number; headers?: Record<string, string>; body?: string; hang?: boolean };
export type SiteMock = {
  url: string;
  pages: Map<string, SitePage>;
  asked: { url: string; agent: string }[];
  /** An HTML page at `address` (200, text/html). */
  html(address: string, body: string, headers?: Record<string, string>): void;
  close(): Promise<void>;
};

export async function startSiteMock({ port = 0 }: { port?: number } = {}): Promise<SiteMock> {
  const pages = new Map<string, SitePage>();
  const asked: SiteMock["asked"] = [];
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://mock");
    const address = url.searchParams.get("url");
    if (url.pathname !== "/__site" || request.method !== "GET" || !address) {
      response.writeHead(404).end();
      return;
    }
    asked.push({ url: address, agent: String(request.headers["user-agent"] ?? "") });
    const page = pages.get(address);
    if (!page) {
      response.writeHead(404, { "content-type": "text/plain" }).end("not found");
      return;
    }
    if (page.hang) return;
    response.writeHead(page.status, page.headers ?? {}).end(page.body ?? "");
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    pages,
    asked,
    html: (address, body, headers = {}) => void pages.set(address, { status: 200, headers: { "content-type": "text/html; charset=utf-8", ...headers }, body }),
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections(); // a request left hanging would keep close() waiting
    }),
  };
}
