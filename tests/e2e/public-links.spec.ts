import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import { APP_URL } from "./app-url";
import { axe } from "./helpers";
import { createClientAsAdmin, deleteClientsNamed, emailMarketingRevokes, seedEmailContact } from "./users";

// The public unsubscribe link, /u/<token> (engine Task 21), in a fresh browser with no sign-in. Usability acceptance: one sentence and one
// button, it works without JavaScript, and it needs no sign-in. The token is signed here as src/lib/automation/links.ts signs it (ids only,
// HMAC-SHA256 over "<kind>.<payload>"), with the run's own LINK_TOKEN_SECRET (playwright.config.ts), never .env.local's.
const CLIENT = "E2E Public Links";

function linkToken(kind: "u" | "r", ids: { c: number; k: number }): string {
  const payload = Buffer.from(JSON.stringify(ids)).toString("base64url");
  return `${payload}.${createHmac("sha256", process.env.LINK_TOKEN_SECRET!).update(`${kind}.${payload}`).digest("base64url")}`;
}

test.afterAll(async () => {
  await deleteClientsNamed(CLIENT);
});

test("the unsubscribe page names the business, has one button, and the URL holds only the token", async ({ browser, page }) => {
  await deleteClientsNamed(CLIENT);
  const clientId = await createClientAsAdmin(CLIENT);
  const contactId = await seedEmailContact(clientId);
  const token = linkToken("u", { c: clientId, k: contactId });
  const address = `${APP_URL}/u/${token}`;
  expect(new URL(address).pathname).toBe(`/u/${token}`); // nothing but the token: no contact data, no query
  expect(new URL(address).search).toBe("");
  expect(decodeURIComponent(address)).not.toMatch(/lin|@|public-links/i);

  // no JavaScript at all, and no session
  const context = await browser.newContext({ javaScriptEnabled: false });
  const plain = await context.newPage();
  const response = await plain.goto(address);
  expect(response!.status()).toBe(200);
  expect(response!.headers()["cache-control"]).toBe("no-store");
  expect(response!.headers()["x-robots-tag"]).toBe("noindex");
  await expect(plain.getByRole("heading", { level: 1 })).toHaveText(`Stop marketing email from ${CLIENT}?`);
  await expect(plain.getByRole("button")).toHaveCount(1);
  await expect(plain.locator("main")).toHaveText(new RegExp(`^\\s*Stop marketing email from ${CLIENT}\\?\\s*Unsubscribe\\s*$`)); // one sentence, one button
  expect(await emailMarketingRevokes(contactId)).toEqual([]); // opening the page changes nothing

  await plain.getByRole("button", { name: "Unsubscribe" }).click();
  await expect(plain.getByRole("heading", { level: 1 })).toHaveText("You are unsubscribed.");
  expect(plain.url()).toBe(address); // answered in place, no redirect
  expect(await emailMarketingRevokes(contactId)).toEqual([{ status: "revoked", source: "unsubscribe_link" }]);
  await context.close();

  // the same page, accessible, with the browser's scripts on
  await page.goto(address);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Stop marketing email from ${CLIENT}?`);
  await axe(page);

  // a link that does not read, or one for review links, is no longer active
  for (const bad of [`${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`, linkToken("r", { c: clientId, k: contactId })]) {
    const answer = await page.request.get(`${APP_URL}/u/${bad}`);
    expect([answer.status(), await answer.text()]).toEqual([404, "This link is no longer active."]);
  }
});
