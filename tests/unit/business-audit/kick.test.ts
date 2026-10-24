import { beforeEach, expect, test, vi } from "vitest";
import type { PageResult } from "@/lib/business-audit/reader";
import { SITE_CHECKS } from "@/lib/business-audit/server";

// Fix round 1, M4: the kick after a start reads the whole site, not what fits a short window. The site here has a home page linking 14
// pages; with robots.txt and the plain address (and its robots.txt) that is 18 requests a second apart, about 17 s of turns. A fake reader
// counts the turns as the real one gives them (one a second from the first) and defers any whose turn comes after the run's deadline.

const after = vi.fn();
const rpc = vi.fn();
const page = vi.fn<(url: string, notAfter?: number) => Promise<PageResult>>();
const robots = vi.fn(async () => ({ rules: { all: "allow" as const, groups: [], sitemaps: [] }, status: 200, code: null }));

vi.mock("next/server", () => ({ after: (callback: () => unknown) => after(callback) }));
// the claimed clients' time zones (fix round 1, I1)
const from = () => ({ select: () => ({ in: async () => ({ data: [{ id: 7, timezone: "America/Chicago" }], error: null }) }) });
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({ rpc, from }) }));
vi.mock("@/lib/business-audit/services", () => ({ auditServices: () => ({ reader: { robots, page }, speed: null }) }));

const { kickAuditWorker, runAuditWorker } = await import("@/lib/business-audit/server");

const TEXT = "<p>Lumen Aesthetics cares for every client with skill. Our team of nurses and aestheticians welcomes you to our Austin studio.</p>";
const LINKS = Array.from({ length: 14 }, (_, i) => `<a href="/p${i + 1}">Page ${i + 1}</a>`).join("");
const answer = (url: string, over: Partial<PageResult> = {}): PageResult => ({
  url, final_url: url, status: 200, fetched_at: new Date().toISOString(), html: `<html><body>${TEXT}</body></html>`, sha256: "00", hsts: true, code: null, ...over,
});

beforeEach(() => {
  after.mockReset();
  rpc.mockReset().mockImplementation(async (name: string) => ({
    data: name === "business_audit_claim"
      ? SITE_CHECKS.map((check_key, i) => ({ id: i + 1, client_id: 7, audit_id: 41, check_key, locked_until: "2026-10-23T12:00:00Z", url: "https://lumen.example/", pack_key: null }))
      : null,
    error: null,
  }));
  let first: number | null = null;
  let turns = 1; // robots.txt took the first turn
  page.mockReset().mockImplementation(async (url, notAfter) => {
    first ??= Date.now();
    if (url.startsWith("http://")) turns += 1; // the plain address's own robots.txt
    if (notAfter !== undefined && first + turns * 1_000 > notAfter) return answer(url, { status: 0, html: null, sha256: null, code: "READER_DEFERRED" });
    turns += 1;
    if (url === "http://lumen.example/") return answer(url, { final_url: "https://lumen.example/" }); // sends visitors to the secure one
    return answer(url, url === "https://lumen.example/" ? { html: `<html><body><h1>Lumen</h1>${TEXT}${LINKS}</body></html>` } : {});
  });
});

test("the kick after a start reads every picked page and the plain address, none deferred", async () => {
  kickAuditWorker();
  await (after.mock.calls[0]![0] as () => Promise<void>)();
  const results = await Promise.all(page.mock.results.map((r) => r.value as Promise<PageResult>));
  expect(results.filter((r) => r.code === "READER_DEFERRED").map((r) => r.url)).toEqual([]);
  expect(page.mock.calls.map(([url]) => url)).toEqual([
    "https://lumen.example/", ...Array.from({ length: 14 }, (_, i) => `https://lumen.example/p${i + 1}`), "http://lumen.example/",
  ]);
  // every site check is saved done (these pages link no social profile, so social is done with that information finding)
  const saves = rpc.mock.calls.filter(([name]) => name === "business_audit_check_save").map(([, args]) => (args as { p_status: string }).p_status);
  expect(saves).toEqual(SITE_CHECKS.map(() => "done"));
});

// fix round 2, R-M2: a failure after the claim saves every claimed check as failed, so check_save requeues each once. A throw left them
// locked until the next claim marked them CHECK_LOST, a final failure.
const saved = () => rpc.mock.calls.filter(([name]) => name === "business_audit_check_save")
  .map(([, args]) => [(args as { p_status: string }).p_status, (args as { p_reason_code: string }).p_reason_code]);
const services = { reader: { robots, page }, speed: null } as never;

test("a failed read of the claimed clients' time zones saves the claimed checks as failed, so they are tried again", async () => {
  const broken = () => ({ select: () => ({ in: async () => ({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }) }) });
  await expect(runAuditWorker({ admin: { rpc, from: broken } as never, services, slow: false })).resolves.toEqual({ claimed: SITE_CHECKS.length, saved: SITE_CHECKS.length });
  expect(saved()).toEqual(SITE_CHECKS.map(() => ["failed", "DB_57014"]));
  expect(page).not.toHaveBeenCalled();
});

test("a failed second claim saves the first claim's checks as failed", async () => {
  let claims = 0;
  const site = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (name: string, args: unknown) =>
    name === "business_audit_claim" && ++claims === 2 ? { data: null, error: { code: "40001", message: "could not serialize access" } } : site(name, args));
  await expect(runAuditWorker({ admin: { rpc, from } as never, services })).resolves.toEqual({ claimed: SITE_CHECKS.length, saved: SITE_CHECKS.length });
  expect(saved()).toEqual(SITE_CHECKS.map(() => ["failed", "DB_40001"]));
});

// Audit Task 15: the worker's runs in the 03:00 UTC hour remove the listed evidence files (after audit-evidence-retention at 03:05 and the
// purge at 03:41); no other hour's.
test("the removal pass belongs to the 03:00 UTC hour only", async () => {
  const { retentionHour } = await import("@/lib/business-audit/server");
  expect([Date.UTC(2026, 9, 24, 2, 59, 59), Date.UTC(2026, 9, 24, 3, 0), Date.UTC(2026, 9, 24, 3, 59, 59), Date.UTC(2026, 9, 24, 4, 0)].map(retentionHour))
    .toEqual([false, true, true, false]);
});
