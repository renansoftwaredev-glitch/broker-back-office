import { expect, type Page, test } from "@playwright/test";
import { addMonths, defaultMonth, monthName, monthWords } from "../../src/lib/results/month";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, seedMonthlyResults, setAlertClient } from "./users";

// Monthly results (engine Task 91, EN224). Usability acceptance: from Home, an owner opens last month's results in one click and reads
// leads by source, revenue from paid invoices, money recovered, what was done for the client and the time given back (labelled an [A]
// estimate, its minutes shown); each number opens the list behind it (the leads of a source open the contacts, never with the source's
// words in the address); staff without the money permission see no money line; an owner turns the monthly email off and on (audited);
// with no sender the page says how to get it by email; a funding client reads its own words. 390 px: nothing scrolls sideways.
const ownerEmail = "e2e-results-owner@example.com";
const staffEmail = "e2e-results-staff@example.com";
const CLIENT = "E2E Results";
const FUNDING = "E2E Results Funding";
const ZONE = "America/Chicago";
let owner: Credentials;
let staff: Credentials;
let clientId = 0;
let fundingId = 0;
let alertBefore: number | null = null;
const month = defaultMonth(new Date(), ZONE);
const before = addMonths(month, -1);

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}
const band = (page: Page) => page.getByRole("region", { name: "The month in numbers" });

test.describe.serial("monthly results", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(FUNDING);
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "hvac");
    fundingId = await createPackClient(owner, FUNDING, "funding");
    const assigned = await createMember(staffEmail, { role: "staff", clientIds: [clientId] });
    staff = { email: staffEmail, password: assigned.password, totpSecret: await enrollTotp(staffEmail, assigned.password) };
    await seedMonthlyResults(clientId, month, before);
    alertBefore = await setAlertClient(clientId);
  });
  test.afterAll(async () => {
    await setAlertClient(alertBefore, false);
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(FUNDING);
    await deleteUserByEmail(staffEmail);
    await deleteUserByEmail(ownerEmail);
  });

  test("an owner opens last month's results from Home and every number has its meaning and its list", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}`);
    await page.getByRole("link", { name: "Last month's results" }).click();
    // the dev server builds the page on its first visit: give that one load the time a cold build takes
    await expect(page.getByRole("heading", { level: 1, name: "Results" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Results", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByText(`Your ${monthWords(month)} in numbers, from your own records.`)).toBeVisible();
    await expect(page.getByLabel("Month", { exact: true })).toHaveValue(month);

    const was = monthName(before);
    const cells = band(page);
    await expect(cells.getByRole("link", { name: `Leads in 6, ${was} 2 · up 4. Open these contacts` })).toBeVisible();
    await expect(cells.getByRole("link", { name: new RegExp(`^Revenue from paid invoices \\$1,650\\.00, 2 invoices · ${was} \\$0\\.00\\.`) })).toBeVisible();
    // EN227: recovered is the payment made after its reminder went; the installment is not in it
    await expect(cells.getByRole("link", { name: new RegExp(`^Money recovered \\$1,250\\.00, Paid after a reminder went · ${was} \\$0\\.00\\.`) })).toBeVisible();
    await expect(cells.getByRole("link", { name: new RegExp(`^Time given back 27 min, ${was} 2 min .*An estimate\\. See how we count$`) })).toBeVisible();
    await expect(cells.getByText("Estimate", { exact: true })).toBeVisible();
    await expect(page.getByText("[A]")).toHaveCount(0);

    const sources = page.getByRole("table", { name: /^Leads in .* by source, with revenue from paid invoices$/ });
    await expect(sources.getByRole("row")).toHaveCount(4); // the header and three sources
    await expect(sources.getByRole("row", { name: /Google Ads/ })).toContainText("3");
    await expect(sources.getByRole("row", { name: /Google Ads/ })).toContainText("$1,250.00");
    await expect(sources.getByRole("row", { name: /Website form/ })).toContainText("$400.00");
    await expect(sources.getByRole("row", { name: /No source/ })).toContainText("1");

    const recovered = page.getByRole("region", { name: "Money recovered" });
    await expect(recovered).toContainText("$1,250.00paid after a reminder went · 1 payment");
    await expect(recovered.getByRole("heading", { name: "Deposits and installments collected" })).toBeVisible();
    await expect(recovered).toContainText("$400.001 payment on split invoices");
    const done = page.getByRole("region", { name: "Done for you" });
    for (const [label, n] of [["Missed calls answered by text", "1"], ["Review replies posted by a workflow", "1"], ["Messages approved and sent", "1"], ["Appointments booked online", "2"], ["Texts and emails sent by workflows", "8"]] as const)
      await expect(done.getByRole("listitem").filter({ hasText: label })).toContainText(n);
    const time = page.getByRole("region", { name: /Time given back/ });
    await expect(time.getByRole("row", { name: /One-to-one texts and emails sent by workflows/ })).toContainText("16");
    await expect(time.getByText("How we count.")).toBeVisible();
    await expect(time).toContainText("marketing sends such as a newsletter are not");
    await axe(page);

    // every link carries ids and plain words only: no source words, no contact data
    const hrefs = (await page.locator("main a[href]").evaluateAll((links) => links.map((l) => l.getAttribute("href")))) as string[];
    for (const href of hrefs) {
      expect(href).not.toMatch(/Google|Website|Lead|Number|@/);
      expect(href).toMatch(/^(#[a-z-]+|(\/[a-z0-9-]*)+(\?([a-z]+=[A-Za-z0-9-]+)(&[a-z]+=[A-Za-z0-9-]+)*)?(#[a-z-]+)?)$/);
    }
    await expect(page.getByRole("link", { name: `See ${monthName(month)}'s payments`, exact: true })).toHaveAttribute("href", new RegExp(`/clients/${clientId}/invoices\\?from=${month}-01&to=${month}-\\d{2}#transactions-title$`));

    // a source's leads open the contacts behind the number
    await sources.getByRole("link", { name: "Google Ads: open the 3 leads" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Contacts" })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/contacts\\?leads=${month}&source=[0-9a-f]{16}$`));
    await expect(page.getByText(`Leads that came in during ${monthWords(month)} from Google Ads.`)).toBeVisible();
    await expect(page.getByRole("link", { name: /^Lead Number [123]$/ })).toHaveCount(3);
    await expect(page.getByRole("link", { name: /Earlier Lead/ })).toHaveCount(0);
    await page.getByRole("link", { name: "Back to Results" }).click();
    await expect(page).toHaveURL(new RegExp(`/results\\?month=${month}$`));

    // the month before, from the picker
    await page.getByLabel("Month", { exact: true }).selectOption(before);
    await page.getByRole("button", { name: "Show" }).click();
    await expect(page).toHaveURL(new RegExp(`month=${before}$`));
    await expect(band(page).getByRole("link", { name: new RegExp(`^Leads in 2,`) })).toBeVisible();
  });

  test("an owner turns the monthly email off and on, and each change is audited", async ({ page }) => {
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/results`);
    const card = page.getByRole("region", { name: "Monthly email" });
    await expect(card).toContainText(`You get these numbers by email on the 2nd of each month at 9:00 AM Chicago time, from ${CLIENT}'s email account.`);
    await card.getByRole("button", { name: "Stop emailing me this" }).click();
    await expect(card.getByRole("status")).toHaveText("You will not get this email any more.");
    await expect(card.getByRole("button", { name: "Email me this each month" })).toBeVisible();
    await expect(card).toContainText("You do not get these numbers by email.");
    await card.getByRole("button", { name: "Email me this each month" }).click();
    await expect(card.getByRole("status")).toHaveText("You will get this email each month again.");
    await expect(card.getByRole("button", { name: "Stop emailing me this" })).toBeVisible();
    const audited = localQuery<{ action: string }>(`select action from public.audit_log where client_id = ${clientId} and action like 'results.%' order by id`);
    expect(audited.map((a) => a.action)).toEqual(["results.email_off", "results.email_on"]);
    await axe(page);
  });

  test("staff without the money permission see no money line and no switch", async ({ page }) => {
    await loginWithMfa(page, staff);
    await open(page, `/clients/${clientId}/results`);
    await expect(band(page).getByRole("link", { name: /^Leads in 6,/ })).toBeVisible();
    await expect(page.getByText(/Revenue|Money recovered|\$1,650/)).toHaveCount(0);
    await expect(page.getByText("Money lines are shown to owners, admins and staff with the money permission.")).toBeVisible();
    // N-2: staff read "the email account the agency chose", never another client's name
    await expect(page.getByRole("region", { name: "Monthly email" })).toContainText("The agency's owners get these numbers by email on the 2nd of each month at 9:00 AM Chicago time, from the email account the agency chose.");
    await expect(page.getByRole("button", { name: /email/i })).toHaveCount(0);
    await axe(page);
    // with no client chosen for agency mail, staff are told who can fix it (review I-4)
    await setAlertClient(null);
    await open(page, `/clients/${clientId}/results`);
    await expect(page.getByRole("region", { name: "Monthly email" })).toContainText("none is chosen yet. Ask an owner to choose one.");
    await expect(page.getByRole("region", { name: "Monthly email" }).getByRole("link")).toHaveCount(0);
    await setAlertClient(clientId);
  });

  test("an owner sees why last month's email could not go (review M-2)", async ({ page }) => {
    const ownerId = localQuery<{ id: string }>(`select id from auth.users where email = '${ownerEmail}'`)[0]!.id;
    localQuery(`insert into private.results_emails (client_id, user_id, month, status, code, tries) values (${clientId}, '${ownerId}', '${month}-01', 'failed', 'GMAIL_HTTP_500', 3) returning month`);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/results`);
    await expect(page.getByRole("region", { name: "Monthly email" })).toContainText(`Your ${monthWords(month)} results email could not be sent:`);
    await axe(page);
    localQuery(`delete from private.results_emails where client_id = ${clientId} returning month`);
  });

  test("a funding client reads its own words; with no sender the page says how to get the email", async ({ page }) => {
    await setAlertClient(null);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${fundingId}/results`);
    const cells = band(page);
    for (const label of ["Leads in", "Applications in", "Funded deals", "Fees collected", "Time given back"]) await expect(cells.getByText(label, { exact: true })).toBeVisible();
    await expect(page.getByText(/Revenue from paid invoices|Money recovered/)).toHaveCount(0);
    // review I-4: the card says what is missing and where to fix it
    const card = page.getByRole("region", { name: "Monthly email" });
    await expect(card).toContainText("Agency mail, these monthly results among it, goes out from one client's email account, and none is chosen yet.");
    await expect(card.getByRole("link", { name: "Open Connections" })).toHaveAttribute("href", `/clients/${fundingId}/settings/connections`);
    await axe(page);
    await setAlertClient(fundingId, false); // chosen, with no email provider
    await open(page, `/clients/${fundingId}/results`);
    await expect(card).toContainText(`Agency mail goes out from ${FUNDING}'s email account, which is not connected.`);
    await expect(card.getByRole("link", { name: `Open ${FUNDING}'s Connections` })).toHaveAttribute("href", `/clients/${fundingId}/settings/connections`);
    await page.setViewportSize({ width: 390, height: 844 }); // the long link wraps on a phone
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await setAlertClient(clientId);
  });

  test("on a phone nothing scrolls sideways", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/results`);
    await expect(page.getByRole("heading", { level: 1, name: "Results" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);
  });
});
