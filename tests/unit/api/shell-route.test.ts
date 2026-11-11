import { beforeEach, expect, test, vi } from "vitest";

// POST /api/shell (Task 96): the same origin only, JSON it knows, and never the search text or a database message in an answer or a log.
const read = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock("@/lib/shell-reads", async (original) => ({ ...(await original<typeof import("@/lib/shell-reads")>()), readShell: read.fn }));
const { POST } = await import("@/app/api/shell/route");
const { fail } = await import("@/lib/actions/result");

const post = (body: unknown, origin: string | null = "http://localhost:3200") =>
  POST(
    new Request("http://localhost:3200/api/shell", {
      method: "POST",
      headers: { "content-type": "application/json", ...(origin ? { origin } : {}) },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => read.fn.mockReset());

test("answers the shell's reads, and only from the app's own origin", async () => {
  read.fn.mockResolvedValue({ count: 2 });
  const ok = await post({ what: "attention", clientId: 4 });
  expect(ok.status).toBe(200);
  expect(await ok.json()).toEqual({ count: 2 });
  expect(ok.headers.get("cache-control")).toBe("no-store");
  expect(read.fn).toHaveBeenCalledWith({ what: "attention", clientId: 4 });
  expect((await post({ what: "attention", clientId: 4 }, "https://evil.example")).status).toBe(403);
  expect((await post({ what: "attention", clientId: 4 }, null)).status).toBe(403);
});

test("refuses what it does not take: bad JSON, an unknown read, a search too short or too long, a big body", async () => {
  for (const body of ["{not json", { what: "delete", clientId: 1 }, { what: "search", clientId: 1, q: "a" }, { what: "search", clientId: 1, q: "x".repeat(101) }, { what: "attention", clientId: -1 }])
    expect((await post(body)).status).toBe(400);
  expect((await post({ what: "search", clientId: null, q: "x".repeat(3000) })).status).toBe(413);
  expect(read.fn).not.toHaveBeenCalled();
});

test("a refusal says its own words; a failure logs a code only, never the text searched for", async () => {
  read.fn.mockRejectedValueOnce(fail("Sign in to continue."));
  const refused = await post({ what: "search", clientId: null, q: "marcus" });
  expect(refused.status).toBe(403);
  expect(await refused.json()).toEqual({ error: "Sign in to continue." });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  read.fn.mockRejectedValueOnce(new Error("relation failed near 'marcus'"));
  const failed = await post({ what: "search", clientId: 3, q: "marcus" });
  expect(failed.status).toBe(500);
  expect(JSON.stringify(await failed.json())).not.toContain("marcus");
  expect(JSON.stringify(log.mock.calls)).not.toContain("marcus");
  log.mockRestore();
});

// QF-3 SI7: the body is read with a cap, so a sender with no length (a stream) cannot make the route read more than 2 KB before it refuses
test("a long body sent with no length is cut off after 2 KB, not read to its end", async () => {
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled++;
      if (pulled > 1000) controller.close();
      else controller.enqueue(new Uint8Array(1024).fill(32));
    },
  });
  const answer = await POST(
    new Request("http://localhost:3200/api/shell", { method: "POST", headers: { origin: "http://localhost:3200" }, body, duplex: "half" } as RequestInit),
  );
  expect(answer.status).toBe(413);
  expect(pulled).toBeLessThan(10);
  expect(read.fn).not.toHaveBeenCalled();
});
