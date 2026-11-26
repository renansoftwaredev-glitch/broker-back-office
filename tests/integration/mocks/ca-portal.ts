// A stand-in for the California Grants Portal's CKAN datastore on data.ca.gov (Phase 3 Task 45), so no test reaches data.ca.gov. With
// CA_GRANTS_BASE_URL set to its url (tests only; refused in production), the sync's GET /api/3/action/datastore_search comes here and is
// answered as the portal answered the recorded page (tests/fixtures/grants/ca-portal/page-1.json, LIVE CHECK 6): `rows` is every row the
// stand-in holds (the recorded page's 100 to start; a test edits it between runs), served by the request's limit and offset with total = how
// many it holds, in the order of the fields the request sorts by (Task 45 fix round 1, M-3; fix round 6, m-1: PortalID, then _id) and in the order held otherwise. A request for another resource gets CKAN's not-found answer. Each request is recorded with the time it came in (`at`, epoch
// ms). `failing`: while above 0, each request is answered 500 (with Retry-After 0, so the client's own retries do not wait) and counts it
// down; Infinity fails every one.
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- recorded API bodies
export const recorded = (): Json => JSON.parse(readFileSync("tests/fixtures/grants/ca-portal/page-1.json", "utf8")).response;
export const RESOURCE = "111c8c88-21f6-453c-ae2c-b4785a0624f5";

export type CaPortalRequest = { method: string; path: string; query: Record<string, string>; userAgent: string | null; at: number };
export type CaPortalMock = { url: string; requests: CaPortalRequest[]; rows: Json[]; failing: number; close(): Promise<void> };

export async function startCaPortalMock(): Promise<CaPortalMock> {
  const holder: { server?: Server } = {};
  const page = recorded();
  const mock: CaPortalMock = {
    url: "",
    requests: [],
    rows: structuredClone(page.result.records),
    failing: 0,
    close: () => new Promise((resolve) => {
      holder.server!.close(() => resolve());
      holder.server!.closeAllConnections();
    }),
  };
  holder.server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://mock");
    const seen = { method: request.method ?? "GET", path: url.pathname, query: Object.fromEntries(url.searchParams), userAgent: request.headers["user-agent"] ?? null, at: Date.now() };
    mock.requests.push(seen);
    const send = (status: number, value: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { "content-type": "application/json;charset=utf-8", ...headers });
      response.end(JSON.stringify(value));
    };
    if (mock.failing > 0) {
      mock.failing--;
      return send(500, { success: false, error: { message: "mock outage" } }, { "retry-after": "0" });
    }
    if (request.method !== "GET" || url.pathname !== "/api/3/action/datastore_search") return send(404, { success: false, error: { message: "Not found" } });
    if (url.searchParams.get("resource_id") !== RESOURCE) {
      return send(404, { help: page.help, success: false, error: { message: "Not found: Resource was not found.", __type: "Not Found Error" } });
    }
    const limit = Number(url.searchParams.get("limit") ?? 100);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    // CKAN's sort: field names, comma separated, ascending (fix round 6, review-fix5.md m-1: the sync's PortalID then _id)
    const keys = (url.searchParams.get("sort") ?? "").split(",").map((k) => k.trim()).filter(Boolean);
    const ordered = keys.length > 0 ? [...mock.rows].sort((a, b) => keys.reduce((d, k) => d || Number(a[k]) - Number(b[k]), 0)) : mock.rows;
    send(200, { ...page, result: { ...page.result, limit, offset, total: mock.rows.length, records: structuredClone(ordered.slice(offset, offset + limit)) } });
  });
  await new Promise<void>((resolve) => holder.server!.listen(0, "127.0.0.1", resolve));
  mock.url = `http://127.0.0.1:${(holder.server.address() as AddressInfo).port}`;
  return mock;
}
