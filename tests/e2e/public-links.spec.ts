import { createHmac, randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { APP_URL } from "./app-url";
import { axe, localQuery } from "./helpers";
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

// Task R6c-3 (spec "Stops and blocks"): a prospecting email's link carries a random token of its own. The page is the same for any such
// token (unknown, used or tampered: no oracle); its POST blocks the address that email went to before it answers, with no cookie and no
// redirect, and answers the same words for a token that names nothing.
test("a prospecting email's unsubscribe link: the same page for any token; its POST blocks the address at once", async ({ browser }) => {
  await deleteClientsNamed(CLIENT);
  const clientId = await createClientAsAdmin(CLIENT);
  const contactId = await seedEmailContact(clientId);
  const token = randomBytes(32).toString("base64url");
  const unknown = randomBytes(32).toString("base64url");
  // the email that link came in: an outreach email from a mailbox of this client, its token's hash kept as message_begin keeps it
  localQuery(`with d as (insert into public.sender_domains (client_id, domain) values (${clientId}, 'e2e-links-outreach.example') returning id, client_id),
    b as (insert into public.sender_mailboxes (client_id, domain_id, first_name, last_name) select client_id, id, 'Dana', 'Reyes' from d returning id, client_id),
    m as (insert into public.messages (client_id, contact_id, channel, direction, purpose, status, subject, body, mailbox_id, content_sha256)
          select client_id, ${contactId}, 'email', 'out', 'outreach', 'sent', 'S', 'B', id, repeat('c', 64) from b returning id, client_id)
    insert into private.outreach_links (token_sha256, client_id, message_id, email_sha256)
    select sha256(convert_to('${token}', 'UTF8')), client_id, id, private.email_hash(private.email_canonical((select email from public.contacts where id = ${contactId})))
    from m returning message_id`);
  const blocks = () => localQuery<{ n: number }>(`select count(*)::int as n from private.outreach_blocks where client_id = ${clientId} and source = 'unsubscribe'`)[0]!.n;

  const context = await browser.newContext({ javaScriptEnabled: false });
  const plain = await context.newPage();
  const asked = await plain.goto(`${APP_URL}/u/${token}`);
  expect(asked!.status()).toBe(200);
  expect(asked!.headers()["set-cookie"]).toBeUndefined();
  await expect(plain.getByRole("heading", { level: 1 })).toHaveText("Stop sales email from Trifecta?");
  await expect(plain.getByRole("button")).toHaveCount(1);
  const page = await plain.content();
  await plain.goto(`${APP_URL}/u/${unknown}`);
  expect(await plain.content()).toBe(page); // an unknown token: the very same page
  expect(blocks()).toBe(0); // opening it changes nothing

  await plain.goto(`${APP_URL}/u/${token}`);
  await plain.getByRole("button", { name: "Unsubscribe" }).click();
  await expect(plain.getByRole("heading", { level: 1 })).toHaveText("You will not get these emails from Trifecta again.");
  expect(plain.url()).toBe(`${APP_URL}/u/${token}`); // answered in place, no redirect
  expect(blocks()).toBe(1); // written before it answered
  await context.close();

  // the mailbox provider's one-click POST for a token that names nothing: the same answer, nothing written
  const known = await (await browser.newContext()).request.post(`${APP_URL}/u/${token}`, { form: { "List-Unsubscribe": "One-Click" }, maxRedirects: 0 });
  const other = await (await browser.newContext()).request.post(`${APP_URL}/u/${unknown}`, { form: { "List-Unsubscribe": "One-Click" }, maxRedirects: 0 });
  expect([other.status(), await other.text(), other.headers()["set-cookie"]]).toEqual([known.status(), await known.text(), undefined]);
  expect(blocks()).toBe(1);
});
