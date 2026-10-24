// Google's speed service (spec §5.1, §5.13): one PageSpeed Insights v5 run of the home page on mobile, for the lab score, real-visitor
// data, the viewport, accessibility, SEO, mixed content, the hosts the page loaded (for the fingerprints) and the mobile screenshot.
// The reference (https://developers.google.com/speed/docs/insights/rest/v5/pagespeedapi/runpagespeed, read 2026-10-22): GET with url,
// category (ACCESSIBILITY, BEST_PRACTICES, PERFORMANCE, SEO) and strategy MOBILE; the answer's loadingExperience and lighthouseResult.
// Still [S] until the first keyed run (refresh V9, V10): repeating category in one request; the audit paths read below; CLS's field
// percentile given as 100 times the score.
// It runs only in the worker (a real browser on Google's side takes 20 to 60 s), and never for a page robots.txt closes to us.
import { providerFetch } from "@/lib/connectors/http";
import { testBase } from "@/lib/connectors/test-override";
import { ProviderError } from "@/lib/automation/errors";
import { dayIn } from "@/lib/format";
import { type AuditValue, draft, type DraftEvidence, type DraftFinding } from "./checks";
import { ACCESSIBILITY_MIN } from "./thresholds";

const PSI_ORIGIN = "https://pagespeedonline.googleapis.com";
const PSI_PATH = "/pagespeedonline/v5/runPagespeed";
export const PSI_URL = `${PSI_ORIGIN}${PSI_PATH}`;
const TIMEOUT_MS = 60_000;

// Google's bands. Core Web Vitals at the 75th percentile, "poor" above these
// (https://web.dev/articles/defining-core-web-vitals-thresholds, read 2026-10-22).
export const LCP_POOR_MS = 4_000;
export const INP_POOR_MS = 500;
export const CLS_POOR = 0.25;
// Lighthouse performance: 0-49 poor, 50-89 needs improvement, 90-100 good; it varies from run to run
// (https://developer.chrome.com/docs/lighthouse/performance/performance-scoring, read 2026-10-22).
export const LAB_POOR_BELOW = 50;
export const LAB_GOOD_FROM = 90;

export type SpeedFacts = {
  run_at: string;
  score: number | null;
  field: { lcp_ms: number | null; inp_ms: number | null; cls: number | null } | null;
  viewport_ok: boolean | null;
  seo_score: number | null;
  accessibility_score: number | null;
  accessibility_failed: number;
  https_ok: boolean | null;
  request_hosts: string[];
  screenshot: { mime: "image/jpeg" | "image/webp" | "image/png"; base64: string } | null;
};

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {});
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const bad = () => new ProviderError("SPEED_BAD_RESPONSE", 200, true, null);

export function parseSpeed(json: unknown): SpeedFacts {
  const root = obj(json);
  const lighthouse = obj(root.lighthouseResult);
  const runAt = [root.analysisUTCTimestamp, lighthouse.fetchTime].find((t): t is string => typeof t === "string" && !Number.isNaN(Date.parse(t)));
  if (!runAt || Object.keys(lighthouse).length === 0) throw bad();
  const categories = obj(lighthouse.categories);
  const audits = obj(lighthouse.audits);
  const percent = (key: string) => {
    const score = num(obj(categories[key]).score);
    return score === null ? null : Math.round(score * 100);
  };
  const auditScore = (id: string) => num(obj(audits[id]).score);
  const pass = (id: string) => (auditScore(id) === null ? null : auditScore(id) === 1);

  const metrics = obj(obj(root.loadingExperience).metrics);
  const p75 = (key: string) => num(obj(metrics[key]).percentile);
  const cls = p75("CUMULATIVE_LAYOUT_SHIFT_SCORE");
  const field = Object.keys(metrics).length === 0 ? null : { lcp_ms: p75("LARGEST_CONTENTFUL_PAINT_MS"), inp_ms: p75("INTERACTION_TO_NEXT_PAINT"), cls: cls === null ? null : cls / 100 };

  const refs = obj(categories.accessibility).auditRefs;
  const failed = (Array.isArray(refs) ? refs : []).filter((ref) => auditScore(String(obj(ref).id)) === 0).length;

  const hosts = new Set<string>();
  const items = obj(obj(audits["network-requests"]).details).items;
  for (const item of Array.isArray(items) ? items : []) {
    const url = obj(item).url;
    if (typeof url !== "string" || !URL.canParse(url)) continue;
    const parsed = new URL(url);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") hosts.add(parsed.hostname.toLowerCase());
  }

  const shot = /^data:(image\/(?:jpeg|webp|png));base64,([A-Za-z0-9+/=]+)$/.exec(String(obj(obj(audits["final-screenshot"]).details).data ?? ""));
  return {
    run_at: runAt,
    score: percent("performance"),
    field,
    viewport_ok: pass("viewport"),
    seo_score: percent("seo"),
    accessibility_score: percent("accessibility"),
    accessibility_failed: failed,
    https_ok: pass("is-on-https"),
    request_hosts: [...hosts],
    screenshot: shot ? { mime: shot[1] as "image/jpeg" | "image/webp" | "image/png", base64: shot[2]! } : null,
  };
}

// The key goes in the query string, which providerFetch never puts in an error or a log. GOOGLE_BASE_URL (tests and the e2e run only; refused
// in production) sends the run to a mock with Google's own path. The page is asked for without its query or fragment.
export async function runSpeedTest(url: string, key: string, fetchImpl?: typeof fetch): Promise<SpeedFacts> {
  const page = new URL(url);
  page.search = "";
  page.hash = "";
  const query = new URLSearchParams({ url: page.href, strategy: "MOBILE" });
  for (const category of ["PERFORMANCE", "SEO", "ACCESSIBILITY", "BEST_PRACTICES"]) query.append("category", category);
  query.append("key", key);
  const response = await providerFetch("speed", `${testBase("GOOGLE_BASE_URL") ?? PSI_ORIGIN}${PSI_PATH}?${query}`, { method: "GET", cache: "no-store" }, { timeoutMs: TIMEOUT_MS, fetchImpl });
  let json: unknown;
  try {
    json = await response.json();
  } catch (error) {
    // the 60 s limit can fire while the body is read (review N1)
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) throw new ProviderError("SPEED_TIMEOUT", 200, true, null);
    throw bad();
  }
  return parseSpeed(json);
}

const value = (v: number, unit: AuditValue["unit"]): AuditValue => ({ value: v, unit, kind: "observed" });
const count = (n: number) => n.toLocaleString("en-US");

// `zone`: the account's time zone, so the run's date is its day (fix round 1, I1).
export function speedFindings(facts: SpeedFacts, url: string, zone = "UTC"): DraftFinding[] {
  const on = dayIn(facts.run_at, zone);
  const evidence = (fields: string[]): DraftEvidence[] => [{ kind: "api", service: "Google's mobile speed test", url, fields, captured_at: facts.run_at }];
  const out: DraftFinding[] = [];

  if (facts.field === null) {
    out.push(draft("speed_no_field_data", "Google has too few real visits to rate your site.", evidence(["loadingExperience"])));
  } else {
    const { lcp_ms, inp_ms, cls } = facts.field;
    const poor: { words: string; value: AuditValue }[] = [];
    if (lcp_ms !== null && lcp_ms > LCP_POOR_MS) poor.push({ words: `the main content took ${count(lcp_ms)} ms to show`, value: value(lcp_ms, "ms") });
    if (inp_ms !== null && inp_ms > INP_POOR_MS) poor.push({ words: `a tap took ${count(inp_ms)} ms to answer`, value: value(inp_ms, "ms") });
    if (cls !== null && cls > CLS_POOR) poor.push({ words: `the layout shifted by ${cls} as it loaded`, value: value(cls, "ratio") });
    if (poor.length > 0) {
      out.push(draft("speed_poor_field", `Google rates your site poor for real visitors on phones (data as of ${on}): ${poor.map((p) => p.words).join("; ")}.`,
        evidence(["loadingExperience.metrics"]), poor.map((p) => p.value)));
    }
  }

  if (facts.score !== null && facts.score < LAB_POOR_BELOW) {
    out.push(draft("speed_poor_lab", `Google's mobile speed test scored your home page ${facts.score} out of 100 on ${on}, in its poor band (0 to 49). Scores vary from run to run.`,
      evidence(["lighthouseResult.categories.performance"]), [value(facts.score, "score")]));
  } else if (facts.score !== null && facts.score < LAB_GOOD_FROM) {
    out.push(draft("speed_lab_fair", `Google's mobile speed test scored your home page ${facts.score} out of 100 on ${on}, in its needs-improvement band (50 to 89). Scores vary from run to run.`,
      evidence(["lighthouseResult.categories.performance"]), [value(facts.score, "score")]));
  }

  if (facts.viewport_ok === false) {
    out.push(draft("no_mobile_viewport", `Google's mobile check on ${on} found your home page is not set up to fit phone screens.`, evidence(["lighthouseResult.audits.viewport"])));
  }

  if (facts.accessibility_score !== null) {
    const values = [value(facts.accessibility_score, "score"), value(facts.accessibility_failed, "count")];
    const words = `Google's automated accessibility check scored your home page ${facts.accessibility_score} out of 100 on ${on}, with ${count(facts.accessibility_failed)} checks failed.`;
    const fields = ["lighthouseResult.categories.accessibility"];
    if (facts.accessibility_score < ACCESSIBILITY_MIN) {
      out.push(draft("accessibility_low", `${words} Our threshold is ${ACCESSIBILITY_MIN}. Automated checks find only some problems.`, evidence(fields), values));
    } else {
      out.push(draft("accessibility_score", `${words} Automated checks find only some problems.`, evidence(fields), values));
    }
  }

  if (facts.https_ok === false && new URL(url).protocol === "https:") {
    out.push(draft("mixed_content", `Google's check on ${on} found parts of your home page loaded without https.`, evidence(["lighthouseResult.audits.is-on-https"])));
  }

  if (facts.seo_score !== null) {
    out.push(draft("seo_score", `Google's search check scored your home page ${facts.seo_score} out of 100 on ${on}.`, evidence(["lighthouseResult.categories.seo"]),
      [value(facts.seo_score, "score")]));
  }
  return out;
}
