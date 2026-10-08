// A stand-in for the GHL API in the e2e tests, so that no request goes to GHL: the dev server that Playwright starts is given
// GHL_BASE_URL = GHL_MOCK_URL (playwright.config.ts), and a spec starts this server on that address.
import { createServer, type Server } from "node:http";

export const GHL_MOCK_PORT = 4599;
export const GHL_MOCK_URL = `http://127.0.0.1:${GHL_MOCK_PORT}`;

export type MockGhl = { server: Server; hits: { path: string; authorization: string | undefined }[]; close: () => Promise<void> };

/** Answers GET /locations/<id> the way GHL does ({ location: { id, name } }) and everything else 404. It remembers what it was asked. */
export async function startMockGhl(locationName = "E2E Mock Location"): Promise<MockGhl> {
  const hits: MockGhl["hits"] = [];
  const server = createServer((request, response) => {
    const path = request.url ?? "";
    hits.push({ path, authorization: request.headers.authorization });
    const match = /^\/locations\/([^/?]+)$/.exec(path);
    response.setHeader("Content-Type", "application/json");
    if (request.method === "GET" && match) {
      response.end(JSON.stringify({ location: { id: decodeURIComponent(match[1]!), name: locationName } }));
    } else {
      response.statusCode = 404;
      response.end(JSON.stringify({ message: "not found" }));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(GHL_MOCK_PORT, "127.0.0.1", resolve);
  });
  return { server, hits, close: () => new Promise((resolve) => server.close(() => resolve())) };
}
