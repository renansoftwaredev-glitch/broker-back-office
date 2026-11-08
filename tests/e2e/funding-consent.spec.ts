import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { FOOTER_WARNING } from "../../src/components/funding/footer-preview";
import { fundingFooter } from "../../src/lib/funding/footer";
import { axe, type Credentials, deleteE2eAuthorizations, hydrated, localQuery, loginWithMfa } from "./helpers";
import { addContact, createPackClient, deleteClientsNamed, deleteUserByEmail, publishAuthorizationTexts, seedFundingLenders, signedUp } from "./users";

// The consent and footer screens (Task F1-7, funding spec §7, §9, §17.5, §17.7). This spec's own owner (a TOTP factor of their own) holds a
// funding client and a credit-repair client. On the funding client's contact, "Consent and permissions" shows every channel and purpose
// (agreed, or not recorded), each permission with its scope in words, its text's version and the text as shown; "Stop texts" asks first,
// Escape gives focus back to its button, and once recorded the card shows texts stopped. The credit-repair contact has no such card. Broker
// profile shows the footer line live as the fields are typed, copies it, and warns while there is no address; the partner portal's
// sign-in page ends with the same line and the privacy link once the profile has them. Consents and permissions go in as the superuser
// (no API role writes a permission); the permissions are removed as the superuser before the client is (FR26). Screenshots at 1440 and
// 390 px go to the ledger's design record (never staged). Fix round 1 (EN672): a revoked permission's row; the confirm's name and what
// stops are in the dialog as it opens (its description); a refusal after part of an opt-out was recorded (the real action runs, and the
// test turns its answer into a refusal) shows its message while the card shows what the database holds; the confirm at 390 px. Task F1-7b
// (C422, C426): on a funding contact the card is the one place for consents and permissions (no Contact rules, no Authorizations given),
// and every action those held works from it (the consent history, Record consent, Do not disturb, Revoke); a credit-repair contact keeps
// both; while an opt-out runs, Escape, Close and Cancel leave its confirm open, and a refusal that comes once it closed anyway shows on
// the card.
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-7";
const ownerEmail = "e2e-consent-owner@example.com";
const CLIENT = "E2E Consent Funding";
const CREDIT = "E2E Consent Credit";
const SHARING = { title: "Share my application", body: "Send my application, with my bank statements, to business lenders for this request." };
const TEXTS = { title: "Status texts", body: "Texts about my funding file, such as a status update. Reply STOP to stop." };
const REFUSAL = "Could not change Do not disturb. Please try again."; // setDnd's answer to a database failure, after both consents are revoked
let owner: Credentials;
let clientId = 0;
let contactId = 0;
let leeId = 0;
let creditContact = 0;
let programCode = "";

// Holds the next opt-out's answer until `release`: the real action runs first, then its answer comes back as REFUSAL (no app code for tests)
async function refuseNextOptOut(page: Page) {
  const path = `**/clients/${clientId}/contacts/*`;
  let arrived = () => {};
  let release = () => {};
  const came = new Promise<void>((resolve) => (arrived = resolve));
  const go = new Promise<void>((resolve) => (release = resolve));
  const result = { came, release, refused: false, done: () => page.unroute(path) };
  await page.route(path, async (route) => {
    if (route.request().method() !== "POST" || !route.request().headers()["next-action"]) return route.fallback();
    const response = await route.fetch();
    const body = await response.text();
    arrived();
    await go;
    const changed = body.replace('{"ok":true,"data":"done"}', JSON.stringify({ ok: false, error: REFUSAL }));
    result.refused ||= changed !== body;
    const headers = Object.fromEntries(Object.entries(response.headers()).filter(([name]) => name !== "content-length"));
    await route.fulfill({ response, headers, body: changed });
  });
  return result;
}

const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scroll").toBe(true);
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function open(page: Page, path: string, width = 1440) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(path);
  await hydrated(page);
}
// 200% text (§17.7): this task's own part of the page reflows inside its box (the rest of the page is not this task's)
async function fitsAt200(page: Page, selector: string) {
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  const past = await page.evaluate((selector) => {
    const box = document.querySelector(selector)!;
    const right = box.getBoundingClientRect().right;
    return [...box.querySelectorAll("*")]
      .filter((e) => !e.closest(".sr-only") && e.getBoundingClientRect().right > right + 1)
      .map((e) => `${e.tagName} ${(e.textContent ?? "").slice(0, 40)}`);
  }, selector);
  expect(past).toEqual([]);
}

test.describe.serial("consent and footer screens", () => {
  test.beforeAll(async () => {
    test.setTimeout(180_000);
    deleteE2eAuthorizations(); // left by an interrupted run, before its clients go
    for (const name of [CLIENT, CREDIT]) await deleteClientsNamed(name);
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    const creditId = await createPackClient(owner, CREDIT, "credit-repair");
    const { active } = await seedFundingLenders(clientId); // Example Capital (Demo)
    contactId = await addContact(clientId, "Dana", "Reyes", "dana.reyes@example.com");
    leeId = await addContact(clientId, "Lee", "Park", "lee.park@example.com");
    creditContact = await addContact(creditId, "Robin", "Credit", "robin.credit@example.com");
    await publishAuthorizationTexts(clientId, { data_sharing: SHARING, texts: TEXTS });
    localQuery(
      `insert into public.consents (client_id, contact_id, channel, purpose, status, source, evidence, captured_at) values
        (${clientId}, ${contactId}, 'sms', 'transactional', 'granted', 'online application', 'online application form v1, IP 203.0.113.7', now() - interval '2 days'),
        (${clientId}, ${contactId}, 'email', 'marketing', 'granted', 'document link', 'authorization #1', now() - interval '2 days') returning id`,
    );
    // a class grant and a lender grant to share, and the texts permission, each on the latest text of its kind
    const given = (kind: string, scope: object, ago: string) =>
      `(select t.client_id, ${contactId}, '${kind}', t.id, t.body_sha256, 'granted', '${JSON.stringify(scope)}'::jsonb, now() - interval '${ago}'
       from public.authorization_texts t where t.client_id = ${clientId} and t.kind = '${kind}' order by t.version desc limit 1)`;
    localQuery(
      `insert into public.authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
       ${given("data_sharing", { lender_classes: ["Merchant cash advance providers"], data_classes: ["Bank statements"] }, "3 days")}
       union all ${given("data_sharing", { lender_ids: [active], lender_names: ["Example Capital (Demo)"] }, "2 days")}
       union all ${given("texts", {}, "1 day")} returning id`,
    );
    // an older sharing permission, revoked before the two above were given (FR25: a revocation ends the grants of its kind given before it)
    const old = localQuery<{ id: number }>(`insert into public.authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at) ${given("data_sharing", { data_classes: ["Bank statements"] }, "6 days")} returning id`)[0]!.id;
    localQuery(`insert into public.authorizations (client_id, contact_id, kind, status, revokes_id, captured_at) values (${clientId}, ${contactId}, 'data_sharing', 'revoked', ${old}, now() - interval '5 days') returning id`);
    // F1-7b: Lee's texts permission, for Revoke on the card
    localQuery(
      `insert into public.authorizations (client_id, contact_id, kind, text_id, text_sha256, status, scope, captured_at)
       select t.client_id, ${leeId}, 'texts', t.id, t.body_sha256, 'granted', '{}'::jsonb, now() - interval '1 day'
       from public.authorization_texts t where t.client_id = ${clientId} and t.kind = 'texts' order by t.version desc limit 1 returning id`,
    );
    programCode = localQuery<{ code: string }>(`insert into public.partner_programs (client_id, name) values (${clientId}, 'E2E Consent partners') returning code`)[0]!.code;
  });
  test.afterAll(async () => {
    deleteE2eAuthorizations();
    for (const name of [CLIENT, CREDIT]) await deleteClientsNamed(name);
    await deleteUserByEmail(ownerEmail);
  });

  test("the card shows every channel, every permission in words and its text; Stop texts asks first and the card shows texts stopped", async ({ page }) => {
    test.setTimeout(120_000); // many page loads, each a cold compile in the dev server the first time
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/contacts/${contactId}`);
    const card = page.getByRole("region", { name: "Consent and permissions" });
    const channel = (label: string) => card.getByRole("list", { name: "Consent by channel" }).getByRole("listitem").filter({ hasText: label });
    // F1-7b: shown once, on the card; what Contact rules held (Record consent, Do not disturb) is on the card, and nowhere else
    await expect(page.getByRole("region", { name: "Contact rules" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Authorizations given" })).toHaveCount(0);
    await expect(page.getByRole("list", { name: "Consent in force" })).toHaveCount(0);
    await expect(page.locator("summary", { hasText: "Record consent" })).toHaveCount(1);
    await expect(card.locator("summary", { hasText: "Record consent" })).toHaveCount(1);
    await expect(page.getByRole("region", { name: "Do not disturb" })).toHaveCount(1);
    await expect(card.getByRole("region", { name: "Do not disturb" }).getByRole("switch")).toHaveCount(4);
    await expect(card.getByRole("list", { name: "Consent by channel" }).getByRole("listitem")).toHaveCount(6);
    await expect(channel("Texts about their file")).toContainText("Agreed");
    await expect(channel("Texts about their file")).toContainText("HowOnline application");
    await expect(channel("Texts about their file")).toContainText("Evidenceonline application form v1, IP 203.0.113.7");
    await expect(channel("Emails about other funding")).toContainText("Agreed");
    await expect(channel("Calls about their file")).toContainText("Not recorded");
    await expect(channel("Calls about their file").getByText("Since")).toHaveCount(0);

    const grants = card.getByRole("list", { name: "Permissions given" }).getByRole("listitem").filter({ has: page.locator("dl") });
    await expect(grants).toHaveCount(4);
    await expect(grants.nth(0)).toContainText("Text messages");
    await expect(grants.nth(1)).toContainText("ScopeExample Capital (Demo)");
    await expect(grants.nth(2)).toContainText(`Business lenders ${CLIENT} chooses with you`);
    await expect(grants.nth(2)).toContainText("Kinds of lender: Merchant cash advance providers");
    for (const i of [0, 1, 2, 3]) await expect(grants.nth(i)).toContainText("TextVersion 1");
    for (const i of [0, 1, 2]) await expect(grants.nth(i).getByText("In force", { exact: true })).toBeVisible();
    await expect(grants.nth(2)).toContainText("Revoked onNot revoked");
    // the revoked one: its chip in words and the day it was revoked
    await expect(grants.nth(3)).toContainText("Sharing with lenders");
    await expect(grants.nth(3).getByText("Revoked", { exact: true })).toBeVisible();
    await expect(grants.nth(3)).toContainText(/Revoked on[A-Z][a-z]{2} \d/);
    await expect(grants.nth(3)).not.toContainText("Not revoked");
    // F1-7b: Revoke on each permission in force (Authorizations given's, now on the card); none on the revoked one (FR25)
    for (const i of [0, 1, 2]) await expect(grants.nth(i).locator("summary", { hasText: "Revoke" })).toHaveCount(1);
    await expect(grants.nth(3).locator("summary", { hasText: "Revoke" })).toHaveCount(0);
    await grants.nth(0).locator("summary", { hasText: "The text as shown, version 1" }).click();
    await expect(grants.nth(0).getByText(TEXTS.body)).toBeVisible();
    await expect(card.getByRole("list", { name: "Opt-outs" }).getByRole("button")).toHaveText(["Stop emails about other funding", "Stop texts", "Stop calls", "Stop sharing with lenders"]);
    await axe(page);
    await shot(page, "card-1440");

    // the confirm says what stops, as its description; its name and description are there as it opens (each open is recorded at
    // showModal); Escape closes it and gives focus back to its button
    await page.evaluate(() => {
      const shown: string[][] = [];
      (window as unknown as { shown: string[][] }).shown = shown;
      const open = HTMLDialogElement.prototype.showModal;
      HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
        const said = (attr: string) => document.getElementById(this.getAttribute(attr) ?? "")?.textContent ?? "";
        shown.push([said("aria-labelledby"), said("aria-describedby")]);
        open.call(this);
      };
    });
    const opened = () => page.evaluate(() => (window as unknown as { shown: string[][] }).shown);
    const TEXTS_STOP = "No more texts go to them, status updates included. Do not disturb turns on for texts.";
    const CALLS_STOP = "No more calls go to them, about their file or anything else. Do not disturb turns on for calls.";
    const stop = card.getByRole("button", { name: "Stop texts", exact: true });
    await stop.click();
    const dialog = page.getByRole("dialog", { name: "Stop texts to Dana Reyes?" });
    await expect(dialog).toHaveAccessibleDescription(TEXTS_STOP);
    await axe(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(stop).toBeFocused();
    await expect(channel("Texts about their file")).toContainText("Agreed");
    await card.getByRole("button", { name: "Stop calls", exact: true }).click(); // another opt-out next: its own words as it opens
    await expect(page.getByRole("dialog", { name: "Stop calls to Dana Reyes?" })).toHaveAccessibleDescription(CALLS_STOP);
    await page.keyboard.press("Escape");
    expect(await opened()).toEqual([
      ["Stop texts to Dana Reyes?", TEXTS_STOP],
      ["Stop calls to Dana Reyes?", CALLS_STOP],
    ]);

    await stop.click();
    await dialog.getByRole("button", { name: "Stop texts" }).click();
    await expect(dialog).toBeHidden({ timeout: 20_000 }); // the first opt-out also compiles the action in the dev server (C418's kind of wait)
    await expect(card.getByRole("status").filter({ hasText: "Texts are stopped." })).toBeFocused();
    await expect(channel("Texts about their file")).toContainText("Stopped");
    await expect(channel("Texts about their file")).toContainText("EvidenceStop texts, recorded by staff on the consent card");
    await expect(channel("Marketing texts")).toContainText("Stopped");
    await expect(card.getByRole("button", { name: "Stop texts", exact: true })).toHaveCount(0);
    await expect(card.getByRole("list", { name: "Opt-outs" })).toContainText("Texts are stopped.");
    const dnd = localQuery<{ channel: string }>(`select channel from public.contact_dnd where contact_id = ${contactId}`);
    expect(dnd.map((d) => d.channel)).toEqual(["sms"]);
    // the card's Do not disturb shows it too, and the consent history (two rows replaced, so four entries) is on the card
    await expect(card.getByRole("region", { name: "Do not disturb" }).getByRole("switch", { name: "Texts" })).toBeChecked();
    await expect(card.locator("summary", { hasText: "Consent history (4 entries)" })).toBeVisible();

    // a refusal after part of it was recorded: Stop calls runs for real (both call consents revoked, Do not disturb on), and its answer
    // comes back as setDnd's refusal. The dialog shows the message; the card shows what the database holds; closed, focus goes to the
    // line that says calls are stopped (their button is gone)
    const refusal = await refuseNextOptOut(page);
    refusal.release();
    const calls = card.getByRole("button", { name: "Stop calls", exact: true });
    await calls.click();
    const callsDialog = page.getByRole("dialog", { name: "Stop calls to Dana Reyes?" });
    await callsDialog.getByRole("button", { name: "Stop calls" }).click();
    await expect(callsDialog.getByRole("alert")).toHaveText(REFUSAL, { timeout: 20_000 });
    expect(refusal.refused, "the action's answer was turned into a refusal").toBe(true);
    await refusal.done();
    await expect(callsDialog).toBeVisible();
    await expect(channel("Calls about their file")).toContainText("Stopped");
    await expect(channel("Calls about other funding")).toContainText("Stopped");
    await expect(card.getByRole("list", { name: "Opt-outs" })).toContainText("Calls are stopped.");
    await axe(page);
    await page.keyboard.press("Escape");
    await expect(callsDialog).toBeHidden();
    await expect(card.getByRole("status").filter({ hasText: "Calls are stopped." })).toBeFocused();
    expect(localQuery<{ channel: string }>(`select channel from public.contact_dnd where contact_id = ${contactId} order by channel`).map((d) => d.channel)).toEqual(["sms", "voice"]);

    // 390 px: stacked, no sideways scroll, each phone action button 44 px tall
    await open(page, `/clients/${clientId}/contacts/${contactId}`, 390);
    await noSideways(page);
    for (const button of await card.getByRole("list", { name: "Opt-outs" }).getByRole("button").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await axe(page);
    await shot(page, "card-390");
    // F1-7b: the buttons moved onto the card are phone action buttons there too (Record consent, Record the revocation)
    await card.locator("summary", { hasText: "Record consent" }).click();
    expect((await card.getByRole("button", { name: "Record consent" }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const firstGrant = card.getByRole("list", { name: "Permissions given" }).getByRole("listitem").filter({ has: page.locator("dl") }).first();
    await firstGrant.locator("summary", { hasText: "Revoke" }).click();
    expect((await firstGrant.getByRole("button", { name: "Record the revocation" }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await noSideways(page);
    await axe(page);
    // the confirm at 390 px: no sideways scroll, its two buttons 44 px tall, axe clean
    await card.getByRole("button", { name: "Stop emails about other funding" }).click();
    const emails = page.getByRole("dialog", { name: "Stop emails about other funding to Dana Reyes?" });
    await expect(emails).toHaveAccessibleDescription("No more emails about other funding go to them. Emails about their own file still go.");
    await noSideways(page);
    for (const name of ["Cancel", "Stop these emails"]) expect((await emails.getByRole("button", { name, exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await axe(page);
    await shot(page, "confirm-390");
    await emails.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(emails).toBeHidden();
    await open(page, `/clients/${clientId}/contacts/${contactId}`, 1280);
    await fitsAt200(page, 'section[aria-labelledby="consent-heading"]');
  });

  test("a contact of a client on another pack has no consent card", async ({ page }) => {
    await loginWithMfa(page, owner);
    const credit = localQuery<{ client_id: number }>(`select client_id from public.contacts where id = ${creditContact}`)[0]!.client_id;
    await open(page, `/clients/${credit}/contacts/${creditContact}`);
    await expect(page.getByRole("region", { name: "Contact rules" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Consent and permissions" })).toHaveCount(0);
    // F1-7b: exactly as before: Contact rules holds Record consent and Do not disturb, and Authorizations given is still drawn
    const rules = page.getByRole("region", { name: "Contact rules" });
    await expect(rules.locator("summary", { hasText: "Record consent" })).toHaveCount(1);
    await expect(rules.getByRole("region", { name: "Do not disturb" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Authorizations given" })).toBeVisible();
  });

  test("every action Contact rules and Authorizations given held works from the card; a running opt-out keeps its confirm open", async ({ page }) => {
    test.setTimeout(120_000);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/contacts/${leeId}`);
    const card = page.getByRole("region", { name: "Consent and permissions" });
    const channel = (label: string) => card.getByRole("list", { name: "Consent by channel" }).getByRole("listitem").filter({ hasText: label });

    // Record consent, from the card
    await card.locator("summary", { hasText: "Record consent" }).click();
    await card.getByLabel("Channel", { exact: true }).selectOption("email");
    await card.getByLabel("Purpose", { exact: true }).selectOption("transactional");
    await card.getByLabel("Status", { exact: true }).selectOption("granted");
    await card.getByLabel("Source (optional)").fill("phone call");
    await card.getByRole("button", { name: "Record consent" }).click();
    await expect(channel("Emails about their file")).toContainText("Agreed", { timeout: 20_000 });
    await expect(channel("Emails about their file")).toContainText("HowPhone call");

    // Do not disturb, from the card
    const dnd = card.getByRole("region", { name: "Do not disturb" });
    await dnd.getByRole("switch", { name: "Email" }).click();
    await expect(dnd.getByRole("status")).toHaveText("Do not disturb is on for email.", { timeout: 20_000 });
    expect(localQuery<{ channel: string }>(`select channel from public.contact_dnd where contact_id = ${leeId}`).map((d) => d.channel)).toEqual(["email"]);

    // Revoke one permission, from the card (FR25: Revoke goes once it is revoked)
    const texts = card.getByRole("list", { name: "Permissions given" }).getByRole("listitem").filter({ has: page.locator("dl") }).filter({ hasText: "Text messages" });
    await texts.locator("summary", { hasText: "Revoke" }).click();
    await texts.getByLabel("Note on revoking Text messages (optional)").fill("Asked by phone");
    await texts.getByRole("button", { name: "Record the revocation" }).click();
    await expect(texts.getByText("Revoked", { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(texts.getByRole("status")).toHaveCount(0); // C436 (F1-7b review M2): a revoked permission draws no Revoke area, no empty status line
    await expect(texts.locator("summary", { hasText: "Revoke" })).toHaveCount(0);
    expect(localQuery<{ status: string; note: string | null }>(`select status, note from public.authorizations where contact_id = ${leeId} order by id`)).toEqual([
      { status: "granted", note: null },
      { status: "revoked", note: "Asked by phone" },
    ]);
    await axe(page);

    // C426: while Stop emails runs, Escape, Close and Cancel leave its confirm open; its refusal then shows in it
    const held = await refuseNextOptOut(page);
    await card.getByRole("button", { name: "Stop emails about other funding" }).click();
    const emails = page.getByRole("dialog", { name: "Stop emails about other funding to Lee Park?" });
    await emails.getByRole("button", { name: "Stop these emails" }).click();
    await held.came;
    await page.keyboard.press("Escape");
    await expect(emails).toBeVisible();
    for (const name of ["Close", "Cancel", "Stop these emails"]) await expect(emails.getByRole("button", { name, exact: true })).toBeDisabled();
    held.release();
    await expect(emails.getByRole("alert")).toHaveText(REFUSAL, { timeout: 20_000 });
    expect(held.refused, "the action's answer was turned into a refusal").toBe(true);
    await held.done();
    await axe(page);
    await page.keyboard.press("Escape"); // done: it closes now
    await expect(emails).toBeHidden();

    // closed anyway while Stop texts runs (any way a browser may close it): the refusal shows on the card
    const late = await refuseNextOptOut(page);
    await card.getByRole("button", { name: "Stop texts", exact: true }).click();
    const textsDialog = page.getByRole("dialog", { name: "Stop texts to Lee Park?" });
    await textsDialog.getByRole("button", { name: "Stop texts" }).click();
    await late.came;
    await page.evaluate(() => document.querySelector<HTMLDialogElement>("dialog[open]")?.close());
    await expect(textsDialog).toBeHidden();
    // C436 (F1-7b review M1): while it runs, no other opt-out can start, so its answer can never land in another one's dialog
    const optOuts = card.getByRole("list", { name: "Opt-outs" }).getByRole("button");
    expect(await optOuts.count()).toBeGreaterThan(0);
    for (const button of await optOuts.all()) await expect(button).toBeDisabled();
    late.release();
    await expect(card.getByRole("alert")).toHaveText(REFUSAL, { timeout: 20_000 });
    expect(late.refused, "the action's answer was turned into a refusal").toBe(true);
    await late.done();
    await expect(card.getByRole("list", { name: "Opt-outs" })).toContainText("Texts are stopped."); // what the database holds
    await axe(page);
  });

  test("Broker profile shows the footer line as typed, copies it, and warns while there is no address; the partner pages end with it", async ({ page, context }) => {
    test.setTimeout(120_000); // many page loads, each a cold compile in the dev server the first time
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    // no address yet: the partner page has no footer, and Broker profile warns in I7's words
    await open(page, `/partners/${programCode}/sign-in`);
    await expect(page.getByRole("contentinfo")).toHaveCount(0);
    await loginWithMfa(page, owner);
    await open(page, `/clients/${clientId}/funding/profile`);
    const form = page.getByRole("region", { name: "Details" });
    const footer = form.getByRole("region", { name: "Footer line" });
    await expect(footer).toContainText(FOOTER_WARNING);
    await expect(footer.getByRole("button", { name: "Copy the ad footer" })).toHaveCount(0);
    await axe(page);
    await shot(page, "broker-profile-no-address-1440");

    // the line follows the fields as they are typed, before the save
    await form.getByLabel("Legal name").fill("E2E Consent Funding LLC");
    await form.getByLabel("Phone").fill("(407) 555-0100");
    await form.getByLabel("Address", { exact: true }).fill("100 Example St\nOrlando, FL 32801");
    await form.getByLabel("Privacy policy address").fill("https://example.com/privacy");
    const line = fundingFooter({ clientName: CLIENT, legalName: "E2E Consent Funding LLC", dba: null, address: "100 Example St\nOrlando, FL 32801", phone: "+14075550100", locationPhone: null })!;
    expect(line).toBe("E2E Consent Funding LLC · 100 Example St, Orlando, FL 32801 · (407) 555-0100");
    await expect(footer.getByText(line, { exact: true })).toBeVisible();
    await expect(footer).not.toContainText(FOOTER_WARNING);
    await footer.getByRole("button", { name: "Copy the ad footer" }).click();
    await expect(footer.getByRole("status")).toHaveText("Ad footer copied.");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(line);
    await form.getByLabel("DBA").fill("Brightline");
    await expect(footer.getByText(`Brightline, a trade name of ${line}`, { exact: true })).toBeVisible();
    await form.getByLabel("DBA").fill("");
    await form.getByRole("button", { name: "Save profile" }).click();
    await expect(form.getByRole("status").filter({ hasText: "Saved the broker profile." })).toBeVisible();
    await axe(page);
    await shot(page, "broker-profile-1440");
    await open(page, `/clients/${clientId}/funding/profile`, 390);
    await noSideways(page);
    expect((await footer.getByRole("button", { name: "Copy the ad footer" }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await axe(page);
    await shot(page, "broker-profile-390");
    await form.getByLabel("Address", { exact: true }).fill("");
    await expect(footer).toContainText(FOOTER_WARNING); // as typed: the saved line is unchanged until a save
    await open(page, `/clients/${clientId}/funding/profile`, 1280);
    await fitsAt200(page, 'section[aria-labelledby="broker-footer-heading"]');

    // the partner portal's pages end with the saved line and the privacy policy link
    await open(page, `/partners/${programCode}/sign-in`);
    const partnerFooter = page.getByRole("contentinfo");
    await expect(partnerFooter.getByText(line, { exact: true })).toBeVisible();
    await expect(partnerFooter.getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", "https://example.com/privacy");
    await axe(page);
    await shot(page, "partner-footer-1440");
    await open(page, `/partners/${programCode}/sign-in`, 390);
    await noSideways(page);
    await axe(page);
    await shot(page, "partner-footer-390");
  });
});
