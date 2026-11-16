// A stand-in for USAspending's keyless API (Phase 3 Task 11), so no test reaches api.usaspending.gov. With USASPENDING_BASE_URL set to its url
// (tests only; refused in production), the award sync's calls come here: POST /api/v2/search/spending_by_award/ and GET
// /api/v2/awards/{id}/, answered from the live responses Task 11 recorded (tests/fixtures/grants/usaspending). `rows` is every award the
// stand-in holds (the recorded page's rows to start); a search answers those of its program_numbers whose Base Obligation Date falls in one of
// its time_period entries (Task 13, carry 15), newest first, in pages of the request's limit from its page, with hasNext when more remain; a
// test edits it between runs. Each request is recorded with the time it came in (`at`, epoch ms). `details` answers by generated_unique_award_id (the two recorded details to start), any other id with USAspending's
// own not-found answer. `failing`: while above 0, each request is answered 500 (with Retry-After 0, so the connector's own retries do not
// wait) and counts it down; Infinity fails every one. `failIf`: each request it is true for is answered the same 500, whatever `failing` says.
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- recorded API bodies
export const recorded = (name: string): Json => JSON.parse(readFileSync(`tests/fixtures/grants/usaspending/${name}.json`, "utf8")).response;

export type UsaspendingRequest = { method: string; path: string; body: Json; at: number };
export type UsaspendingMock = {
  url: string;
  requests: UsaspendingRequest[];
  rows: Json[];
  details: Map<string, Json>;
  failing: number;
  failIf: ((request: UsaspendingRequest) => boolean) | null;
  close(): Promise<void>;
};

const DETAIL = /^\/api\/v2\/awards\/([^/]+)\/$/;

export async function startUsaspendingMock(): Promise<UsaspendingMock> {
  const holder: { server?: Server } = {};
  const page = recorded("list-47.084");
  const mock: UsaspendingMock = {
    url: "",
    requests: [],
    rows: structuredClone(page.results),
    details: new Map(["detail-nsf", "detail-nih"].map((name) => {
      const detail = recorded(name);
      return [detail.generated_unique_award_id as string, detail];
    })),
    failing: 0,
    failIf: null,
    close: () => new Promise((resolve) => {
      holder.server!.close(() => resolve());
      holder.server!.closeAllConnections();
    }),
  };
  holder.server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const path = new URL(request.url ?? "/", "http://mock").pathname;
    const body = (JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") ?? {}) as Json;
    const seen = { method: request.method ?? "GET", path, body, at: Date.now() };
    mock.requests.push(seen);
    const send = (status: number, value: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { "content-type": "application/json", ...headers });
      response.end(JSON.stringify(value));
    };
    if (mock.failIf?.(seen) || mock.failing > 0) {
      if (!mock.failIf?.(seen)) mock.failing--;
      return send(500, { detail: "mock outage" }, { "retry-after": "0" });
    }
    if (request.method === "POST" && path === "/api/v2/search/spending_by_award/") {
      const limit = Number(body.limit ?? 10);
      const number = Number(body.page ?? 1);
      const start = (number - 1) * limit;
      const listings: string[] = body.filters?.program_numbers ?? [];
      const periods: { start_date: string; end_date: string }[] = body.filters?.time_period ?? [];
      const dated = (r: Json) => String(r["Base Obligation Date"] ?? "");
      const found = mock.rows
        .filter((r) => listings.length === 0 || (r["Assistance Listings"] ?? []).some((l: Json) => listings.includes(l.cfda_number)))
        .filter((r) => periods.length === 0 || periods.some((p) => dated(r) >= p.start_date && dated(r) <= p.end_date))
        .sort((a, b) => dated(b).localeCompare(dated(a))); // stable: rows of one date keep their order
      const results = structuredClone(found.slice(start, start + limit));
      return send(200, { ...page, limit, results, page_metadata: { ...page.page_metadata, page: number, hasNext: start + limit < found.length } });
    }
    const id = request.method === "GET" ? DETAIL.exec(path)?.[1] : undefined;
    if (id !== undefined) {
      const detail = mock.details.get(decodeURIComponent(id));
      // USAspending's own answer for an id it does not have (recorded live 2026-11-16T18:57:30Z)
      return detail
        ? send(200, structuredClone(detail))
        : send(404, { detail: `No Award found with: {'generated_unique_award_id_legacy': '${decodeURIComponent(id)}'}` });
    }
    send(404, { detail: "Not found." });
  });
  await new Promise<void>((resolve) => holder.server!.listen(0, "127.0.0.1", resolve));
  mock.url = `http://127.0.0.1:${(holder.server.address() as AddressInfo).port}`;
  return mock;
}
