// A stand-in for Google's Places API (New) (Audit Task 9), so no test reaches Google. With PLACES_BASE_URL set (tests and the e2e run only;
// refused in production), the audit's Places calls come here: POST /v1/places:searchText and GET /v1/places/<id>, each with its
// X-Goog-Api-Key and X-Goog-FieldMask headers (kept in `requests`, the key only as "set"). The answers carry marker values (MARKER) so a
// test can prove none of them is ever written anywhere. `candidates` answers a search for the business; `nearby` answers the search for
// nearby places ("<term> near <address>"); `places` answers details by id. `status` answers every request with that HTTP status instead.
// Integration tests: startPlacesMock() listens on port 0. E2E: the spec passes the port playwright.config.ts gave the app (PLACES_MOCK_PORT).
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export const MARKER = { name: "MARKER-PLACE Lumen", address: "MARKER-ADDRESS 1 Main St, Austin, TX", rating: 4.37, reviews: 873419, phone: "(512) 555-0917" } as const;

export type PlacesRequest = { method: string; path: string; mask: string; key: boolean; body: Record<string, unknown> | null };
export type PlacesMock = {
  url: string;
  requests: PlacesRequest[];
  candidates: Record<string, unknown>[];
  nearby: Record<string, unknown>[];
  places: Map<string, Record<string, unknown>>;
  status: number | null;
  close(): Promise<void>;
};

/** A listing with the marker values, as Place Details answers it. */
export const markerPlace = (id: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  displayName: { text: MARKER.name, languageCode: "en" },
  formattedAddress: MARKER.address,
  businessStatus: "OPERATIONAL",
  rating: MARKER.rating,
  userRatingCount: MARKER.reviews,
  regularOpeningHours: { weekdayDescriptions: ["Monday: 9:00 AM – 5:00 PM"] },
  websiteUri: "https://lumen.example/",
  nationalPhoneNumber: MARKER.phone,
  googleMapsUri: `https://maps.google.com/?cid=${id}`,
  primaryType: "medical_spa",
  ...over,
});

export async function startPlacesMock({ port = 0 }: { port?: number } = {}): Promise<PlacesMock> {
  const holder: { server?: Server } = {};
  const mock: PlacesMock = {
    url: "",
    requests: [],
    candidates: [{ id: "ChIJ_marker_1", displayName: { text: MARKER.name }, formattedAddress: MARKER.address }],
    nearby: [1, 2, 3, 4].map((n) => markerPlace(`ChIJ_near_${n}`, { displayName: { text: `MARKER-NEARBY ${n}` }, userRatingCount: 5000 + n })),
    places: new Map(),
    status: null,
    close: () => new Promise((resolve) => {
      holder.server!.close(() => resolve());
      holder.server!.closeAllConnections();
    }),
  };
  holder.server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const path = new URL(request.url ?? "/", "http://mock").pathname;
    const raw = Buffer.concat(chunks).toString("utf8");
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    mock.requests.push({ method: request.method ?? "", path, mask: String(request.headers["x-goog-fieldmask"] ?? ""), key: !!request.headers["x-goog-api-key"], body });
    const send = (status: number, value: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(value));
    };
    if (mock.status !== null) return send(mock.status, { error: { code: mock.status, status: "UNAVAILABLE", message: "mock" } });
    if (request.method === "POST" && path === "/v1/places:searchText") {
      const query = String(body?.textQuery ?? "");
      return send(200, { places: query.includes(" near ") ? mock.nearby : mock.candidates });
    }
    const detail = /^\/v1\/places\/([^/]+)$/.exec(path);
    if (request.method === "GET" && detail) {
      const id = decodeURIComponent(detail[1]!);
      return send(200, mock.places.get(id) ?? markerPlace(id));
    }
    send(404, { error: { code: 404, status: "NOT_FOUND", message: "not found" } });
  });
  await new Promise<void>((resolve) => holder.server!.listen(port, "127.0.0.1", resolve));
  mock.url = `http://127.0.0.1:${(holder.server.address() as AddressInfo).port}`;
  return mock;
}
