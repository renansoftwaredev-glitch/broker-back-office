import AxeBuilder from "@axe-core/playwright";
import { type BrowserContextOptions, expect, type Page, test } from "@playwright/test";
import { claimProblems } from "../../src/lib/funding/claims";
import { LINK_COPY } from "../../src/lib/funding/templates";
import { fromBase64, unseal, unwrapKey } from "../../src/lib/vault/crypto";
import { documentContext } from "../../src/lib/vault/files";
import { type Credentials, deleteE2eAuthorizations, hydrated, localQuery } from "./helpers";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, expireDocumentLink, LINK_TEXTS, seedDocumentLink, vaultObject } from "./users";

// The client's document link, /d/<token> (Funding Task 12), opened in fresh browser contexts with no login. This spec's own owner (with
// a TOTP factor of its own) makes the funding client; the link is seeded with the service role (the staff screen is Task 13). The data
// sharing box is given here, so its authorization is removed as the superuser before the client is (FR26: deleteE2eAuthorizations, also
// run by global setup after a crashed run).
const ownerEmail = "e2e-document-link-owner@example.com";
const CLIENT = "E2E Document Link";
const TITLE = `${LINK_COPY.heading} ${CLIENT}`;
const PDF = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
const GIF = Buffer.from("GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;", "latin1");
let owner: Credentials;
let clientId = 0;
let seeded: { token: string; dealId: number; contactId: number };

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}

// Tool names anywhere in the HTML, head included (rule 12), by the claims check's own rules for them. `next dev` also writes the server's
// stack for a 404 into the page (React's dev-only debug info), and its file paths hold this checkout's folder ("…\AI CRM Platform\…");
// a production build sends no stack. So only the checkout's full path is taken out first, as written raw and JSON-escaped once or twice.
const CHECKOUT = [process.cwd()];
CHECKOUT.push(JSON.stringify(CHECKOUT[0]!).slice(1, -1), JSON.stringify(JSON.stringify(CHECKOUT[0]!).slice(1, -1)).slice(1, -1));
const toolWords = (html: string) =>
  claimProblems(CHECKOUT.reduce((text, path) => text.replaceAll(path, ""), html)).filter((problem) => problem.includes("names a tool"));
// The headers of a private link: not indexed, no referrer, not kept, never framed.
function privateHeaders(headers: Record<string, string>) {
  expect(headers["x-robots-tag"]).toBe("noindex, nofollow");
  expect(headers["referrer-policy"]).toBe("no-referrer");
  expect(headers["cache-control"]).toMatch(/no-store/); // dev cannot send "private" (F5); the unit test and go-live cover it
  expect(headers["content-security-policy"]).toBe("frame-ancestors 'none'");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["x-powered-by"]).toBeUndefined();
}

async function open(browser: { newContext: (options?: BrowserContextOptions) => Promise<{ newPage: () => Promise<Page> }> }, options?: BrowserContextOptions) {
  return (await browser.newContext(options)).newPage();
}

test.describe.serial("the document link", () => {
  test.beforeAll(async () => {
    deleteE2eAuthorizations(); // left by an interrupted run
    await deleteClientsNamed(CLIENT);
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "funding");
    seeded = await seedDocumentLink(clientId);
  });
  test.afterAll(async () => {
    deleteE2eAuthorizations();
    await deleteClientsNamed(CLIENT); // its vault file too
    await deleteUserByEmail(ownerEmail);
  });

  test("the link page names only the business, sends the privacy headers and scores no axe violation", async ({ browser }) => {
    const page = await open(browser);
    const response = (await page.goto(`/d/${seeded.token}`))!;
    expect(response.status()).toBe(200);
    privateHeaders(response.headers());
    await expect(page).toHaveTitle(TITLE);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", LINK_COPY.description);
    await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute("content", "noindex, nofollow");
    await expect(page.getByRole("heading", { level: 2 })).toHaveText([LINK_COPY.needed, LINK_COPY.authorizations]);

    // the whole HTML, head included: no tool, no "agency", nobody's name but the business's, and no script from elsewhere
    const html = await page.content();
    expect(toolWords(html)).toEqual([]);
    expect(html).not.toMatch(/agency/i);
    expect(html).not.toMatch(/Robin|Linkmore/);
    expect(await page.evaluate(() => [...document.scripts].filter((s) => s.src && new URL(s.src).origin !== location.origin).length)).toBe(0);

    // every scope key of the data-sharing box in words before the tick (FR27); the texts box is not a condition of purchase
    const sharing = page.getByRole("article", { name: LINK_TEXTS.data_sharing.title });
    await expect(sharing).toContainText(LINK_TEXTS.data_sharing.body);
    await expect(sharing).toContainText(`${LINK_COPY.scopeLenderClasses}Banks, Online lenders`);
    await expect(sharing).toContainText(`${LINK_COPY.scopeDataClasses}Bank statements, Application`);
    const texts = page.getByRole("article", { name: LINK_TEXTS.texts.title });
    await expect(texts).toContainText(LINK_TEXTS.texts.body);
    await expect(texts).toContainText(LINK_COPY.notConditional);
    for (const box of [sharing, texts]) await expect(box.getByRole("checkbox")).not.toBeChecked();
    await axe(page);

    // light even under a dark theme cookie
    const context = await browser.newContext();
    await context.addCookies([{ name: "theme", value: "dark", url: "http://localhost:3000" }]);
    const dark = await context.newPage();
    await dark.goto(`/d/${seeded.token}`);
    await expect(dark.locator("html")).toHaveClass(/\bdark\b/);
    expect(await dark.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe("light");
    await axe(dark);
  });

  test("the client uploads a PDF and accepts the data-sharing box; a GIF is refused in the browser", async ({ browser }) => {
    const page = await open(browser);
    const posts: string[] = [];
    const elsewhere: string[] = [];
    page.on("request", (r) => {
      const url = new URL(r.url());
      if (r.method() === "POST" && url.origin === "http://localhost:3000") posts.push(url.pathname.replace(seeded.token, "<token>"));
      if (url.origin !== "http://localhost:3000") elsewhere.push(url.origin);
    });
    await page.goto(`/d/${seeded.token}`);
    await hydrated(page);
    const item = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Bank statements" }) });
    await expect(item).toContainText(LINK_COPY.statusNeeded);
    const file = item.getByLabel(LINK_COPY.uploadLabel);
    await expect(file).toHaveAttribute("accept", ".pdf,.jpg,.jpeg,.png,.heic");

    // a GIF is refused before anything leaves the browser, in words, with focus on the field
    await file.setInputFiles({ name: "photo.gif", mimeType: "image/gif", buffer: GIF });
    await item.getByRole("button", { name: /^Upload/ }).click();
    await expect(item.getByText(LINK_COPY.uploadType)).toBeVisible();
    await expect(file).toBeFocused();
    expect(posts).toEqual([]);

    await file.setInputFiles({ name: "Chase statement March 2026.pdf", mimeType: "application/pdf", buffer: PDF });
    await item.getByRole("button", { name: /^Upload/ }).click();
    await expect(item.getByRole("status")).toHaveText(LINK_COPY.uploaded);
    await expect(item).toContainText(LINK_COPY.statusReceived);
    await expect(item.getByLabel(LINK_COPY.uploadLabel)).toHaveCount(0); // no second upload, no preview
    expect(posts).toEqual(["/d/<token>/files", expect.stringMatching(/^\/d\/<token>\/files\/\d+$/)]);
    expect(new Set(elsewhere)).toEqual(new Set([new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin])); // only the sealed upload to Storage
    expect(await page.content()).not.toContain("Chase statement");

    // the data-sharing box: Confirm needs the tick, then the answer is recorded with the IP and browser
    const sharing = page.getByRole("article", { name: LINK_TEXTS.data_sharing.title });
    const tick = sharing.getByRole("checkbox");
    await sharing.getByRole("button", { name: /^Confirm/ }).click();
    await expect(sharing.getByText(LINK_COPY.tickFirst)).toBeVisible();
    await expect(tick).toBeFocused();
    await tick.check();
    await sharing.getByRole("button", { name: /^Confirm/ }).click();
    await expect(sharing.getByRole("status")).toHaveText(LINK_COPY.agreed);
    await expect(sharing.getByRole("checkbox")).toHaveCount(0);
    await expect(page.getByRole("article", { name: LINK_TEXTS.texts.title }).getByRole("checkbox")).not.toBeChecked(); // its own box, untouched
    await axe(page);

    const granted = localQuery<{ kind: string; ip: string | null; user_agent: string | null; lenders: string[]; signer: string }>(
      `select a.kind, a.ip, a.user_agent, a.scope -> 'lender_classes' as lenders, a.scope -> 'signer' ->> 'name' as signer from public.authorizations a join public.clients c on c.id = a.client_id where c.name = '${CLIENT}'`,
    );
    expect(granted).toEqual([{ kind: "data_sharing", ip: expect.stringMatching(/\S/), user_agent: expect.stringMatching(/Chrome/), lenders: ["Banks", "Online lenders"], signer: "Robin Linkmore" }]);
    const [stored] = localQuery<{ id: number; status: string; source: string; file_name: string; storage_path: string; wrapped_key: string }>(
      `select d.id, d.status, d.source, d.file_name, d.storage_path, encode(s.wrapped_key, 'base64') as wrapped_key from public.vault_documents d join private.vault_secrets s on s.document_id = d.id join public.clients c on c.id = d.client_id where c.name = '${CLIENT}'`,
    );
    expect(stored).toMatchObject({ status: "stored", source: "link", file_name: "bank-statement-1.pdf" });
    // What the browser stored is the file sealed under its own row (FR19): it opens with documentContext(id, class) and nothing else.
    const dataKey = await unwrapKey(fromBase64(process.env.VAULT_KEK_V1!), fromBase64(stored!.wrapped_key));
    const sealed = await vaultObject(stored!.storage_path);
    expect(Buffer.from(sealed).includes("%PDF")).toBe(false);
    expect(Buffer.from(await unseal(dataKey, sealed, documentContext(stored!.id, "bank_statement")))).toEqual(PDF);
    await expect(unseal(dataKey, sealed, documentContext(stored!.id + 1, "bank_statement"))).rejects.toThrow("cannot decrypt");
    await expect(unseal(dataKey, sealed)).rejects.toThrow("cannot decrypt");

    await page.reload();
    await expect(item).toContainText(LINK_COPY.statusReceived);
    await expect(page.getByRole("article", { name: LINK_TEXTS.data_sharing.title })).toContainText(LINK_COPY.agreed);
  });

  test("at 320 px the page has no sideways scroll, and at 200% text it still fits; every control is at least 24 px", async ({ browser }) => {
    const page = await open(browser, { viewport: { width: 320, height: 800 } });
    await page.goto(`/d/${seeded.token}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE);
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(await fits()).toBe(true);
    for (const control of await page.locator("main").getByRole("checkbox").or(page.locator("main").getByRole("button")).all()) {
      const box = (await control.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(24);
    }
    await page.setViewportSize({ width: 640, height: 800 }); // 200% zoom of a 1280 px window
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    expect(await fits()).toBe(true);
  });

  test("an expired link answers 404 with the one message, and its HTML names no tool either", async ({ browser }) => {
    const dead = await seedDocumentLink(clientId); // a second link of the same client
    await expireDocumentLink(dead.token);
    const page = await open(browser);
    for (const token of [dead.token, "abc", "Doc_link_fixture_token".padEnd(43, "0")]) {
      const response = (await page.goto(`/d/${token}`))!;
      expect(response.status(), token).toBe(404);
      privateHeaders(response.headers());
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(LINK_COPY.notActive);
      await expect(page.locator("main")).toHaveText(`${LINK_COPY.notActive}${LINK_COPY.unavailable}`); // the same page for every dead link
      await expect(page).toHaveTitle("Documents");
      const html = await page.content();
      expect(toolWords(html), token).toEqual([]);
      expect(html).not.toMatch(/agency/i);
      expect(html).not.toContain(CLIENT);
    }
    await axe(page);
  });
});

