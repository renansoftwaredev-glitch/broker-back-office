// Phase 3 Task 12: the NIH RePORTER client, against the live responses recorded on 2026-11-16 (tests/fixtures/grants/nih). No test reaches
// the real API: every call goes through fetchImpl. Waits run on fake timers.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderError } from "@/lib/automation/errors";
import { mapSearch, nihReporter, pickKeywords } from "@/lib/grants/awards/nih-reporter";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- recorded API bodies
const fixture = (name: string): Json => JSON.parse(readFileSync(`tests/fixtures/grants/nih/${name}.json`, "utf8"));
const search = (): Json => structuredClone(fixture("project-by-number").response);
const row = (): Json => search().results[0];
const codes = (): Json => structuredClone(fixture("activity-codes").searches);
const NUMBER = "R41AI188982";
const termsOf = (r: Json): string[] => r.terms.slice(1, -1).split("><");
const answer = (...rows: Json[]): Json => ({ ...search(), results: rows });

function stub(...bodies: (Json | Error | (() => Response) | { status: number; headers?: Record<string, string>; body?: unknown })[]) {
  const calls: { url: string; init: RequestInit; at: number }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init, at: Date.now() });
    const next = bodies[Math.min(calls.length - 1, bodies.length - 1)]!;
    if (next instanceof Error) throw next;
    if (typeof next === "function") return next();
    if (typeof next.status === "number" && !("results" in next)) return new Response(JSON.stringify(next.body ?? {}), { status: next.status, headers: next.headers });
    return new Response(JSON.stringify(next), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe("mapSearch", () => {
  it("maps the recorded search to its activity code and its first 100 terms, and nothing else", () => {
    const recorded = row();
    expect(termsOf(recorded)).toHaveLength(318); // as recorded: no blank, repeated or over-long term among them
    const result = mapSearch(search(), NUMBER);
    expect(result).toEqual({ activity_code: "R41", keywords: termsOf(recorded).slice(0, 100) });
    expect(result!.keywords[0]).toBe("(TNF)-α");
    expect(result!.keywords[99]).toBe("Hybridoma Growth Factor");
  });

  it("no abstract, title, person's name or contact reaches the result", () => {
    const r = row();
    r.abstract_text = "ABSTRACT SENTINEL";
    r.phr_text = "NARRATIVE SENTINEL";
    r.principal_investigators = [{ profile_id: 1, first_name: "PIFIRST", last_name: "PILAST", full_name: "PIFIRST PILAST", is_contact_pi: true }];
    r.contact_pi_name = "PILAST, PIFIRST";
    r.program_officers = [{ first_name: "POFIRST", last_name: "POLAST", full_name: "POFIRST POLAST" }];
    r.organization.org_zipcode = "065101234";
    const result = mapSearch(answer(r), NUMBER)!;
    expect(Object.keys(result).sort()).toEqual(["activity_code", "keywords"]);
    const text = JSON.stringify(result);
    for (const sentinel of ["SENTINEL", "PIFIRST", "PILAST", "POFIRST", "POLAST", "065101234", r.project_title, "L2 DIAGNOSTICS"]) expect(text).not.toContain(sentinel);
  });

  it("a contract row is ignored, even with the award's number", () => {
    const contract = codes().N44.response.results[0]; // recorded: N44, "R and D Contracts"
    expect(contract.funding_mechanism).toBe("R and D Contracts");
    expect(mapSearch(answer({ ...contract, core_project_num: NUMBER }), NUMBER)).toBeNull();
    // either sign is enough: the contract mechanism on a grant code, an N code with no mechanism (as old rows have none)
    expect(mapSearch(answer({ ...row(), funding_mechanism: "R and D Contracts" }), NUMBER)).toBeNull();
    expect(mapSearch(answer({ ...row(), activity_code: "N43", funding_mechanism: null }), NUMBER)).toBeNull();
    // beside the grant's own row, the grant's row is read
    expect(mapSearch(answer({ ...contract, core_project_num: NUMBER, fiscal_year: 2026 }, row()), NUMBER)?.activity_code).toBe("R41");
  });

  it("a sub-project row is ignored", () => {
    const sub = codes().U41.response.results[0]; // recorded: a U41 sub-project (subproject_id "0088")
    expect(sub.subproject_id).toBe("0088");
    expect(mapSearch(answer({ ...sub, core_project_num: NUMBER }), NUMBER)).toBeNull();
    expect(mapSearch(answer({ ...row(), subproject_id: "0001" }), NUMBER)).toBeNull();
  });

  it("a record with no match returns null", () => {
    expect(mapSearch(answer(), NUMBER)).toBeNull();
    // project_nums matched a part number live ("R41AI18898" found this project): only a row of exactly this core number counts
    expect(mapSearch(search(), "R41AI188983")).toBeNull();
    expect(mapSearch(answer({ ...row(), core_project_num: "R41AI1889820" }), NUMBER)).toBeNull();
    expect(mapSearch(answer({ ...row(), core_project_num: null }), NUMBER)).toBeNull();
  });

  it("reads the newest fiscal year, then the latest application, and the newest row that states terms", () => {
    const older = { ...row(), appl_id: 1, fiscal_year: 2024, terms: "<Older Term>" };
    const newer = { ...row(), appl_id: 2, fiscal_year: 2025, terms: "<Newer Term>" };
    expect(mapSearch(answer(older, newer), NUMBER)?.keywords).toEqual(["Newer Term"]);
    const supplement = { ...row(), appl_id: 3, fiscal_year: 2025, terms: "<Supplement Term>" };
    expect(mapSearch(answer(newer, supplement), NUMBER)?.keywords).toEqual(["Supplement Term"]);
    // a newest row without terms gives way to the newest that has them (rows with terms null were recorded on U41RR007707, FY1997 and older)
    expect(mapSearch(answer(older, { ...newer, terms: null }), NUMBER)?.keywords).toEqual(["Older Term"]);
    expect(mapSearch(answer({ ...older, terms: null }, { ...newer, terms: null }), NUMBER)).toEqual({ activity_code: "R41", keywords: [] });
  });

  it("an activity code that is blank or over 20 characters is no code; terms of an empty string are none", () => {
    expect(mapSearch(answer({ ...row(), activity_code: "  " }), NUMBER)?.activity_code).toBeNull();
    expect(mapSearch(answer({ ...row(), activity_code: null }), NUMBER)?.activity_code).toBeNull();
    expect(mapSearch(answer({ ...row(), activity_code: "X".repeat(21) }), NUMBER)?.activity_code).toBeNull();
    expect(mapSearch(answer({ ...row(), activity_code: " R41 " }), NUMBER)?.activity_code).toBe("R41");
    expect(mapSearch(answer({ ...row(), terms: "" }), NUMBER)?.keywords).toEqual([]);
  });

  it("a search that does not parse throws a shape change", () => {
    const bad: Json[] = [
      { meta: search().meta },
      { ...search(), results: "none" },
      answer({ ...row(), terms: "Adult;Antibodies" }), // not the <term><term> form every row had
      answer({ ...row(), terms: ["Adult"] }),
      answer({ ...row(), fiscal_year: "2025" }),
    ];
    for (const data of bad) expect(() => mapSearch(data, NUMBER)).toThrow(ProviderError);
    try {
      mapSearch(null, NUMBER);
      expect.unreachable();
    } catch (error) {
      expect(error).toMatchObject({ code: "NIH_REPORTER_SHAPE" });
    }
  });

  it("each recorded activity-code search (LIVE CHECK 2) parses: SBIR and STTR rows give their code; sub-projects and contracts give nothing", () => {
    const all = codes();
    for (const code of ["R44", "U43", "U44", "R41", "R42"]) {
      const r = all[code].response.results[0];
      expect(r.core_project_num.startsWith(code), code).toBe(true); // the core project number leads with the activity code
      expect(r.funding_mechanism, code).toBe("SBIR/STTR");
      expect(mapSearch(all[code].response, r.core_project_num)?.activity_code, code).toBe(code);
    }
    for (const code of ["U41", "U42"]) {
      const r = all[code].response.results[0];
      expect(r.subproject_id, code).not.toBeNull(); // recorded as sub-projects of Research Centers
      expect(mapSearch(all[code].response, r.core_project_num), code).toBeNull();
    }
    for (const code of ["N01", "N43", "N44"]) {
      const r = all[code].response.results[0];
      expect(r.funding_mechanism, code).toBe("R and D Contracts");
      expect(mapSearch(all[code].response, r.core_project_num), code).toBeNull();
    }
  });
});

describe("pickKeywords (ruling T12-a)", () => {
  const many = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `Term ${from + i}`);

  it("trims each term and drops blank ones", () => {
    expect(pickKeywords(["  Adult ", "", "   ", "\tAntigens\n"])).toEqual(["Adult", "Antigens"]);
  });

  it("drops a term over 100 characters and never cuts one; 100 is kept; characters are counted as code points", () => {
    const at100 = "a".repeat(100);
    const over = "b".repeat(101);
    expect(pickKeywords([at100, over, "Adult"])).toEqual([at100, "Adult"]);
    expect(pickKeywords([` ${at100} `])).toEqual([at100]); // trimmed first, then counted
    const astral100 = "𝛼".repeat(100); // 100 characters, 200 UTF-16 units: the table counts 100
    expect(pickKeywords([astral100, "𝛼".repeat(101)])).toEqual([astral100]);
    expect(pickKeywords([over]).some((t) => over.startsWith(t))).toBe(false);
  });

  it("drops repeats that differ only in case, keeping the first spelling", () => {
    expect(pickKeywords(["mRNA", "MRNA", "Adult", "mrna", "ADULT", " adult "])).toEqual(["mRNA", "Adult"]);
  });

  it("keeps the first 100 in source order", () => {
    expect(pickKeywords(many(100))).toEqual(many(100));
    expect(pickKeywords(many(101))).toEqual(many(100));
    expect(pickKeywords(many(250))).toEqual(many(100));
    expect(pickKeywords([...many(99), "Term 0", "x".repeat(101), "", "Last"])).toEqual([...many(99), "Last"]); // drops do not count
    expect(pickKeywords([])).toEqual([]);
  });
});

describe("nihReporter().byProjectNumber", () => {
  it("sends one search by project number without sub-projects, for the fields the mapper reads, newest fiscal year first, and nothing else", async () => {
    const { fetchImpl, calls } = stub(search());
    expect(await nihReporter({ fetchImpl }).byProjectNumber(NUMBER)).toMatchObject({ activity_code: "R41" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("http://127.0.0.1:9/v2/projects/search"); // the test override, never the real API
    expect(calls[0]!.init).toMatchObject({ method: "POST", redirect: "error", cache: "no-store" });
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      criteria: { project_nums: [NUMBER], exclude_subprojects: true },
      include_fields: ["ApplId", "SubprojectId", "FiscalYear", "CoreProjectNum", "ActivityCode", "FundingMechanism", "Terms"],
      offset: 0,
      limit: 50,
      sort_field: "fiscal_year",
      sort_order: "desc",
    });
    const headers = new Headers(calls[0]!.init.headers);
    expect(headers.get("user-agent")).toBe("TrifectaCRM-grants/1.0");
    expect([...headers.keys()].sort()).toEqual(["content-type", "user-agent"]);
  });

  it("is null when RePORTER has no such project", async () => {
    const { fetchImpl } = stub({ meta: { ...search().meta, total: 0 }, results: [] });
    expect(await nihReporter({ fetchImpl }).byProjectNumber(NUMBER)).toBeNull();
  });

  it("refuses anything but a core project number before calling", async () => {
    const { fetchImpl, calls } = stub(search());
    for (const number of ["1R41AI188982-01A1", "R41AI18898", "r41ai188982", "R41AI188982*", "R41 AI188982", "", "75N93024C00"]) {
      await expect(nihReporter({ fetchImpl }).byProjectNumber(number), number).rejects.toThrow(RangeError);
    }
    expect(calls).toHaveLength(0);
  });

  it("a 200 that is not JSON is a shape change, never retried", async () => {
    const garbled = stub(() => new Response("<html>", { status: 200 }));
    await expect(nihReporter({ fetchImpl: garbled.fetchImpl }).byProjectNumber(NUMBER)).rejects.toMatchObject({ code: "NIH_REPORTER_SHAPE" });
    expect(garbled.calls).toHaveLength(1);
  });

  it("calls api.reporter.nih.gov when no test override is set (fetchImpl still answers)", async () => {
    vi.stubEnv("NIH_REPORTER_BASE_URL", "");
    try {
      const { fetchImpl, calls } = stub(search());
      await nihReporter({ fetchImpl }).byProjectNumber(NUMBER);
      expect(calls[0]!.url).toBe("https://api.reporter.nih.gov/v2/projects/search");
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
    const { fetchImpl, calls } = stub(search());
    const api = nihReporter({ fetchImpl });
    await settle(api.byProjectNumber(NUMBER));
    await settle(api.byProjectNumber(NUMBER));
    await settle(api.byProjectNumber(NUMBER));
    expect(calls).toHaveLength(3);
    expect(calls[1]!.at - calls[0]!.at).toBeGreaterThanOrEqual(1_000);
    expect(calls[2]!.at - calls[1]!.at).toBeGreaterThanOrEqual(1_000);
  });

  it("calls started together on one client wait their turn, a second apart (ruling T12-e)", async () => {
    const { fetchImpl, calls } = stub(search());
    const api = nihReporter({ fetchImpl });
    const all = await settle(Promise.all([api.byProjectNumber(NUMBER), api.byProjectNumber(NUMBER), api.byProjectNumber(NUMBER)]));
    expect(all).toMatchObject({ value: [{ activity_code: "R41" }, { activity_code: "R41" }, { activity_code: "R41" }] });
    expect(calls).toHaveLength(3);
    expect(calls[1]!.at - calls[0]!.at).toBeGreaterThanOrEqual(1_000);
    expect(calls[2]!.at - calls[1]!.at).toBeGreaterThanOrEqual(1_000);
    // a retry takes the next free second too, behind a call that started while it waited
    const flaky = stub({ status: 503, headers: { "retry-after": "0" } }, search());
    const shared = nihReporter({ fetchImpl: flaky.fetchImpl });
    await settle(Promise.all([shared.byProjectNumber(NUMBER), shared.byProjectNumber(NUMBER)]));
    const starts = flaky.calls.map((c) => c.at);
    expect(starts).toHaveLength(3);
    for (let i = 1; i < starts.length; i++) expect(starts[i]! - starts[i - 1]!).toBeGreaterThanOrEqual(1_000);
  });

  it("a wait that would pass the deadline is not taken: no request, a timeout", async () => {
    const { fetchImpl, calls } = stub(search());
    const api = nihReporter({ fetchImpl });
    await settle(api.byProjectNumber(NUMBER));
    expect(await settle(api.byProjectNumber(NUMBER, Date.now() + 500))).toMatchObject({ error: { code: "NIH_REPORTER_TIMEOUT" } });
    expect(calls).toHaveLength(1);
  });

  it("retries a 503 and a network failure, at most 3 times, then gives up with the provider's code", async () => {
    const flaky = stub({ status: 503, headers: { "retry-after": "1" } }, new TypeError("fetch failed"), search());
    expect(await settle(nihReporter({ fetchImpl: flaky.fetchImpl }).byProjectNumber(NUMBER))).toMatchObject({ value: { activity_code: "R41" } });
    expect(flaky.calls).toHaveLength(3);
    const down = stub({ status: 500, headers: { "retry-after": "0" } });
    expect(await settle(nihReporter({ fetchImpl: down.fetchImpl }).byProjectNumber(NUMBER))).toMatchObject({ error: { code: "NIH_REPORTER_HTTP_500" } });
    expect(down.calls).toHaveLength(4);
    const bad = stub({ status: 400, body: {} });
    expect(await settle(nihReporter({ fetchImpl: bad.fetchImpl }).byProjectNumber(NUMBER))).toMatchObject({ error: { code: "NIH_REPORTER_HTTP_400" } });
    expect(bad.calls).toHaveLength(1);
  });
});
