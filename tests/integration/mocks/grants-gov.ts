// A stand-in for Grants.gov's keyless legacy API (grants Task 18), so no test reaches Grants.gov. With GRANTS_GOV_BASE_URL set to its url
// (tests only; refused in production), the sync's calls come here: POST /v1/api/search2 and POST /v1/api/fetchOpportunity, answered from the
// live responses Task 15 recorded (tests/fixtures/grants/grants-gov). `hits` is the search's whole list, both recorded pages (50 hits), served
// in pages of the request's rows from its startRecordNum, with hitCount the list's length; a test edits it between runs. `details` answers
// fetchOpportunity by id (the recorded ones to start), and any other id with the recorded "no record found" answer. `failing`: while above 0,
// each request is answered 500 (with Retry-After 0, so the connector's own retries do not wait) and counts it down; Infinity fails every one.
// `failIf`: each request it is true for is answered the same 500 (one page, say), whatever `failing` says.
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- recorded API bodies
export const recorded = (name: string): Json => JSON.parse(readFileSync(`tests/fixtures/grants/grants-gov/${name}.json`, "utf8")).response;

export type GrantsGovRequest = { path: string; body: Json };
export type GrantsGovMock = {
  url: string;
  requests: GrantsGovRequest[];
  hits: Json[];
  details: Map<string, Json>;
  failing: number;
  failIf: ((request: GrantsGovRequest) => boolean) | null;
  close(): Promise<void>;
};

export async function startGrantsGovMock(): Promise<GrantsGovMock> {
  const holder: { server?: Server } = {};
  const mock: GrantsGovMock = {
    url: "",
    requests: [],
    hits: [...recorded("search2-posted").data.oppHits, ...recorded("search2-posted-page2").data.oppHits],
    details: new Map(["357305", "355824", "329436"].map((id) => [id, recorded(`fetch-${id}`).data])),
    failing: 0,
    failIf: null,
    close: () => new Promise((resolve) => {
      holder.server!.close(() => resolve());
      holder.server!.closeAllConnections();
    }),
  };
  const search = recorded("search2-posted");
  const fetched = recorded("fetch-357305");
  const notFound = recorded("fetch-1");
  holder.server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const path = new URL(request.url ?? "/", "http://mock").pathname;
    const body = (JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") ?? {}) as Json;
    mock.requests.push({ path, body });
    const send = (status: number, value: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { "content-type": "application/json", ...headers });
      response.end(JSON.stringify(value));
    };
    if (mock.failIf?.({ path, body }) || mock.failing > 0) {
      if (!mock.failIf?.({ path, body })) mock.failing--;
      return send(500, { errorcode: 500, msg: "mock outage" }, { "retry-after": "0" });
    }
    if (request.method === "POST" && path === "/v1/api/search2") {
      const start = Number(body.startRecordNum ?? 0);
      const rows = Number(body.rows ?? 25);
      const page = mock.hits.slice(start, start + rows);
      return send(200, { ...search, data: { ...search.data, hitCount: mock.hits.length, startRecord: start, oppHits: structuredClone(page) } });
    }
    if (request.method === "POST" && path === "/v1/api/fetchOpportunity") {
      const detail = mock.details.get(String(body.opportunityId));
      return send(200, detail ? { ...fetched, data: structuredClone(detail) } : notFound);
    }
    send(404, { errorcode: 404, msg: "not found" });
  });
  await new Promise<void>((resolve) => holder.server!.listen(0, "127.0.0.1", resolve));
  mock.url = `http://127.0.0.1:${(holder.server.address() as AddressInfo).port}`;
  return mock;
}
