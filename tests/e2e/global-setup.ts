import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { startOfficialDocsMock } from "../integration/mocks/official-docs";
import { APP_URL, OFFICIAL_DOCS_MOCK_PORT } from "./app-url";
import { type Credentials, deleteE2eAuthorizations, localQuery, loginWithMfa, script } from "./helpers";
import { createMember, deleteStaleEmptyAgency, enrollTotp, superuser } from "./users";

// The grant fixture seed's attachment (RESEARCH.attachment.url in scripts/seed-grants-fixtures.ts), by the path the fetcher sends the mock
const SEEDED_ATTACHMENT = "/test-data/grants/fixture-research-1/solicitation.pdf";

// Creates the e2e owner (fresh random password and TOTP secret on every run) and saves the credentials
// to tests/e2e/.auth/totp.json (gitignored), together with the id of the agency when this run had to create it,
// so global-teardown.ts removes exactly what this setup added. Then warms every page (below).
// Grants Phase 3 Task 16: the official-docs mock runs for the whole run on its fixed port (the app's GRANT_DOCS_BASE_URL), serving the seed's
// attachment; the function returned closes it once the run ends. official_documents and usaspending are approved on this local stack (as the
// platform owner's approval leaves a source, approved_by and approved_at together; an approval already there is kept), so the research jobs
// a spec queues are not refused as unapproved. Specs that need a source unapproved clear it and put it back themselves.
export default async function globalSetup() {
  deleteE2eAuthorizations(); // a crashed run's consents would block every client and agency delete (FR26), pgTAP's included
  await deleteStaleEmptyAgency(); // a second agency left by a crashed run would make createMember refuse
  // the grant fixture records (test data) the grants specs find, grants-journey.spec.ts's grant among them; local only, public rows only (no
  // agency, so the single-agency check holds), and a second run writes the same rows
  script("seed-grants-fixtures");
  superuser(`update public.grant_sources set approved_at = coalesce(approved_at, now()), approved_by = coalesce(approved_by, gen_random_uuid())
             where key in ('official_documents', 'usaspending')`);
  const docs = await startOfficialDocsMock({ port: OFFICIAL_DOCS_MOCK_PORT });
  docs.pages.set(SEEDED_ATTACHMENT, { body: readFileSync("tests/fixtures/grants/docs/nofo-sections.pdf"), etag: '"seeded-1"' });
  try {
    const { email, password, createdAgencyId } = await createMember("e2e-owner@example.com");
    const totpSecret = await enrollTotp(email, password);
    mkdirSync("tests/e2e/.auth", { recursive: true });
    writeFileSync("tests/e2e/.auth/totp.json", JSON.stringify({ email, password, totpSecret, createdAgencyId }));
    await warmUp({ email, password, totpSecret });
  } catch (error) {
    await docs.close(); // the run stops here: nothing keeps the mock's port
    throw error;
  }
  return () => docs.close();
}

// Every page's address, from src/app/**/page.tsx, so a new page is covered: route groups dropped, each dynamic segment "0" (no record has
// it, and the ids parse to a 404 before any read, so nothing is written and no error is logged).
export function pageRoutes(appDir = "src/app"): string[] {
  return (readdirSync(appDir, { recursive: true }) as string[])
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file === "page.tsx" || file.endsWith("/page.tsx"))
    .map((file) => {
      const segments = file.split("/").slice(0, -1).filter((s) => !/^\(.*\)$/.test(s) && !s.startsWith("@"));
      return `/${segments.map((s) => (s.startsWith("[") ? "0" : s)).join("/")}`;
    })
    .sort();
}

// Ruling EN258 (Task 92-12): the suite runs on `next dev` (playwright.config.ts webServer), which builds each route on its first visit; under
// a full run's load that build is what pushed a page past an assertion's 5 s. The web server is up before global setup (Playwright starts
// it first), so every page is asked for once here, signed in (the proxy sends a guest to /login before the page is built), a few at a
// time. A 404 still builds the route. Only the server answers: no page script runs here.
// Fix round 1 (M1): a page that fails stops the run, named. A 5xx answer is one; a page behind a loading state answers 200 and fails while
// it streams, so the app's own error list (public.app_errors, written by src/instrumentation.ts) is read too, for rows the warm-up added.
// Its limits (M2), each a page load's sense, not a guess at load:
// - PAGE_MS: a first build took a few seconds here (82 pages in 76 s, four at a time, on a cold cache at 100% CPU); a page that takes 30 s is
//   stuck, not building, and its spec waits for it anyway. It is left, named.
// - TOTAL_MS: the warm-up is there to save the run time. Past three minutes (a cold cache on a busy machine) the rest is left to the specs'
//   own first visits, named; no new page starts after it (one already asked for may take its PAGE_MS more). Three minutes (Ruling EN262,
//   amended): a healthy warm-up took 112 s at about 100% CPU, too close to a 120 s limit.
const PAGE_MS = 30_000;
const TOTAL_MS = 180_000;
async function warmUp(owner: Credentials) {
  const started = Date.now();
  const routes = pageRoutes();
  const since = localQuery<{ since: string }>("select now()::text as since")[0]!.since;
  const browser = await chromium.launch();
  const failed: string[] = [];
  const slow: string[] = [];
  const queue = [...routes];
  let slowest = { route: "", ms: 0 };
  try {
    const context = await browser.newContext({ baseURL: APP_URL });
    await loginWithMfa(await context.newPage(), owner);
    const worker = async () => {
      while (queue.length > 0 && Date.now() - started < TOTAL_MS) {
        const route = queue.shift()!;
        const asked = Date.now();
        try {
          const response = await context.request.get(route, { maxRedirects: 0, timeout: PAGE_MS });
          if (response.status() >= 500) failed.push(`${route} answered ${response.status()}`);
        } catch (error) {
          if (!(error instanceof Error && /Timeout/i.test(error.message))) throw error; // the server is gone: the run cannot go on
          slow.push(route);
        }
        if (Date.now() - asked > slowest.ms) slowest = { route, ms: Date.now() - asked };
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
  } finally {
    await browser.close();
  }
  await new Promise((resolve) => setTimeout(resolve, 2_000)); // an error a page streamed is recorded as its answer ends; give it a moment
  for (const row of localQuery<{ route: string; name: string }>(`select route, name from public.app_errors where updated_at >= '${since}' order by route`)) {
    failed.push(`${row.route} recorded ${row.name} in the app's errors`);
  }
  const seconds = Math.round((Date.now() - started) / 1000);
  if (failed.length) throw new Error(`Warm-up: ${failed.length} page(s) failed, so the run stops:\n  ${failed.join("\n  ")}`);
  if (slow.length) console.warn(`Warm-up: ${slow.join(", ")} took over ${PAGE_MS / 1000} s and were left to their specs`);
  if (queue.length) console.warn(`Warm-up: stopped at its ${TOTAL_MS / 1000} s limit; not warmed (their specs build them on first visit): ${queue.join(", ")}`);
  console.log(`Warmed ${routes.length - queue.length - slow.length} of ${routes.length} pages in ${seconds} s (slowest ${slowest.route}, ${(slowest.ms / 1000).toFixed(1)} s)`);
}
