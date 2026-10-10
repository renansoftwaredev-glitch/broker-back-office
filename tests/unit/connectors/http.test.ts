import { afterEach, describe, expect, test, vi } from "vitest";
import { ProviderError } from "@/lib/automation/errors";
import { providerFetch } from "@/lib/connectors/http";

const respond = (body: BodyInit | null, init?: ResponseInit) => async () => new Response(body, init);
const failure = (fake: typeof fetch, opts: Parameters<typeof providerFetch>[3] = {}) =>
  providerFetch("acme", "https://api.test/x?phone=%2B1212", { headers: { authorization: "Bearer sk_live_x" } }, { ...opts, fetchImpl: fake }).catch((e) => e);
// What fetch itself rejects with when the connection fails: a TypeError whose cause carries the code and the host.
const connectionFailure = (code: string, shape: "cause" | "aggregate" = "cause") => async () => {
  const inner = Object.assign(new Error(`connect ${code} api.test:443`), { code });
  throw new TypeError("fetch failed", { cause: shape === "cause" ? inner : new AggregateError([inner], "api.test") });
};
const everything = (error: Error) => String(error) + JSON.stringify(error) + error.stack;

afterEach(() => vi.useRealTimers());

describe("providerFetch", () => {
  test("a 2xx response is returned as it is", async () => {
    const response = await providerFetch("acme", "https://api.test/x", {}, { fetchImpl: respond('{"ok":true}', { status: 201 }) });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ ok: true });
  });

  test("the call carries the url, the init and a signal", async () => {
    const seen: { url: unknown; init: RequestInit | undefined }[] = [];
    const fake = (async (url: unknown, init?: RequestInit) => (seen.push({ url, init }), new Response("{}"))) as typeof fetch;
    await providerFetch("acme", "https://api.test/x", { method: "POST", body: "a=1" }, { fetchImpl: fake });
    expect(seen[0]?.url).toBe("https://api.test/x");
    expect(seen[0]?.init).toMatchObject({ method: "POST", body: "a=1" });
    expect(seen[0]?.init?.signal).toBeInstanceOf(AbortSignal);
  });

  test("a 500 becomes <PROVIDER>_HTTP_500 and the error holds no URL, header or body", async () => {
    const fake = async () => new Response(JSON.stringify({ to: "+12125550123", auth: "Bearer sk_live_x" }), { status: 500 });
    const error = await providerFetch("acme", "https://api.test/x?phone=%2B1212", { headers: { authorization: "Bearer sk_live_x" } }, { fetchImpl: fake }).catch((e) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ code: "ACME_HTTP_500", status: 500, reached: true, retryAfterMs: null });
    for (const leak of ["+1212", "sk_live_x", "api.test", "12125550123"]) expect(everything(error)).not.toContain(leak);
    expect(error.cause).toBeUndefined();
  });

  test("a provider name is shouted and made safe for a code", async () => {
    expect((await failure(respond("", { status: 404 }))).code).toBe("ACME_HTTP_404");
    const odd = await providerFetch("g-mail api", "https://api.test/x", {}, { fetchImpl: respond("", { status: 400 }) }).catch((e) => e);
    expect(odd.code).toBe("G_MAIL_API_HTTP_400");
  });

  describe("Retry-After", () => {
    test("7 seconds is 7000 ms; an HTTP date works too", async () => {
      expect((await failure(respond("", { status: 429, headers: { "retry-after": "7" } }))).retryAfterMs).toBe(7_000);
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-10-10T12:00:00Z"));
      const date = new Date("2026-10-10T12:00:30Z").toUTCString();
      expect((await failure(respond("", { status: 503, headers: { "retry-after": date } }))).retryAfterMs).toBe(30_000);
    });
    test("a date in the past is 0; junk, a negative number and no header are null", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-10-10T12:00:00Z"));
      const past = new Date("2026-10-10T11:00:00Z").toUTCString();
      expect((await failure(respond("", { status: 503, headers: { "retry-after": past } }))).retryAfterMs).toBe(0);
      for (const value of ["soon", "-5", "1.5e3"]) {
        expect((await failure(respond("", { status: 503, headers: { "retry-after": value } }))).retryAfterMs).toBeNull();
      }
      expect((await failure(respond("", { status: 503 }))).retryAfterMs).toBeNull();
    });
  });

  describe("Retry-After is a finite number, at most 72 hours", () => {
    const afterFor = async (value: string) => (await failure(respond("", { status: 503, headers: { "retry-after": value } }))).retryAfterMs;
    const DAYS_3 = 72 * 3_600_000;
    test("a number too long to be finite is null", async () => {
      expect(await afterFor("9".repeat(400))).toBeNull();
    });
    test("a well-shaped date with a bad month is null", async () => {
      expect(await afterFor("Sun, 31 Zzz 2026 08:00:00 GMT")).toBeNull();
      expect(await afterFor("Mon, 31 Feb 2026 99:99:99 GMT")).toBeNull();
    });
    test("seconds beyond 72 h are cut to 72 h; 72 h itself is kept", async () => {
      expect(await afterFor("259200")).toBe(DAYS_3);
      expect(await afterFor("259201")).toBe(DAYS_3);
      expect(await afterFor("999999999999")).toBe(DAYS_3);
      expect(await afterFor("259199")).toBe(259_199_000);
    });
    test("a date beyond 72 h is cut to 72 h", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-10-10T12:00:00Z"));
      expect(await afterFor(new Date("2026-10-20T12:00:00Z").toUTCString())).toBe(DAYS_3);
      expect(await afterFor(new Date("2026-10-13T12:00:00Z").toUTCString())).toBe(DAYS_3);
      expect(await afterFor(new Date("2026-10-13T11:59:59Z").toUTCString())).toBe(DAYS_3 - 1_000);
    });
  });

  describe("timeouts and connection errors", () => {
    // Like fetch: rejects with the signal's reason when it is aborted, also when it was aborted before the call.
    const hangs = (async (_url: unknown, init?: RequestInit) =>
      new Promise((_, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) return reject(signal.reason);
        signal?.addEventListener("abort", () => reject(signal.reason));
      })) as typeof fetch;

    test("a timeout is TIMEOUT and reached", async () => {
      const error = await failure(hangs, { timeoutMs: 20 });
      expect(error).toBeInstanceOf(ProviderError);
      expect(error).toMatchObject({ code: "ACME_TIMEOUT", status: null, reached: true, retryAfterMs: null });
    });
    test("a caller signal aborted before the call stops it as a timeout (it may have been sent: reached)", async () => {
      const caller = new AbortController();
      caller.abort();
      const error = await providerFetch("acme", "https://api.test/x", { signal: caller.signal }, { fetchImpl: hangs }).catch((e) => e);
      expect(error).toBeInstanceOf(ProviderError);
      expect(error).toMatchObject({ code: "ACME_TIMEOUT", status: null, reached: true });
    });
    test("a caller signal aborted during the call stops it at once, long before the timeout", async () => {
      const caller = new AbortController();
      const started = Date.now();
      const pending = providerFetch("acme", "https://api.test/x", { signal: caller.signal }, { fetchImpl: hangs }).catch((e) => e);
      setTimeout(() => caller.abort(), 20);
      expect(await pending).toMatchObject({ code: "ACME_TIMEOUT", status: null, reached: true });
      expect(Date.now() - started).toBeLessThan(2_000);
    });
    test("the timeout still fires while the caller's signal stays idle, and the call gets a signal that follows both", async () => {
      const caller = new AbortController();
      let given: AbortSignal | undefined;
      const spy = ((url: unknown, init?: RequestInit) => ((given = init?.signal ?? undefined), hangs(url as string, init))) as typeof fetch;
      const error = await providerFetch("acme", "https://api.test/x", { signal: caller.signal }, { timeoutMs: 20, fetchImpl: spy }).catch((e) => e);
      expect(error).toMatchObject({ code: "ACME_TIMEOUT", status: null, reached: true });
      expect(caller.signal.aborted).toBe(false);
      expect(given).toBeDefined();
      expect(given).not.toBe(caller.signal);
      expect(given?.aborted).toBe(true);
    });
    test("a deadline shorter than the timeout wins", async () => {
      const started = Date.now();
      const error = await failure(hangs, { timeoutMs: 5_000, deadline: Date.now() + 20 });
      expect(error).toMatchObject({ code: "ACME_TIMEOUT", reached: true });
      expect(Date.now() - started).toBeLessThan(2_000);
    });
    test("a deadline already past sends nothing and says it never reached the provider", async () => {
      const fake = vi.fn(hangs);
      const error = await failure(fake, { deadline: Date.now() - 1 });
      expect(error).toMatchObject({ code: "ACME_TIMEOUT", status: null, reached: false });
      expect(fake).not.toHaveBeenCalled();
    });
    test("the default timeout is 10 seconds, and the smaller of timeout and deadline is used", async () => {
      const timeout = vi.spyOn(AbortSignal, "timeout");
      try {
        await providerFetch("acme", "https://api.test/x", {}, { fetchImpl: respond("{}") });
        expect(timeout).toHaveBeenLastCalledWith(10_000);
        await providerFetch("acme", "https://api.test/x", {}, { timeoutMs: 3_000, fetchImpl: respond("{}") });
        expect(timeout).toHaveBeenLastCalledWith(3_000);
        await providerFetch("acme", "https://api.test/x", {}, { timeoutMs: 3_000, deadline: Date.now() + 1_000_000, fetchImpl: respond("{}") });
        expect(timeout).toHaveBeenLastCalledWith(3_000);
        await providerFetch("acme", "https://api.test/x", {}, { deadline: Date.now() + 2_000, fetchImpl: respond("{}") });
        expect(timeout.mock.lastCall?.[0]).toBeGreaterThan(1_000);
        expect(timeout.mock.lastCall?.[0]).toBeLessThanOrEqual(2_000);
      } finally {
        timeout.mockRestore();
      }
    });
    test.each(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"])("%s is UNREACHABLE and not reached", async (code) => {
      for (const shape of ["cause", "aggregate"] as const) {
        const error = await failure(connectionFailure(code, shape));
        expect(error).toBeInstanceOf(ProviderError);
        expect(error).toMatchObject({ code: "ACME_UNREACHABLE", status: null, reached: false, retryAfterMs: null });
        expect(everything(error)).not.toContain("api.test");
        expect(error.cause).toBeUndefined();
      }
    });
    test("a failure after the connection (a reset, junk) may have reached the provider, and leaks nothing", async () => {
      const error = await failure(connectionFailure("ECONNRESET"));
      expect(error).toMatchObject({ code: "ACME_NETWORK", status: null, reached: true });
      expect(everything(error)).not.toContain("api.test");
      const thrown = async () => {
        throw "https://api.test/x?phone=1";
      };
      expect(await failure(thrown as unknown as typeof fetch)).toMatchObject({ code: "ACME_NETWORK", reached: true });
    });
  });

  describe("mapError", () => {
    test("turns a provider body into its code", async () => {
      const seen: unknown[] = [];
      const mapError = (status: number, body: unknown) => (seen.push([status, body]), (body as { code?: number })?.code === 21610 ? "TWILIO_21610" : null);
      const error = await providerFetch("twilio", "https://api.test/x", {}, { fetchImpl: respond(JSON.stringify({ code: 21610 }), { status: 400 }), mapError }).catch((e) => e);
      expect(error).toMatchObject({ code: "TWILIO_21610", status: 400, reached: true });
      expect(seen).toEqual([[400, { code: 21610 }]]);
    });
    test("null falls back to the default code; a body that is not JSON arrives as text, an empty body as null", async () => {
      const bodies: unknown[] = [];
      const mapError = (_status: number, body: unknown) => (bodies.push(body), null);
      expect((await failure(respond('{"code":1}', { status: 400 }), { mapError })).code).toBe("ACME_HTTP_400");
      await failure(respond("<html>nope</html>", { status: 502 }), { mapError });
      await failure(respond("", { status: 502 }), { mapError });
      expect(bodies).toEqual([{ code: 1 }, "<html>nope</html>", null]);
    });
    test("a mapped code must look like a code: body text, lower case or a long string is refused, and the default is used", async () => {
      for (const bad of ["Bearer sk_live_x", "twilio_21610", "+12125550123", `X${"A".repeat(80)}`, "", "21610"]) {
        const error = await failure(respond("{}", { status: 400 }), { mapError: () => bad });
        expect(error.code).toBe("ACME_HTTP_400");
      }
      expect((await failure(respond("{}", { status: 400 }), { mapError: () => "ACME_BAD_NUMBER" })).code).toBe("ACME_BAD_NUMBER");
    });
    test("a mapError that throws does not hide the failure", async () => {
      const mapError = () => {
        throw new Error("secret body text");
      };
      const error = await failure(respond("{}", { status: 400 }), { mapError });
      expect(error).toMatchObject({ code: "ACME_HTTP_400", status: 400 });
      expect(everything(error)).not.toContain("secret");
    });
    test("is not called for a 2xx", async () => {
      const mapError = vi.fn(() => "X");
      await providerFetch("acme", "https://api.test/x", {}, { fetchImpl: respond("{}"), mapError });
      expect(mapError).not.toHaveBeenCalled();
    });
  });

  describe("an error body that arrives in several chunks", () => {
    const chunked = (chunks: Uint8Array[], status = 500) => async () =>
      new Response(new ReadableStream({ start: (c) => (chunks.forEach((chunk) => c.enqueue(chunk)), c.close()) }), { status });
    const capture = () => {
      const seen: unknown[] = [];
      return { seen, mapError: (_status: number, body: unknown) => (seen.push(body), null) };
    };
    test("is cut at exactly 16 KB, inside the chunk that crosses the limit", async () => {
      const { seen, mapError } = capture();
      const chunk = new TextEncoder().encode("a".repeat(5_000));
      await failure(chunked(Array.from({ length: 10 }, () => chunk)) as typeof fetch, { mapError });
      expect(seen).toEqual(["a".repeat(16 * 1024)]);
    });
    test("a character split between two chunks is still read whole", async () => {
      const { seen, mapError } = capture();
      const bytes = new TextEncoder().encode("\u00e9".repeat(10_000)); // 2 bytes each
      const chunks: Uint8Array[] = [];
      for (let at = 0; at < bytes.length; at += 4_097) chunks.push(bytes.subarray(at, at + 4_097)); // odd size: splits characters
      await failure(chunked(chunks) as typeof fetch, { mapError });
      expect(seen).toEqual(["\u00e9".repeat(8_192)]);
    });
    test("a small JSON body in pieces is parsed", async () => {
      const { seen, mapError } = capture();
      const bytes = new TextEncoder().encode('{"code":21610,"x":"y"}');
      await failure(chunked([bytes.subarray(0, 5), bytes.subarray(5, 6), bytes.subarray(6)], 400) as typeof fetch, { mapError });
      expect(seen).toEqual([{ code: 21610, x: "y" }]);
    });
  });

  test("reads at most 16 KB of an error body, and a body that cannot be read does not hide the status", async () => {
    let seenLength = -1;
    const mapError = (_status: number, body: unknown) => ((seenLength = String(body).length), null);
    await failure(respond("a".repeat(100_000), { status: 500 }), { mapError });
    expect(seenLength).toBeLessThanOrEqual(16 * 1024);
    expect(seenLength).toBeGreaterThan(0);
    const broken = async () => new Response(new ReadableStream({ start: (c) => c.error(new Error("body secret")) }), { status: 502 });
    const error = await failure(broken as typeof fetch);
    expect(error).toMatchObject({ code: "ACME_HTTP_502", status: 502, reached: true });
    expect(everything(error)).not.toContain("secret");
  });
});
