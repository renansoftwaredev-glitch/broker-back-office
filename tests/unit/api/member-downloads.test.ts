import { beforeEach, expect, test, vi } from "vitest";

// Task 92-2 (C11, T89 security M3): the member routes that open a file with a GET (the signed copy and a template's PDF log a vault open;
// a voicemail asks Twilio) answer only a request the app's own page or the address bar started. A link, <img> or <audio> on another site
// is refused before anything is read or logged. A request with no Sec-Fetch-Site (not a browser, or a browser too old to send it) is
// answered as before.
const server = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: server.fn }));
const signed = await import("@/app/(app)/clients/[clientId]/documents/[requestId]/signed/route");
const template = await import("@/app/(app)/clients/[clientId]/documents/templates/[templateId]/pdf/route");
const voicemail = await import("@/app/(app)/clients/[clientId]/calls/[callId]/voicemail/route");

const ROUTES = [
  ["the signed copy", "/clients/4/documents/7/signed", () => signed.GET, { clientId: "4", requestId: "7" }],
  ["a template's PDF", "/clients/4/documents/templates/7/pdf", () => template.GET, { clientId: "4", templateId: "7" }],
  ["a voicemail", "/clients/4/calls/7/voicemail", () => voicemail.GET, { clientId: "4", callId: "7" }],
] as const;

const get = (path: string, handler: (r: Request, c: never) => Promise<Response>, params: object, site: string | null) =>
  handler(new Request(`http://localhost:3200${path}`, { headers: site ? { "sec-fetch-site": site } : {} }), { params: Promise.resolve(params) } as never);

beforeEach(() => {
  server.fn.mockReset();
  server.fn.mockRejectedValue(new Error("STOP")); // past the check: the route reads with the member's session (stopped here)
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

test.each(ROUTES)("%s refuses a request another site started, before reading anything", async (_, path, handler, params) => {
  for (const site of ["cross-site", "same-site"]) {
    const answer = await get(path, handler() as never, params, site);
    expect(answer.status, site).toBe(403);
    expect(await answer.text()).toBe("Open this from the app.");
    expect(answer.headers.get("cache-control")).toBe("no-store");
  }
  expect(server.fn).not.toHaveBeenCalled();
});

test.each(ROUTES)("%s still answers the app's own pages, the address bar and a request with no Sec-Fetch-Site", async (_, path, handler, params) => {
  for (const site of ["same-origin", "none", null]) {
    server.fn.mockClear();
    await get(path, handler() as never, params, site);
    expect(server.fn, String(site)).toHaveBeenCalledTimes(1);
  }
});

// Fix wave B (carry, Task 11): a file vault_open refuses for its malware check says so on the two contract routes, never the access words.
test.each([
  ["the signed copy", "/clients/4/documents/7/signed", () => signed.GET, { clientId: "4", requestId: "7" }],
  ["a template's PDF", "/clients/4/documents/templates/new/pdf?document=5", () => template.GET, { clientId: "4", templateId: "new" }],
] as const)("%s refused for its malware check says why", async (_, path, handler, params) => {
  const row = (data: unknown) => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq"]) b[m] = () => b;
    b.maybeSingle = async () => ({ data, error: null });
    return b;
  };
  server.fn.mockResolvedValue({
    from: (table: string) => row(table === "signing_requests" ? { signed_document_id: 5, signed_sha256: "\xab", signing_signers: [] } : { id: 5 }),
    rpc: async (name: string) => ({ data: name === "client_powers" ? [{ admin: true }] : { ok: false, code: "MALWARE" }, error: null }),
  });
  const answer = await get(path, handler() as never, params, "same-origin");
  expect(answer.status).toBe(403);
  expect(await answer.text()).toBe("This file did not pass the malware check, so it cannot be opened.");
});
