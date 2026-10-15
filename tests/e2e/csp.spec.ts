import { PDFDocument } from "@pdfme/pdf-lib";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { APP_URL } from "./app-url";
import { loginWithMfa, owner } from "./helpers";
import { createClientAsAdmin, createPackClient, deleteClientsNamed, seedDesignData, seedSigningRequest } from "./users";

// Task 92-2 (C09, C10): every page carries the Content-Security-Policy and is never framed by another site, and no page breaks the policy.
// Signed in as the owner, with an HVAC client (a contact, a deal, tasks) and a funding client, the test follows every link of the app from
// the home page and both clients (one page per address shape, ids and tokens set
// aside) and fails on any violation the browser reports (the page's securitypolicyviolation events and the console's "Content Security
// Policy" lines, which also cover workers). The sign-in page and a signer's link page (its framed PDF) are read without a session. The
// rest of the e2e suite uses every page with the policy on, so a blocked script or fetch fails its spec too.
const CLIENT = "E2E CSP";
const CLIENTS = [CLIENT, `${CLIENT} HVAC`, `${CLIENT} Funding`];
const MAX_PAGES = 250;
// Not pages: files and exports (a GET answered with a file), routes, a connect invite's start, the public links met elsewhere.
const SKIP = /^\/(?:api|auth|c|u|r|pay|s|d|p|i|e)\/|\/(?:voicemail|signed|pdf|export|year-end|statement)$|sign-?out|logout/i;

async function watch(context: BrowserContext) {
  await context.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __csp: string[] }).__csp = seen;
    document.addEventListener("securitypolicyviolation", (e) => seen.push(`${e.effectiveDirective} ${e.blockedURI}`));
  });
}

// A refused eval is set aside: next dev allows it (React's dev tools), and in a production build (go-live §6 runs this spec once against
// `next start`) the only one is zod's start-up check, a `new Function("")` in a try, after which zod uses its plain parsers (fix round 1).
const ZOD_PROBE = /^script-src eval$|Refused to evaluate a string as JavaScript/;

async function violations(page: Page, logged: string[]): Promise<string[]> {
  const seen = await page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []).catch(() => []);
  return [...seen, ...logged.splice(0)].filter((v) => !ZOD_PROBE.test(v));
}

const shape = (url: URL) =>
  `${url.pathname.replace(/\/[0-9]+(?=\/|$)/g, "/:id").replace(/\/[A-Za-z0-9_.-]{20,}(?=\/|$)/g, "/:token")}?${[...url.searchParams.keys()].sort().join("&")}`;

test.afterAll(async () => {
  for (const name of CLIENTS) await deleteClientsNamed(name);
});

test("the app's pages send the policy and the no-framing header", async ({ request }) => {
  const login = await request.get("/login");
  const csp = login.headers()["content-security-policy"]!;
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("script-src 'self' 'unsafe-inline'");
  expect(csp).toContain("object-src 'none'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(login.headers()["x-frame-options"]).toBe("DENY");
});

test("no page the owner can reach by a link breaks the policy", async ({ browser }) => {
  test.setTimeout(20 * 60_000);
  for (const name of CLIENTS) await deleteClientsNamed(name);
  const hvac = await createPackClient(owner(), CLIENTS[1]!, "hvac");
  await seedDesignData(hvac, owner().email);
  const funding = await createPackClient(owner(), CLIENTS[2]!, "funding");
  const context = await browser.newContext();
  await watch(context);
  const page = await context.newPage();
  const logged: string[] = [];
  page.on("console", (message) => {
    if (/Content[ -]Security[ -]Policy/i.test(message.text())) logged.push(message.text());
  });
  await loginWithMfa(page);

  const queue = ["/hq", "/", `/clients/${hvac}`, `/clients/${funding}`].map((path) => new URL(path, APP_URL));
  const seen = new Set(queue.map(shape));
  const broken: string[] = [];
  let visited = 0;
  while (queue.length > 0 && visited < MAX_PAGES) {
    const url = queue.shift()!;
    visited += 1;
    await page.goto(url.href, { waitUntil: "load" });
    await page.waitForTimeout(250); // late chunks and effects
    for (const v of await violations(page, logged)) broken.push(`${url.pathname}: ${v}`);
    for (const href of await page.$$eval("a[href]:not([download])", (links) => links.map((a) => (a as HTMLAnchorElement).href))) {
      const next = new URL(href);
      if (next.origin !== new URL(APP_URL).origin || SKIP.test(next.pathname)) continue;
      next.hash = "";
      const key = shape(next);
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push(next);
    }
  }
  test.info().annotations.push({ type: "pages read", description: `${visited}: ${[...seen].slice(0, visited).join(" ")}` });
  expect(visited, "pages read").toBeGreaterThan(20);
  expect(broken).toEqual([]);
  await context.close();
});

test("the sign-in page and a signer's link page, with its framed PDF, break nothing", async ({ browser }) => {
  await deleteClientsNamed(CLIENT);
  const clientId = await createClientAsAdmin(CLIENT);
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]).drawText("Service agreement", { x: 72, y: 700 });
  const token = await seedSigningRequest(clientId, await doc.save());

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } }); // the frame shows from the md width
  await watch(context);
  const page = await context.newPage();
  const logged: string[] = [];
  page.on("console", (message) => {
    if (/Content[ -]Security[ -]Policy/i.test(message.text())) logged.push(message.text());
  });
  await page.goto("/login");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(await violations(page, logged)).toEqual([]);

  const signer = await page.goto(`/s/${token}`);
  expect(signer!.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  const frame = page.locator("iframe");
  await expect(frame).toBeVisible();
  const pdf = await page.request.get(`/s/${token}/document?in=page`);
  expect(pdf.headers()["content-security-policy"]).toBe("frame-ancestors 'self'"); // the signer page may frame its PDF
  expect(pdf.headers()["x-frame-options"]).toBe("SAMEORIGIN");
  await page.waitForTimeout(500);
  expect(await violations(page, logged)).toEqual([]);
  await context.close();
});
