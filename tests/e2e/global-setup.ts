import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { APP_URL } from "./app-url";
import { type Credentials, deleteE2eAuthorizations, loginWithMfa } from "./helpers";
import { createMember, deleteStaleEmptyAgency, enrollTotp } from "./users";

// Creates the e2e owner (fresh random password and TOTP secret on every run) and saves the credentials
// to tests/e2e/.auth/totp.json (gitignored), together with the id of the agency when this run had to create it,
// so global-teardown.ts removes exactly what this setup added. Then warms every page (below).
export default async function globalSetup() {
  deleteE2eAuthorizations(); // a crashed run's consents would block every client and agency delete (FR26), pgTAP's included
  await deleteStaleEmptyAgency(); // a second agency left by a crashed run would make createMember refuse
  const { email, password, createdAgencyId } = await createMember("e2e-owner@example.com");
  const totpSecret = await enrollTotp(email, password);
  mkdirSync("tests/e2e/.auth", { recursive: true });
  writeFileSync("tests/e2e/.auth/totp.json", JSON.stringify({ email, password, totpSecret, createdAgencyId }));
  await warmUp({ email, password, totpSecret });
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
async function warmUp(owner: Credentials) {
  const started = Date.now();
  const routes = pageRoutes();
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ baseURL: APP_URL });
    const page = await context.newPage();
    await loginWithMfa(page, owner);
    const odd: string[] = [];
    const queue = [...routes];
    const worker = async () => {
      for (let route = queue.shift(); route !== undefined; route = queue.shift()) {
        const response = await context.request.get(route, { maxRedirects: 0, timeout: 180_000 });
        if (response.status() >= 500) odd.push(`${route} ${response.status()}`);
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    console.log(`Warmed ${routes.length} pages in ${Math.round((Date.now() - started) / 1000)} s${odd.length ? `; server errors: ${odd.join(", ")}` : ""}`);
  } finally {
    await browser.close();
  }
}
