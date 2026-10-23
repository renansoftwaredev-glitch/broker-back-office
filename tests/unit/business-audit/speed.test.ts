// Google's speed service (PageSpeed Insights v5). The fixtures are built from the documented response shape: a call without a key
// answered "quota 0" on 2026-10-22 (refresh V10, V11), so a real response is saved with the first keyed run.
import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { parseSpeed, PSI_URL, runSpeedTest, type SpeedFacts, speedFindings } from "@/lib/business-audit/speed";
import { claimProblems } from "@/lib/funding/claims";

const fixture = (name: string): unknown => JSON.parse(readFileSync(`tests/fixtures/business-audit/${name}.json`, "utf8"));
const poor = parseSpeed(fixture("psi-poor"));
const good = parseSpeed(fixture("psi-good"));
const KEY = "psi-test-key-never-logged";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

test("parseSpeed reads the score, field metrics, viewport, accessibility, https, request hosts and the screenshot", () => {
  expect(poor).toEqual({
    run_at: "2026-10-22T15:04:05.123Z",
    score: 45,
    field: { lcp_ms: 4100, inp_ms: 180, cls: 0.05 }, // CLS comes as a whole number, 100 times the score
    viewport_ok: false,
    seo_score: 83,
    accessibility_score: 72,
    accessibility_failed: 3, // a null score (not applicable) is not a failure
    https_ok: false,
    request_hosts: ["lumen.example", "www.googletagmanager.com", "widgets.boulevard.io"],
    screenshot: { mime: "image/jpeg", base64: "/9j/4AAQSkZJRg==" },
  } satisfies SpeedFacts);
});

test("a site with no field data gets no field finding and the 'too few real visits' note", () => {
  expect(good.field).toBeNull();
  const findings = speedFindings(good, "https://quiet.example/");
  expect(findings.some((f) => f.key === "speed_poor_field")).toBe(false);
  expect(findings.find((f) => f.key === "speed_no_field_data")).toMatchObject({ kind: "info", severity: 1, sentence: "Google has too few real visits to rate your site." });
});

const lab = (score: number): SpeedFacts => ({ ...good, score });
test.each([[45, "speed_poor_lab"], [0, "speed_poor_lab"], [49, "speed_poor_lab"], [50, null], [75, null], [95, null]])("a lab score of %d gives %s", (score, key) => {
  const lacks = speedFindings(lab(score), "https://quiet.example/").filter((f) => f.kind === "lack").map((f) => f.key);
  expect(lacks).toEqual(key ? [key] : []);
});

test("a lab score of 50 to 89 is information in Google's needs-improvement band; 90 and over says nothing", () => {
  expect(speedFindings(lab(75), "https://quiet.example/").find((f) => f.key === "speed_lab_fair")).toMatchObject({ kind: "info", severity: 1 });
  expect(speedFindings(lab(90), "https://quiet.example/").some((f) => f.key.startsWith("speed_lab"))).toBe(false);
});

test("an LCP of 4,100 ms at p75 is poor; 3,900 ms is not; INP over 500 ms and CLS over 0.25 are poor", () => {
  const field = (f: Partial<NonNullable<SpeedFacts["field"]>>) =>
    speedFindings({ ...good, field: { lcp_ms: 1000, inp_ms: 100, cls: 0.01, ...f } }, "https://quiet.example/").find((x) => x.key === "speed_poor_field");
  expect(field({ lcp_ms: 4100 })).toMatchObject({ kind: "lack", severity: 2, values: [{ value: 4100, unit: "ms", kind: "observed" }] });
  expect(field({ lcp_ms: 3900 })).toBeUndefined();
  expect(field({ lcp_ms: 4000 })).toBeUndefined(); // "poor" is over 4,000 ms
  expect(field({ inp_ms: 501 })).toBeDefined();
  expect(field({ inp_ms: 500 })).toBeUndefined();
  expect(field({ cls: 0.26 })).toBeDefined();
  expect(field({ cls: 0.25 })).toBeUndefined();
  expect(speedFindings({ ...good, field: { lcp_ms: null, inp_ms: 600, cls: null } }, "https://quiet.example/").find((x) => x.key === "speed_poor_field")).toBeDefined();
});

test("no mobile viewport and accessibility under 90 are lacks; mixed content on an https page and the SEO score are information", () => {
  const byKey = Object.fromEntries(speedFindings(poor, "https://lumen.example/").map((f) => [f.key, f]));
  expect(Object.keys(byKey).sort()).toEqual(["accessibility_low", "mixed_content", "no_mobile_viewport", "seo_score", "speed_poor_field", "speed_poor_lab"]);
  expect(byKey.accessibility_low).toMatchObject({ kind: "lack", values: [{ value: 72, unit: "score" }, { value: 3, unit: "count" }] });
  expect(byKey.mixed_content).toMatchObject({ kind: "info" });
  expect(byKey.seo_score).toMatchObject({ kind: "info", values: [{ value: 83, unit: "score" }] });
  // an http page's missing https is the reader's finding, not mixed content
  expect(speedFindings(poor, "http://lumen.example/").some((f) => f.key === "mixed_content")).toBe(false);
  // 90 and over is shown as information, never as a pass ("automated checks find only some problems")
  expect(speedFindings(good, "https://quiet.example/").find((f) => f.key === "accessibility_score")).toMatchObject({ kind: "info", values: [{ value: 96 }, { value: 0 }] });
});

test("every finding sentence passes the claims check, names its date, and carries the service as evidence", () => {
  for (const facts of [poor, good, lab(75)]) {
    for (const f of speedFindings(facts, "https://lumen.example/")) {
      expect(claimProblems(f.sentence), f.sentence).toEqual([]);
      expect(f.sentence.length, f.key).toBeLessThanOrEqual(300);
      if (f.key !== "speed_no_field_data") expect(f.sentence, f.key).toMatch(/Oct 22, 2026/);
      expect(f.evidence).toEqual([{ kind: "api", service: "Google's mobile speed test", url: "https://lumen.example/", fields: expect.any(Array), captured_at: facts.run_at }]);
      for (const v of f.values) expect(v.kind, f.key).toBe("observed");
    }
  }
});

test("runSpeedTest asks for mobile and the four categories and never sends the key to a log", async () => {
  vi.stubEnv("GOOGLE_BASE_URL", ""); // Google's own address (the unit config points every override at a closed port)
  const fetchImpl = vi.fn(async () => new Response(JSON.stringify(fixture("psi-poor")), { status: 200 }));
  expect(await runSpeedTest("https://lumen.example/", KEY, fetchImpl)).toEqual(poor);
  const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
  const asked = new URL(url);
  expect(`${asked.origin}${asked.pathname}`).toBe(PSI_URL);
  expect(PSI_URL).toBe("https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed");
  expect(asked.searchParams.get("url")).toBe("https://lumen.example/");
  expect(asked.searchParams.get("strategy")).toBe("MOBILE");
  expect(asked.searchParams.getAll("category")).toEqual(["PERFORMANCE", "SEO", "ACCESSIBILITY", "BEST_PRACTICES"]);
  expect(asked.searchParams.get("key")).toBe(KEY);
  expect(init).toMatchObject({ method: "GET", cache: "no-store" });

  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const failing = vi.fn(async () => new Response(JSON.stringify({ error: { message: `bad key ${KEY}` } }), { status: 400 }));
  const error = await runSpeedTest("https://lumen.example/", KEY, failing).catch((e: unknown) => e);
  expect(error).toMatchObject({ code: "SPEED_HTTP_400" });
  expect(`${String(error)} ${JSON.stringify(error)} ${JSON.stringify(logged.mock.calls)}`).not.toContain(KEY);
});

test.each([
  [async () => new Response("{}", { status: 429 }), "SPEED_HTTP_429"],
  [async () => new Response("{}", { status: 500 }), "SPEED_HTTP_500"],
  [async () => Promise.reject(Object.assign(new Error("slow"), { name: "TimeoutError" })), "SPEED_TIMEOUT"],
  [async () => new Response("not json", { status: 200 }), "SPEED_BAD_RESPONSE"],
  [async () => new Response(JSON.stringify({ id: "x" }), { status: 200 }), "SPEED_BAD_RESPONSE"],
])("a failed run maps to its code (%#: %s)", async (answer, code) => {
  await expect(runSpeedTest("https://lumen.example/", KEY, vi.fn(answer) as unknown as typeof fetch)).rejects.toMatchObject({ code });
});

// Review N1: the 60 s limit can fire while the body is read; that is a timeout too.
test("a timeout while the answer's body is read is SPEED_TIMEOUT", async () => {
  const slowBody = { ok: true, status: 200, headers: new Headers(), json: () => Promise.reject(Object.assign(new Error("slow"), { name: "TimeoutError" })) };
  await expect(runSpeedTest("https://lumen.example/", KEY, vi.fn(async () => slowBody) as unknown as typeof fetch)).rejects.toMatchObject({ code: "SPEED_TIMEOUT" });
});

// Review N2 (kills mutation M27): 90 is the threshold itself, so it is no gap.
test("an accessibility score of exactly 90 is information; 89 is a gap", () => {
  const at = (score: number) => speedFindings({ ...good, accessibility_score: score }, "https://quiet.example/").find((f) => f.key.startsWith("accessibility"))!.key;
  expect([at(90), at(89)]).toEqual(["accessibility_score", "accessibility_low"]);
});

// Audit Task 7 (refresh G6): GOOGLE_BASE_URL (tests and the e2e run) sends the run to a mock with Google's path; the page goes without its query.
test("runSpeedTest goes to the test address when one is set, and asks for the page without its query", async () => {
  vi.stubEnv("GOOGLE_BASE_URL", "http://127.0.0.1:4798/");
  const fetchImpl = vi.fn(async () => new Response(JSON.stringify(fixture("psi-good")), { status: 200 }));
  await runSpeedTest("https://lumen.example/book?from=ad#top", KEY, fetchImpl);
  const asked = new URL((fetchImpl.mock.calls[0] as unknown as [string])[0]);
  expect(`${asked.origin}${asked.pathname}`).toBe("http://127.0.0.1:4798/pagespeedonline/v5/runPagespeed");
  expect(asked.searchParams.get("url")).toBe("https://lumen.example/book");
});
