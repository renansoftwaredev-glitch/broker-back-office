import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { CERTIFICATION } from "../../src/lib/funding/application-pdf";
import { claimProblems } from "../../src/lib/funding/claims";
import { newLinkToken } from "../../src/lib/proposals/token";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, PAGE_LOAD_MS } from "./helpers";
import { addMemberToAgency, deleteUserByEmail, enrollTotp } from "./users";

// Task F1-8 (funding spec §23's F1-8 row, bar (f); docs/demo.md "The funding walk-through"): the funding demo as `npm run demo:seed` leaves
// it (the gate seeds the demo before the e2e suite). This spec's own admin joins the demo agency (as demo-readiness.spec.ts does) and leaves
// it afterwards; the client's portal pages open on tokens this spec adds to the demo's own links (link_token_add, as the seed adds its own).
// Each F-1 screen opens with its seeded content, axe clean at 1440 and 390 with no sideways scroll. Last, `npm run demo:reset`: nothing of
// the old run is left (its client, its funding rows, its vault files, its links' tokens), and the demo is built again for the specs after.
const email = "e2e-demo-funding@example.com";
const CLIENT = "Trifecta Funding (Demo)";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-8"; // the ledger's design record: never staged
const WIDTHS = [1440, 390] as const;
let admin: Credentials;
let agencyId = 0;
let clientId = 0;
const deal = (label: string) => localQuery<{ id: number; contact_id: number }>(`select id, contact_id from public.opportunities where client_id = ${clientId} and name like '${label}%' order by id limit 1`)[0]!;

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
// at each width: the page's own check, then axe, no sideways scroll, the words through the claims check, and the screenshot
async function each(page: Page, path: string, name: string, check: (page: Page, width: number) => Promise<void>) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(path);
    await hydrated(page);
    await check(page, width);
    expect(await fits(page), `${name} at ${width}: no sideways scroll`).toBe(true);
    expect(claimProblems(await page.locator("main").innerText())).toEqual([]);
    await axe(page);
    await shot(page, `${name}-${width}`);
  }
}
// a portal page on a token of this spec's own (the link's other tokens keep working)
function portalPath(linkId: number): string {
  const { token, hash } = newLinkToken();
  localQuery(`select public.link_token_add(${clientId}, ${linkId}, '${hash}'::bytea, 'staff')`);
  return `/d/${token}`;
}
const linkOf = (dealId: number, source?: string) =>
  localQuery<{ id: number }>(`select id from public.document_links where client_id = ${clientId} and opportunity_id = ${dealId}${source ? ` and source = '${source}'` : ""} and revoked_at is null order by id desc limit 1`)[0]!.id;
async function portal(browser: Browser) {
  return (await browser.newContext()).newPage(); // no login: the client's own page
}
// the 3 months before the client's month (New York), as the seed reads them, by name
const monthsRead = () => {
  const month = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()).slice(0, 7);
  const back = (n: number) => {
    const d = new Date(`${month}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - n);
    return d;
  };
  const years = back(3).getUTCFullYear() !== back(1).getUTCFullYear();
  const name = (d: Date) => new Intl.DateTimeFormat("en-US", { month: "long", ...(years ? { year: "numeric" } : {}), timeZone: "UTC" }).format(d);
  return `${name(back(3))} to ${name(back(1))}`;
};

// in file order on one worker; not serial, so one screen's failure does not hide the next one's
test.describe("the funding demo, screen by screen", () => {
  test.beforeAll(async () => {
    const [demo] = localQuery<{ agency: number; client: number }>(
      `select c.agency_id as agency, c.id as client from public.clients c join public.agencies g on g.id = c.agency_id where g.is_demo and c.name = '${CLIENT}'`,
    );
    if (!demo) throw new Error("No funding demo: run npm run demo:seed (or demo:reset) before this spec");
    ({ agency: agencyId, client: clientId } = demo);
    const made = await addMemberToAgency(email, agencyId, "admin"); // an admin holds the money and vault grants (G1)
    admin = { email, password: made.password, totpSecret: await enrollTotp(email, made.password) };
  });
  test.afterAll(async () => {
    await deleteUserByEmail(email); // the membership goes with the user
  });

  test("Funding HQ: new applications, the numbers waiting, a late commission, a renewal check, a stuck file, commissions by month", async ({ page }) => {
    test.setTimeout(180_000);
    await loginWithMfa(page, admin);
    await each(page, `/clients/${clientId}/funding`, "hq", async (p) => {
      const needs = p.getByRole("region", { name: /^Needs you/ });
      await expect(needs).toContainText("2 new applications");
      await expect(needs.getByRole("listitem").filter({ hasText: "Statement numbers" })).toContainText("6 numbers wait to be confirmed");
      await expect(needs).toContainText(/\$750 commission, late since /);
      await expect(needs.getByRole("listitem").filter({ hasText: /Renewal check (was )?due / })).toContainText("Example Capital (Demo)"); // the lender it funded through
      await expect(p.getByRole("main")).toContainText("Inventory for the busy season");
      const money = p.getByRole("region", { name: "Commissions, promised and paid" });
      await expect(money).toContainText("$750"); // the late one
      await expect(money).toContainText("$300"); // the clawback
    });
  });

  // the deal page at each phase (§17.1): the route names the current one, and the phase holds its seeded records
  const PHASES: [string, string, string, (page: Page) => Promise<void>][] = [
    ["Raman Floral Studio", "Apply", "deal-apply", async (p) => await expect(p.getByRole("heading", { level: 2, name: "Application started. Priya signs next." })).toBeVisible()],
    [
      "Bell & Daughters Bakery",
      "Documents",
      "deal-signed",
      async (p) => await expect(p.getByRole("list", { name: /^The file's route/ }).getByRole("listitem").first()).toContainText(", done: "), // signed: Apply proved
    ],
    ["Inventory for the busy season", "Documents", "deal-documents", async (p) => await expect(p.getByRole("main")).toContainText("Inventory for the busy season")],
    [
      "Payroll bridge",
      "Review",
      "deal-review",
      async (p) => {
        await expect(p.getByRole("main")).toContainText("6 to check · 0 of 6 confirmed");
        await expect(p.getByRole("region", { name: "Check this" })).toContainText("Possible lender payment not read on page 3");
      },
    ],
    ["Fleet expansion", "Lenders", "deal-lenders", async (p) => await expect(p.getByRole("main")).toContainText("Fleet expansion")],
    [
      "Seasonal inventory",
      "Offers",
      "deal-offers",
      async (p) => {
        for (const lender of ["Example Capital (Demo)", "Sample Funding (Demo)"]) await expect(p.getByRole("article", { name: `Offer from ${lender}` })).toBeVisible();
        await expect(p.getByRole("article", { name: "Offer from Sample Funding (Demo)" })).toContainText("Factor1.33as stated: 1.33 factor (demo figure)");
        await expect(p.getByRole("main")).toContainText("Status updates may also go by text"); // texts agreed on the form
      },
    ],
    ["Expansion term loan", "Funded", "deal-funded", async (p) => await expect(p.getByRole("main")).toContainText("$50,000")],
  ];
  test("the deal page at each phase, with its seeded records", async ({ page }) => {
    test.setTimeout(300_000);
    await loginWithMfa(page, admin);
    for (const [label, phase, name, check] of PHASES) {
      await each(page, `/clients/${clientId}/opportunities/${deal(label).id}`, name, async (p) => {
        await expect(p.getByRole("list", { name: /^The file's route, phase \d of 6$/ }).locator('li[aria-current="step"]'), label).toContainText(phase);
        await check(p);
      });
    }
  });

  test("the contact's consent card: texts agreed on one, sharing with lenders stopped on another", async ({ page }) => {
    test.setTimeout(120_000);
    await loginWithMfa(page, admin);
    const card = (p: Page) => p.getByRole("region", { name: "Consent and permissions" });
    await each(page, `/clients/${clientId}/contacts/${deal("Seasonal inventory").contact_id}`, "contact-texts", async (p) => {
      await expect(card(p).getByRole("list", { name: "Consent by channel" }).getByRole("listitem").filter({ hasText: "Texts about their file" })).toContainText("Agreed");
    });
    await each(page, `/clients/${clientId}/contacts/${deal("Expansion term loan").contact_id}`, "contact-stopped", async (p) => {
      const sharing = card(p).getByRole("list", { name: "Permissions given" }).getByRole("listitem").filter({ hasText: "Sharing with lenders" });
      await expect(sharing).toContainText("Revoked");
      await expect(sharing).not.toContainText("Not revoked");
    });
  });

  test("the broker profile has the business address and phone every footer reads", async ({ page }) => {
    test.setTimeout(120_000);
    await loginWithMfa(page, admin);
    await each(page, `/clients/${clientId}/funding/profile`, "broker-profile", async (p) => {
      await expect(p.locator('[name="address"]')).toHaveValue("500 Meridian Avenue, Suite 900, New York, NY 10001");
      await expect(p.locator('[name="phone"]')).toHaveValue(/212.*555.*0142/);
    });
  });

  test("the online application's page, with the broker's footer", async ({ browser }) => {
    const page = await portal(browser);
    await each(page, "/apply/trifecta-funding-demo", "apply-page", async (p) => {
      await expect(p.locator("main footer, footer").last()).toContainText("500 Meridian Avenue, Suite 900, New York, NY 10001");
    });
    await page.context().close();
  });

  test("the client's portal at Offers: two offers with the lenders' figures, a lender's item asked, the closing line, the footer", async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await portal(browser);
    await each(page, portalPath(linkOf(deal("Seasonal inventory").id)), "portal-offers", async (p) => {
      const main = p.locator("main");
      await expect(main.getByRole("heading", { level: 2 }).first()).toContainText("Two offers are ready");
      await expect(main.getByRole("article", { name: "Example Capital (Demo)" })).toContainText("$29,400");
      await expect(main.getByRole("article", { name: "Sample Funding (Demo)" })).toContainText("$29,250");
      await expect(main.getByRole("heading", { level: 2, name: "Sample Funding (Demo) asked for these before it decides" })).toBeVisible();
      await expect(main).toContainText("A voided business check");
      await expect(main).toContainText(`We read your bank statements for ${monthsRead()}; our team confirmed the figures on `);
      await expect(main.locator("footer")).toContainText("500 Meridian Avenue, Suite 900, New York, NY 10001");
      await expect(main).toContainText("(212) 555-0142");
      for (const body of [await p.content()]) expect(body.toLowerCase()).not.toMatch(/commission|basis_amount/); // a client never sees commission data
    });
    await page.context().close();
  });

  test("the online applications on the portal: one at step 3, one signed with View on its kept text", async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await portal(browser);
    await each(page, portalPath(linkOf(deal("Raman Floral Studio").id, "online_application")), "portal-application-step-3", async (p) => {
      await expect(p.getByRole("heading", { level: 2, name: "What you need" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    });
    await each(page, portalPath(linkOf(deal("Bell & Daughters Bakery").id, "online_application")), "portal-signed", async (p) => {
      const application = p.getByRole("region", { name: "What you signed" }).getByRole("listitem").filter({ has: p.getByText("Application", { exact: true }) });
      await application.locator("summary", { hasText: "View" }).click();
      for (const line of [CERTIFICATION, "Bell & Daughters Bakery LLC (Demo)", "Use of the money: A second oven and a walk-in cooler"]) await expect(application).toContainText(line);
    });
    await page.context().close();
  });

  test("the funded client's portal: sharing with lenders says when it stopped", async ({ browser }) => {
    const page = await portal(browser);
    await each(page, portalPath(linkOf(deal("Expansion term loan").id)), "portal-stopped", async (p) => {
      await expect(p.getByRole("region", { name: "What you signed" })).toContainText("Stopped on ");
    });
    await page.context().close();
  });

  // (c) demo:reset deletes every row and file of the old run with the demo agency, and builds the demo again
  test("demo:reset leaves nothing of the old run", async () => {
    test.setTimeout(900_000);
    const old = clientId;
    const paths = localQuery<{ name: string }>(`select storage_path as name from public.vault_documents where client_id = ${old}`).map((r) => r.name);
    expect(paths.length).toBeGreaterThan(0);
    const tokens = localQuery<{ n: number }>(`select count(*)::int as n from private.document_link_tokens t join public.document_links l on l.id = t.link_id where l.client_id = ${old}`)[0]!.n;
    expect(tokens).toBeGreaterThan(0);
    execFileSync(process.execPath, ["--import", "tsx", "scripts/seed-demo.ts", "reset"], { encoding: "utf8", stdio: "pipe", timeout: 840_000 }); // npm run demo:reset
    const left = localQuery<{ n: number }>(
      `select (select count(*) from public.clients where id = ${old}) + (select count(*) from public.opportunities where client_id = ${old})
            + (select count(*) from public.statement_reads where client_id = ${old}) + (select count(*) from public.offers where client_id = ${old})
            + (select count(*) from public.commissions where client_id = ${old}) + (select count(*) from public.signing_requests where client_id = ${old})
            + (select count(*) from public.document_links where client_id = ${old}) + (select count(*) from private.document_link_tokens t where not exists (select 1 from public.document_links l where l.id = t.link_id))
            + (select count(*) from public.authorizations where client_id = ${old}) + (select count(*) from public.consents where client_id = ${old})
            + (select count(*) from public.vault_documents where client_id = ${old}) + (select count(*) from private.funding_application_texts where client_id = ${old})
            + (select count(*) from storage.objects where bucket_id = 'vault' and name = any ('{${paths.join(",")}}'))
            + (select count(*) from public.broker_profiles where client_id = ${old}) as n`,
    )[0]!.n;
    expect(left).toBe(0);
    expect(localQuery(`select count(*)::int as n from public.clients c join public.agencies g on g.id = c.agency_id where g.is_demo and c.name = '${CLIENT}'`)).toEqual([{ n: 1 }]);
  });
});
