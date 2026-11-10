import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { CERTIFICATION } from "../../src/lib/funding/application-pdf";
import { claimProblems } from "../../src/lib/funding/claims";
import { newLinkToken } from "../../src/lib/proposals/token";
import { describeScope } from "../../src/lib/vault/link-text";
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
// whether the late commission's file (Salon chairs) funded in the client's current year (New York)
const lateThisYear = () =>
  localQuery<{ yes: boolean }>(
    `select (custom ->> 'funded_on')::date >= date_trunc('year', now() at time zone 'America/New_York')::date as yes from public.opportunities where client_id = ${clientId} and name like 'Salon chairs%'`,
  )[0]!.yes;
// every pair of seeded records where one rests on the other, the later dated before the earlier: none may be found
const ORDER_SQL = (client: number) => `
  select 'a send before the deal' as what, o.name from public.submissions s join public.opportunities o on o.id = s.opportunity_id where s.client_id = ${client} and s.submitted_at < o.created_at
  union all select 'a send before the permission to share', o.name from public.submissions s join public.opportunities o on o.id = s.opportunity_id
    where s.client_id = ${client} and s.submitted_at is not null and not exists (select 1 from public.authorizations a
      where a.client_id = s.client_id and a.contact_id = o.contact_id and a.kind = 'data_sharing' and a.status = 'granted' and a.captured_at <= s.submitted_at)
  union all select 'a decision before the send', o.name from public.submissions s join public.opportunities o on o.id = s.opportunity_id
    where s.client_id = ${client} and (s.decided_at < s.submitted_at or s.offer_at < s.submitted_at)
  union all select 'an offer published before the send', o.name from public.offers f join public.submissions s on s.id = f.submission_id join public.opportunities o on o.id = f.opportunity_id
    where f.client_id = ${client} and f.published_at < s.submitted_at
  union all select 'a read before its file', o.name from public.statement_reads r join public.vault_documents v on v.id = r.vault_document_id join public.opportunities o on o.id = r.opportunity_id
    where r.client_id = ${client} and r.read_at < v.created_at
  union all select 'a number confirmed before a read', o.name from public.statement_figures f join public.opportunities o on o.id = f.opportunity_id
    where f.client_id = ${client} and exists (select 1 from public.statement_reads r where r.opportunity_id = f.opportunity_id and r.read_at > f.confirmed_at)
  union all select 'a move before the deal', o.name from public.activities a join public.opportunities o on o.id = a.opportunity_id
    where a.client_id = ${client} and a.type = 'stage_change' and a.created_at < o.created_at
  union all select 'closed before opened', o.name from public.opportunities o where o.client_id = ${client} and o.closed_at < o.created_at
  union all select 'funded before opened', o.name from public.opportunities o where o.client_id = ${client} and (o.custom ->> 'funded_on')::date < (o.created_at at time zone 'America/New_York')::date
  union all select 'a payment before the funding', o.name from public.commissions m join public.opportunities o on o.id = m.opportunity_id
    where m.client_id = ${client} and m.received_on < (o.custom ->> 'funded_on')::date
  union all select 'a deal before its contact', o.name from public.opportunities o join public.contacts k on k.id = o.contact_id where o.client_id = ${client} and o.created_at < k.created_at
  union all select 'a consent before its contact', k.last_name from public.consents n join public.contacts k on k.id = n.contact_id where n.client_id = ${client} and n.captured_at < k.created_at
  union all select 'a permission before its contact', k.last_name from public.authorizations a join public.contacts k on k.id = a.contact_id where a.client_id = ${client} and a.captured_at < k.created_at
  -- Task F1-11 (C483, F1-8's re-review N1): no record dated after now, nor a day after today (the client's calendar), whatever the hour
  union all select 'a deal opened or closed after now', o.name from public.opportunities o where o.client_id = ${client} and greatest(o.created_at, o.closed_at) > now()
  union all select 'a move after now', o.name from public.activities a join public.opportunities o on o.id = a.opportunity_id where a.client_id = ${client} and a.created_at > now()
  union all select 'a send or answer after now', o.name from public.submissions s join public.opportunities o on o.id = s.opportunity_id
    where s.client_id = ${client} and greatest(s.submitted_at, s.offer_at, s.decided_at) > now()
  union all select 'an offer published after now', o.name from public.offers f join public.opportunities o on o.id = f.opportunity_id where f.client_id = ${client} and f.published_at > now()
  union all select 'a read after now', o.name from public.statement_reads r join public.opportunities o on o.id = r.opportunity_id where r.client_id = ${client} and r.read_at > now()
  union all select 'a consent or permission after now', k.last_name from public.contacts k where k.client_id = ${client} and (k.created_at > now()
    or exists (select 1 from public.consents n where n.contact_id = k.id and n.captured_at > now()) or exists (select 1 from public.authorizations a where a.contact_id = k.id and a.captured_at > now()))
  union all select 'funded or paid after today', o.name from public.opportunities o left join public.commissions m on m.opportunity_id = o.id
    where o.client_id = ${client} and greatest((o.custom ->> 'funded_on')::date, m.received_on) > (now() at time zone 'America/New_York')::date`;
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
      // the table shows this year's files only (fix round 1, EN756 I1): the clawed-back file is this year's at any date; the late one is
      // from 40 days into the year (a commission is late 30 days and 5 business days after funding), before then on the card above only
      const money = p.getByRole("region", { name: "Commissions, promised and paid" });
      await expect(money).toContainText("$300 clawback");
      if (lateThisYear()) await expect(money).toContainText("$750 late");
    });
  });

  // fix round 1 (EN756, I2): no seeded record of the funding client is dated before what it rests on, the showcase file's sends after the
  // client's agreement to share above all; one query, as the rows stand
  test("no record of the funding demo is dated before what it depends on", () => {
    expect(localQuery(ORDER_SQL(clientId))).toEqual([]);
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
    // fix round 1 (M1): a term loan both active lenders fit, not sent yet
    ["Equipment upgrade", "Lenders", "deal-lenders", async (p) => await expect(p.getByRole("main")).toContainText(/2 of 2\s*lenders you work with fit this file/)],
    [
      "Seasonal inventory",
      "Offers",
      "deal-offers",
      async (p) => {
        for (const lender of ["Example Capital (Demo)", "Sample Funding (Demo)"]) await expect(p.getByRole("article", { name: `Offer from ${lender}` })).toBeVisible();
        await expect(p.getByRole("article", { name: "Offer from Sample Funding (Demo)" })).toContainText("Factor1.33as stated: 1.33 factor (demo figure)");
        await expect(p.getByRole("main")).toContainText("Status updates may also go by text"); // texts agreed on the form
        await expect(p.getByRole("main")).not.toContainText("No lender fits"); // fix round 1 (M1): the file fits both lenders that answered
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
      // Task F1-11 part B (C477): each card says our fee; this file has no fee consent, so no fee, and why
      for (const lender of ["Example Capital (Demo)", "Sample Funding (Demo)"]) {
        await expect(main.getByRole("article", { name: lender })).toContainText("No fee from us on this offer: there is no fee agreement between us.");
      }
      await expect(main.getByRole("heading", { level: 2, name: "Sample Funding (Demo) asked for these before it decides" })).toBeVisible();
      await expect(main).toContainText("A voided business check");
      await expect(main).toContainText(`We read your bank statements for ${monthsRead()}; our team confirmed the figures on `);
      await expect(main.locator("footer")).toContainText("500 Meridian Avenue, Suite 900, New York, NY 10001");
      await expect(main).toContainText("(212) 555-0142");
      // fix round 1 (M1): the specialist card names the deal's owner, the demo owner
      const owner = localQuery<{ name: string }>(`select raw_user_meta_data ->> 'full_name' as name from auth.users where email = 'demo-owner@trifecta.test'`)[0]!.name;
      await expect(p.getByRole("region", { name: owner })).toContainText("Your funding specialist");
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
      // Task F1-11 part B (C479): the kept text has each permission's scope in words, as the sign route keeps it (describeScope)
      const boxes = localQuery<{ scope: unknown; kind: string }>(
        `select r.scope, r.authorization_kind as kind from public.document_requests r join public.document_links l on l.id = r.link_id
         where l.opportunity_id = ${deal("Bell & Daughters Bakery").id} and l.source = 'online_application' and r.kind = 'authorization' order by r.position`,
      );
      const scoped = boxes.flatMap((b) => {
        const said = describeScope(b.scope, b.kind);
        expect(said, b.kind).not.toBeNull();
        return [...said!.details, ...said!.figures].map((line) => `${line.label}: ${line.value}`);
      });
      expect(scoped.length).toBeGreaterThan(0);
      for (const line of scoped) await expect(application).toContainText(line);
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
