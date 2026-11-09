import { mkdirSync, writeFileSync } from "node:fs";
import { type BrowserContextOptions, expect, type Page, test } from "@playwright/test";
import { AUTH_KIND_LABELS } from "../../src/lib/funding/authorizations";
import { claimProblems } from "../../src/lib/funding/claims";
import { LINK_COPY } from "../../src/lib/funding/templates";
import { fromBase64, unseal, unwrapKey } from "../../src/lib/vault/crypto";
import { documentContext } from "../../src/lib/vault/files";
import { APP_URL } from "./app-url";
import { axe, type Credentials, deleteE2eAuthorizations, expand, hydrated, localQuery, loginWithMfa, openMore, openPhase, PAGE_LOAD_MS, PDF, phase } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, expireDocumentLink, LINK_TEXTS, seedDocumentLink, signedUp, vaultObject } from "./users";

// The client's document link, /d/<token> (Funding Task 12), opened in fresh browser contexts with no login. This spec's own owner (with
// a TOTP factor of its own) makes the funding client; the first link is seeded with the service role, and the owner makes another one on
// the deal page (Task 13), signed in once in a context of its own. The data sharing box is given and revoked here, so those
// authorizations are removed as the superuser before the client is (FR26: deleteE2eAuthorizations, also run by global setup after a
// crashed run).
const APP_ORIGIN = new URL(APP_URL).origin;
const ownerEmail = "e2e-document-link-owner@example.com";
const CLIENT = "E2E Document Link";
const TITLE = `${LINK_COPY.heading} ${CLIENT}`;
const GIF = Buffer.from("GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;", "latin1");
let owner: Credentials;
let clientId = 0;
let seeded: { token: string; dealId: number; contactId: number };
let staff: Page | null = null; // the owner, signed in once for the staff tests (a TOTP code is not used twice)
let madeUrl = ""; // the link the owner made on the deal page (Task 13)
const ID_TITLE = "A government ID for every owner"; // two of the docs_needed stage's "Collect …" items
const STATEMENTS_TITLE = "3 to 6 months of business bank statements, all pages";

// Tool names anywhere in the HTML, head included (rule 12), by the claims check's own rules for them. `next dev` also writes the server's
// stack for a 404 into the page (React's dev-only debug info), and its file paths hold this checkout's folder ("…\AI CRM Platform\…");
// a production build sends no stack. So the checkout's full path is taken out first, as written raw and JSON-escaped once or twice, then
// any app source file's path ("…/src/lib/supabase/admin.ts", with / or \ in any escaping), any file:// URL and any /_next/static/ URL:
// a dev stack frame can name a source file whose folder is a tool's name, and `next dev` names its chunks after source paths
// ("/_next/static/chunks/src_lib_supabase_browser_ts_….js", which dev may list on this page once other pages have shared it; a
// production chunk is named by its hash). Copy that names a tool is still found.
const CHECKOUT = [process.cwd()];
CHECKOUT.push(JSON.stringify(CHECKOUT[0]!).slice(1, -1), JSON.stringify(JSON.stringify(CHECKOUT[0]!).slice(1, -1)).slice(1, -1));
const SOURCE_PATH = /[\\/]+src(?:[\\/]+[\w.@()[\]-]+)+?\.tsx?\b/g;
// file-name characters only, so a tool word joined by "," ";" or "&" is never taken out with the URL
const FILE_URL = /file:\/\/[\w@%~.:/\\()[\]-]+/g;
const NEXT_ASSET = /\/_next\/static\/[\w@%~./()[\]-]+/g;
const withoutPaths = (html: string) =>
  CHECKOUT.reduce((text, path) => text.replaceAll(path, ""), html).replace(FILE_URL, "").replace(NEXT_ASSET, "").replace(SOURCE_PATH, "");
const toolWords = (html: string) => claimProblems(withoutPaths(html)).filter((problem) => problem.includes("names a tool"));
// The check. On a failure the page's HTML is attached to the report and saved beside the test's results, and each finding carries the
// text around the word, so the failure says where the word came from.
async function expectNoToolWords(html: string, label?: string) {
  const text = withoutPaths(html);
  const found = toolWords(html).map((problem) => {
    const at = text.toLowerCase().indexOf((/^"([^"]+)"/.exec(problem)?.[1] ?? "").toLowerCase());
    return `${problem} … ${text.slice(Math.max(0, at - 160), at + 160)}`;
  });
  if (found.length > 0) {
    const name = `page${label ? `-${label.slice(0, 12)}` : ""}.html`;
    writeFileSync(test.info().outputPath(name), html);
    await test.info().attach(name, { body: html, contentType: "text/html" });
  }
  expect(found, label).toEqual([]);
}

test("the tool-word check skips source-file paths, file URLs and dev chunk URLs, and still finds a tool named in the copy", () => {
  for (const debug of [
    '"C:\\\\Users\\\\me\\\\app\\\\src\\\\lib\\\\supabase\\\\admin.ts"',
    "[project]/src/lib/supabase/admin.ts [app-rsc] (ecmascript)",
    "at file:///C:/Users/me/app/src/lib/supabase/admin.ts:3:9",
    '<script src="/_next/static/chunks/src_lib_supabase_browser_ts_17s5gloien98b._.js"></script>',
    '<script src="/_next/static/chunks/src_lib_supabase_browser_ts_17s5gloien98b._.js?v=1760150000000"></script>',
    '<link rel="preload" href="/_next/static/chunks/node_modules_@supabase_auth-js_dist_module_0abc123._.js" as="script">',
  ])
    expect(toolWords(debug), debug).toEqual([]);
  for (const copy of ["<p>Your files are kept in Supabase.</p>", "<p>see /_next/static/a.js,Supabase</p>", 'data-x="/_next/static/a.js&quot;,&quot;Supabase&quot;"'])
    expect(toolWords(copy), copy).not.toEqual([]);
});
// The headers of a private link: not indexed, no referrer, not kept, never framed.
function privateHeaders(headers: Record<string, string>) {
  expect(headers["x-robots-tag"]).toBe("noindex, nofollow");
  expect(headers["referrer-policy"]).toBe("no-referrer");
  expect(headers["cache-control"]).toMatch(/no-store/); // dev cannot send "private" (F5); the unit test and go-live cover it
  expect(headers["content-security-policy"]).toMatch(/^default-src 'self'; .*; frame-ancestors 'none'$/); // the app's policy, never framed (Task 92-2)
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["x-powered-by"]).toBeUndefined();
}

async function open(browser: { newContext: (options?: BrowserContextOptions) => Promise<{ newPage: () => Promise<Page> }> }, options?: BrowserContextOptions) {
  return (await browser.newContext(options)).newPage();
}
// Task F1-5a: the dead-link page at 1440 and 390, for the design record
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-5a"; // the ledger's design record: never staged
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}

test.describe.serial("the document link", () => {
  test.beforeAll(async () => {
    deleteE2eAuthorizations(); // left by an interrupted run
    await deleteClientsNamed(CLIENT);
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    seeded = await seedDocumentLink(clientId);
  });
  test.afterAll(async () => {
    await staff?.context().close();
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
    // Task F1-5b: a funding file shows the file view (§13.2): the business line is the page's heading (this contact has no business on
    // record), the sentence next, then the sections, current phase first
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(LINK_COPY.fileHeading);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", LINK_COPY.description);
    await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute("content", "noindex, nofollow");
    await expect(page.getByRole("heading", { level: 2 })).toHaveText(["We need 1 more document", LINK_COPY.authorizations, LINK_COPY.neededOurs]);
    // the client's route in place of the steps: five stops, You are here on Documents in (the deal is at Docs Needed)
    const route = page.getByRole("list", { name: "Your file, step 2 of 5" });
    await expect(route.getByRole("listitem")).toHaveCount(5);
    await expect(route.locator('[aria-current="step"]')).toContainText("Documents in");
    await expect(page.getByRole("list", { name: LINK_COPY.steps })).toHaveCount(0);

    // the whole HTML, head included: no tool, no "agency", nobody's name but the business's, and no script from elsewhere
    const html = await page.content();
    await expectNoToolWords(html);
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
    await context.addCookies([{ name: "theme", value: "dark", url: APP_URL }]);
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
      if (r.method() === "POST" && url.origin === APP_ORIGIN) posts.push(url.pathname.replace(seeded.token, "<token>"));
      if (url.origin !== APP_ORIGIN) elsewhere.push(url.origin);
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
    // the run's first upload builds both upload routes on first use under `next dev` (about 4 s warm; past 5 s from a cleared .next)
    await expect(item.getByRole("status")).toHaveText(LINK_COPY.uploaded, { timeout: PAGE_LOAD_MS });
    await expect(item).toContainText(LINK_COPY.receivedIt); // until staff accept it (§13.2)
    // fix round 1 (EN696, M1): the sentence and the route follow the upload, with no reload
    // C444: a server round trip under load, so the page-load wait
    await expect(page.locator("main").getByRole("heading", { level: 2 }).first()).toHaveText("We are reviewing your file", { timeout: PAGE_LOAD_MS });
    await expect(page.getByRole("list", { name: "Your file, step 2 of 5" }).locator('[aria-current="step"]')).toContainText(LINK_COPY.stopReviewing, { timeout: PAGE_LOAD_MS });
    await expect(item.getByLabel(LINK_COPY.uploadLabel)).toHaveCount(0); // no second upload, no preview
    expect(posts).toEqual(["/d/<token>/files", expect.stringMatching(/^\/d\/<token>\/files\/\d+$/)]);
    expect(new Set(elsewhere)).toEqual(new Set([new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin])); // only the sealed upload to Storage
    expect(await page.content()).not.toContain("Chase statement");

    // Task 36 (FR58): one Confirm for every box. With no tick it asks for one; with the data-sharing box ticked and the texts box left
    // unticked, one click records exactly the ticked one, with the IP and browser, and the texts box stays open
    const boxes = page.getByRole("region", { name: LINK_COPY.authorizations });
    const sharing = page.getByRole("article", { name: LINK_TEXTS.data_sharing.title });
    const texts = page.getByRole("article", { name: LINK_TEXTS.texts.title });
    const confirm = boxes.getByRole("button", { name: LINK_COPY.confirm });
    await expect(confirm).toHaveCount(1);
    await expect(sharing.getByRole("button")).toHaveCount(0); // no box has a button of its own
    const tick = sharing.getByRole("checkbox");
    await confirm.click();
    await expect(boxes.getByRole("status")).toHaveText(LINK_COPY.tickFirst);
    await expect(tick).toBeFocused();
    expect(posts.filter((p) => p.endsWith("/authorizations"))).toEqual([]);
    await tick.check();
    await confirm.click();
    await expect(boxes.getByRole("status")).toHaveText(LINK_COPY.choicesSaved);
    await expect(sharing).toContainText(LINK_COPY.agreed);
    await expect(sharing.getByRole("checkbox")).toHaveCount(0);
    await expect(texts.getByRole("checkbox")).not.toBeChecked(); // its own box, untouched and still open
    await expect(texts).not.toContainText(LINK_COPY.agreed);
    expect(posts.filter((p) => p.endsWith("/authorizations"))).toEqual(["/d/<token>/authorizations"]); // one click, one request
    await expect(page.locator("main")).toContainText("We received your document; for your privacy it is not shown here again."); // the closing line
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
    await expect(item).toContainText(LINK_COPY.receivedIt);
    // once agreed, the box is in What you signed with its date (Task F1-5b); the texts box is still asked
    await expect(page.getByRole("region", { name: LINK_COPY.signedTitle }).getByRole("listitem").filter({ hasText: LINK_TEXTS.data_sharing.title })).toBeVisible();
    await expect(page.getByRole("article", { name: LINK_TEXTS.data_sharing.title })).toHaveCount(0);
    await expect(page.getByRole("article", { name: LINK_TEXTS.texts.title })).toBeVisible();
  });

  test("at 320 px the page has no sideways scroll, and at 200% text it still fits; every control is at least 24 px", async ({ browser }) => {
    const page = await open(browser, { viewport: { width: 320, height: 800 } });
    await page.goto(`/d/${seeded.token}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(LINK_COPY.fileHeading);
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

  test("an expired link answers 404 with the one page, and its HTML names no tool either; Email me a new link answers the same for every token", async ({ browser }) => {
    const dead = await seedDocumentLink(clientId); // a second link of the same client
    await expireDocumentLink(dead.token);
    for (const width of [1440, 390]) {
      const page = await open(browser, { viewport: { width, height: 900 } });
      for (const token of [dead.token, "abc", "Doc_link_fixture_token".padEnd(43, "0")]) {
        const response = (await page.goto(`/d/${token}`))!;
        expect(response.status(), token).toBe(404);
        privateHeaders(response.headers());
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(LINK_COPY.notActive);
        // the same page for every dead link, with no word about why (Task F1-5a, funding spec §13.1)
        await expect(page.locator("main")).toHaveText(`${LINK_COPY.notActive}${LINK_COPY.newLinkLead}${LINK_COPY.newLinkButton}`);
        await expect(page).toHaveTitle("Documents");
        const html = await page.content();
        await expectNoToolWords(html, token);
        expect(html).not.toMatch(/agency/i);
        expect(html).not.toContain(CLIENT);
      }
      await page.goto(`/d/${dead.token}`);
      await hydrated(page);
      if (width === 390) expect((await page.getByRole("button", { name: LINK_COPY.newLinkButton }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await axe(page);
      await shot(page, `dead-link-${width}`);
      await page.context().close();
    }

    // Email me a new link: the same "Check your email" for the expired link, a malformed token and a well-formed token never issued (fix
    // round 1, EN682 M7 (b): that one reaches the database); only the expired link's file gets the system email (link_new_link_request, to
    // the contact's email on file)
    const queued = () =>
      localQuery<{ n: number }>(
        `select count(*)::int as n from public.client_messages m join public.document_links l on l.id = m.link_id where l.opportunity_id = ${dead.dealId} and m.template = 'link_new' and m.approval = 'system'`,
      )[0]!.n;
    expect(queued()).toBe(0);
    const page = await open(browser, { viewport: { width: 390, height: 900 } });
    for (const token of [dead.token, "abc", "Doc_link_fixture_token".padEnd(43, "0")]) {
      await page.goto(`/d/${token}`);
      await hydrated(page);
      await page.getByRole("button", { name: LINK_COPY.newLinkButton }).click();
      const answer = page.getByRole("status");
      await expect(answer).toHaveText(`${LINK_COPY.newLinkSentTitle}${LINK_COPY.newLinkSent}`);
      await expect(answer).toBeFocused(); // the button that had focus is gone
      await expect(page.getByRole("button", { name: LINK_COPY.newLinkButton })).toHaveCount(0);
    }
    expect(queued()).toBe(1);
    await axe(page);
    await shot(page, "dead-link-sent-390");
    await page.context().close();
  });

  // ---------------------------------------------------------------- the staff side (Task 13)

  async function dealPage() {
    await staff!.goto(`/clients/${clientId}/opportunities/${seeded.dealId}`);
    await hydrated(staff!);
    return phase(staff!, "Documents"); // F1-6a: the route's Documents phase, current at Docs Needed
  }
  const requestItem = (title: string) =>
    staff!.getByRole("list", { name: "Documents asked for" }).getByRole("listitem").filter({ has: staff!.getByText(title, { exact: true }) });

  test("staff request documents, the client uploads, staff accept one and ask to replace another; the client sees the reason", async ({ browser }) => {
    staff = await (await browser.newContext()).newPage();
    await loginWithMfa(staff, owner);
    const documents = await dealPage();
    const form = await expand(staff, "Request documents");

    // the docs_needed checklist's "Collect …" items, each with a type from its title (FC34); keep two of them
    await expect(form.getByLabel("What the client uploads")).toHaveCount(7);
    await expect(form.getByLabel("What the client uploads").nth(3)).toHaveValue(ID_TITLE);
    await expect(form.getByLabel("Type").nth(3)).toHaveValue("identity");
    await expect(form.getByLabel("Type").nth(4)).toHaveValue("bank_statement");
    for (const n of [1, 2, 3]) await form.getByRole("checkbox", { name: `Ask for document ${n}` }).uncheck();
    await expect(form.getByRole("checkbox", { name: "Ask for document 6" })).not.toBeChecked(); // "Established business: …" applies only sometimes
    await form.getByRole("checkbox", { name: AUTH_KIND_LABELS.texts }).check();

    // the client reads the title: a tool name is refused under the field, with focus on it (FC32), before anything is made
    const idTitle = form.getByLabel("What the client uploads").nth(3);
    await idTitle.fill("ID for our AI review");
    await form.getByRole("button", { name: "Make the link" }).click();
    await expect(idTitle).toBeFocused();
    await expect(form.getByText(/names a tool/)).toBeVisible();
    await idTitle.fill(ID_TITLE);
    await form.getByRole("button", { name: "Make the link" }).click();
    await expect(form.getByRole("status")).toHaveText("Link made. Copy it from the box above: it is shown only once.");

    // the link once, and the reminder message to send from the owner's own email or phone
    madeUrl = await documents.getByLabel("Document link").inputValue();
    expect(madeUrl).toMatch(new RegExp(`^${APP_ORIGIN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/d/[A-Za-z0-9_-]{43}$`));
    await expect(documents.getByLabel("Message to send from your own email or phone")).toHaveValue(
      `Hi Robin, ${CLIENT} still needs 2 of 2 documents for your file.\n\nYou can upload them here: ${madeUrl}`,
    );
    await expect(documents.getByRole("button", { name: "Copy message" })).toBeVisible();
    await openMore(staff);
    await expect(staff.getByRole("region", { name: "Tasks" })).toContainText("Documents still missing: 2 of 2");
    await axe(staff);
    const stored = localQuery<{ hashed: boolean; days: number }>(
      `select l.token_hash = sha256(convert_to('${madeUrl.split("/d/")[1]}', 'UTF8')) as hashed, round(extract(epoch from l.expires_at - l.created_at) / 86400)::int as days from public.document_links l join public.clients c on c.id = l.client_id where c.name = '${CLIENT}' order by l.id desc limit 1`,
    );
    expect(stored).toEqual([{ hashed: true, days: 14 }]); // only the hash is stored; it lives 14 days

    // the client uploads both files
    const client = await open(browser);
    await client.goto(madeUrl);
    await hydrated(client);
    for (const title of [ID_TITLE, STATEMENTS_TITLE]) {
      const item = client.getByRole("listitem").filter({ has: client.getByRole("heading", { name: title }) });
      await item.getByLabel(LINK_COPY.uploadLabel).setInputFiles({ name: "scan.pdf", mimeType: "application/pdf", buffer: PDF });
      await item.getByRole("button", { name: /^Upload/ }).click();
      await expect(item.getByRole("status")).toHaveText(LINK_COPY.uploaded);
    }
    await expect(client.getByRole("article", { name: LINK_TEXTS.texts.title })).toBeVisible();

    // staff accept the ID and send the statements back with a reason
    await dealPage();
    await expect(requestItem(ID_TITLE)).toContainText("Received");
    await requestItem(ID_TITLE).getByRole("button", { name: `Accept ${ID_TITLE}` }).click();
    await expect(requestItem(ID_TITLE).getByRole("status")).toHaveText("Accepted.");
    await expect(requestItem(ID_TITLE).getByRole("button", { name: `Accept ${ID_TITLE}` })).toHaveCount(0);
    const statements = requestItem(STATEMENTS_TITLE);
    await statements.locator("summary", { hasText: "Please replace" }).click();
    await statements.getByRole("button", { name: "Send back to the client" }).click();
    await expect(statements.getByText("Say what to replace and why")).toBeVisible(); // a reason is required
    await statements.getByLabel(`Why replace ${STATEMENTS_TITLE}`).fill("Page 2 is missing");
    await statements.getByRole("button", { name: "Send back to the client" }).click();
    await expect(statements).toContainText("Asked to replace");
    await expect(statements).toContainText("Reason given: Page 2 is missing");

    // the client sees the reason, and the accepted ID
    await client.reload();
    const back = client.getByRole("listitem").filter({ has: client.getByRole("heading", { name: STATEMENTS_TITLE }) });
    await expect(back).toContainText(LINK_COPY.replace);
    await expect(back).toContainText("Page 2 is missing");
    await expect(back.getByLabel(LINK_COPY.uploadLabel)).toBeVisible();
    // the accepted ID is not asked again: it leaves Still needed and counts in the closing line (Task F1-5b, §13.2)
    await expect(client.getByRole("listitem").filter({ has: client.getByRole("heading", { name: ID_TITLE }) })).toHaveCount(0);
    await expect(client.locator("main")).toContainText("We received 1 of your 2 documents; for your privacy it is not shown here again.");
    await client.context().close();
  });

  test("a lender whose name the claims check refuses is named on the lender picker, with focus there, and no link is made (Task 24 N1)", async () => {
    // a staff-typed lender name the client would read before the tick (written as the superuser; the lender form has no claims check)
    localQuery(`insert into public.lenders (client_id, name, class) values (${clientId}, 'Instant Approval AI Capital', 'term') returning id`);
    await dealPage();
    const form = await expand(staff!, "Request documents");
    await form.getByRole("checkbox", { name: AUTH_KIND_LABELS.data_sharing }).check();
    const picker = form.getByRole("group", { name: "Lenders it may go to" });
    const lender = picker.getByRole("checkbox", { name: "Instant Approval AI Capital", exact: true });
    await lender.check();
    const links = () => localQuery<{ n: number }>(`select count(*)::int as n from public.document_links where client_id = ${clientId}`);
    const before = links();
    await form.getByRole("button", { name: "Make the link" }).click();
    await expect(picker.getByRole("alert")).toHaveText(`Instant Approval AI Capital: ${claimProblems("Instant Approval AI Capital")[0]}`);
    await expect(lender).toBeFocused();
    await expect(lender).toHaveAttribute("aria-invalid", "true");
    expect(links()).toEqual(before);
    localQuery(`delete from public.lenders where client_id = ${clientId} and name = 'Instant Approval AI Capital' returning id`);
  });

  test("the reminder task stays true: one file accepted and one sent back reads Documents still missing: 1 of 2, and it is open (FR30)", async () => {
    await dealPage();
    await openMore(staff!);
    const tasks = staff!.getByRole("region", { name: "Tasks" });
    await expect(tasks).toContainText("Documents still missing: 1 of 2");
    await expect(tasks.getByRole("button", { name: "Mark done: Documents still missing: 1 of 2" })).toBeVisible(); // open
    const rows = localQuery<{ title: string; open: boolean }>(
      `select title, done_at is null as open from public.tasks where opportunity_id = ${seeded.dealId} and title like 'Documents still missing%'`,
    );
    expect(rows).toEqual([{ title: "Documents still missing: 1 of 2", open: true }]); // one reminder, the link's
  });

  test("staff turn the link off for good, and record the client's revocation; Revoke shows only while the authorization is in force", async ({ browser }) => {
    const documents = await dealPage();
    const made = documents.getByRole("listitem").filter({ has: staff!.getByRole("heading", { level: 4 }) }).filter({ has: staff!.getByText(STATEMENTS_TITLE, { exact: true }) });
    await made.locator("summary", { hasText: "Turn off link" }).click();
    await made.getByRole("button", { name: "Turn off for good" }).click();
    await expect(made).toContainText("Turned off");
    await expect(made.locator("summary", { hasText: "Turn off link" })).toHaveCount(0);
    const client = await open(browser);
    expect((await client.goto(madeUrl))!.status()).toBe(404);
    await client.context().close();

    // the data-sharing box the client agreed to in the second test
    const given = (await openPhase(staff!, "Apply")).getByRole("list", { name: "Authorizations given" }).getByRole("listitem").filter({ hasText: AUTH_KIND_LABELS.data_sharing });
    await expect(given).toContainText("In force");
    await given.locator("summary", { hasText: "Revoke" }).click();
    await given.getByLabel(`Note on revoking ${AUTH_KIND_LABELS.data_sharing} (optional)`).fill("Client asked by phone");
    await given.getByRole("button", { name: "Record the revocation" }).click();
    await expect(given).toContainText("No longer in force");
    await expect(given.locator("summary", { hasText: "Revoke" })).toHaveCount(0); // FR25: nothing to revoke again
    await axe(staff!);
    const rows = localQuery<{ status: string; note: string | null }>(
      `select a.status, a.note from public.authorizations a join public.clients c on c.id = a.client_id where c.name = '${CLIENT}' and a.kind = 'data_sharing' order by a.id`,
    );
    expect(rows).toEqual([{ status: "granted", note: null }, { status: "revoked", note: "Client asked by phone" }]);

    // I3: a grant given on no deal (a link made without one) shows on the deal page too, and on the contact page with every other grant
    localQuery(
      `insert into public.authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope) select t.client_id, ${seeded.contactId}, 'texts', t.id, t.body_sha256, 'granted', '{}' from public.authorization_texts t join public.clients c on c.id = t.client_id where c.name = '${CLIENT}' and t.kind = 'texts' order by t.version desc limit 1 returning id`,
    );
    await dealPage();
    const onDeal = (await openPhase(staff!, "Apply")).getByRole("list", { name: "Authorizations given" }).getByRole("listitem").filter({ hasText: AUTH_KIND_LABELS.texts });
    await expect(onDeal).toContainText("In force");
    await expect(onDeal.locator("summary", { hasText: "Revoke" })).toHaveCount(1);
    // on a funding contact the grants are on the consent card, with Revoke (Task F1-7b; no Authorizations given list there)
    await staff!.goto(`/clients/${clientId}/contacts/${seeded.contactId}`);
    await hydrated(staff!);
    await expect(staff!.getByRole("region", { name: "Authorizations given" })).toHaveCount(0);
    const list = staff!.getByRole("region", { name: "Consent and permissions" }).getByRole("list", { name: "Permissions given" }).getByRole("listitem").filter({ has: staff!.locator("dl") });
    await expect(list.filter({ hasText: AUTH_KIND_LABELS.data_sharing }).getByText("Revoked", { exact: true })).toBeVisible();
    await expect(list.filter({ hasText: AUTH_KIND_LABELS.data_sharing }).locator("summary", { hasText: "Revoke" })).toHaveCount(0);
    const texts = list.filter({ hasText: AUTH_KIND_LABELS.texts });
    await expect(texts.getByText("In force", { exact: true })).toBeVisible();
    await texts.locator("summary", { hasText: "Revoke" }).click();
    await texts.getByRole("button", { name: "Record the revocation" }).click();
    await expect(texts.getByText("Revoked", { exact: true })).toBeVisible();
    await expect(texts.locator("summary", { hasText: "Revoke" })).toHaveCount(0);
    await axe(staff!);
  });
});

