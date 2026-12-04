import { createHash, randomBytes } from "node:crypto";
// Shared by the e2e specs: the e2e owner's credentials (written by global setup), the real login and MFA steps, and the admin scripts.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page } from "@playwright/test";
import { renderFeeAgreement } from "../../src/lib/funding/fee-agreement";
import { deleteAuthorizationsSql } from "../integration/db";
import { totp } from "./users";

export type Credentials = { email: string; password: string; totpSecret: string };

export const owner = () => JSON.parse(readFileSync("tests/e2e/.auth/totp.json", "utf8")) as Credentials;

// Task 92-12: the time a wait for a page to arrive gets, where a timeout is the cause. `next dev` renders a page unoptimized, and under a
// full run's load (CPU at 100%) a page's data after a click, a sign-in, or a page made by a heavy server step went past the 5 s an
// assertion gets. Only for a wait on a page load, never on a UI change. 45 s, the navigation budget of the editors and writer configs (EN844:
// a game keeps the CPU at 100% during gates); 20 s ran out there. In the main config the test's timeout (30 s by default) can end it first.
export const PAGE_LOAD_MS = 45_000;
// Broker P0 Task 7: sign-in lands on the funding desk, on New client when there is none yet, and staff on My tasks.
export const LANDING = /\/(clients\/\d+\/funding|clients\/new|tasks)$/;

// Runs one of the real admin scripts against the local database.
export const script = (name: string, ...args: string[]) =>
  execFileSync(process.execPath, ["--import", "tsx", `scripts/${name}.ts`, ...args], { encoding: "utf8" });

// A file the upload tests send, with the PDF magic bytes.
export const PDF = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");

// The page has no WCAG 2.2 AA violations, skipping Next's dev tools; `exclude` names more selectors to leave out.
export async function axe(page: Page, ...exclude: string[]) {
  await expect(page).toHaveTitle(/\S/); // the title arrives with the page's content, after its loading state (Task 99)
  // Task C171 (C168): the settled page only. A scan inside a colour transition reads the colours half-way (a button turning from outline
  // to filled measured 1.07:1), which no person sees. Every running transition or animation that ends is waited for; endless ones
  // (a spinner) are not. The state is read again every 50 ms, for at most 10 s, instead of awaiting each `finished`: a transition on an element
  // inside a <details> that closes reads "finished" while its promise never settles (grant ops journey, stage 2), which hung the scan.
  await page.evaluate(async () => {
    const ending = () => document.getAnimations().filter((a) => a.playState === "running" && a.effect?.getComputedTiming().endTime !== Infinity);
    for (const stop = Date.now() + 10_000; ending().length > 0 && Date.now() < stop; ) await new Promise((r) => setTimeout(r, 50));
  });
  const { violations } = await exclude
    .reduce((builder, selector) => builder.exclude(selector), new AxeBuilder({ page }).exclude("nextjs-portal"))
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  // each violation with the elements it hit and axe's words (for colour-contrast: the colours and the ratio), so a failure names its cause
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target.join(" ")} (${n.failureSummary ?? ""})`).join("; ")}`)).toEqual([]);
}

// Fills the New client form (the page is already on it) and sends it: the client's name, time zone and industry pack (by its label).
export async function fillNewClient(page: Page, name: string, { zone = "America/New_York", pack = "HVAC" }: { zone?: string; pack?: string } = {}) {
  await page.getByLabel("Name (required)", { exact: true }).fill(name);
  await page.getByLabel("Time zone (required)").selectOption(zone);
  await page.getByLabel("Location name (required)").fill("Main office");
  await page.getByLabel("Industry pack (required)").selectOption({ label: pack });
  await page.getByRole("button", { name: "Create client" }).click();
}

// fillNewClient, then waits for the client's Home (QA-1 G4: a new client opens on its setup checklist) and returns the address of its
// contacts page, "/clients/<id>/contacts".
export async function createClientInUi(page: Page, name: string, options?: { zone?: string; pack?: string }): Promise<string> {
  await fillNewClient(page, name, options);
  // a page load (Task 92-12): the client is made with its pack installed (its pipelines, workflows and templates), then its Home loads; at
  // 100% CPU that passed 5 s
  await expect(page).toHaveURL(/\/clients\/\d+$/, { timeout: PAGE_LOAD_MS });
  return `${new URL(page.url()).pathname}/contacts`;
}

// Waits until React has taken over every form and every button on the page. A form filled and sent before that does a plain browser
// submit instead of running its handler, which can put what was typed into the address bar; a button clicked before that does nothing
// (the menus and switches of the app shell are buttons on pages without a form). Call it after each navigation and before the first
// fill or click. A page's loading state (Task 99: a busy region with a hidden "Loading ..." line) must have given way to the page too.
export async function hydrated(page: Page) {
  await page.waitForFunction(() => {
    const live = (element: Element) => Object.keys(element).some((key) => key.startsWith("__reactProps$"));
    const controls = [...document.querySelectorAll("form, button")];
    const loading = document.querySelector('[aria-busy="true"] > p[role="status"]');
    return !loading && controls.length > 0 && controls.every(live);
  });
}

// UI-1 (EN858): a long menu (a funding client's) opens only the group holding the page, or the first; a spec that uses a link in another group
// opens the folded groups first, as a person does. On the icon rail (768 to 1279 px) every group is open and has no button. After hydrated.
export async function openMenu(page: Page) {
  const folded = page.getByRole("navigation", { name: "Main" }).locator('button[aria-expanded="false"]:visible');
  for (let i = 0; i < 12 && (await folded.count()) > 0; i++) await folded.first().click();
  await expect(folded).toHaveCount(0);
}

/**
 * Task ES-2b (item 1): signing on the signer page with JavaScript, through its layer: once the pages with the signer's fields are drawn, a
 * press on each "Sign here" box places the signature there; then Sign and agree, and Sign now in the Finish dialog. (Without JavaScript the
 * form's own button signs at once.)
 */
export async function signAndAgree(page: Page) {
  if ((await page.getByRole("heading", { name: "Your fields on the pages" }).count()) > 0) {
    await expect(page.getByText(/^Page \d+ of \d+$/).first()).toBeVisible({ timeout: PAGE_LOAD_MS });
    const signHere = page.getByRole("button", { name: /^Sign here: / });
    for (let i = 0; i < 100 && (await signHere.count()) > 0; i += 1) await signHere.first().click();
  }
  await page.getByRole("button", { name: "Sign and agree" }).click();
  await page.getByRole("dialog", { name: "Check before you sign" }).getByRole("button", { name: "Sign now" }).click();
}

export async function signIn(page: Page, email: string, password: string) {
  // C172 review M3: a request of this page to the Auth or REST API that got no answer (reset, refused, empty) leaves one line in the run's
  // output, the only trace of a request lost before Kong: method, address without its query, the browser's error; never headers or bodies.
  // Navigation aborts are left out (every page change cancels the alerts poll).
  page.on("requestfailed", (r) => /\/(auth|rest)\/v1\//.test(r.url()) && r.failure()?.errorText !== "net::ERR_ABORTED" && console.log(`requestfailed ${r.method()} ${r.url().split("?")[0]} ${r.failure()?.errorText}`));
  await page.goto("/login");
  await hydrated(page);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function submitCode(page: Page, code: string) {
  await hydrated(page);
  await page.getByLabel("6-digit code").fill(code);
  await page.getByRole("button", { name: /^Verify/ }).click();
}

export async function savePassword(page: Page, password: string) {
  await hydrated(page);
  await page.getByLabel("New password").fill(password);
  await page.getByRole("button", { name: "Save password" }).click();
}

// Password, then the TOTP code: ends on the funding desk (broker P0: a client's Funding HQ, else setup or My tasks) with a full (aal2) session.
// C86: each step's wait is a sign-in, not a UI change: Auth's password hash check (or the code's challenge and verify), then the next
// page, which HQ reads in full.
export async function loginWithMfa(page: Page, { email, password, totpSecret }: Credentials = owner()) {
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/mfa$/, { timeout: PAGE_LOAD_MS });
  await submitCode(page, totp(totpSecret).generate());
  await expect(page).toHaveURL(LANDING, { timeout: PAGE_LOAD_MS });
}

// Runs SQL on the LOCAL database with the Supabase CLI (never a linked one) and returns the rows: for what no API role may read or change,
// such as auth.mfa_amr_claims or private.vault_secrets. Only for SQL a spec writes itself; a write needs `returning`, or the CLI prints
// a command tag instead of rows.
export function localQuery<T>(sql: string): T[] {
  const out = execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "--output-format", "json", sql], {
    encoding: "utf8",
    stdio: "pipe",
  });
  return JSON.parse(out) as T[];
}

// ES-2a fix round 1 (item 1): the portal signs only for a browser that passed the code emailed to the link's contact. For a spec with no
// email sender, this marks the link token passed for a new browser session (as link_identity_try leaves it) and gives the page's browser
// that session's cookie on the link's path, then opens the page as the code step's post leaves it (on the Sign stop).
export async function passPortalCode(page: Page, token: string) {
  const session = randomBytes(32).toString("base64url");
  const hex = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
  localQuery(
    `with l as (select coalesce((select x.id from public.document_links x where x.token_hash = decode('${hex(token)}', 'hex')),
                                (select t.link_id from private.document_link_tokens t where t.token_hash = decode('${hex(token)}', 'hex'))) as id)
     insert into private.link_identities (link_id, client_id, link_hash, session_hash, session_expires_at, passed_at)
     select d.id, d.client_id, decode('${hex(token)}', 'hex'), decode('${hex(session)}', 'hex'), now() + interval '1 hour', now()
     from public.document_links d join l on l.id = d.id
     on conflict (link_id) do update set link_hash = excluded.link_hash, session_hash = excluded.session_hash, session_expires_at = excluded.session_expires_at,
       passed_at = excluded.passed_at
     returning link_id`,
  );
  await page.context().addCookies([{ name: "signer_check", value: session, url: new URL(`/d/${token}`, page.url()).href }]);
  await page.goto(`/d/${token}?code=passed`);
  await hydrated(page);
}

// FR26: an authorization is kept 5 years, so a client or agency holding one cannot be deleted (CR032), and no API role may delete one.
// A spec that gives one through the document link removes those of every "E2E …" client as the superuser, in its afterAll and, for a
// crashed run, in global setup, before any client is deleted.
export function deleteE2eAuthorizations() {
  localQuery(deleteAuthorizationsSql("c.name like 'E2E %'"));
}

// Makes the signed-in member's last TOTP verify 10 minutes old, as if they had signed in long ago. Since C490 (EN779) the vault asks for
// the code once per sign-in, so the specs use it to prove an old code still opens (it used to ask for a step-up).
// Auth keeps when each session last verified (auth.mfa_amr_claims.updated_at) and copies it into every access token it issues: so the
// claim is moved back (localQuery), and the session cookie is marked expired, so that the next
// page load gets a new token from it. Call it after loginWithMfa, then load a page.
export async function ageMfa(page: Page, email: string) {
  if (!/^e2e-[a-z0-9-]+@example\.com$/.test(email)) throw new Error("ageMfa takes an e2e member's email");
  localQuery(
    `update auth.mfa_amr_claims c set updated_at = now() - interval '10 minutes' from auth.sessions s join auth.users u on u.id = s.user_id where c.session_id = s.id and c.authentication_method = 'totp' and u.email = '${email}' returning c.id`,
  );

  // @supabase/ssr keeps the session as "base64-" + base64url(JSON), cut into cookies <name>.0, <name>.1, ... of 3180 characters.
  const context = page.context();
  const cookie = /^sb-[^.]+-auth-token(\.\d+)?$/;
  const parts = (await context.cookies()).filter((c) => cookie.test(c.name)).sort((a, b) => Number(a.name.split(".")[1] ?? 0) - Number(b.name.split(".")[1] ?? 0));
  if (parts.length === 0) throw new Error("No session cookie: sign in first");
  const name = parts[0]!.name.split(".")[0]!;
  const stored = JSON.parse(Buffer.from(parts.map((c) => c.value).join("").replace(/^base64-/, ""), "base64url").toString("utf8")) as { expires_at: number };
  stored.expires_at = Math.floor(Date.now() / 1000) - 60;
  const chunks = `base64-${Buffer.from(JSON.stringify(stored)).toString("base64url")}`.match(/.{1,3180}/g)!;
  const { domain, path, expires, sameSite } = parts[0]!;
  await context.clearCookies({ name: cookie });
  await context.addCookies(chunks.map((value, i) => ({ name: chunks.length > 1 ? `${name}.${i}` : name, value, domain, path, expires, sameSite })));
}

// Task 98-2: a rare action behind a ⋮ menu. `menu` is the ⋮ button's name ("More actions for Pat Rivera", "Actions for INV-0001"), `item`
// the menu item's (its accessible name: "Void INV-0001"). Opens the menu and chooses the item.
export async function menuAction(page: Page, menu: string | RegExp, item: string | RegExp) {
  await page.getByRole("button", { name: menu, exact: typeof menu === "string" }).click();
  await page.getByRole("menuitem", { name: item, exact: typeof item === "string" }).click();
}

// Task 98-4c: an Audit log row by its action code, which is the action's tooltip (data-code), never words on screen. A code ending in "."
// matches every action that starts with it ("settings.").
export const auditRows = (log: Locator, code: string) =>
  log.getByRole("row").filter({ has: log.page().locator(code.endsWith(".") ? `[data-code^="${code}"]` : `[data-code="${code}"]`) });

// Task 98-4e: a Connections row (an outside account), opened: its forms and facts wait under the row until its first button that opens
// (Connect, Manage or "Details for …") is pressed. A row already open stays open.
export async function openConnection(card: Locator) {
  const toggle = card.locator("button[aria-expanded]").first();
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}
// Every button in a Connections row but its "Details for …" (what staff may press to read).
export const changeButtons = (card: Locator) => card.getByRole("button", { name: /^(?!Details for )/ });

// Task 98-2b: an invoice row on a contact's or deal's page: its state is a chip (`state`), its amounts the line under its name.
export async function expectInvoiceRow(row: Locator, state: string, amounts: string | RegExp) {
  await expect(row.locator('[data-slot="chip"]').first()).toHaveText(state);
  await expect(row).toContainText(amounts);
}

// Task 98-2c: a deal page's "Move to stage" form is behind the header's ⋮ "Move to another stage"; opens it unless it is open already.
export async function openMoveForm(page: Page): Promise<Locator> {
  const panel = page.getByRole("region", { name: "Move to another stage", exact: true });
  if (!(await panel.isVisible())) await menuAction(page, /^More actions for /, "Move to another stage");
  await expect(panel.getByLabel("Move to stage")).toBeVisible();
  return panel;
}

// The page header's panel (Task 98-2b, 98-2c: Send a message, Add note, New task, Edit contact, Move to another stage, Edit deal), opened by
// its button or ⋮ item. Returns the panel's region.
export async function headerPanel(page: Page, title: string): Promise<Locator> {
  const panel = page.getByRole("region", { name: title, exact: true });
  await expect(panel).toBeVisible();
  return panel;
}

// A lender deal's "Mark funded" (Task 98-3e; F1-6a: in the header's ⋮ while the deal is at its marking stage, and the headline card's
// action): its form opens in the header's panel. Opens it unless it is open.
export async function openMarkFunded(page: Page): Promise<Locator> {
  const panel = page.getByRole("region", { name: "Mark funded", exact: true });
  if (!(await panel.isVisible())) await menuAction(page, /^More actions for /, "Mark funded");
  await expect(panel).toBeVisible();
  return panel;
}

// F1-6a: a phase of the funding deal page (the route, spec §17.1) by its area ("Lenders"): a region named "Phase 4 of 6, Lenders…".
export const phase = (page: Page, area: string) => page.getByRole("region", { name: new RegExp(`^Phase [1-6] of 6, ${area}(,|:|$)`) });
// The phase, opened by its Open button unless it is open already (the current phase, and one that holds something for a person, are).
export async function openPhase(page: Page, area: string): Promise<Locator> {
  const region = phase(page, area);
  const open = region.getByRole("button", { name: `Open ${area}`, exact: true });
  if ((await open.count()) > 0) await open.click();
  await expect(open).toHaveCount(0);
  return region;
}
// F1-6a: More, under the funding deal page's phases (Details, Tasks, Appointments, Invoices, Custom fields, History), opened.
export async function openMore(page: Page): Promise<void> {
  const toggle = page.getByRole("region", { name: "More", exact: true }).getByRole("button", { expanded: false });
  if ((await toggle.count()) > 0) await toggle.click();
  await expect(page.getByRole("region", { name: "Tasks", exact: true })).toBeVisible();
}

// The disclosure with this summary, opened. Forms in the settings screens start closed; their summaries are unique on a page.
export async function expand(page: Page, title: string): Promise<Locator> {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const details = page.locator("details", { has: page.locator("summary", { hasText: new RegExp(`^${escaped}$`) }) });
  if (!(await details.evaluate((element) => (element as HTMLDetailsElement).open))) await details.locator("summary").click();
  await expect(details).toHaveJSProperty("open", true);
  return details;
}

// Broker P0 Task 13: the fee agreement the e2e copy runs with: the template filled for Acme, written as the published one at version 1
// (as the superuser, so every run has the same agreement; fee_agreement_publish would number a second run 2). Global setup calls it.
export function acmeAgreement() {
  const { clauses, terms } = renderFeeAgreement(
    { company: "Acme Funding LLC", feePercent: 10, dueBusinessDays: 2, lateDollarsPerBusinessDay: 25, lateMaxBusinessDays: 100, nonCircumventionDays: 120 },
    1,
  );
  const body = clauses.join("\n\n");
  const sha256 = createHash("sha256").update(body, "utf8").digest("hex");
  return { clauses, body, sha256, terms, history: [sha256] };
}
export function publishAcmeAgreement(): void {
  const json = JSON.stringify(acmeAgreement()).replaceAll("'", "''");
  localQuery(`update private.platform_settings set fee_agreement = '${json}'::jsonb where id returning id`);
}
