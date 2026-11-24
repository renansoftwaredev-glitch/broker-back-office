// A stand-in for NSF Award Search's keyless API (Phase 3 Task 12), so no test reaches api.nsf.gov. With NSF_AWARDS_BASE_URL set to its url
// (tests only; refused in production), the enrich job's GET /services/v1/awards.json?id=... comes here and is answered from `awards`, by id
// (the recorded award to start, tests/fixtures/grants/nsf; a test adds or edits awards between runs). Any other id gets NSF's own answer for
// an id it does not have (a 200 with an empty list, recorded live 2026-11-16T19:28:16Z). The downtime window is the client's (nsfDown), not
// the mock's. `failing`: while above 0, each request is answered 500 (with Retry-After 0, so the client's own retries do not wait) and counts
// it down; Infinity fails every one. `failIf`: each request it is true for is answered the same 500, whatever `failing` says. `notice`
// (Task 13): while true, each request is answered as NSF reports its own errors, a 200 holding serviceNotification and no award (the form
// seen live for an unknown parameter, 2026-11-16T19:29:10Z; here with the documented FATAL AwardAPI-004).
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- recorded API bodies
export const recorded = (): Json => JSON.parse(readFileSync("tests/fixtures/grants/nsf/award-by-id.json", "utf8")).response.response.award[0];

export type NsfRequest = { method: string; path: string; id: string | null };
export type NsfAwardsMock = {
  url: string;
  requests: NsfRequest[];
  awards: Map<string, Json>;
  failing: number;
  failIf: ((request: NsfRequest) => boolean) | null;
  notice: boolean;
  close(): Promise<void>;
};

export async function startNsfAwardsMock(): Promise<NsfAwardsMock> {
  const holder: { server?: Server } = {};
  const award = recorded();
  const mock: NsfAwardsMock = {
    url: "",
    requests: [],
    awards: new Map([[award.id as string, award]]),
    failing: 0,
    failIf: null,
    notice: false,
    close: () => new Promise((resolve) => {
      holder.server!.close(() => resolve());
      holder.server!.closeAllConnections();
    }),
  };
  holder.server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://mock");
    const seen = { method: request.method ?? "GET", path: url.pathname, id: url.searchParams.get("id") };
    mock.requests.push(seen);
    const send = (status: number, value: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { "content-type": "application/json", ...headers });
      response.end(JSON.stringify(value));
    };
    if (mock.failIf?.(seen) || mock.failing > 0) {
      if (!mock.failIf?.(seen)) mock.failing--;
      return send(500, { message: "mock outage" }, { "retry-after": "0" });
    }
    if (request.method !== "GET" || url.pathname !== "/services/v1/awards.json") return send(404, { message: "Not found." });
    if (mock.notice) {
      return send(200, { response: { serviceNotification: [{ notificationType: "ERROR", notificationCode: "AwardAPI-004", notificationMessage: "FATAL error." }] } });
    }
    const found = seen.id === null ? undefined : mock.awards.get(seen.id);
    send(200, { response: { award: found ? [structuredClone(found)] : [], metadata: { offset: 0, rpp: 25, totalCount: found ? 1 : 0 } } });
  });
  await new Promise<void>((resolve) => holder.server!.listen(0, "127.0.0.1", resolve));
  mock.url = `http://127.0.0.1:${(holder.server.address() as AddressInfo).port}`;
  return mock;
}
