import { mkdirSync } from "node:fs";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { claimProblems } from "../../src/lib/funding/claims";
import { LINK_COPY } from "../../src/lib/funding/templates";
import { axe, type Credentials, hydrated, localQuery } from "./helpers";
import { createPackClient, dealStage, deleteClientsNamed, deleteUserByEmail, expireDocumentLink, seedDocumentLink, signedUp } from "./users";

// The client's funding file at /d/<token> (Task F1-5a, funding spec §13.2, §13.6, §17.7): a link with nothing asked, the footer with the
// broker footer line, Email and text preferences (link_preferences_set as built) and Close my file. Each in a fresh context with no login,
// on links seeded with the service role. Screenshots at 1440 and 390 for the design record.
const ownerEmail = "e2e-funding-portal-owner@example.com";
const CLIENT = "E2E Funding Portal";
const TITLE = `${LINK_COPY.heading} ${CLIENT}`;
const ADDRESS = "1 Main St, Springfield, IL 62701";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-5a"; // the ledger's design record: never staged
let owner: Credentials;
let clientId = 0;

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function open(browser: Browser, token: string, width = 1440) {
  const page = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
  await page.goto(`/d/${token}`);
  await hydrated(page);
  return page;
}
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
// §17.7: every action button in the page is at least 44 px tall on a phone
async function phoneButtons(page: Page) {
  for (const button of await page.locator("main").getByRole("button").all()) expect((await button.boundingBox())!.height, await button.innerText()).toBeGreaterThanOrEqual(44);
}

test.describe.serial("the client's funding file", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    localQuery(
      `insert into public.broker_profiles (client_id, legal_name, address, phone) values (${clientId}, 'E2E Funding Portal LLC', '${ADDRESS}', '+15555550100')
       on conflict (client_id) do update set legal_name = excluded.legal_name, address = excluded.address, phone = excluded.phone returning id`,
    );
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
  });

  test("a link with nothing asked says so, above the footer; axe clean at 1440 and 390, no sideways scroll, 44 px phone buttons", async ({ browser }) => {
    const empty = await seedDocumentLink(clientId);
    localQuery(`delete from public.document_requests r using public.document_links l where l.id = r.link_id and l.opportunity_id = ${empty.dealId} returning r.id`);
    for (const width of [1440, 390]) {
      const page = await open(browser, empty.token, width);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE);
      await expect(page.getByText(LINK_COPY.nothingAsked, { exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { level: 2 })).toHaveCount(0); // no section: nothing to agree to, upload or choose
      await expect(page.getByRole("list", { name: LINK_COPY.steps })).toHaveCount(0);
      // the footer: the broker footer line (§9), Email and text preferences, Close my file
      await expect(page.locator("main footer")).toContainText(`E2E Funding Portal LLC · ${ADDRESS}`);
      await expect(page.getByRole("button", { name: LINK_COPY.preferences })).toBeVisible();
      await expect(page.getByRole("button", { name: LINK_COPY.closeFile })).toBeVisible();
      expect(claimProblems(await page.locator("main").innerText())).toEqual([]);
      expect(await fits(page)).toBe(true);
      if (width === 390) await phoneButtons(page);
      await axe(page);
      await shot(page, `empty-link-${width}`);
      await page.context().close();
    }
    const narrow = await open(browser, empty.token, 320);
    expect(await fits(narrow)).toBe(true);
    await narrow.setViewportSize({ width: 640, height: 800 }); // 200% zoom of a 1280 px window
    await narrow.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    expect(await fits(narrow)).toBe(true);
    await narrow.context().close();
  });

  test("Email and text preferences ask yes or no for each, refuse a half answer, and save both as consent rows from the portal", async ({ browser }) => {
    const link = await seedDocumentLink(clientId);
    const page = await open(browser, link.token, 390);
    const toggle = page.getByRole("button", { name: LINK_COPY.preferences });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("radiogroup")).toHaveCount(0); // folded away until asked for
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const email = page.getByRole("radiogroup", { name: LINK_COPY.prefEmail });
    const texts = page.getByRole("radiogroup", { name: LINK_COPY.prefTexts });
    for (const group of [email, texts]) for (const radio of await group.getByRole("radio").all()) await expect(radio).not.toBeChecked(); // nothing chosen for the client

    // only one answered: nothing is sent, the missing one is marked and takes focus
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST") posts.push(new URL(r.url()).pathname.replace(link.token, "<token>"));
    });
    await email.getByRole("radio", { name: LINK_COPY.no }).check();
    const save = page.getByRole("button", { name: LINK_COPY.preferencesSave });
    await save.click();
    await expect(page.locator("#link-preferences-status")).toHaveText(LINK_COPY.preferencesChoose);
    await expect(texts.getByRole("radio", { name: LINK_COPY.yes })).toBeFocused();
    await expect(texts).toHaveAttribute("aria-invalid", "true");
    // fix round 1 (EN682): the missing question says so on screen (M5), and the texts question carries the rates and STOP words (I1)
    await expect(texts.getByText(LINK_COPY.prefMissing, { exact: true })).toBeVisible();
    await expect(email.getByText(LINK_COPY.prefMissing, { exact: true })).toHaveCount(0);
    await expect(texts.getByText(LINK_COPY.prefTextsHint, { exact: true })).toBeVisible();
    expect(posts).toEqual([]);

    await texts.getByRole("radio", { name: LINK_COPY.yes }).check();
    await expect(texts.getByText(LINK_COPY.prefMissing, { exact: true })).toHaveCount(0);
    await save.click();
    await expect(page.locator("#link-preferences-status")).toHaveText(LINK_COPY.preferencesSaved);
    expect(posts).toEqual(["/d/<token>/preferences"]);
    expect(
      localQuery<{ channel: string; purpose: string; status: string; source: string }>(
        `select channel, purpose, status, source from public.consents where contact_id = ${link.contactId} order by channel`,
      ),
    ).toEqual([
      { channel: "email", purpose: "marketing", status: "revoked", source: "portal" },
      { channel: "sms", purpose: "transactional", status: "granted", source: "portal" },
    ]);
    await phoneButtons(page);
    await axe(page);
    await shot(page, "preferences-390");
    await page.context().close();
  });

  // fix round 1 (EN682 M3, M4): a reply that is not one of ours (a proxy's page) shows the page's own words and frees the button; the Close
  // dialog stays while the close is posting, so its answer is never lost
  test("a reply that is not ours shows the plain words and frees the button; the Close dialog stays open while it posts", async ({ browser }) => {
    const link = await seedDocumentLink(clientId);
    const page = await open(browser, link.token, 390);
    const notOurs = { status: 200, contentType: "text/html", body: "<html><body>Something in between</body></html>" };

    await page.route("**/preferences", (route) => route.fulfill(notOurs));
    await page.getByRole("button", { name: LINK_COPY.preferences }).click();
    await page.getByRole("radiogroup", { name: LINK_COPY.prefEmail }).getByRole("radio", { name: LINK_COPY.no }).check();
    await page.getByRole("radiogroup", { name: LINK_COPY.prefTexts }).getByRole("radio", { name: LINK_COPY.yes }).check();
    const save = page.getByRole("button", { name: LINK_COPY.preferencesSave });
    await save.click();
    await expect(page.locator("#link-preferences-status")).toHaveText(LINK_COPY.preferencesFailed);
    await expect(save).toBeEnabled();

    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/close", async (route) => {
      await held;
      await route.fulfill(notOurs);
    });
    const dialog = page.getByRole("dialog", { name: LINK_COPY.closeTitle });
    const keep = dialog.getByRole("button", { name: LINK_COPY.closeKeep });
    const confirm = dialog.getByRole("button", { name: LINK_COPY.closeConfirm });
    await page.getByRole("button", { name: LINK_COPY.closeFile }).click();
    await confirm.click();
    await expect(confirm).toBeDisabled();
    await expect(keep).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible(); // not dismissed while the close is posting
    release();
    await expect(dialog.getByRole("status")).toHaveText(LINK_COPY.closeFailed);
    await expect(keep).toBeEnabled();
    await expect(confirm).toBeEnabled();
    expect((await dealStage(link.dealId)).status).toBe("open");
    await page.context().close();

    // Email me a new link on the dead-link page, the same way
    const dead = await seedDocumentLink(clientId);
    await expireDocumentLink(dead.token);
    const deadPage = await open(browser, dead.token, 390);
    await deadPage.route("**/new-link", (route) => route.fulfill(notOurs));
    const ask = deadPage.getByRole("button", { name: LINK_COPY.newLinkButton });
    await ask.click();
    await expect(deadPage.getByRole("status")).toHaveText(LINK_COPY.newLinkFailed);
    await expect(ask).toBeEnabled();
    await deadPage.context().close();
  });

  test("Close my file asks first, keeps the file on Escape or Keep, and on yes closes it as Changed Mind and turns the link off", async ({ browser }) => {
    const link = await seedDocumentLink(clientId);
    const page = await open(browser, link.token, 390);
    const close = page.getByRole("button", { name: LINK_COPY.closeFile });
    const dialog = page.getByRole("dialog", { name: LINK_COPY.closeTitle });
    const keep = dialog.getByRole("button", { name: LINK_COPY.closeKeep });

    await close.click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(LINK_COPY.closeBody);
    await expect(keep).toBeFocused(); // the dialog starts on the button that keeps the file
    await phoneButtons(page);
    await axe(page);
    await shot(page, "close-dialog-390");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(close).toBeFocused();
    await close.click();
    await keep.click();
    await expect(dialog).toBeHidden();
    await expect(close).toBeFocused();
    expect((await dealStage(link.dealId)).status).toBe("open");

    await close.click();
    await dialog.getByRole("button", { name: LINK_COPY.closeConfirm }).click();
    await expect(page.getByRole("heading", { name: LINK_COPY.closedTitle })).toBeFocused();
    await expect(page.locator("main")).toContainText(LINK_COPY.closedBody);
    await expect(page.getByRole("button", { name: LINK_COPY.preferences })).toHaveCount(0);
    await expect(page.locator("main footer")).toContainText(ADDRESS);
    expect(await dealStage(link.dealId)).toEqual({ status: "lost", stage: "changed_mind" });
    expect(localQuery<{ off: boolean }>(`select revoked_at is not null as off from public.document_links where opportunity_id = ${link.dealId}`)).toEqual([{ off: true }]);
    await axe(page);
    await shot(page, "closed-390");

    const response = (await page.reload())!;
    expect(response.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(LINK_COPY.notActive);
    await page.context().close();
  });
});
