import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { claimProblems } from "../../src/lib/funding/claims";
import { LINK_COPY } from "../../src/lib/funding/templates";
import { axe, type Credentials, deleteE2eAuthorizations, hydrated, localQuery, PAGE_LOAD_MS, passPortalCode, PDF } from "./helpers";
import {
  createPackClient, dealStage, deleteClientsNamed, deleteUserByEmail, expireDocumentLink, LINK_TEXTS, publishAuthorizationTexts, seedDocumentLink, seedFeeConsent, seedOwnerLink,
  signedUp, SUBMISSION_TEXTS,
} from "./users";

// The client's funding file at /d/<token> (Task F1-5a, funding spec §13.2, §13.6, §17.7): a link with nothing asked, the footer with the
// broker footer line, Email and text preferences (link_preferences_set as built) and Close my file. Each in a fresh context with no login,
// on links seeded with the service role. Screenshots at 1440 and 390 for the design record.
const ownerEmail = "e2e-funding-portal-owner@example.com";
const CLIENT = "E2E Funding Portal";
const TITLE = `${LINK_COPY.heading} ${CLIENT}`;
const ADDRESS = "1 Main St, Springfield, IL 62701";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-5a"; // the ledger's design record: never staged
// Task F1-5b: the file view's fixture (its helpers are at the end of the file)
type Phase = "documents" | "lenders" | "offers" | "funded" | "lost";
const PHASES: Phase[] = ["documents", "lenders", "offers", "funded", "lost"];
const BUSINESS = "Brightline Plumbing LLC";
const SPECIALIST = "Maya Castillo";
const HARBOR = "Harbor Capital (Demo)";
const BAYVIEW = "Bayview Revenue Partners (Demo)";
const PINECREST = "Pinecrest Funding (Demo)";
const STATEMENTS = "Business bank statements, last 3 months, all pages";
const SHOTS_B = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-5b"; // the ledger's design record: never staged
const SHOTS_10 = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-10"; // Task F1-10's: never staged
const SHOTS_8 = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-8"; // Task F1-8's: never staged
const SHOTS_11 = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f1-11"; // Task F1-11's: never staged
const today = () => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" }).format(new Date());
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
// Task F1-10: an offer card's figure by its label (the dd after the dt with exactly these words)
const figure = (card: Locator, label: string) => card.locator("dt", { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }).locator("xpath=following-sibling::dd[1]");
// §17.7: every action button in the page is at least 44 px tall on a phone
async function phoneButtons(page: Page) {
  for (const button of await page.locator("main").getByRole("button").all()) expect((await button.boundingBox())!.height, await button.innerText()).toBeGreaterThanOrEqual(44);
}

test.describe.serial("the client's funding file", () => {
  test.beforeAll(async () => {
    deleteE2eAuthorizations(); // left by an interrupted run (Task F1-5b's files agree to their boxes)
    await deleteClientsNamed(CLIENT);
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    localQuery(
      `insert into public.broker_profiles (client_id, legal_name, address, phone) values (${clientId}, 'E2E Funding Portal LLC', '${ADDRESS}', '+15555550100')
       on conflict (client_id) do update set legal_name = excluded.legal_name, address = excluded.address, phone = excluded.phone returning id`,
    );
  });
  test.afterAll(async () => {
    deleteE2eAuthorizations();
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

    // Task F1-5b (C430): once saved, what is on record is the starting answer
    await page.reload();
    await hydrated(page);
    await page.getByRole("button", { name: LINK_COPY.preferences }).click();
    await expect(email.getByRole("radio", { name: LINK_COPY.no })).toBeChecked();
    await expect(texts.getByRole("radio", { name: LINK_COPY.yes })).toBeChecked();
    await expect(email.getByRole("radio", { name: LINK_COPY.yes })).not.toBeChecked();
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

  // ---------------------------------------------------------------- Task F1-5b: the file view (§13.2, §13.3, §17.0, §17.3, §17.7)

  // Each phase the file view draws, top to bottom, at 1440 and 390: the business line and the sentence, the specialist card, the client's
  // route with You are here, the sections current phase first, What you signed, the footer with the privacy link; Close my file only on
  // an open deal (C431). axe clean, no sideways scroll, 44 px phone buttons, the words through the claims check.
  const EXPECT: Record<Phase, { title: () => string; here: string | null; first: string; close: boolean }> = {
    documents: { title: () => "We need 1 more document", here: "Documents in", first: LINK_COPY.authorizations, close: true },
    lenders: { title: () => "A lender needs one more item", here: "With 2 lenders", first: `${BAYVIEW} asked for these before it decides`, close: true },
    offers: { title: () => `Two offers are ready for ${BUSINESS}`, here: "Offers", first: LINK_COPY.offers, close: true },
    funded: { title: () => `Funded on ${today()}`, here: "Funding", first: LINK_COPY.offers, close: false },
    lost: { title: () => "Your file is closed", here: null, first: LINK_COPY.signedTitle, close: false },
  };

  test("the file view at each phase: the sentence, the specialist, the route, the sections current phase first, the footer", async ({ browser }) => {
    test.setTimeout(480_000); // five phases at two widths with axe and screenshots; EN688 gates run under game load (EN698)
    for (const phase of PHASES) {
      const link = await fileAt(browser, phase);
      const want = EXPECT[phase];
      for (const width of [1440, 390]) {
        const page = await open(browser, link.token, width);
        const main = page.locator("main");
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${BUSINESS} · your funding file`);
        await expect(main.getByRole("heading", { level: 2 }).first()).toHaveText(want.title());
        // the specialist card (§13.2 item 2): the deal owner's name, the broker's phone and email, the business hours
        const card = page.getByRole("region", { name: SPECIALIST });
        for (const words of [LINK_COPY.specialist, "(312) 555-0100", "maya@example.com", "Mon–Fri, 9:00 AM to 6:00 PM (Central Time)"]) await expect(card).toContainText(words);
        // the route: five stops, You are here on the current one only, no passed state
        const route = page.getByRole("list", { name: want.here ? /^Your file, step \d of 5$/ : "Your file: closed" });
        await expect(route.getByRole("listitem")).toHaveCount(5);
        if (want.here) for (const words of [want.here, LINK_COPY.youAreHere]) await expect(route.locator('[aria-current="step"]')).toContainText(words);
        else await expect(route.locator('[aria-current="step"]')).toHaveCount(0);
        await expect(main).not.toContainText(/passed/i);
        // the sections, the current phase first (§13.2): the first section after the sentence
        await expect(main.getByRole("heading", { level: 2 }).nth(1)).toHaveText(want.first);
        if (phase === "lenders" || phase === "offers") await expect(main.getByRole("heading", { level: 2, name: `${BAYVIEW} asked for these before it decides` })).toBeVisible();
        if (phase === "funded") {
          // fix round 1 (EN696, M2): once funded, Bayview's check is no longer asked or counted
          await expect(main.getByRole("heading", { level: 2, name: /asked for these before it decides/ })).toHaveCount(0);
          await expect(main).toContainText("We received all 2 of your documents; for your privacy they are not shown here again.");
        }
        if (phase === "documents") {
          const statements = main.getByRole("listitem").filter({ has: page.getByRole("heading", { name: STATEMENTS }) });
          await expect(statements).toContainText("The PDFs your bank gives you, every page."); // the item's helper line (§14.1)
          await expect(main.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "A photo ID for each owner" }) })).toContainText(LINK_COPY.receivedIt);
        }
        if (phase === "offers") {
          for (const words of [LINK_COPY.reachesBank, "$50,400"]) await expect(main.getByRole("article", { name: HARBOR })).toContainText(words);
          await expect(main.getByRole("article", { name: HARBOR })).toContainText(LINK_COPY.lenderAcceptance);
        }
        if (phase !== "documents") {
          // What you signed: each permission with its date, and View shows the text agreed with its version (C434: never "in force")
          const signed = main.getByRole("region", { name: LINK_COPY.signedTitle });
          const sharing = signed.getByRole("listitem").filter({ hasText: LINK_TEXTS.data_sharing.title });
          await sharing.locator("summary", { hasText: LINK_COPY.view }).click();
          await expect(sharing).toContainText(LINK_TEXTS.data_sharing.body);
          const [agreedText] = localQuery<{ version: number }>(
            `select t.version from public.authorizations a join public.authorization_texts t on t.id = a.text_id where a.contact_id = ${link.contactId} and a.kind = 'data_sharing'`,
          );
          await expect(sharing).toContainText(`Text version ${agreedText!.version}`); // the version the client agreed to
          await expect(signed).not.toContainText(/in force/i);
        }
        // the footer: the privacy link always; Close my file only while the deal is open (C431)
        await expect(page.locator("main footer").getByRole("link", { name: LINK_COPY.privacy })).toHaveAttribute("href", "https://example.com/privacy");
        await expect(page.getByRole("button", { name: LINK_COPY.closeFile })).toHaveCount(want.close ? 1 : 0);
        if (phase === "lost") await expect(main).toContainText("Questions? Call us at (312) 555-0100.");
        expect(claimProblems(await main.innerText())).toEqual([]);
        expect(await fits(page)).toBe(true);
        if (width === 390) await phoneButtons(page);
        await axe(page);
        await shotB(page, `file-${phase}-${width}`);
        await page.context().close();
      }
    }
  });

  test("the file view fits at 320 px and at 200% text", async ({ browser }) => {
    const link = await fileAt(browser, "offers");
    const narrow = await open(browser, link.token, 320);
    expect(await fits(narrow)).toBe(true);
    await narrow.setViewportSize({ width: 640, height: 800 }); // 200% zoom of a 1280 px window
    await narrow.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    expect(await fits(narrow)).toBe(true);
    await shotB(narrow, "file-offers-200-percent");
    await narrow.context().close();
  });

  // Task F1-10, C445, C462 (§13.2, §13.5, §17.6 R5): the offer cards show F1-2b's figures as the lender states them, each number over the
  // lender's own words ("as stated"), money as "$50,400"; an offer that states only words keeps its words; no commission or money-grant
  // figure reaches the page or its payload
  test("the offer cards: each figure as the lender states it, a number over its own words; never a commission", async ({ browser }) => {
    const link = await fileAt(browser, "offers");
    for (const width of [1440, 390]) {
      const page = await open(browser, link.token, width);
      const harbor = page.locator("main").getByRole("article", { name: HARBOR });
      const row = (label: string) => figure(harbor, label);
      await expect(harbor).toContainText(`${LINK_COPY.reachesBank}$50,400`);
      await expect(harbor).not.toContainText("$50,400.00");
      await expect(row(LINK_COPY.figureTotalCost)).toHaveText("$22,200"); // F2-1 (§4's example): $81,000 − $50,400 − the $8,400 payoff
      await expect(row(LINK_COPY.figureFees)).toHaveText("$1,200as stated: Origination fee, 2% of the amount");
      await expect(row(LINK_COPY.figureRate)).toHaveText("1.32as stated: 1.32 factor");
      await expect(row(LINK_COPY.figureHoldback)).toHaveText("12%as stated: 12% of daily card sales");
      await expect(row(LINK_COPY.figureTerm)).toHaveText("7 monthsas stated: About 7 months");
      await expect(row(LINK_COPY.figurePayoff)).toHaveText("$8,400");
      await expect(row(LINK_COPY.figureAprEstimate)).toHaveText("45.99%");
      await expect(row(LINK_COPY.figureAmount)).toHaveText("$60,000");
      // Pinecrest states only words: they stay as typed, and no APR row is made up
      const pinecrest = page.locator("main").getByRole("article", { name: PINECREST });
      await expect(figure(pinecrest, LINK_COPY.figureRate)).toHaveText("34.1% APR as stated");
      await expect(pinecrest.locator("dt", { hasText: /^APR/ })).toHaveCount(0);
      for (const body of [await page.content(), await page.evaluate(async (url) => (await fetch(url, { headers: { RSC: "1" } })).text(), `/d/${link.token}`)]) {
        expect(body).toContain("Origination fee"); // the fetch worked
        expect(body.toLowerCase()).not.toMatch(/commission|basis_amount|our fee/);
      }
      expect(claimProblems(await page.locator("main").innerText())).toEqual([]);
      expect(await fits(page)).toBe(true);
      if (width === 390) await phoneButtons(page);
      await axe(page);
      await shot10(page, `offers-${width}`);
      await page.context().close();
    }
    // F2-1 fix round 2 (EN876): figures that do not add up (a net typed before the payoff) show the client no figure, only that we are
    // checking them; this file's own deal (fileAt seeds one per call), so no other test sees the offer
    localQuery(
      `insert into public.offers (client_id, opportunity_id, submission_id, amount_cents, lender_fees_cents, payoff_cents, net_disbursed_cents, total_repayment_cents, published_at)
       select client_id, opportunity_id, id, 6000000, 120000, 840000, 5880000, 8100000, now() from public.submissions where opportunity_id = ${link.dealId} and lender_id = ${fileSetup()[BAYVIEW]} returning id`,
    );
    const checked = await open(browser, link.token, 1440);
    const bayview = checked.locator("main").getByRole("article", { name: BAYVIEW });
    await expect(figure(bayview, LINK_COPY.figureTotalCost)).toHaveText(LINK_COPY.figuresChecking);
    await expect(bayview).not.toContainText("do not add up");
    await checked.context().close();
  });

  // Task F1-11 part B, C477 (release condition; §13.2, §13.5, EN762): each offer card says our fee, from portalView's offerFees. With no fee
  // agreed: "No fee" and why. With 3% of the amount funded agreed: the terms, the day agreed and the fee worked out on that offer's amount;
  // an SBA offer beside it has no fee, and says why. With a rate of what is paid out: the rate and its basis, no worked figure. Never a
  // commission or the staff's own wording, in the page or its payload
  test("C477: each offer card says our fee as agreed, or no fee and why; never a commission", async ({ browser }) => {
    test.setTimeout(120_000);
    const card = (page: Page, lender: string) => page.locator("main").getByRole("article", { name: lender });
    const agreedOn = (dealId: number) => {
      const [row] = localQuery<{ at: string }>(`select captured_at as at from public.authorizations where opportunity_id = ${dealId} and kind = 'fee_terms' order by id desc limit 1`);
      return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" }).format(new Date(row!.at));
    };
    const noStaffWords = async (page: Page, token: string) => {
      for (const body of [await page.content(), await page.evaluate(async (url) => (await fetch(url, { headers: { RSC: "1" } })).text(), `/d/${token}`)]) {
        expect(body).toContain("No fee from us on this offer"); // the fetch worked
        expect(body.toLowerCase()).not.toMatch(/commission|fee line|basis_amount|lender_bars_fee|extra_client_fee/);
      }
    };
    const funded = await fileAt(browser, "offers");
    let page = await open(browser, funded.token);
    // no fee consent yet: both cards say there is no fee, and why
    for (const lender of [HARBOR, PINECREST]) await expect(card(page, lender)).toContainText("No fee from us on this offer: there is no fee agreement between us.");
    await page.context().close();
    // the client agrees to 3% of the amount funded; Pinecrest's offer is SBA financing
    await seedFeeConsent(clientId, funded.dealId, { fee_bp: 300, fee_basis: "funded_amount" });
    localQuery(`update public.submissions set product = 'SBA' where opportunity_id = ${funded.dealId} and lender_id = ${fileSetup()[PINECREST]} returning id`);
    for (const width of [1440, 390]) {
      page = await open(browser, funded.token, width);
      await expect(card(page, HARBOR)).toContainText(
        `Our fee, as you agreed on ${agreedOn(funded.dealId)}: 3% of the amount funded, about $1,800 if $60,000 is funded, billed after your funds arrive.`,
      );
      await expect(card(page, PINECREST)).toContainText("No fee from us on this offer: it is SBA financing.");
      await expect(card(page, PINECREST)).not.toContainText("Our fee");
      await noStaffWords(page, funded.token);
      expect(claimProblems(await page.locator("main").innerText())).toEqual([]);
      expect(await fits(page)).toBe(true);
      await axe(page);
      await shot11(page, `portal-offer-fee-${width}`);
      await page.context().close();
    }
    // a rate of what is paid out (EN762): the rate and its basis, with no worked figure
    const net = await fileAt(browser, "offers");
    await seedFeeConsent(clientId, net.dealId, { fee_bp: 250, fee_basis: "net_disbursed" });
    page = await open(browser, net.token);
    const line = `Our fee, as you agreed on ${agreedOn(net.dealId)}: 2.5% ${LINK_COPY.feeOfNet}, billed after your funds arrive.`;
    for (const lender of [HARBOR, PINECREST]) await expect(card(page, lender)).toContainText(line);
    await expect(page.locator("main")).not.toContainText("about $");
    await page.context().close();
  });

  // Task F1-10, C440 (release condition): What you signed says when a permission stopped (authorization_in_force's rule), never shows it as
  // in force; a permission given again after it stopped is its own card with no stop line
  test("What you signed: a permission that stopped says so; given again, the new one does not", async ({ browser }) => {
    const link = await fileAt(browser, "lenders");
    const sharing = (page: Page) => page.getByRole("region", { name: LINK_COPY.signedTitle }).getByRole("listitem").filter({ hasText: LINK_TEXTS.data_sharing.title });
    // granted: no stop line
    let page = await open(browser, link.token, 1440);
    await expect(sharing(page)).toHaveCount(1);
    await expect(sharing(page)).not.toContainText("Stopped");
    await page.context().close();
    // staff stop sharing (a revocation naming the grant, as the consent card's Stop sharing writes it). Task F1-8 (C475): the day expected is
    // the written time's day in the client's zone (2 hours back is yesterday in Chicago between 06:00Z and 08:00Z)
    const [stopped] = localQuery<{ ms: number }>(
      `insert into public.authorizations (client_id, contact_id, opportunity_id, kind, status, revokes_id, captured_at, note)
       select client_id, contact_id, opportunity_id, kind, 'revoked', id, now() - interval '2 hours', 'E2E stop' from public.authorizations
       where contact_id = ${link.contactId} and kind = 'data_sharing' and status = 'granted' returning (extract(epoch from captured_at) * 1000)::bigint as ms`,
    );
    const stoppedOn = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" }).format(new Date(Number(stopped!.ms)));
    page = await open(browser, link.token, 1440);
    await expect(sharing(page)).toContainText(`Stopped on ${stoppedOn}`);
    await expect(page.getByRole("region", { name: LINK_COPY.signedTitle })).not.toContainText(/in force/i);
    await sharing(page).locator("summary", { hasText: LINK_COPY.view }).click();
    await expect(sharing(page)).toContainText(LINK_TEXTS.data_sharing.body); // the words agreed stay there to read
    await shot10(page, "signed-stopped-1440");
    await page.context().close();
    // given again: a new box on the link, agreed through the link's own route
    const [again] = localQuery<{ id: number }>(
      `insert into public.document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
       select r.client_id, r.link_id, 'authorization', 6, r.title, r.authorization_kind, r.text_id, r.scope from public.document_requests r
       join public.document_links k on k.id = r.link_id where k.opportunity_id = ${link.dealId} and r.authorization_kind = 'data_sharing' and r.status = 'done' returning id`,
    );
    const context = await browser.newContext();
    expect(await (await context.request.post(`/d/${link.token}/authorizations`, { data: { requestIds: [again!.id], accepted: true } })).json()).toEqual({ agreed: [again!.id], failed: [] });
    await context.close();
    for (const width of [1440, 390]) {
      page = await open(browser, link.token, width);
      await expect(sharing(page)).toHaveCount(2);
      await expect(sharing(page).nth(0)).toContainText("Stopped on");
      await expect(sharing(page).nth(1)).not.toContainText("Stopped");
      expect(await fits(page)).toBe(true);
      await axe(page);
      await shot10(page, `signed-again-${width}`);
      await page.context().close();
    }
  });

  // F2-B (funding F-2 spec §5.2 (c), §5.4, §5.6): a link that asks the fee agreement and no application to sign (Ask Dana's) shows the Sign
  // stop holding just it: its 7 points, each initialled by keyboard only, the e-records box, the typed name, Sign the fee agreement; then
  // What you signed has it, and the fee grant is the agreement's
  test("F2-B: the agreement-only Sign stop: initials by keyboard only, then What you signed has the fee agreement", async ({ browser }) => {
    const link = await fileAt(browser, "documents");
    localQuery(
      `insert into public.document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope)
       select k.client_id, k.id, 'authorization', 9, 'x', 'fee_terms', (select min(t.id) from public.authorization_texts t where t.client_id = k.client_id),
              '{"fee_bp": 1000, "fee_basis": "funded_amount", "due_business_days": 2, "late_cents_per_business_day": 2500, "late_max_business_days": 100, "agreement_version": 1}'::jsonb
       from public.document_links k where k.opportunity_id = ${link.dealId} returning id`,
    );
    for (const width of [390, 1440]) {
      const page = await open(browser, link.token, width);
      const stop = page.getByRole("region", { name: LINK_COPY.agreementStep, exact: true });
      await expect(stop.getByRole("heading", { level: 3, name: LINK_COPY.agreementTitle })).toBeVisible();
      await expect(stop.getByRole("textbox", { name: /^Your initials/ })).toHaveCount(7);
    await expect(stop.getByRole("textbox", { name: LINK_COPY.agreementFullName, exact: true })).toBeVisible(); // EN901 (M9)
      await expect(page.getByRole("checkbox", { name: LINK_COPY.agreementTitle })).toHaveCount(0); // never a tick
      expect(await fits(page)).toBe(true);
      if (width === 390) await phoneButtons(page);
      await axe(page);
      await shot11(page, `f2-b-agreement-stop-${width}`);
      await page.context().close();
    }
    const page = await open(browser, link.token, 390);
    await passPortalCode(page, link.token); // ES-2a fix round 1 (item 1): the emailed code first (no email sender in this spec)
    const stop = page.getByRole("region", { name: LINK_COPY.agreementStep, exact: true });
    await expect(stop.getByText(/^Done: you typed the code we emailed to /)).toBeVisible();
    // nothing typed: the first point is the one marked and focused
    await stop.getByRole("button", { name: LINK_COPY.agreementSign }).click();
    await expect(stop.locator("#sign-status")).toHaveText(LINK_COPY.signInitials);
    await expect(page.locator("#sign-initials-1")).toBeFocused();
    await expect(page.locator("#sign-initials-1")).toHaveAttribute("aria-invalid", "true");
    // the keyboard only: type, Tab to the next point, seven times; then Tab on to the e-records box, Space, and the name
    for (let n = 1; n <= 7; n += 1) {
      await page.keyboard.type("RL");
      await page.keyboard.press("Tab");
    }
    await expect(page.locator("#agreement-erecords")).toBeFocused();
    await page.keyboard.press("Space");
    await page.locator("#agreement-name").focus();
    await page.keyboard.type("Robin Linkmore");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("region", { name: LINK_COPY.signedTitle }).getByText(LINK_COPY.agreementTitle, { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("heading", { level: 2, name: LINK_COPY.signedTitle })).toBeFocused(); // EN901 (M10): focus goes to it
    await expect(page.getByRole("region", { name: LINK_COPY.agreementStep, exact: true })).toHaveCount(0);
    expect(
      localQuery(`select a.scope ->> 'agreement_version' as v from public.authorizations a where a.contact_id = ${link.contactId} and a.kind = 'fee_terms' and a.status = 'granted'`),
    ).toEqual([{ v: "1" }]);
    expect(localQuery(`select status from public.signing_requests where opportunity_id = ${link.dealId} and purpose = 'fee_agreement'`)).toEqual([{ status: "signed" }]);
    await axe(page);
    await shot11(page, "f2-b-agreement-signed-390");
    await page.context().close();
  });

  // Task F2-C2 (funding F-2 spec §6.3, §6.4, §6.7): owner 2 end to end. Ask Luis (owner_link_ask, as the member presses it) makes his own
  // link; he opens it with no login and sees one short page: who asks (the bar), what for (the lead), his address, his numbers (no EIN: the
  // business's), then his own copy with the two permissions, which he signs. Nothing lands on the applicant; no fee is ever asked of him.
  test("F2-C2: owner 2 adds his details and signs his own copy on his own link; axe at 390 and 1440", async ({ browser }) => {
    test.setTimeout(180_000);
    const link = await seedDocumentLink(clientId);
    const [company] = localQuery<{ id: number }>(`insert into public.companies (client_id, name) values (${clientId}, 'Linkmore Plumbing LLC') returning id`);
    localQuery(`update public.contacts set company_id = ${company!.id}, custom = '{"ownership_percent": 60}' where id = ${link.contactId} returning id`);
    localQuery(`update public.opportunities set company_id = ${company!.id}, custom = '{"amount_requested": 6000000}' where id = ${link.dealId} returning id`);
    const [luis] = localQuery<{ id: number }>(
      `insert into public.contacts (client_id, first_name, last_name, email, company_id, custom) values (${clientId}, 'Luis', 'Ortiz', 'luis.ortiz.portal@example.com', ${company!.id}, '{"ownership_percent": 40}') returning id`,
    );
    if (localQuery(`select 1 from public.authorization_texts where client_id = ${clientId} and kind = 'credit_pull'`).length === 0) {
      await publishAuthorizationTexts(clientId, { credit_pull: SUBMISSION_TEXTS.credit_pull });
    }
    const owner2 = await seedOwnerLink(owner, clientId, link.dealId, luis!.id);
    // EN908 (I2): two more owners, each asked on a link of their own, for the end states below
    const [kim, bo] = localQuery<{ id: number }>(
      `insert into public.contacts (client_id, first_name, last_name, email, company_id, custom) values
         (${clientId}, 'Kim', 'Ortiz', 'kim.ortiz.portal@example.com', ${company!.id}, '{"ownership_percent": 30}'),
         (${clientId}, 'Bo', 'Ortiz', 'bo.ortiz.portal@example.com', ${company!.id}, '{"ownership_percent": 25}') returning id`,
    );
    const owner3 = await seedOwnerLink(owner, clientId, link.dealId, kim!.id);
    const owner4 = await seedOwnerLink(owner, clientId, link.dealId, bo!.id);

    for (const width of [1440, 390]) {
      const page = await open(browser, owner2.token, width);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(LINK_COPY.ownerTitle);
      // EN908 (M5): who listed him, on which business's application
      await expect(page.getByText("Robin Linkmore listed you as an owner on Linkmore Plumbing LLC's application. Add your details and a photo of your ID, then read it and sign.")).toBeVisible();
      await expect(page.getByRole("heading", { level: 2, name: LINK_COPY.ownerStepDetails })).toBeVisible();
      if (width === 1440) {
        const stops = page.getByRole("list", { name: LINK_COPY.applySteps }).getByRole("listitem");
        await expect(stops).toHaveCount(3);
        for (const [i, name] of [LINK_COPY.ownerStepDetails, LINK_COPY.ownerStepNumbers, LINK_COPY.ownerStepSign].entries()) await expect(stops.nth(i)).toContainText(name);
      } else await expect(page.getByText("Step 1 of 3")).toBeVisible();
      expect(await fits(page)).toBe(true);
      if (width === 390) await phoneButtons(page);
      await axe(page);
      await shot11(page, `f2-c2-owner-details-${width}`);
      if (width === 1440) await page.context().close();
      else {
        // his home address, saved to his own contact
        await page.getByLabel("Street address").fill("2 Oak Lane");
        await page.getByLabel("City", { exact: true }).fill("Queens");
        await page.getByLabel("State", { exact: true }).selectOption("NY");
        await page.getByLabel("ZIP code").fill("11375");
        await page.getByRole("button", { name: LINK_COPY.continue }).click();
        // his identity numbers through the sealed route: never the business's EIN
        await expect(page.getByRole("heading", { level: 2, name: LINK_COPY.ownerStepNumbers })).toBeFocused();
        const details = page.getByRole("region", { name: LINK_COPY.detailsTitle });
        await expect(details.getByLabel(LINK_COPY.ein)).toHaveCount(0);
        await details.getByLabel(LINK_COPY.ssn, { exact: true }).fill("123-45-6789");
        await details.getByLabel(LINK_COPY.dob).fill("1985-04-12");
        await details.getByRole("button", { name: LINK_COPY.detailsSave }).click();
        await expect(details.getByText("Saved, ending 6789.")).toBeVisible({ timeout: PAGE_LOAD_MS });
        expect(await page.content()).not.toContain("123-45-6789");
        // F2-J (ruling EN941, 7): his own photo ID is asked here, on his own link (never on Robin's); he leaves it for later
        const id = page.getByRole("list", { name: LINK_COPY.ownerDocuments });
        await expect(id.getByRole("heading", { name: "Your photo ID" })).toBeVisible();
        await axe(page);
        await shot11(page, "f2-c2-owner-numbers-390");
        await page.getByRole("button", { name: LINK_COPY.continue }).click();
        // his own copy: his signature, his own last 4, the two permissions; never a fee
        await expect(page.getByRole("heading", { level: 2, name: LINK_COPY.signTitle })).toBeVisible();
        await expect(page.getByText("Step 3 of 3")).toBeVisible();
        const sign = page.locator('form[aria-labelledby="apply-step-title"]');
        await page.getByText(LINK_COPY.reviewAnswers).click();
        for (const line of ["Signature of Luis Ortiz", "Luis Ortiz: 40%", "SSN: on file, ending 6789", "Home address: 2 Oak Lane, Queens, NY 11375"]) await expect(sign).toContainText(line);
        await expect(sign).not.toContainText("EIN: on file, ending");
        // EN908 (I3): Robin's answers are said to be Robin's, never his own
        await expect(sign).toContainText("E2E Funding Portal prepared this application from Robin Linkmore's answers.");
        await expect(sign).not.toContainText("as you told us");
        await expect(sign.getByRole("checkbox", { name: LINK_COPY.agreementTitle })).toHaveCount(0);
        await passPortalCode(page, owner2.token); // ES-2a fix round 1 (item 1): the emailed code first (no email sender here); back on step 3
        await expect(page.getByText("Step 3 of 3")).toBeVisible();
        await expect(page.getByText(/^Done: you typed the code we emailed to /)).toBeVisible();
        for (const box of await sign.locator('input[name="requestIds"]').all()) await box.check();
        await sign.getByLabel(LINK_COPY.eRecords).check();
        await sign.getByLabel(LINK_COPY.signature).fill("Luis Ortiz");
        await axe(page);
        await shot11(page, "f2-c2-owner-sign-390");
        await sign.getByRole("button", { name: LINK_COPY.signSend }).click();
        await expect
          .poll(() => localQuery<{ status: string }>(`select status from public.signing_requests where opportunity_id = ${link.dealId} and contact_id = ${luis!.id} and purpose = 'funding_application'`), { timeout: 60_000 })
          .toEqual([{ status: "signed" }]);
        await expect(page.getByRole("heading", { level: 2, name: LINK_COPY.signTitle })).toHaveCount(0); // signed: no steps left to save
        // EN908 (I2): signed: the day, and what he signed. F2-J (ruling EN941, 7): his photo ID is what is left, there to upload
        const signedOn = `${today()}, ${new Date().getFullYear()}`;
        await expect(page.getByText(LINK_COPY.ownerSignedUpload.replace("{date}", signedOn))).toBeVisible();
        await expect(page.getByRole("region", { name: LINK_COPY.signedTitle })).toContainText("Application");
        await expect(page.getByRole("checkbox")).toHaveCount(0);
        expect(await fits(page)).toBe(true);
        await axe(page);
        const photo = page.getByRole("list", { name: LINK_COPY.ownerDocuments }).getByRole("listitem");
        await photo.getByLabel(LINK_COPY.uploadLabel).setInputFiles({ name: "Luis ID.pdf", mimeType: "application/pdf", buffer: PDF });
        await photo.getByRole("button", { name: /^Upload/ }).click();
        await expect(photo.getByRole("status")).toHaveText(LINK_COPY.uploaded, { timeout: PAGE_LOAD_MS });
        await page.reload();
        await hydrated(page);
        await expect(page.getByText(`You signed your copy on ${signedOn}. Nothing more is needed from you.`)).toBeVisible();
        await axe(page);
        await shot11(page, "f2-c2-owner-signed-390");
        await page.context().close();
      }
    }

    // EN908 (I2): no longer a 20%+ owner, then a closed file (which reads closed whatever the share): one plain line and nothing to tick, at
    // 390 px
    for (const [token, line, name, change] of [
      [owner4.token, "You are not listed as an owner who signs this application. Nothing more is needed from you.", "share", `update public.contacts set custom = '{"ownership_percent": 10}' where id = ${bo!.id} returning id`],
      [owner3.token, "This file is closed. Nothing more is needed from you.", "closed", `update public.opportunities set status = 'lost' where id = ${link.dealId} returning id`],
    ] as const) {
      localQuery(change);
      const page = await open(browser, token, 390);
      await expect(page.getByText(line)).toBeVisible();
      await expect(page.getByRole("checkbox")).toHaveCount(0);
      await expect(page.getByRole("heading", { level: 2, name: LINK_COPY.ownerStepDetails })).toHaveCount(0);
      expect(await fits(page)).toBe(true);
      await axe(page);
      await shot11(page, `f2-c2-owner-${name}-390`);
      await page.context().close();
    }
    expect(localQuery<{ custom: unknown }>(`select custom from public.contacts where id = ${luis!.id}`)[0]!.custom).toMatchObject({ home_street: "2 Oak Lane", home_zip: "11375" });
    expect(localQuery<{ kind: string }>(`select kind from public.vault_values where contact_id = ${luis!.id} order by kind`)).toEqual([{ kind: "dob" }, { kind: "ssn" }]);
    expect(localQuery<{ kind: string }>(`select kind from public.authorizations where contact_id = ${luis!.id} and status = 'granted' order by kind`)).toEqual([{ kind: "credit_pull" }, { kind: "data_sharing" }]);
    expect(localQuery(`select 1 from public.authorizations where contact_id = ${link.contactId}`)).toEqual([]); // nothing on the applicant
    expect(localQuery<{ status: string }>(`select status from public.document_requests where link_id = ${owner2.linkId} and kind = 'application'`)).toEqual([{ status: "done" }]);
  });

  // Task F1-8 (C470, F1-10 bar (c)): the closing line says which months of statements were read and the day the team confirmed the figures,
  // in the client's zone, from portal.statements (months and a date, never a number): a gap is named month by month, never as a range;
  // no "confirmed" part while a number waits
  test("C470: the closing line names the months read and the day the figures were confirmed", async ({ browser }) => {
    const link = await fileAt(browser, "funded");
    const ownerId = localQuery<{ id: string }>(`select id from auth.users where email = '${ownerEmail}'`)[0]!.id;
    const chicago = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date()).slice(0, 7); // the client's month
    const back = (n: number) => {
      const d = new Date(`${chicago}-01T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() - n);
      return d.toISOString().slice(0, 7);
    };
    const [m1, m2, m3] = [back(3), back(2), back(1)];
    const spans = new Set([m1, m2, m3].map((m) => m.slice(0, 4))).size > 1;
    const name = (ym: string) => new Intl.DateTimeFormat("en-US", { month: "long", ...(spans ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(`${ym}-01T00:00:00Z`));
    // a statement stored by staff and read by the reader's save (no file, no model), for one month
    const read = (month: string) => {
      const [doc] = localQuery<{ id: number }>(
        `insert into public.vault_documents (client_id, contact_id, opportunity_id, class, file_name, mime, size_bytes, status, source, storage_path)
         select o.client_id, o.contact_id, o.id, 'bank_statement', 'statement-${[m1, m2, m3].indexOf(month) + 1}.pdf', 'application/pdf', 1000, 'stored', 'staff', o.client_id || '/${randomUUID()}' from public.opportunities o where o.id = ${link.dealId} returning id`,
      );
      const [row] = localQuery<{ id: number }>(
        `insert into public.statement_reads (client_id, opportunity_id, vault_document_id, status, requested_by, file_sha256, page_count, pages_scanned, read_at)
         values (${clientId}, ${link.dealId}, ${doc!.id}, 'read', '${ownerId}', sha256(convert_to('portal-${month}-${doc!.id}', 'UTF8')), 2, '{1,2}', now() - interval '1 day') returning id`,
      );
      localQuery(
        `insert into public.statement_periods (client_id, read_id, opportunity_id, account_last4, period_start, period_end, deposits_cents, deposits_page, withdrawals_cents, withdrawals_page, balance_sum_cents, balance_days, balance_pages)
         values (${clientId}, ${row!.id}, ${link.dealId}, '1234', '${month}-01', (date '${month}-01' + interval '1 month' - interval '1 day')::date, 9000000, 1, 8000000, 1, ${30 * 1_285_000}, 30, '{2}') returning id`,
      );
    };
    const closing = async (words: string) => {
      const page = await open(browser, link.token, 1440);
      await expect(page.locator("main")).toContainText(`${words} We received all 2 of your documents; for your privacy they are not shown here again.`);
      return page;
    };
    // two months with one between them not read: each named, never "to"; no number confirmed yet, so no confirmed part
    read(m1);
    read(m3);
    (await closing(`We read your bank statements for ${name(m1)} and ${name(m3)}.`)).context().close();
    // the three in a run: a range; the six numbers confirmed after the newest read: the day, as the client's calendar has it
    read(m2);
    (await closing(`We read your bank statements for ${name(m1)} to ${name(m3)}.`)).context().close();
    const [confirmed] = localQuery<{ ms: number }>(
      `insert into public.statement_figures (client_id, opportunity_id, key, value, corrected, read_ids, confirmed_by, confirmed_at)
       select ${clientId}, ${link.dealId}, k, 1, false, '{}', '${ownerId}', now() from unnest(array['avg_monthly_deposits', 'lowest_monthly_deposits', 'avg_daily_balance', 'nsfs_90d', 'negative_days_90d', 'positions']) k
       returning (extract(epoch from confirmed_at) * 1000)::bigint as ms`,
    );
    const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" }).format(new Date(Number(confirmed!.ms)));
    const page = await closing(`We read your bank statements for ${name(m1)} to ${name(m3)}; our team confirmed the figures on ${day}.`);
    expect(await page.content()).not.toContain("$90,000"); // months and a date only, never a number
    expect(claimProblems(await page.locator("main").innerText())).toEqual([]);
    await axe(page);
    await shot8(page, "portal-closing-line-1440");
    await page.context().close();
  });

  // C444 (F1-5b re-review N1): a choice made on the page draws the sentence and the route again, with no reload (EN696 M1)
  test("choosing an offer on the page redraws the sentence and the route", async ({ browser }) => {
    const link = await fileAt(browser, "offers");
    const page = await open(browser, link.token, 1440);
    const main = page.locator("main");
    await expect(main.getByRole("heading", { level: 2 }).first()).toHaveText(`Two offers are ready for ${BUSINESS}`);
    const here = page.getByRole("list", { name: /^Your file, step \d of 5$/ }).locator('[aria-current="step"]');
    await expect(here).toContainText(LINK_COPY.stopChoose);
    await main.getByRole("article", { name: HARBOR }).getByRole("button", { name: new RegExp(`^${LINK_COPY.chooseOffer}`) }).click();
    await expect(main.getByRole("article", { name: HARBOR }).getByRole("status")).toHaveText(LINK_COPY.chosen, { timeout: PAGE_LOAD_MS });
    // §13.3: once one is chosen, no offer reads as ready; Bayview's open item is what the file waits on now
    await expect(main.getByRole("heading", { level: 2 }).first()).toHaveText("A lender needs one more item", { timeout: PAGE_LOAD_MS });
    await expect(here).toContainText(LINK_COPY.stopLendersReviewing, { timeout: PAGE_LOAD_MS });
    await page.context().close();
  });
});

// ---------------------------------------------------------------- the file view's fixture (Task F1-5b)


async function shotB(page: Page, name: string) {
  mkdirSync(SHOTS_B, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${SHOTS_B}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function shot8(page: Page, name: string) {
  mkdirSync(SHOTS_8, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${SHOTS_8}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function shot10(page: Page, name: string) {
  mkdirSync(SHOTS_10, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${SHOTS_10}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
async function shot11(page: Page, name: string) {
  mkdirSync(SHOTS_11, { recursive: true });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: `${SHOTS_11}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}

// The specialist and the lenders, once per run: the spec's owner owns each file, the broker profile has a phone, an email, a privacy link and
// business hours (Monday to Friday, 9 to 6, the client's own Chicago time).
let lenders: Record<string, number> | null = null;
function fileSetup() {
  if (lenders) return lenders;
  localQuery(`update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data, '{}') || '{"full_name":"${SPECIALIST}"}' where email = '${ownerEmail}' returning id`);
  localQuery(`update public.broker_profiles set phone = '+13125550100', email = 'maya@example.com', privacy_policy_url = 'https://example.com/privacy' where client_id = ${clientId} returning id`);
  localQuery(`insert into public.client_business_hours (client_id, weekday, opens, closes) select ${clientId}, d, '09:00', '18:00' from generate_series(1, 5) d returning id`);
  const rows = localQuery<{ id: number; name: string }>(
    `insert into public.lenders (client_id, name, class, status) values (${clientId}, '${HARBOR}', 'mca', 'active'), (${clientId}, '${BAYVIEW}', 'mca', 'active'), (${clientId}, '${PINECREST}', 'term', 'active') returning id, name`,
  );
  lenders = Object.fromEntries(rows.map((r) => [r.name, r.id]));
  return lenders;
}

// Brightline's file at one phase, on a link seeded with the service role (seedDocumentLink: Docs Needed, Bank statements, the data-sharing
// and texts boxes): the business, its specialist, then the records that phase holds, as the app writes them: the two boxes agreed through
// the link's own route (the data-sharing box naming the three lenders, so the portal may name them, §13.5), everything else by SQL.
async function fileAt(browser: Browser, phase: Phase) {
  const l = fileSetup();
  const link = await seedDocumentLink(clientId);
  const deal = link.dealId;
  const [statements, sharing, texts] = localQuery<{ id: number }>(
    `select r.id from public.document_requests r join public.document_links k on k.id = r.link_id where k.opportunity_id = ${deal} order by r.position`,
  ).map((r) => r.id);
  localQuery(`with c as (insert into public.companies (client_id, name) values (${clientId}, '${BUSINESS}') returning id) update public.contacts set company_id = (select id from c) where id = ${link.contactId} returning id`);
  localQuery(`update public.opportunities set owner_user_id = (select id from auth.users where email = '${ownerEmail}') where id = ${deal} returning id`);
  localQuery(`update public.document_requests set item_key = 'bank_statements', title = '${STATEMENTS}' where id = ${statements} returning id`);
  localQuery(
    `insert into public.document_requests (client_id, link_id, kind, position, title, class, item_key, status) select client_id, link_id, 'document', 4, 'A photo ID for each owner', 'identity', 'owner_id', '${phase === "documents" ? "received" : "accepted"}' from public.document_requests where id = ${statements} returning id`,
  );
  if (phase === "documents") return link;

  // what a client is asked never changes (document_requests_guard), so the data-sharing box naming the lenders replaces the seeded one
  const ids = [l[HARBOR], l[BAYVIEW], l[PINECREST]];
  const scope = JSON.stringify({ lender_ids: ids, lender_names: [HARBOR, BAYVIEW, PINECREST], data_classes: ["Bank statements", "Application"] });
  const [named] = localQuery<{ id: number }>(
    `with gone as (delete from public.document_requests where id = ${sharing} returning client_id, link_id, title, authorization_kind, text_id)
     insert into public.document_requests (client_id, link_id, kind, position, title, authorization_kind, text_id, scope) select client_id, link_id, 'authorization', 2, title, authorization_kind, text_id, '${scope}' from gone returning id`,
  );
  const context = await browser.newContext();
  const agreed = await context.request.post(`/d/${link.token}/authorizations`, { data: { requestIds: [named!.id, texts], accepted: true } });
  expect(await agreed.json()).toEqual({ agreed: [named!.id, texts], failed: [] });
  await context.close();
  localQuery(`update public.document_requests set status = 'accepted' where id = ${statements} returning id`);
  const submission = (lender: number, status: string) =>
    localQuery<{ id: number }>(
      `insert into public.submissions (client_id, opportunity_id, lender_id, product, authorization_ids, status, submitted_at) values (${clientId}, ${deal}, ${lender}, 'Merchant cash advance', '{}', '${status}', now() - interval '5 days') returning id`,
    )[0]!.id;
  const stage = (key: string, status = "open") =>
    localQuery(
      `update public.opportunities o set stage_id = s.id, status = '${status}' from public.pipeline_stages s join public.pipelines p on p.id = s.pipeline_id where o.id = ${deal} and p.client_id = o.client_id and p.key = 'business_funding' and s.key = '${key}' and set_config('trifecta.marking_funded', 'on', true) = 'on' returning o.id`,
    );
  const harbor = submission(l[HARBOR]!, phase === "lenders" ? "submitted" : "offer");
  const bayview = submission(l[BAYVIEW]!, "stips_requested");
  // Bayview asks the client for a voided check, due in 3 days, on the same link (§14.3)
  const [stip] = localQuery<{ id: number }>(
    `insert into public.submission_stips (client_id, submission_id, title, status, due_on) values (${clientId}, ${bayview}, 'A voided business check', 'asked_of_client', current_date + 3) returning id`,
  );
  localQuery(
    `insert into public.document_requests (client_id, link_id, kind, position, title, class, item_key, stip_id) select client_id, link_id, 'stip', 5, 'A voided business check', 'business_document', 'voided_check', ${stip!.id} from public.document_requests where id = ${statements} returning id`,
  );
  if (phase === "lenders" || phase === "lost") {
    stage("submitted");
    if (phase === "lost") stage("changed_mind", "lost");
    return link;
  }
  const pinecrest = submission(l[PINECREST]!, "offer");
  const [harborOffer, pinecrestOffer] = localQuery<{ id: number }>(
    // Task F1-10 (C445): Harbor states F1-2b's figures as numbers too, beside its words; Pinecrest states words only
    `insert into public.offers (client_id, opportunity_id, submission_id, amount_cents, net_disbursed_cents, total_repayment_cents, payment_cents, payment_frequency, term_months, rate_text, expires_on, published_at,
                                lender_fees_cents, fees_text, payoff_cents, factor_rate, apr_bp, apr_basis, holdback_bp, holdback_text, term_text) values
      (${clientId}, ${deal}, ${harbor}, 6000000, 5040000, 8100000, 56571, 'each business day', 7, '1.32 factor', current_date + 6, now() - interval '1 day',
       120000, 'Origination fee, 2% of the amount', 840000, 1.32, 4599, 'estimate', 1200, '12% of daily card sales', 'About 7 months'),
      (${clientId}, ${deal}, ${pinecrest}, 5000000, 4900000, 5798950, 111518, 'each week', 12, '34.1% APR as stated', current_date + 10, now() - interval '1 day',
       null, null, null, null, null, null, null, null, null) returning id`,
  );
  if (phase === "offers") {
    stage("decisions_in");
    return link;
  }
  // the client chooses Harbor and turns Pinecrest down on the link, through its own route; Harbor funds
  const choosing = await browser.newContext();
  for (const [offer, choice] of [[harborOffer!.id, "accepted"], [pinecrestOffer!.id, "declined"]] as const) {
    const chose = await choosing.request.post(`/d/${link.token}/offers`, { data: { offerId: offer, action: "choose", choice } });
    expect(chose.ok(), `${choice} ${offer}`).toBe(true);
  }
  await choosing.close();
  localQuery(`update public.submissions set status = 'funded' where id = ${harbor} returning id`);
  localQuery(`update public.opportunities set custom = custom || jsonb_build_object('funded_on', (now() at time zone 'America/Chicago')::date::text) where id = ${deal} returning id`);
  stage("funded", "won");
  return link;
}
