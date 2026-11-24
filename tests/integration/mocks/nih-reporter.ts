// A stand-in for NIH RePORTER's keyless search (Phase 3 Task 12), so no test reaches api.reporter.nih.gov. With NIH_REPORTER_BASE_URL set to
// its url (tests only; refused in production), the enrich job's POST /v2/projects/search comes here and is answered from `projects` (the
// recorded project's row to start, tests/fixtures/grants/nih; a test adds or edits rows between runs). A row matches when one of
// criteria.project_nums is part of its project_num or core_project_num (RePORTER matched a part of a number live); sub-projects are left out
// when criteria.exclude_subprojects is true; the newest fiscal year comes first, then offset and limit apply. include_fields is not applied
// (the client reads only its own fields either way). `failing`: while above 0, each request is answered 500 (with Retry-After 0, so the
// client's own retries do not wait) and counts it down; Infinity fails every one. `failIf`: each request it is true for is answered the same
// 500, whatever `failing` says.
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- recorded API bodies
export const recorded = (): Json => JSON.parse(readFileSync("tests/fixtures/grants/nih/project-by-number.json", "utf8")).response;

export type NihRequest = { method: string; path: string; body: Json };
export type NihReporterMock = {
  url: string;
  requests: NihRequest[];
  projects: Json[];
  failing: number;
  failIf: ((request: NihRequest) => boolean) | null;
  close(): Promise<void>;
};

export async function startNihReporterMock(): Promise<NihReporterMock> {
  const holder: { server?: Server } = {};
  const search = recorded();
  const mock: NihReporterMock = {
    url: "",
    requests: [],
    projects: structuredClone(search.results),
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
    const seen = { method: request.method ?? "GET", path, body };
    mock.requests.push(seen);
    const send = (status: number, value: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { "content-type": "application/json", ...headers });
      response.end(JSON.stringify(value));
    };
    if (mock.failIf?.(seen) || mock.failing > 0) {
      if (!mock.failIf?.(seen)) mock.failing--;
      return send(500, { message: "mock outage" }, { "retry-after": "0" });
    }
    if (request.method !== "POST" || path !== "/v2/projects/search") return send(404, { message: "Not found." });
    const numbers: string[] = Array.isArray(body.criteria?.project_nums) ? body.criteria.project_nums : [];
    const rows = mock.projects
      .filter((r) => numbers.some((n) => [r.project_num, r.core_project_num].some((v) => typeof v === "string" && v.includes(n))))
      .filter((r) => !(body.criteria?.exclude_subprojects === true && r.subproject_id != null))
      .sort((a, b) => (b.fiscal_year ?? 0) - (a.fiscal_year ?? 0));
    const offset = Number(body.offset ?? 0);
    const limit = Number(body.limit ?? 50);
    send(200, {
      meta: { ...search.meta, search_id: "mock", total: rows.length, offset, limit, sort_field: body.sort_field ?? null, sort_order: body.sort_order ?? "ASC" },
      results: structuredClone(rows.slice(offset, offset + limit)),
    });
  });
  await new Promise<void>((resolve) => holder.server!.listen(0, "127.0.0.1", resolve));
  mock.url = `http://127.0.0.1:${(holder.server.address() as AddressInfo).port}`;
  return mock;
}
