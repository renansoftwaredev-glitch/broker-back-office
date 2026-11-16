// Phase 3 Task 12: the NSF Award Search client and its downtime window, against the live response recorded on 2026-11-16
// (tests/fixtures/grants/nsf). No test reaches the real API: every call goes through fetchImpl. Waits run on fake timers.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderError } from "@/lib/automation/errors";
import { mapAward, nsfAwards, nsfDown } from "@/lib/grants/awards/nsf-awards";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- recorded API bodies
const recorded = (): Json => structuredClone(JSON.parse(readFileSync("tests/fixtures/grants/nsf/award-by-id.json", "utf8")).response);
const award = (): Json => recorded().response.award[0];
const answer = (...awards: Json[]): Json => ({ response: { ...recorded().response, award: awards } });
const ID = "2550729";
// NSF's answers for an id it does not have (id=9999999, 19:28:16Z) and for a parameter it does not know (19:29:10Z), both 200, live 2026-11-16
const NONE = { response: { award: [], metadata: { offset: 0, rpp: 25, totalCount: 0 } } };
const NOTICE = { response: { serviceNotification: [{ notificationCode: "AwardAPI-002", notificationMessage: "Invalid parameter(s) sent in the request. Invalid Parameter(s) {keyword1}", notificationType: "ERROR" }] } };
const MONDAY = () => new Date("2026-11-16T15:00:00Z"); // outside the downtime window, so no test depends on the day it runs

function stub(...bodies: (Json | Error | (() => Response) | { status: number; headers?: Record<string, string>; body?: unknown })[]) {
  const calls: { url: string; init: RequestInit; at: number }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init, at: Date.now() });
    const next = bodies[Math.min(calls.length - 1, bodies.length - 1)]!;
    if (next instanceof Error) throw next;
    if (typeof next === "function") return next();
    if (typeof next.status === "number" && !("response" in next)) return new Response(JSON.stringify(next.body ?? {}), { status: next.status, headers: next.headers });
    return new Response(JSON.stringify(next), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe("mapAward", () => {
  it("maps the recorded award: progEleCode as program_element, estimatedTotalAmt in cents, and nothing else", () => {
    expect(mapAward(recorded(), ID)).toEqual({ program_element: "537300", amount_total_cents: 124_446_900 });
  });

  it("abstractText, PI and program-officer fields are absent from the result", () => {
    const a = award();
    Object.assign(a, {
      abstractText: "ABSTRACT SENTINEL", pdPIName: "PIFIRST PILAST", pi: ["PIFIRST PILAST pi@example.edu"], piEmail: "pi@example.edu",
      piFirstName: "PIFIRST", piLastName: "PILAST", piId: "000012345", poName: "POFIRST POLAST", poEmail: "po@nsf.example", poPhone: "7032920000",
      awardeePhone: "8605550100", awardeeAddress: "1 SENTINEL RD", awardeeZipCode: "060321234",
    });
    const result = mapAward(answer(a), ID)!;
    expect(Object.keys(result).sort()).toEqual(["amount_total_cents", "program_element"]);
    const text = JSON.stringify(result);
    for (const sentinel of ["SENTINEL", "PIFIRST", "PILAST", "POFIRST", "POLAST", "@", "7032920000", "8605550100", "060321234", "000012345", a.title]) {
      expect(text).not.toContain(sentinel);
    }
  });

  it("keeps the program element as NSF writes it, several codes included; a blank or over-long one is none", () => {
    expect(mapAward(answer({ ...award(), progEleCode: "199800, 252Y00" }), ID)?.program_element).toBe("199800, 252Y00"); // award 2612568, live
    expect(mapAward(answer({ ...award(), progEleCode: " 321Y00 " }), ID)?.program_element).toBe("321Y00");
    for (const blank of ["", "   ", null, undefined]) expect(mapAward(answer({ ...award(), progEleCode: blank }), ID)?.program_element).toBeNull();
    expect(mapAward(answer({ ...award(), progEleCode: "1".repeat(201) }), ID)?.program_element).toBeNull();
    expect(mapAward(answer({ ...award(), progEleCode: "1".repeat(200) }), ID)?.program_element).toBe("1".repeat(200));
  });

  it("the expected total is whole dollars (or dollars and cents) in cents; anything else is no total", () => {
    const total = (value: unknown) => mapAward(answer({ ...award(), estimatedTotalAmt: value }), ID)?.amount_total_cents;
    expect(total("99911")).toBe(9_991_100);
    expect(total("1244469.29")).toBe(124_446_929);
    expect(total("0")).toBe(0);
    for (const odd of ["", " ", null, "1,244,469", "-5", "$99911", "1e6", "12.345", "9".repeat(20)]) expect(total(odd), String(odd)).toBeNull();
  });

  it("no award, or only another award, returns null", () => {
    expect(mapAward(NONE, ID)).toBeNull();
    expect(mapAward(answer({ ...award(), id: "2629018" }), ID)).toBeNull();
    expect(mapAward(answer({ ...award(), id: "2629018" }, award()), ID)).toEqual({ program_element: "537300", amount_total_cents: 124_446_900 });
  });

  it("an answer that does not parse, NSF's own error notice included, throws a shape change", () => {
    for (const data of [NOTICE, null, { response: { award: "none" } }, answer({ ...award(), id: 2550729 }), answer({ ...award(), estimatedTotalAmt: 1244469 })]) {
      expect(() => mapAward(data, ID)).toThrow(ProviderError);
    }
    try {
      mapAward(NOTICE, ID);
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({ code: "NSF_AWARDS_SHAPE" });
    }
  });
});

describe("nsfDown (Friday 22:00 to Sunday 12:00, New York time)", () => {
  const down = (iso: string) => nsfDown(new Date(iso));

  it("the brief's two instants", () => {
    expect(down("2026-11-14T03:30:00Z")).toBe(true); // Friday 13 November, 22:30 EST
    expect(down("2026-11-15T17:01:00Z")).toBe(false); // Sunday 15 November, 12:01 EST
  });

  it("starts at Friday 22:00 and ends at Sunday 12:00 exactly; weekdays are up", () => {
    expect(down("2026-11-14T02:59:59Z")).toBe(false); // Friday 21:59:59 EST
    expect(down("2026-11-14T03:00:00Z")).toBe(true); // Friday 22:00 EST
    expect(down("2026-11-14T17:00:00Z")).toBe(true); // Saturday noon
    expect(down("2026-11-15T05:00:00Z")).toBe(true); // Sunday 00:00 EST
    expect(down("2026-11-15T16:59:59Z")).toBe(true); // Sunday 11:59:59 EST
    expect(down("2026-11-15T17:00:00Z")).toBe(false); // Sunday 12:00 EST
    for (const iso of ["2026-11-16T03:30:00Z", "2026-11-16T15:00:00Z", "2026-11-18T03:30:00Z", "2026-11-13T17:00:00Z"]) expect(down(iso), iso).toBe(false);
  });

  it("follows New York's clock across the end of daylight saving time (Sunday 1 November 2026)", () => {
    expect(down("2026-10-31T01:59:00Z")).toBe(false); // Friday 30 October, 21:59 EDT
    expect(down("2026-10-31T02:00:00Z")).toBe(true); // Friday 22:00 EDT
    expect(down("2026-11-01T16:30:00Z")).toBe(true); // Sunday 11:30 EST (a fixed EDT offset would read 12:30)
    expect(down("2026-11-01T16:59:00Z")).toBe(true); // Sunday 11:59 EST
    expect(down("2026-11-01T17:00:00Z")).toBe(false); // Sunday 12:00 EST
  });

  it("and across its start (Sunday 8 March 2026)", () => {
    expect(down("2026-03-07T02:59:00Z")).toBe(false); // Friday 6 March, 21:59 EST
    expect(down("2026-03-07T03:00:00Z")).toBe(true); // Friday 22:00 EST
    expect(down("2026-03-08T15:59:00Z")).toBe(true); // Sunday 11:59 EDT
    expect(down("2026-03-08T16:30:00Z")).toBe(false); // Sunday 12:30 EDT (a fixed EST offset would read 11:30)
  });
});

describe("nsfAwards().byId", () => {
  it("reads one award by id, a GET with no body and a generic client name", async () => {
    const { fetchImpl, calls } = stub(recorded());
    expect(await nsfAwards({ fetchImpl, now: MONDAY }).byId(ID)).toEqual({ program_element: "537300", amount_total_cents: 124_446_900 });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("http://127.0.0.1:9/services/v1/awards.json?id=2550729"); // the test override, never the real API
    expect(calls[0]!.init).toMatchObject({ method: "GET", redirect: "error", cache: "no-store" });
    expect(calls[0]!.init.body).toBeUndefined();
    const headers = new Headers(calls[0]!.init.headers);
    expect([...headers.keys()]).toEqual(["user-agent"]);
    expect(headers.get("user-agent")).toBe("TrifectaCRM-grants/1.0");
  });

  it("is null when NSF has no such award", async () => {
    expect(await nsfAwards({ fetchImpl: stub(NONE).fetchImpl, now: MONDAY }).byId("9999999")).toBeNull();
  });

  it("fails NSF_AWARDS_DOWN without a request while nsfDown is true, never null (ruling T12-e), and calls again once it ends", async () => {
    const { fetchImpl, calls } = stub(recorded());
    let clock = new Date("2026-11-14T03:30:00Z");
    const api = nsfAwards({ fetchImpl, now: () => clock });
    const down = await api.byId(ID).catch((error: unknown) => error);
    expect(down).toBeInstanceOf(ProviderError);
    expect(down).toMatchObject({ code: "NSF_AWARDS_DOWN", status: null, reached: false, retryAfterMs: null }); // nothing was sent
    clock = new Date("2026-11-15T16:59:00Z");
    await expect(api.byId(ID)).rejects.toMatchObject({ code: "NSF_AWARDS_DOWN" });
    expect(calls).toHaveLength(0);
    clock = new Date("2026-11-15T17:01:00Z");
    expect(await api.byId(ID)).toMatchObject({ program_element: "537300" });
    expect(calls).toHaveLength(1);
  });

  it("refuses anything but a seven-digit award number before calling", async () => {
    const { fetchImpl, calls } = stub(recorded());
    for (const id of ["255072", "25507290", " 2550729", "2550729 ", "2550729&rpp=25", "ASST_NON_2550729_049", ""]) {
      await expect(nsfAwards({ fetchImpl, now: MONDAY }).byId(id), id).rejects.toThrow(RangeError);
    }
    expect(calls).toHaveLength(0);
  });

  it("a 200 that is not JSON, or NSF's error notice, is a shape change, never retried", async () => {
    const garbled = stub(() => new Response("<html>", { status: 200 }));
    await expect(nsfAwards({ fetchImpl: garbled.fetchImpl, now: MONDAY }).byId(ID)).rejects.toMatchObject({ code: "NSF_AWARDS_SHAPE" });
    expect(garbled.calls).toHaveLength(1);
    const notice = stub(NOTICE);
    await expect(nsfAwards({ fetchImpl: notice.fetchImpl, now: MONDAY }).byId(ID)).rejects.toMatchObject({ code: "NSF_AWARDS_SHAPE" });
    expect(notice.calls).toHaveLength(1);
  });

  it("calls api.nsf.gov when no test override is set (fetchImpl still answers)", async () => {
    vi.stubEnv("NSF_AWARDS_BASE_URL", "");
    try {
      const { fetchImpl, calls } = stub(recorded());
      await nsfAwards({ fetchImpl, now: MONDAY }).byId(ID);
      expect(calls[0]!.url).toBe("https://api.nsf.gov/services/v1/awards.json?id=2550729");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("pacing and retries (fake timers, no real waiting)", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "Date"] }));
  afterEach(() => void vi.useRealTimers());
  const settle = async <T,>(p: Promise<T>) => {
    const result = p.then((value) => ({ value }), (error: unknown) => ({ error }));
    await vi.runAllTimersAsync();
    return result;
  };

  it("one client sends at most 1 request a second", async () => {
    const { fetchImpl, calls } = stub(recorded());
    const api = nsfAwards({ fetchImpl, now: MONDAY });
    for (let i = 0; i < 3; i++) await settle(api.byId(ID));
    expect(calls).toHaveLength(3);
    expect(calls[1]!.at - calls[0]!.at).toBeGreaterThanOrEqual(1_000);
    expect(calls[2]!.at - calls[1]!.at).toBeGreaterThanOrEqual(1_000);
  });

  it("retries a 429 with Retry-After, at most 3 times, and never a 404", async () => {
    const busy = stub({ status: 429, headers: { "retry-after": "2" } }, recorded());
    const start = Date.now();
    expect(await settle(nsfAwards({ fetchImpl: busy.fetchImpl, now: MONDAY }).byId(ID))).toMatchObject({ value: { program_element: "537300" } });
    expect(busy.calls).toHaveLength(2);
    expect(Date.now() - start).toBe(2_000);
    const down = stub({ status: 503, headers: { "retry-after": "0" } });
    expect(await settle(nsfAwards({ fetchImpl: down.fetchImpl, now: MONDAY }).byId(ID))).toMatchObject({ error: { code: "NSF_AWARDS_HTTP_503" } });
    expect(down.calls).toHaveLength(4);
    const missing = stub({ status: 404 });
    expect(await settle(nsfAwards({ fetchImpl: missing.fetchImpl, now: MONDAY }).byId(ID))).toMatchObject({ error: { code: "NSF_AWARDS_HTTP_404" } });
    expect(missing.calls).toHaveLength(1);
  });
});
