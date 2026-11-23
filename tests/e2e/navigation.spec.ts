import { expect, type Page, test } from "@playwright/test";
import { APP_URL } from "./app-url";
import { axe, hydrated, localQuery, loginWithMfa, owner, openConnection } from "./helpers";
import { expectColor } from "./helpers/color";
import { createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, superuser } from "./users";

// Task 96 ("Find your way", build plan acceptance tests 1–7): the menu by job, Find anything (Ctrl K), Home with Getting started, page
// headers and the Settings home. One HVAC client of its own (a contact and a deal named for the search), one funding client for its
// settings pages, and a staff member for "Hide for now" being per user.
const CLIENT = "E2E Find Your Way";
const FUNDING = "E2E Find Your Way Funding";
const staffEmail = "e2e-nav-staff@example.com";
let clientId = 0;
let fundingId = 0;
let staff = { email: staffEmail, password: "", totpSecret: "" };
// localQuery answers rows: every statement here returns one
const sql = (text: string) => localQuery(`${text} returning 1 as done`);

const steps = (page: Page) => page.getByRole("region", { name: /ready to run on its own$/ }).getByRole("listitem");
const current = (page: Page) => page.getByRole("region", { name: /ready to run on its own$/ }).locator('li[aria-current="step"]');

test.describe.serial("find your way", () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(`${CLIENT} renamed`); // QF-1 re-review m2: a run stopped mid-rename leaves it behind
    await deleteClientsNamed(FUNDING);
    clientId = await createPackClient(owner(), CLIENT, "hvac");
    fundingId = await createPackClient(owner(), FUNDING, "funding");
    // the business details are in, and one contact: texting is the next step
    sql(`update public.locations set phone = '+13125550199', address = '1 Main St, Chicago, IL' where client_id = ${clientId}`);
    sql(`insert into public.contacts (client_id, first_name, last_name, phone) values (${clientId}, 'Marcus', 'Lindqvist', '+13125550100')`);
    sql(
      `insert into public.opportunities (client_id, pipeline_id, stage_id, name, value_cents)
       select s.client_id, s.pipeline_id, s.id, 'Marcus web lead', 0 from public.pipeline_stages s where s.client_id = ${clientId} order by s.pipeline_id, s.position limit 1`,
    );
    const made = await createMember(staffEmail, { role: "staff", clientIds: [clientId] });
    staff = { email: staffEmail, password: made.password, totpSecret: await enrollTotp(staffEmail, made.password) };
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(`${CLIENT} renamed`);
    await deleteClientsNamed(FUNDING);
    await deleteUserByEmail(staffEmail);
  });

  test("the client menu holds the client's jobs only; agency items show at agency level by role", async ({ page }) => {
    await loginWithMfa(page);
    await page.goto(`/clients/${clientId}`);
    const nav = page.getByRole("navigation", { name: "Main" });
    for (const [group, links] of [
      ["Customers", ["Contacts", "Deals", "Calendar", "Conversations", "Reviews"]], // Conversations (Ruling EN260) and the Calendar (EN368 #5) are core
      ["Automate", ["Workflows", "Approvals"]],
      ["Get paid", ["Payments", "Documents"]],
      ["Settings and agency", ["Settings", "Agency HQ"]],
    ] as const) {
      await expect(nav.getByRole("list", { name: group }).getByRole("link")).toHaveText([...links]);
    }
    for (const name of ["Plans and prices", "Team", "Audit log", "State rules", "Site opt-outs", "Incidents", "Funding HQ"]) await expect(nav.getByRole("link", { name, exact: true })).toHaveCount(0);
    // Reviews has a menu home now
    await nav.getByRole("link", { name: "Reviews", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/reviews$`));
    await expect(nav.getByRole("link", { name: "Reviews", exact: true })).toHaveAttribute("aria-current", "page");
    // a funding client has its own group
    await page.goto(`/clients/${fundingId}`);
    await expect(nav.getByRole("list", { name: "Funding" }).getByRole("link", { name: "Funding HQ", exact: true })).toBeVisible();
    // Agency HQ leaves the client: the agency's menu, by role (the suite's owner sees every item)
    await nav.getByRole("link", { name: "Agency HQ", exact: true }).click();
    await expect(page).toHaveURL(/\/hq$/);
    await expect(nav.getByRole("list", { name: "Run the agency" }).getByRole("link")).toHaveText(["Plans and prices", "Team", "Industry packs"]);
    await expect(nav.getByRole("list", { name: "Records and compliance" }).getByRole("link")).toHaveText(["Audit log", "State rules", "Site opt-outs", "Incidents"]); // Audit Task 8: Site opt-outs
  });

  test("staff at agency level see no admin items", async ({ page }) => {
    await loginWithMfa(page, staff);
    await page.goto("/tasks");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Industry packs", exact: true })).toBeVisible();
    for (const name of ["Plans and prices", "Team", "Audit log", "State rules", "Site opt-outs", "Incidents"]) await expect(nav.getByRole("link", { name, exact: true })).toHaveCount(0);
  });

  // QA-1 G1 (C6): an old link, a typed address or a colleague's link to a client the staff member is not assigned to
  test("QA-1 G1: staff on a client they cannot see get the agency menu and a page that says they have no access and who to ask", async ({ page }) => {
    await loginWithMfa(page, staff);
    const nav = page.getByRole("navigation", { name: "Main" });
    const header = page.locator('[data-slot="page-header"]');
    const noAccess = async (path: string) => {
      await expect(header.getByRole("heading", { level: 1 }), path).toHaveText("We could not find that page");
      // fix round 1, M1: also true of a deleted client, which owners cannot see either
      await expect(header.locator("h1 + p"), path).toHaveText("You do not have access to this client, or it was deleted. Ask an owner or admin of your agency.");
      for (const name of ["Home", "Contacts", "Deals", "Funding HQ", "Settings"]) await expect(nav.getByRole("link", { name, exact: true }), `${path}: ${name}`).toHaveCount(0);
      await expect(nav.getByRole("link", { name: "Clients", exact: true }), path).toBeVisible(); // the agency menu
      await expect(page.getByRole("main").getByRole("link", { name: "Agency HQ", exact: true })).toHaveAttribute("href", "/hq");
      await expect(page.getByRole("main").getByRole("link", { name: "Clients", exact: true })).toHaveAttribute("href", "/clients");
    };
    // the address opened as a page: the list came with it
    for (const path of [`/clients/${fundingId}`, `/clients/${fundingId}/contacts`]) {
      const answer = await page.goto(path);
      expect(answer?.status(), path).toBe(404);
      await noAccess(path);
    }
    await axe(page);
    // followed inside the app: the list is the one the earlier page came with, so the one refresh decides, then the agency menu shows
    await page.goto(`/clients/${clientId}`);
    await hydrated(page);
    await page.evaluate((to) => (window as unknown as { next: { router: { push(href: string): void } } }).next.router.push(to), `/clients/${fundingId}/pipelines`);
    await expect(page).toHaveURL(new RegExp(`/clients/${fundingId}/pipelines$`));
    await noAccess("after a link inside the app");
    // fix round 1, M3(b): back to the staff member's own client, a refresh of its page that brings a new list (the client renamed, so the
    // switcher shows when it came), then the same link again: that list was read for the other address, so the one refresh is asked again
    await page.evaluate((to) => (window as unknown as { next: { router: { push(href: string): void } } }).next.router.push(to), `/clients/${clientId}`);
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}$`));
    await expect(nav.getByRole("link", { name: "Contacts", exact: true })).toBeVisible();
    sql(`update public.clients set name = '${CLIENT} renamed' where id = ${clientId}`);
    try {
      await page.evaluate(() => (window as unknown as { next: { router: { refresh(): void } } }).next.router.refresh());
      await expect(page.getByRole("button", { name: `Switch client. Current client: ${CLIENT} renamed` })).toBeVisible();
      await page.evaluate((to) => (window as unknown as { next: { router: { push(href: string): void } } }).next.router.push(to), `/clients/${fundingId}/contacts`);
      await expect(page).toHaveURL(new RegExp(`/clients/${fundingId}/contacts$`));
      await noAccess("a second link after a refresh");
    } finally {
      sql(`update public.clients set name = '${CLIENT}' where id = ${clientId}`);
    }
    // a client the staff member can see keeps its own menu on a page that is not there
    await page.goto(`/clients/${clientId}/contacts/999999999`);
    await expect(header.getByRole("heading", { level: 1 })).toHaveText("We could not find that page");
    await expect(header.locator("h1 + p")).toHaveText("The link may be old or mistyped, or what it opened was deleted.");
    await expect(nav.getByRole("link", { name: "Contacts", exact: true })).toBeVisible();
  });

  // QF-1 re-review m1: while the shell read fails, the client list is unknown and the sidebar asks for one refresh. Both sidebars (the rail and
  // the phone sheet's) are on the page at all times: they ask once together, not once each.
  test("QF-1 m1: a failed shell read asks for one refresh, however many sidebars are on the page", async ({ page }) => {
    await loginWithMfa(page);
    const path = `/clients/${clientId}/contacts`;
    const refreshes: string[] = [];
    page.on("request", (request) => {
      const headers = request.headers();
      if (headers.rsc === "1" && !headers["next-router-prefetch"] && new URL(request.url()).pathname === path) refreshes.push(request.url());
    });
    superuser("revoke execute on function public.app_shell() from authenticated"); // the shell read fails (getShell answers null)
    try {
      await page.goto(path);
      await hydrated(page);
      await page.waitForTimeout(3_000); // the refreshes the sidebars ask for, and their answers
      await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Contacts", exact: true })).toBeVisible(); // the client's menu stays
    } finally {
      superuser("grant execute on function public.app_shell() to authenticated");
    }
    expect(refreshes).toHaveLength(1);
  });

  // QA-1 G2 (C16): the app's own page not found, inside the shell and in the theme the user chose; the root one, with the logo, outside it
  test("QA-1 G2: a page that is not there says so in the app's words, inside the shell, in light and dark; outside the shell with the logo", async ({ page, context }) => {
    await loginWithMfa(page);
    const header = page.locator('[data-slot="page-header"]');
    for (const theme of ["light", "dark"] as const) {
      await context.addCookies([{ name: "theme", value: theme, url: APP_URL }]);
      await page.goto(`/clients/${clientId}/contacts/999999999`); // a 200: the contact page's loading state streams before its 404
      await expect(header.getByRole("heading", { level: 1 })).toHaveText("We could not find that page");
      await expect(header.locator("h1 + p")).toHaveText("The link may be old or mistyped, or what it opened was deleted.");
      await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Contacts", exact: true })).toBeVisible(); // the shell is there
      await expect(page.getByRole("main").getByRole("link", { name: "Agency HQ", exact: true })).toBeVisible();
      await expect(page.getByRole("main").getByRole("link", { name: "Clients", exact: true })).toBeVisible();
      await expectColor(page.locator("body"), "background-color", theme === "dark" ? "oklch(0.165 0.026 263)" : "oklch(0.982 0.004 260)");
      await axe(page);
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${theme} at 390`).toBe(true);
      await axe(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      // outside the shell: an address no page answers, and a partner link that is not one
      for (const path of ["/no-such-page", "/partners/no-such-partner"]) {
        const outside = await page.goto(path);
        expect(outside?.status(), path).toBe(404);
        await expect(page.getByRole("heading", { level: 1 }), path).toHaveText("We could not find that page");
        await expect(page.getByText("The link may be old or mistyped. Ask whoever sent it for a new one.")).toBeVisible();
        await expect(page.locator('img[alt="Trifecta"]:visible')).toHaveCount(1);
        await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
        if (path === "/no-such-page") await expect(page).toHaveTitle("Page not found · Trifecta"); // a partner link keeps its layout's title
        // a partner link's page sits in the public pages' wrapper, which is always light (src/app/(public)/layout.tsx); the logo follows
        const dark = theme === "dark" && path === "/no-such-page";
        await expectColor(page.locator("body"), "background-color", dark ? "oklch(0.165 0.026 263)" : "oklch(0.982 0.004 260)");
        await expect(page.locator('img[alt="Trifecta"]:visible'), path).toHaveAttribute("src", dark ? /logo-horizontal-white/ : /logo-horizontal-dark/);
        await axe(page);
      }
    }
  });

  // QA-1 G3 and G19 (C488): the funding client's menu is the tallest; on a short page at laptop sizes and in the icon rail
  test("QA-1 G3, G19: Settings and Agency HQ stay in view, the ink column reaches the page's end, and the menu's scrollbar is thin and inked", async ({ page }) => {
    await loginWithMfa(page);
    const nav = page.getByRole("navigation", { name: "Main" });
    for (const [width, height] of [[1366, 768], [1440, 900], [1280, 720], [1024, 768]] as const) {
      const size = `${width}x${height}`;
      await page.setViewportSize({ width, height });
      await page.goto(`/clients/${fundingId}/reviews`);
      await hydrated(page);
      for (const name of ["Settings", "Agency HQ"]) await expect(nav.getByRole("link", { name, exact: true }), `${size}: ${name}`).toBeInViewport({ ratio: 1 });
      // scrolled to the page's end, the aside's ink reaches it: no light strip under the column
      const strip = await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
        return Math.round(document.documentElement.getBoundingClientRect().bottom - document.querySelector("aside")!.getBoundingClientRect().bottom);
      });
      expect(strip, `${size}: light strip under the sidebar`).toBeLessThanOrEqual(0);
      // the part of the menu that scrolls: a thin scrollbar in the sidebar's colours, never the browser's default one
      const bar = await nav.evaluate((element) => {
        const scroller = [element, ...element.querySelectorAll("*")].find((e) => getComputedStyle(e).overflowY === "auto")!;
        const style = getComputedStyle(scroller);
        return { width: style.scrollbarWidth, color: style.scrollbarColor };
      });
      expect(bar.width, size).toBe("thin");
      expect(bar.color, size).not.toBe("auto");
      // fix round 1, I2: the thumb is a control the page styles, so it stands out from the ink by at least 3:1 (WCAG 1.4.11)
      const contrast = await nav.evaluate((element) => {
        const scroller = [element, ...element.querySelectorAll("*")].find((e) => getComputedStyle(e).overflowY === "auto")!;
        const thumb = /^([a-z-]+\([^)]*\)|#[0-9a-f]+|[a-z]+)/i.exec(getComputedStyle(scroller).scrollbarColor)![1]!;
        const ink = getComputedStyle(element.parentElement!).backgroundColor;
        const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
        const luminance = (color: string) => {
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = color;
          context.fillRect(0, 0, 1, 1);
          const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data).map((c) => {
            const v = c / 255;
            return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
        };
        const [a, b] = [luminance(thumb), luminance(ink)];
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      });
      expect(contrast, `${size}: the scrollbar thumb against the ink`).toBeGreaterThanOrEqual(3);
    }
  });

  // fix round 1, M4: a name with no letter has no monogram, so the switcher's tile shows the building icon, never an empty tile
  test("QA-1 M4: a client whose name has no letter shows the building icon in the switcher", async ({ page }) => {
    const name = "360 247";
    await deleteClientsNamed(name);
    const id = await createPackClient(owner(), name, "hvac");
    try {
      await loginWithMfa(page);
      await page.goto(`/clients/${id}`);
      const tile = page.getByRole("button", { name: `Switch client. Current client: ${name}` }).locator('[data-slot="client-monogram"]');
      await expect(tile.locator("svg")).toHaveCount(1);
    } finally {
      await deleteClientsNamed(name);
    }
  });

  // QA-1 A12: at 390 the settings menu folds into "All settings", so each page names itself first
  test("QA-1 A12: every client Settings page starts with its menu name as its heading", async ({ page }) => {
    await loginWithMfa(page);
    for (const [id, slug, title] of [
      [clientId, "plan", "Plan"],
      [clientId, "access", "Access"],
      [clientId, "billing", "Billing"],
      [clientId, "payments", "Payment settings"],
      [fundingId, "authorizations", "Authorizations"],
      [fundingId, "vault-log", "Vault log"],
      [fundingId, "registrations", "State registrations"],
    ] as const) {
      await page.goto(`/clients/${id}/settings/${slug}`);
      const first = page.getByRole("main").getByRole("heading", { level: 2 }).first();
      await expect(first, slug).toHaveText(title);
      // fix round 1, I1: the heading is the name the page has in Settings' own menu
      await expect(page.getByRole("navigation", { name: "Settings pages" }).locator('[aria-current="page"]'), slug).toHaveText(title);
      await expect(page.getByRole("main").locator("h2 + p").first(), slug).not.toBeEmpty(); // then its one line
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/clients/${fundingId}/settings/vault-log`);
    await expect(page.getByRole("main").getByRole("heading", { level: 2 }).first()).toBeInViewport();
  });

  test("Find anything: Ctrl K, a contact, a deal and a thing to do; the text only ever in a POST body", async ({ page }) => {
    await loginWithMfa(page);
    await page.goto(`/clients/${clientId}/contacts`);
    await hydrated(page);
    const requests: { url: string; method: string; body: string }[] = [];
    page.on("request", (request) => requests.push({ url: request.url(), method: request.method(), body: request.postData() ?? "" }));

    const dialog = page.getByRole("dialog", { name: "Find anything" });
    // the shortcut listens once the page's scripts have run
    await expect(async () => {
      await page.keyboard.press("Control+k");
      await expect(dialog).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10_000 });
    const box = dialog.getByRole("combobox", { name: "Find a contact, deal, workflow, page or action" });
    await expect(box).toBeFocused();
    await box.fill("mar");
    const results = dialog.getByRole("listbox", { name: "Results" });
    await expect(results.getByRole("group", { name: "Contacts" }).getByRole("option", { name: /Marcus Lindqvist/ })).toBeVisible();
    await expect(results.getByRole("group", { name: "Deals" }).getByRole("option", { name: /Marcus web lead/ })).toBeVisible();
    // UI-1 (EN858): the things to do are filtered by the words too, so "mar" offers none of them
    await expect(results.getByRole("group", { name: "Do something" })).toHaveCount(0);
    // the first option is the active one; Enter opens the contact
    await expect(box).toHaveAttribute("aria-activedescendant", (await results.getByRole("option").first().getAttribute("id"))!);
    await expect(results.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/contacts/\\d+$`));
    await expect(page.getByRole("heading", { level: 1, name: "Marcus Lindqvist" })).toBeVisible();

    // ruling 48: the term travels in a POST body, never in an address
    for (const request of requests) expect(new URL(request.url).search, request.url).not.toMatch(/mar/i);
    expect(requests.some((request) => request.method === "POST" && request.body.includes("mar"))).toBe(true);

    // Esc closes it, and the focus goes back to the box that opened it
    const trigger = page.getByRole("button", { name: /^Find a contact, deal, workflow or page/ });
    await trigger.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    // "/" opens it when the focus is not in a field
    await page.getByRole("heading", { level: 1 }).click();
    await page.keyboard.press("/");
    await expect(dialog).toBeVisible();
    await box.fill("tags");
    await expect(results.getByRole("option", { name: /^Tags Settings · Sales setup/ })).toBeVisible();
    // UI-1: a word that names a thing to do offers it, and only it
    await box.fill("workflow");
    await expect(results.getByRole("group", { name: "Do something" }).getByRole("option")).toHaveText([/^New workflow/]);
    // fix round 1 (EN860, I2): the words people type for a thing to do find it, and it is the first option
    await box.fill("add contact");
    await expect(results.getByRole("option")).toHaveCount(1);
    await expect(results.getByRole("option").first()).toContainText("Add a contact");
    await page.keyboard.press("Escape");
  });

  // UI-1 (EN858), fix round 1 (EN860, I3, I4, M5): with nothing saved, a funding client's whole menu shows without scrolling on a real
  // 1366x768 laptop page (1366x650): every named group folded but the one holding the page (on Home, the first); a group folds and opens
  // with its heading and the choice is kept across pages, reloads and the phone's menu; the group holding the page opens on arrival
  // whatever was saved, and folds for that view only; every target stays at least 24 px
  test("the menu fits a 1366x650 laptop page; its groups fold, remember it, and open where the page is", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 650 });
    await loginWithMfa(page);
    await page.context().clearCookies({ name: "nav-groups" });
    await page.goto(`/clients/${fundingId}`);
    await hydrated(page);
    const nav = page.getByRole("navigation", { name: "Main" });
    const scrolls = () => nav.evaluate((el) => (el.firstElementChild as HTMLElement).scrollHeight > (el.firstElementChild as HTMLElement).clientHeight);
    const group = (name: string) => nav.getByRole("button", { name: new RegExp(`^${name}`) });
    const expanded = async () => Object.fromEntries(await Promise.all(["Funding", "Customers", "Automate", "Get paid"].map(async (name) => [name, await group(name).getAttribute("aria-expanded")])));
    const visit = async (path: string) => {
      await page.goto(`/clients/${fundingId}${path}`);
      await hydrated(page);
    };
    expect(await scrolls()).toBe(false);
    expect(await expanded()).toEqual({ Funding: "true", Customers: "false", Automate: "false", "Get paid": "false" });
    await expect(nav.getByRole("link", { name: "Agency HQ", exact: true })).toBeInViewport();
    const smallest = await nav.evaluate((el) => Math.min(...[...el.querySelectorAll("a, button")].map((a) => a.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => Math.min(r.width, r.height))));
    expect(smallest).toBeGreaterThanOrEqual(24);
    await axe(page);
    // the group holding the page is the open one, and the menu still fits
    await visit("/contacts");
    expect(await expanded()).toEqual({ Funding: "false", Customers: "true", Automate: "false", "Get paid": "false" });
    expect(await scrolls()).toBe(false);
    // folded here, Customers stays folded on Home; it opens again on arrival at another of its pages
    await group("Customers").click();
    await expect(group("Customers")).toHaveAttribute("aria-expanded", "false");
    await expect(nav.getByRole("link", { name: "Contacts", exact: true })).toBeHidden();
    await visit("/pipelines");
    await expect(group("Customers")).toHaveAttribute("aria-expanded", "true");
    await expect(nav.getByRole("link", { name: "Deals", exact: true })).toHaveAttribute("aria-current", "page");
    await visit("");
    await expect(group("Customers")).toHaveAttribute("aria-expanded", "false");
    // fix round 2 (EN862, N1): folded on its own page, then away and back inside the app, the holding group opens on arrival again
    await visit("/contacts");
    await group("Customers").click();
    await expect(group("Customers")).toHaveAttribute("aria-expanded", "false");
    await nav.getByRole("link", { name: "Home", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/clients/${fundingId}$`));
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/clients/${fundingId}/contacts$`));
    await expect(group("Customers")).toHaveAttribute("aria-expanded", "true");
    await expect(nav.getByRole("link", { name: "Contacts", exact: true })).toHaveAttribute("aria-current", "page");
    await visit("");
    // opened on Home, Automate stays open on other pages and after a reload
    await group("Automate").click();
    await visit("/contacts");
    await page.reload();
    await hydrated(page);
    expect(await expanded()).toEqual({ Funding: "false", Customers: "true", Automate: "true", "Get paid": "false" }); // Funding: nothing saved
    // one fold state for the sidebar and the phone's menu
    await group("Automate").click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: /^Open navigation/ }).click();
    const sheet = page.getByRole("dialog", { name: "Navigation" });
    await expect(sheet.getByRole("button", { name: /^Automate/ })).toHaveAttribute("aria-expanded", "false");
    await sheet.getByRole("button", { name: /^Get paid/ }).click();
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1366, height: 650 });
    await expect(group("Get paid")).toHaveAttribute("aria-expanded", "true");
    // the HVAC client's shorter menu and the agency's start open, and fit too
    await page.context().clearCookies({ name: "nav-groups" });
    for (const path of [`/clients/${clientId}`, "/hq"]) {
      await page.goto(path);
      await hydrated(page);
      expect(await scrolls(), path).toBe(false);
      await expect(nav.getByRole("button", { expanded: false }), path).toHaveCount(0);
    }
  });

  test("at 390 px the bar names the client in full; My tasks, the alerts and the account are in the menu sheet", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWithMfa(page);
    await page.goto(`/clients/${clientId}`);
    await hydrated(page);
    const bar = page.getByRole("banner");
    const name = bar.locator('[data-slot="bar-client"]');
    await expect(name).toHaveText(CLIENT);
    expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true); // the whole name, never cut off
    await expect(bar.getByRole("button", { name: "Find anything", exact: true })).toBeVisible();
    for (const name of [/^My tasks/, /^Alerts/]) await expect(bar.getByRole(name.source.includes("tasks") ? "link" : "button", { name })).toHaveCount(0);
    await page.getByRole("button", { name: "Open navigation" }).click();
    const sheet = page.getByRole("dialog", { name: "Navigation" });
    await expect(sheet.getByRole("link", { name: /^My tasks/ })).toBeVisible();
    await expect(sheet.getByRole("button", { name: /^Alerts/ })).toBeVisible();
    await sheet.getByRole("button", { name: /e2e-owner/ }).click(); // the account menu opens inside the sheet
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
    await axe(page);
  });

  test("Find anything works at 390 px, full screen, and passes axe", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWithMfa(page);
    await page.goto(`/clients/${clientId}`);
    await hydrated(page);
    await page.getByRole("button", { name: "Find anything", exact: true }).first().click();
    const dialog = page.getByRole("dialog", { name: "Find anything" });
    await expect(dialog).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box?.width).toBe(390);
    // a phone's close control says Close and is a 44 px target (review M10)
    const closeBox = await dialog.getByRole("button", { name: "Close (Esc)" }).boundingBox();
    expect(closeBox!.height).toBeGreaterThanOrEqual(44);
    expect(await dialog.getByRole("button", { name: "Close (Esc)" }).innerText()).toBe("Close"); // the words on screen
    await dialog.getByRole("combobox").fill("marcus");
    await expect(dialog.getByRole("option", { name: /Marcus Lindqvist/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axe(page);
  });

  test("Getting started reflects the client's own data and goes when done; Hide for now is for that user only", async ({ page, browser }) => {
    await loginWithMfa(page);
    await page.goto(`/clients/${clientId}`);
    await expect(steps(page)).toHaveCount(5);
    await expect(current(page)).toContainText("Set up texting"); // details and contacts are in, texting is not
    await expect(steps(page).first()).toContainText("Done: Add your business details");
    await expect(current(page).getByRole("link", { name: "Set up texting" })).toHaveAttribute("href", `/clients/${clientId}/settings/connections`);
    await axe(page);

    // a texting connection is saved: step 3 is done and choosing a sender is next
    sql(`insert into public.connections (client_id, provider, status) values (${clientId}, 'twilio', 'connected')`);
    await page.reload();
    await expect(steps(page).nth(2)).toContainText("Done: Set up texting");
    await expect(current(page)).toContainText("Choose who emails come from");

    // the staff member hides it; the owner still sees it
    const other = await browser.newContext();
    const staffPage = await other.newPage();
    await loginWithMfa(staffPage, staff);
    await staffPage.goto(`/clients/${clientId}`);
    await hydrated(staffPage);
    await staffPage.getByRole("button", { name: "Hide for now" }).click();
    await expect(staffPage.getByRole("region", { name: /ready to run on its own$/ })).toHaveCount(0);
    await staffPage.reload();
    await expect(staffPage.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(staffPage.getByRole("region", { name: /ready to run on its own$/ })).toHaveCount(0); // it stays hidden after a reload
    await page.reload();
    await expect(steps(page)).toHaveCount(5); // only for the person who hid it
    // the staff member brings it back (review M8)
    await hydrated(staffPage);
    await staffPage.getByRole("button", { name: "Show the checklist" }).click();
    await expect(staffPage.getByRole("region", { name: /ready to run on its own$/ })).toBeVisible();
    await other.close();
    // Deals waiting on you opens your own open deals (review M7)
    await expect(page.getByRole("region", { name: "Today", exact: true }).getByRole("link", { name: /^Deals waiting on you/ })).toHaveAttribute("href", `/clients/${clientId}/pipelines?mine=1`);

    // all five done: the card is gone, and Today sits beside what is due
    sql(`insert into public.connections (client_id, provider, status, account_ref) values (${clientId}, 'resend', 'connected', 'hello@example.com')`);
    sql(`insert into public.messaging_settings (client_id, email_provider) values (${clientId}, 'resend') on conflict (client_id) do update set email_provider = 'resend'`);
    sql(`insert into public.workflows (client_id, name, draft, enabled, enabled_at) values (${clientId}, 'E2E switched on', '{}', true, now())`);
    await page.reload();
    await expect(page.getByRole("region", { name: "Today", exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: /ready to run on its own$/ })).toHaveCount(0);
  });

  test("every listed page has one h1, one sentence and its action; back links name the parent", async ({ page }) => {
    await loginWithMfa(page);
    for (const [path, title, action] of [
      [`/clients/${clientId}/contacts`, "Contacts", "Add contact"],
      [`/clients/${clientId}/pipelines`, "Deals", null],
      [`/clients/${clientId}/invoices`, "Payments", "Export CSV"],
      [`/clients/${clientId}/documents`, "Documents", "Templates"],
      [`/clients/${clientId}/reviews`, "Reviews", null],
      [`/clients/${clientId}/settings`, "Settings", null],
      ["/hq", "Agency HQ", null],
      ["/clients", "Clients", "New client"],
      ["/tasks", "My tasks", null],
    ] as const) {
      await page.goto(path);
      const header = page.locator('[data-slot="page-header"]');
      await expect(page.getByRole("heading", { level: 1 }), path).toHaveText(title);
      await expect(header.locator("p").first(), path).not.toBeEmpty();
      if (action) await expect(header.getByRole("link", { name: action }), path).toBeVisible();
    }
    await page.goto(`/clients/${clientId}/contacts`);
    await page.getByRole("main").getByRole("link", { name: "Marcus Lindqvist" }).first().click();
    const back = page.getByRole("link", { name: "Back to Contacts" });
    await expect(back).toHaveText("Contacts");
    await back.click();
    await expect(page).toHaveURL(new RegExp(`/clients/${clientId}/contacts$`));
  });

  test("the Settings home lists the groups, every old settings address still opens, and Connect opens the credential form", async ({ page }) => {
    test.setTimeout(120_000); // twenty pages
    await loginWithMfa(page);
    await page.goto(`/clients/${clientId}/settings`);
    await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText([
      "Business",
      "Sales setup",
      "Messages and connections",
      "AI", // AIO-1 B3, B4: Settings, AI (src/lib/nav.ts SETTINGS_GROUPS)
      "Receptionist", // Task RXc-1
      "Payments",
      "Team and access",
      "Plan and billing",
      "Import and sync",
    ]);
    await axe(page);
    const hvac = ["locations", "business-hours", "closed-days", "calendars", "my-availability", "my-alerts", "my-calendar", "pipelines", "fields", "tags", "scoring", "connections", "phone-numbers", "saved-replies", "ai-replies", "my-calls", "receptionist-knowledge", "payments", "access", "plan", "billing", "ghl", "sync"];
    const funding = ["registrations", "authorizations", "vault-log"]; // FX-0: no Fees page, each client's fee is set in its fee consent
    for (const [id, slugs] of [[clientId, hvac], [fundingId, funding]] as const) {
      for (const slug of slugs) {
        const response = await page.goto(`/clients/${id}/settings/${slug}`);
        expect(response?.status(), slug).toBe(200);
        await expect(page.getByRole("navigation", { name: "Settings pages" }).getByRole("link", { name: /./ }).and(page.locator('[aria-current="page"]')), slug).toHaveCount(1);
      }
    }
    await page.goto(`/clients/${clientId}/settings/connections`);
    await hydrated(page);
    const resend = page.getByRole("list", { name: "Connections" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Resend email", exact: true }) });
    await expect(page.getByLabel("Account SID")).toBeHidden(); // no credential field shows until it is asked for
    await expect(page.getByLabel("Transaction Key")).toBeHidden();
    const twilio = page.getByRole("list", { name: "Connections" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Twilio texting", exact: true }) });
    await openConnection(twilio);
    await expect(twilio.getByLabel("Account SID")).toBeVisible();
    await expect(resend.getByLabel("API key")).toBeHidden();
    await axe(page);
  });

  // Task 98-1d (audit S2): every agency page opens with the shared page header (title, one sentence, the primary action on the right);
  // with Industry packs, a pack's page and HQ, none scrolls sideways at 390 px, and axe passes at both widths.
  test("agency pages: a page header each, no sideways scroll at 390 px, axe at 1440 and 390", async ({ page }) => {
    test.setTimeout(240_000);
    await loginWithMfa(page);
    const hvac = localQuery<{ version: number }>("select max(version) as version from public.packs where key = 'hvac'")[0]!.version;
    const pages: [string, string, string | null][] = [
      ["/agency/team", "Team", "Invite member"],
      ["/agency/audit", "Audit log", null],
      ["/agency/state-rules", "State rules", "Load the rules from the research"],
      ["/agency/site-optouts", "Site opt-outs", null], // Audit Task 8
      ["/agency/incidents", "Incidents", "Record an incident"],
      ["/agency/offer", "Plans and prices", null],
      ["/alerts", "Alerts", "Mark all read"],
      ["/clients/new", "New client", null],
      ["/packs", "Industry packs", "New client"],
      [`/packs/hvac/${hvac}`, "HVAC", "Use for a new client"],
      ["/hq", "Agency HQ", "New client"],
    ];
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      for (const [path, title, action] of pages) {
        await page.goto(path);
        await hydrated(page);
        const header = page.locator('[data-slot="page-header"]');
        await expect(header.getByRole("heading", { level: 1 }), path).toHaveText(title);
        await expect(header.locator("h1 + p"), path).not.toBeEmpty(); // one sentence on what the page is for
        if (action) await expect(header.getByRole(["Invite member", "Record an incident", "Mark all read"].includes(action) || action.startsWith("Load") ? "button" : "link", { name: action }), path).toBeVisible();
        if (width === 390) expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(390);
        await axe(page);
      }
    }
  });

  // Task 98-2: the daily client pages. Each passes axe at 1440 and 390 and never scrolls sideways at 390; on a phone the top bar says the
  // page's title over the client's name (S11). The contact page's first action is Send a message and Delete is only in ⋮; the deal page
  // shows where the deal is before any form; a board card has no select; Payments has New invoice and its states as chips.
  test("client pages (98-2): headers, phone bar title, no sideways scroll at 390, axe at 1440 and 390", async ({ page }) => {
    test.setTimeout(240_000);
    await loginWithMfa(page);
    const contactId = localQuery<{ id: number }>(`select id from public.contacts where client_id = ${clientId} and first_name = 'Marcus'`)[0]!.id;
    const dealId = localQuery<{ id: number }>(`select id from public.opportunities where client_id = ${clientId} and name = 'Marcus web lead'`)[0]!.id;
    const pages: [string, string][] = [
      [`/clients/${clientId}/contacts`, "Contacts"],
      [`/clients/${clientId}/contacts/${contactId}`, "Marcus Lindqvist"],
      [`/clients/${clientId}/opportunities/${dealId}`, "Marcus web lead"],
      [`/clients/${clientId}/pipelines`, "Deals"],
      [`/clients/${clientId}/invoices`, "Payments"],
    ];
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      for (const [path, title] of pages) {
        await page.goto(path);
        await hydrated(page);
        await expect(page.locator('[data-slot="page-header"]').getByRole("heading", { level: 1 }), path).toHaveText(title);
        if (width === 390) {
          expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(390);
          const bar = page.getByRole("banner");
          await expect(bar.locator('[data-slot="bar-title"]'), path).toHaveText(title);
          await expect(bar.locator('[data-slot="bar-client"]'), path).toHaveText(CLIENT);
        }
        await axe(page);
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(pages[1]![0]);
    await hydrated(page);
    // Task R4b-4: Call shows beside the phone even before calling is set up (pressing it says what is missing); then Send a message
    await expect(page.locator('[data-slot="page-header"]').getByRole("button").first()).toHaveText("Call");
    await expect(page.locator('[data-slot="page-header"]').getByRole("button").nth(1)).toHaveText("Send a message");
    await expect(page.getByRole("button", { name: "Delete contact" })).toHaveCount(0);
    await page.goto(pages[2]![0]);
    await expect(page.getByRole("region", { name: "Where this deal is" })).toContainText(/^Now: /);
    await page.goto(pages[3]![0]);
    await hydrated(page);
    await expect(page.getByRole("region", { name: "New Lead", exact: true }).getByRole("listitem").first().getByRole("combobox")).toHaveCount(0);
    expect(await page.locator("main").innerText()).not.toMatch(/opportunit/i);

    // New deal: a new contact typed in the dialog, the deal saved in this pipeline
    await page.getByRole("button", { name: "New deal" }).click();
    const dialog = page.getByRole("dialog", { name: "New deal" });
    await expect(dialog.getByLabel("Find a contact")).toBeFocused();
    await expect(dialog.getByRole("status").filter({ hasText: /shown\.$/ })).toBeVisible(); // the first contacts are in
    await expect(dialog.getByRole("radio").nth(1)).toHaveAccessibleName("A new contact"); // beside No contact, at the top (98-2 review M-2)
    await dialog.getByRole("radio", { name: "A new contact" }).check();
    await dialog.getByLabel("First name").fill("Nadia");
    await dialog.getByLabel("Last name").fill("Board");
    // 98-2 review M-1: with no deal name, nothing is saved, not even the new contact
    await dialog.getByRole("button", { name: "Add deal" }).click();
    await expect(dialog.getByLabel("Deal name")).toHaveAttribute("aria-invalid", "true");
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.contacts where client_id = ${clientId} and first_name = 'Nadia'`)[0]!.n).toBe(0);
    await dialog.getByLabel("Deal name").fill("Board-made deal");
    await axe(page);
    await dialog.getByRole("button", { name: "Add deal" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("status").filter({ hasText: "Added Board-made deal." })).toBeVisible();
    await expect(page.getByRole("button", { name: "New deal" })).toBeFocused();
    await expect(page.getByRole("region", { name: "New Lead", exact: true }).getByRole("listitem").filter({ hasText: "Board-made deal" })).toContainText("Nadia Board");

    // New invoice on Payments: choose the customer, then the invoice editor opens
    await page.goto(pages[4]![0]);
    await hydrated(page);
    await page.getByRole("button", { name: "New invoice" }).click();
    const pick = page.getByRole("dialog", { name: "New invoice" });
    await pick.getByLabel("Find a contact").fill("Marcus");
    await pick.getByRole("radio", { name: /^Marcus Lindqvist/ }).check();
    await pick.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("dialog", { name: "New invoice" }).getByLabel("Line 1: what it is")).toBeFocused();
    await page.keyboard.press("Escape");
  });

  test("axe: Home and the workflows list", async ({ page }) => {
    await loginWithMfa(page);
    for (const path of [`/clients/${clientId}`, `/clients/${clientId}/workflows`]) {
      await page.goto(path);
      await hydrated(page);
      await axe(page);
    }
  });
});
