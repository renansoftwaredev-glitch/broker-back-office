import { PDFDocument } from "@pdfme/pdf-lib";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { APP_URL } from "./app-url";
import { localQuery, loginWithMfa, owner } from "./helpers";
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

// Every refusal counts (Task QF-4, QA-2 SC10): zod's start-up eval check, the one refusal a production build used to log, no longer runs (the
// browser's first script makes zod jitless). go-live §6 runs this spec against `next start` in Chromium, Firefox and WebKit.
async function violations(page: Page, logged: string[]): Promise<string[]> {
  const seen = await page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []).catch(() => []);
  return [...seen, ...logged.splice(0)];
}

const shape = (url: URL) =>
  `${url.pathname.replace(/\/[0-9]+(?=\/|$)/g, "/:id").replace(/\/[A-Za-z0-9_.-]{20,}(?=\/|$)/g, "/:token")}?${[...url.searchParams.keys()].sort().join("&")}`;

test.afterAll(async () => {
  for (const name of CLIENTS) await deleteClientsNamed(name);
});

// Task QF-4 (QA-2 SL1, SL6): scripts run only with the nonce the proxy made for that answer (a fresh one each time, the same one on every
// script tag of the page); never an inline script without it; forms go to the app only; the browser never guesses a type and another site
// learns the origin only.
test("the app's pages send the policy with a fresh nonce, the no-framing header, nosniff and the referrer policy", async ({ request }) => {
  const nonces: string[] = [];
  for (const path of ["/login", "/login", "/mfa"]) {
    const answer = await request.get(path, { maxRedirects: 0 });
    const csp = answer.headers()["content-security-policy"]!;
    expect(csp).toContain("default-src 'self'");
    const scripts = csp.split("; ").find((d) => d.startsWith("script-src "))!;
    const nonce = /^script-src 'self' 'nonce-([A-Za-z0-9+/=]{22,})' 'strict-dynamic'/.exec(scripts)?.[1];
    expect(nonce, path).toBeDefined();
    expect(scripts).not.toContain("'unsafe-inline'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(answer.headers()["x-frame-options"]).toBe("DENY");
    expect(answer.headers()["x-content-type-options"]).toBe("nosniff");
    expect(answer.headers()["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    if (answer.status() === 200) {
      const html = await answer.text();
      const tags = html.match(/<script\b[^>]*>/g) ?? [];
      expect(tags.length, path).toBeGreaterThan(0);
      for (const tag of tags) expect(tag, path).toContain(`nonce="${nonce}"`);
    }
    nonces.push(nonce!);
  }
  expect(new Set(nonces).size).toBe(nonces.length);
  // a route answers data: the config's own strict policy and the same two headers
  const api = await request.get("/api/nope");
  expect(api.headers()["content-security-policy"]).toBe("default-src 'none'; frame-ancestors 'none'");
  expect(api.headers()["x-content-type-options"]).toBe("nosniff");
  expect(api.headers()["referrer-policy"]).toBe("strict-origin-when-cross-origin");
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
    if (message.type() === "error" && /Content[ -]Security[ -]Policy/i.test(message.text())) logged.push(message.text()); // a refusal, not Firefox's notes
  });
  await loginWithMfa(page);

  const queue = ["/tasks", "/", `/clients/${hvac}`, `/clients/${funding}`].map((path) => new URL(path, APP_URL));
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
    if (message.type() === "error" && /Content[ -]Security[ -]Policy/i.test(message.text())) logged.push(message.text()); // a refusal, not Firefox's notes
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

// Task QF-4 (QA-2 SL1): the main flows break nothing, each page with its own nonce: sign-in and the second factor, HQ, a client's pages, the
// funding deal page, a public booking page and its pay link, the online application, and the customer's pay page (its own policy). go-live
// §6 runs this spec against `next start` in Chromium, Firefox and WebKit, where a blocked script or eval would show.
test("the main flows break nothing: sign-in, MFA, HQ, a client, the funding deal page, booking, apply and pay", async ({ browser }) => {
  test.setTimeout(5 * 60_000);
  const name = `${CLIENT} Flows`;
  await deleteClientsNamed(name);
  const funding = await createPackClient(owner(), name, "funding");
  try {
    const sql = <T>(text: string) => localQuery<T>(text);
    const slug = `e2e-csp-flows-${funding}`;
    sql(`update public.clients set booking_slug = '${slug}' where id = ${funding} returning id`);
    const ownerId = sql<{ id: string }>(`select id::text as id from auth.users where email = '${owner().email}'`)[0]!.id;
    const deal = sql<{ id: number }>(
      `insert into public.opportunities (client_id, pipeline_id, stage_id, name)
       select s.client_id, s.pipeline_id, s.id, 'CSP flow deal' from public.pipeline_stages s join public.pipelines p on p.id = s.pipeline_id
       where s.client_id = ${funding} order by p.position, s.position limit 1 returning id`,
    )[0]!.id;
    const schedule = sql<{ id: number }>(`insert into public.availability_schedules (client_id, owner_user_id, name, timezone) values (${funding}, '${ownerId}', 'Week', 'America/Chicago') returning id`)[0]!.id;
    sql(`insert into public.availability_rules (client_id, schedule_id, weekday, opens, closes) select ${funding}, ${schedule}, d, '08:00', '18:00' from generate_series(0, 6) d returning id`);
    const calendar = sql<{ id: number }>(
      `insert into public.calendars (client_id, name, slug, type, owner_user_id, duration_min, slot_interval_min, min_notice_min, max_days_ahead, location_kind)
       values (${funding}, 'Funding call', 'funding-call', 'personal', '${ownerId}', 30, 30, 0, 30, 'phone') returning id`,
    )[0]!.id;
    sql(`insert into public.calendar_members (client_id, calendar_id, user_id, schedule_id) values (${funding}, ${calendar}, '${ownerId}', ${schedule}) returning calendar_id`);

    const context = await browser.newContext();
    await watch(context);
    const page = await context.newPage();
    const logged: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error" && /Content[ -]Security[ -]Policy|eval/i.test(message.text())) logged.push(message.text());
    });
    const broken: string[] = [];
    const check = async (where: string) => {
      await page.waitForTimeout(500);
      for (const v of await violations(page, logged)) broken.push(`${where}: ${v}`);
    };
    // the public pages, signed out
    for (const path of [`/b/${slug}/funding-call`, `/b/pay/${"Z".repeat(43)}`, `/apply/${slug}`, `/pay/${"Z".repeat(20)}.${"Z".repeat(43)}`]) {
      await page.goto(path);
      await check(path);
    }
    // sign-in and the second factor, then HQ, the client and its funding deal page
    await loginWithMfa(page);
    await check("sign-in and MFA");
    for (const path of ["/tasks", `/clients/${funding}`, `/clients/${funding}/contacts`, `/clients/${funding}/pipelines`, `/clients/${funding}/opportunities/${deal}`]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      await check(path);
    }
    expect(broken).toEqual([]);
    await context.close();
  } finally {
    await deleteClientsNamed(name);
  }
});
