import { expect, type Locator, type Page, test } from "@playwright/test";
import { LINK_COPY } from "../../src/lib/funding/templates";
import { type Credentials, hydrated, localQuery, loginWithMfa, PAGE_LOAD_MS, PDF } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, seedDocumentLink, signedUp } from "./users";

// Task QF-7: QA-3 phase B's sealed uploads (PUB-024 and FUN-062, passed), ported as editor specs (Chromium, Firefox and WebKit,
// playwright.editors.config.ts). Each file is picked in the browser's file chooser, opened by a click on the field: a GIF is refused in
// words before anything is sent, a PDF and a HEIC photo are sealed in the browser and stored under their kind's name, and after a reload the
// page shows them. PUB-024: the client's document link, signed out. FUN-062: a contact's Documents, as the owner. This spec's own owner and
// funding client.
const CLIENT = "E2E Upload Editors";
const ownerEmail = "e2e-upload-editor-owner@example.com";
const GIF = Buffer.from("GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;", "latin1");
// an HEIC photo's first box ("ftypheic"), as a phone's file starts
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypheic", "latin1"), Buffer.from([0, 0, 0, 0]), Buffer.from("mif1heic", "latin1"), Buffer.alloc(64, 1)]);
type Upload = { name: string; mimeType: string; buffer: Buffer };
let owner: Credentials;
let clientId = 0;

const sql = <T>(query: string) => localQuery<T>(query);
// the file chooser, opened by a click on the field as a person opens it
async function pick(page: Page, field: Locator, file: Upload) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), field.click()]);
  await chooser.setFiles(file);
}
// a closed select answered with the arrow keys until the option shows
async function chooseByKeys(page: Page, select: Locator, label: string) {
  await select.focus();
  for (let i = 0; i < 12 && ((await select.locator("option:checked").textContent()) ?? "").trim() !== label; i++) await page.keyboard.press("ArrowDown");
  await expect(select.locator("option:checked")).toHaveText(label);
}
const stored = (contactId: number) =>
  sql<{ class: string; file_name: string; status: string; source: string }>(`select class, file_name, status, source from vault_documents where contact_id = ${contactId} order by id`);

test.describe("sealed uploads", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT); // its vault files too
    await deleteUserByEmail(ownerEmail);
  });

  // PUB-024: the client's link asks for bank statements and an ID; signed out, the client uploads both
  test("the document link: a GIF refused in words, a PDF and a HEIC photo sealed and received, shown after a reload", async ({ page }) => {
    const seeded = await seedDocumentLink(clientId);
    const linkId = sql<{ id: number }>(`select id from document_links where opportunity_id = ${seeded.dealId}`)[0]!.id;
    sql(`insert into document_requests (client_id, link_id, kind, position, title, class, scope) values (${clientId}, ${linkId}, 'document', 4, 'A government ID', 'identity', '{}') returning id`);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/d/${seeded.token}`);
    await hydrated(page);
    const item = (title: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: title }) });
    const statements = item("Bank statements");
    const file = statements.getByLabel(LINK_COPY.uploadLabel);
    // C553: after each upload the page draws itself again (router.refresh(): GET /d/<token>?_rsc=...). The test waits for that request to end
    // before it goes on: a reload that cancels it makes Next.js navigate on its own, and Firefox then aborts the reload (NS_BINDING_ABORTED)
    // EN857: Chromium often aborts that request itself within ~150 ms (net::ERR_ABORTED) and then reports no end at all, so the wait for its
    // end is capped at 3 s; in Firefox it finishes normally and the wait ends at once
    const redrawn = async () => {
      const request = await page.waitForRequest((sent) => sent.url().includes(`/d/${seeded.token}?_rsc=`));
      await Promise.race([request.response().then((response) => response?.finished()), page.waitForTimeout(3_000)]);
    };

    await pick(page, file, { name: "photo.gif", mimeType: "image/gif", buffer: GIF });
    await statements.getByRole("button", { name: /^Upload/ }).click();
    await expect(statements.getByText(LINK_COPY.uploadType)).toBeVisible();
    await expect(file).toBeFocused();

    await pick(page, file, { name: "Chase statement March 2026.pdf", mimeType: "application/pdf", buffer: PDF });
    let redraw = redrawn();
    await statements.getByRole("button", { name: /^Upload/ }).click();
    await expect(statements.getByRole("status")).toHaveText(LINK_COPY.uploaded, { timeout: PAGE_LOAD_MS }); // a seal, an upload and a check
    await redraw;
    const id = item("A government ID");
    await pick(page, id.getByLabel(LINK_COPY.uploadLabel), { name: "IMG_0042.HEIC", mimeType: "image/heic", buffer: HEIC });
    redraw = redrawn();
    await id.getByRole("button", { name: /^Upload/ }).click();
    await expect(id.getByRole("status")).toHaveText(LINK_COPY.uploaded, { timeout: PAGE_LOAD_MS });
    await redraw;

    await page.reload();
    await hydrated(page);
    await expect(statements).toContainText(LINK_COPY.receivedIt);
    await expect(id).toContainText(LINK_COPY.receivedIt);
    expect(await page.content()).not.toContain("Chase statement");
    expect(await stored(seeded.contactId)).toEqual([
      { class: "bank_statement", file_name: "bank-statement-1.pdf", status: "stored", source: "link" },
      { class: "identity", file_name: "identity-1.heic", status: "stored", source: "link" },
    ]);
  });

  // FUN-062: the contact's Documents: the kind chosen with the keys, the file picked, Upload
  test("a contact's Documents: a GIF refused in words, a HEIC photo and a PDF sealed and stored, listed after a reload", async ({ page, browserName }) => {
    const contactId = sql<{ id: number }>(`insert into contacts (client_id, first_name, last_name) values (${clientId}, 'Vera', 'Vault ${browserName}') returning id`)[0]!.id;
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/contacts/${contactId}`);
    await hydrated(page);
    const documents = page.getByRole("region", { name: "Documents" });
    await documents.getByText("Upload a document", { exact: true }).click();
    const type = documents.getByLabel("Document type");
    const file = documents.getByLabel("File", { exact: true });
    const listed = (name: string) => page.getByRole("region", { name: "Documents" }).getByRole("list", { name: "Documents" }).getByRole("listitem").filter({ hasText: name });

    await chooseByKeys(page, type, "ID document");
    await pick(page, file, { name: "photo.gif", mimeType: "image/gif", buffer: GIF });
    await documents.getByRole("button", { name: "Upload" }).click();
    await expect(documents.getByText("Upload a PDF, JPEG, PNG or HEIC file")).toBeVisible();
    await expect(file).toBeFocused();
    await pick(page, file, { name: "IMG_0042.HEIC", mimeType: "image/heic", buffer: HEIC });
    await documents.getByRole("button", { name: "Upload" }).click();
    await expect(listed("identity-1.heic")).toBeVisible({ timeout: PAGE_LOAD_MS }); // sealed, sent, then the list comes back

    await chooseByKeys(page, type, "Bank statement"); // the form starts again empty
    await pick(page, file, { name: "Chase statement March 2026.pdf", mimeType: "application/pdf", buffer: PDF });
    await documents.getByRole("button", { name: "Upload" }).click();
    await expect(listed("bank-statement-1.pdf")).toBeVisible({ timeout: PAGE_LOAD_MS });

    await page.reload();
    await hydrated(page);
    await expect(listed("identity-1.heic")).toContainText("Stored");
    await expect(listed("bank-statement-1.pdf")).toContainText("Stored");
    expect(await page.content()).not.toContain("Chase statement");
    expect(await stored(contactId)).toEqual([
      { class: "identity", file_name: "identity-1.heic", status: "stored", source: "staff" },
      { class: "bank_statement", file_name: "bank-statement-1.pdf", status: "stored", source: "staff" },
    ]);
  });
});
