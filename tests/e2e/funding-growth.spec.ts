import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { dayWords } from "../../src/lib/format";
import { localDate } from "../../src/lib/time";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, seedDeal, seedFundedDeal, seedFundingLenders, seedSubmissionLenders, signedUp } from "./users";

// Growth steps (funding F-2 spec §11, F2-G): the card "What would get {business} funded" on a lost business funding deal, "... more" on a
// funded one; its top gaps against the lenders you work with (Example Capital: $15,000 in monthly deposits; Third Lender: 24 months in
// business), the business credit line with Open business credit, the empty and met states; the Send dialog with growth_steps (the
// marketing consent's refusal, a typed claim refused before anything is queued (C568), then the approval); Recheck on {day}, the deal
// owner's task; and a typed demo client, whose card says why it sends nothing. Everything is seeded as the superuser or the service role.
// Screenshots at 1440 and 390 px go to the ledger's design record (never staged).
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/f2-g";
const CLIENT = "E2E Funding Growth";
const DEMO = "E2E Funding Growth Demo";
const OWNER = "e2e-growth-owner@example.com";
const DANA = { company: "Brightline Plumbing LLC (Demo)", contactFirst: "Dana", contactLast: "Whitfield" };
const ASK = { product: "Merchant cash advance", amount_requested: 6_000_000, months_in_business: 18, avg_monthly_deposits: 1_200_000, state: "FL", industry: "Plumbing" };
const STEP_LINES = ["Reaches 24 months in business on ", "Monthly deposits of $15,000 or more · now $12,000", "Business credit: 2 steps (2 suppliers that report the business's on-time payments, and a business credit score on file)"];

let owner: Credentials;
let page: Page;
let clientId = 0;
let demoClient = 0;
const deals = { lost: 0, again: 0, empty: 0, met: 0, funded: 0, demo: 0 };
let creditDeal = 0; // the lost deal's contact's business credit deal
let today = "";
let sixMonths = ""; // the day the file reaches 24 months: today plus 6 months (or that month's last day)

function addMonths(day: string, n: number) {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, new Date(Date.UTC(y, m + n, 0)).getUTCDate()))).toISOString().slice(0, 10);
}
async function open(id: number, width = 1440) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/clients/${id === deals.demo ? demoClient : clientId}/opportunities/${id}`);
  await hydrated(page);
  return page.getByRole("region", { name: /^What would get / });
}
async function shot(name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
const noSideways = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scroll").toBe(true);
// a deal seeded at a lost stage is closed as moving it there closes it (move_opportunity: status lost, closed now)
const lose = (id: number) => localQuery(`update public.opportunities set status = 'lost', closed_at = now() where id = ${id} returning id`);
const withEmail = (id: number) =>
  localQuery<{ id: number }>(`update public.contacts c set email = 'dana.whitfield@example.com' from public.opportunities o where o.id = ${id} and c.id = o.contact_id returning c.id`)[0]!.id;

test.describe.serial("growth steps on a lost or funded business funding deal", () => {
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(DEMO);
    owner = await signedUp(OWNER, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    today = localDate(new Date(), "America/Chicago");
    sixMonths = addMonths(today, 6);
    const { active } = await seedFundingLenders(clientId);
    await seedSubmissionLenders(clientId);
    deals.lost = await seedDeal(clientId, { name: "Brightline equipment", stageKey: "not_qualified", pipelineKey: "business_funding", ownerEmail: OWNER, custom: ASK, ...DANA });
    withEmail(deals.lost);
    lose(deals.lost);
    creditDeal = localQuery<{ id: number }>(
      `insert into public.opportunities (client_id, pipeline_id, stage_id, name, contact_id) select o.client_id, p.id, (select s.id from public.pipeline_stages s where s.pipeline_id = p.id and s.kind = 'open' order by s.id limit 1), 'Brightline credit', o.contact_id from public.opportunities o join public.pipelines p on p.client_id = o.client_id and p.key = 'business_credit' where o.id = ${deals.lost} returning id`,
    )[0]!.id;
    // the same file for another Dana, who agreed to emails about other funding and has no business credit deal
    deals.again = await seedDeal(clientId, { name: "Brightline again", stageKey: "not_qualified", pipelineKey: "business_funding", ownerEmail: OWNER, custom: ASK, ...DANA });
    const again = withEmail(deals.again);
    lose(deals.again);
    localQuery(`insert into public.consents (client_id, contact_id, channel, purpose, status) values (${clientId}, ${again}, 'email', 'marketing', 'granted') returning id`);
    // no lender you work with has requirements for a term loan (Sample Funding's are paused)
    deals.empty = await seedDeal(clientId, { name: "Brightline term loan", stageKey: "declined_by_all", pipelineKey: "business_funding", ownerEmail: OWNER, custom: { ...ASK, product: "Term loan" }, ...DANA });
    lose(deals.empty);
    // a file that meets both lenders' requirements
    deals.met = await seedDeal(clientId, { name: "Brightline truck", stageKey: "changed_mind", pipelineKey: "business_funding", ownerEmail: OWNER, custom: { ...ASK, months_in_business: 30, avg_monthly_deposits: 2_000_000 }, ...DANA });
    lose(deals.met);
    // marked funded through the app's own function, with no product (and none can be added once funded, CR033)
    deals.funded = await seedFundedDeal(owner, clientId, active, 5_000_000);
    // a typed demo client (DS-9): its deal calls and sends nothing
    demoClient = await createPackClient(owner, DEMO, "funding");
    await seedFundingLenders(demoClient);
    localQuery(`insert into public.demo_prospects (agency_id, client_id, business_name, trade, area) select agency_id, id, '${DEMO}', 'plumbing', 'Tampa' from public.clients where id = ${demoClient} returning id`);
    deals.demo = await seedDeal(demoClient, { name: "Demo equipment", stageKey: "not_qualified", pipelineKey: "business_funding", ownerEmail: OWNER, custom: ASK, ...DANA });
    withEmail(deals.demo);
    lose(deals.demo);
    page = await (await browser.newContext()).newPage();
    await loginWithMfa(page, owner);
  });
  test.afterAll(async () => {
    await page?.context().close();
    await deleteClientsNamed(CLIENT);
    await deleteClientsNamed(DEMO);
    await deleteUserByEmail(OWNER);
  });

  test("a lost deal's card: the gaps ranked, each with how many lenders ask, the business credit line and its link", async () => {
    const card = await open(deals.lost);
    await expect(card.getByRole("heading", { level: 2 })).toHaveText("What would get Brightline Plumbing LLC (Demo) funded");
    await expect(card).toContainText("What the lenders you work with ask for, and where this business stands.");
    const steps = card.getByRole("list", { name: "What the lenders ask for" }).getByRole("listitem");
    await expect(steps).toHaveCount(3);
    await expect(steps.nth(0)).toContainText(`${STEP_LINES[0]}${dayWords(sixMonths)}`);
    await expect(steps.nth(0)).toContainText("1 of 2 lenders you work with asks for this");
    await expect(steps.nth(1)).toContainText(STEP_LINES[1]!);
    await expect(steps.nth(2)).toContainText(STEP_LINES[2]!);
    // the contact's business credit deal, where the tradelines and business scores are kept
    await expect(steps.nth(2).getByRole("link", { name: "Open business credit" })).toHaveAttribute("href", `/clients/${clientId}/opportunities/${creditDeal}`);
    await expect(card.getByLabel("Check again on")).toHaveValue(sixMonths); // the earliest target day
    await expect(card.getByRole("button", { name: "Email Dana the growth steps" })).toBeVisible();
    await expect(card.getByRole("button", { name: `Recheck on ${dayWords(sixMonths)}` })).toBeVisible();
    await noSideways();
    await axe(page);
    await shot("lost-1440");
    const phone = await open(deals.lost, 390);
    await expect(phone.getByRole("button", { name: "Email Dana the growth steps" })).toBeVisible();
    await noSideways();
    await axe(page);
    await shot("lost-390");
  });

  test("the email: the consent's refusal, a typed claim refused before anything is queued (C568), then the approval queues it", async () => {
    const card = await open(deals.lost);
    await card.getByRole("button", { name: "Email Dana the growth steps" }).click();
    const dialog = page.getByRole("dialog", { name: "Email Dana the growth steps" });
    await expect(dialog).toContainText("Dana Whitfield · dana.whitfield@example.com");
    await expect(dialog).toContainText("What lenders look for next");
    const box = dialog.getByLabel("The steps, one a line");
    const written = [`${STEP_LINES[0]}${dayWords(sixMonths)}`, STEP_LINES[1], STEP_LINES[2]].join("\n");
    await expect(box).toHaveValue(written);
    await expect(dialog).toContainText(`If you want, we can check again on ${dayWords(sixMonths)}. Lenders decide on their own; this is not a promise of approval.`);
    await axe(page);
    await shot("email-1440");

    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Dana has not agreed to emails about other funding. Call instead.");
    const contact = localQuery<{ id: number }>(`select contact_id as id from public.opportunities where id = ${deals.lost}`)[0]!.id;
    localQuery(`insert into public.consents (client_id, contact_id, channel, purpose, status) values (${clientId}, ${contact}, 'email', 'marketing', 'granted') returning id`);

    await box.fill(`${written}\nour AI says you qualify`);
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog.getByRole("alert")).toHaveText('"AI" names a tool. Client copy names only the business.');
    await expect(box).toHaveAttribute("aria-invalid", "true");
    expect(localQuery(`select id from public.client_messages where opportunity_id = ${deals.lost}`)).toEqual([]);

    await box.fill(written);
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog).toBeHidden();
    // I5: the email says when we check again, so the same recheck task is added with it
    await expect(card.getByRole("status")).toHaveText(`Sent the steps to Dana and added the task "Recheck Brightline Plumbing LLC (Demo) for funding", due ${dayWords(sixMonths)}.`);
    await expect(card.getByRole("button", { name: `Recheck on ${dayWords(sixMonths)}` })).toBeDisabled();
    expect(localQuery(`select to_char(due_at at time zone 'America/Chicago', 'YYYY-MM-DD HH24:MI') as local from public.tasks where opportunity_id = ${deals.lost}`)).toEqual([{ local: `${sixMonths} 09:00` }]);
    const [queued] = localQuery<{ template: string; steps: string; when: string; status: string }>(
      `select template, "values"->>'steps' as steps, "values"->>'when' as "when", status from public.client_messages where opportunity_id = ${deals.lost}`,
    );
    expect(queued).toEqual({ template: "growth_steps", steps: written, when: dayWords(sixMonths), status: "queued" });
  });

  test("Recheck on a day: the deal owner's task, due that day at 9:00 in the client's zone", async () => {
    const card = await open(deals.lost);
    // EN888 3: the email's task for its day is on the deal, so a new visit does not offer it again
    await expect(card.getByRole("button", { name: `Recheck on ${dayWords(sixMonths)}` })).toBeDisabled();
    const day = addMonths(today, 4);
    await card.getByLabel("Check again on").fill(day);
    await card.getByRole("button", { name: `Recheck on ${dayWords(day)}` }).click();
    await expect(card.getByRole("status")).toHaveText(`Added the task "Recheck Brightline Plumbing LLC (Demo) for funding", due ${dayWords(day)}. It is under More, in Tasks.`);
    await expect(card.getByRole("button", { name: `Recheck on ${dayWords(day)}` })).toBeDisabled(); // M3: once per day
    const tasks = localQuery<{ title: string; local: string; owner: boolean }>(
      `select t.title, to_char(t.due_at at time zone 'America/Chicago', 'YYYY-MM-DD HH24:MI') as local, t.assignee_user_id = o.owner_user_id as owner from public.tasks t join public.opportunities o on o.id = t.opportunity_id where t.opportunity_id = ${deals.lost} order by t.due_at`,
    );
    expect(tasks).toEqual([
      { title: "Recheck Brightline Plumbing LLC (Demo) for funding", local: `${day} 09:00`, owner: true },
      { title: "Recheck Brightline Plumbing LLC (Demo) for funding", local: `${sixMonths} 09:00`, owner: true },
    ]);
  });

  test("I5: Recheck pressed first, the email adds no second task for that day; with no business credit deal the link opens the checklist", async () => {
    const card = await open(deals.again);
    const contact = localQuery<{ id: number }>(`select contact_id as id from public.opportunities where id = ${deals.again}`)[0]!.id;
    await expect(card.getByRole("link", { name: "Open the readiness checklist" })).toHaveAttribute("href", `/clients/${clientId}/contacts/${contact}#readiness`);
    await card.getByRole("button", { name: `Recheck on ${dayWords(sixMonths)}` }).click();
    await expect(card.getByRole("button", { name: `Recheck on ${dayWords(sixMonths)}` })).toBeDisabled();
    await card.getByRole("button", { name: "Email Dana the growth steps" }).click();
    const dialog = page.getByRole("dialog", { name: "Email Dana the growth steps" });
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(card.getByRole("status")).toHaveText(`Sent the steps to Dana. The task "Recheck Brightline Plumbing LLC (Demo) for funding", due ${dayWords(sixMonths)}, is already added.`);
    expect(localQuery(`select id from public.tasks where opportunity_id = ${deals.again}`)).toHaveLength(1);
    await expect((await open(deals.again)).getByRole("button", { name: `Recheck on ${dayWords(sixMonths)}` })).toBeDisabled(); // a new visit too
    expect(localQuery(`select id from public.client_messages where opportunity_id = ${deals.again} and template = 'growth_steps'`)).toHaveLength(1);
  });

  test("no requirements entered for the deal's product: the card says so and where to add them", async () => {
    const card = await open(deals.empty);
    await expect(card).toContainText("No lender you work with has entered its requirements yet, so there is nothing to compare. Add them on each lender's page.");
    await expect(card.getByRole("link", { name: "Open lenders" })).toHaveAttribute("href", `/clients/${clientId}/funding/lenders`);
    await expect(card.getByLabel("Check again on")).toHaveValue(localQuery<{ d: string }>(`select (date '${today}' + 90)::text as d`)[0]!.d);
  });

  test("nothing missing: the card says the file meets every requirement entered, and keeps the recheck", async () => {
    const card = await open(deals.met);
    await expect(card).toContainText("This business meets every requirement the lenders you work with have entered.");
    await expect(card.getByRole("list", { name: "What the lenders ask for" }).getByRole("listitem")).toHaveCount(1); // the business credit line
    // I4: no email address, no email (funding is never offered by text): the card says what to add
    await expect(card.getByRole("button", { name: /^Email .+ the growth steps$/ })).toHaveCount(0);
    await expect(card).toContainText("Add Dana's email address to email these steps.");
    await expect(card.getByRole("button", { name: `Recheck on ${dayWords(localQuery<{ d: string }>(`select (date '${today}' + 90)::text as d`)[0]!.d)}` })).toBeVisible();
  });

  test("a funded deal's card asks what would get it more funding; with no product it says the product goes on the next deal", async () => {
    const card = await open(deals.funded);
    await expect(card.getByRole("heading", { level: 2 })).toHaveText("What would get Funded deal (Demo) more funding");
    // I3: a funded deal's product cannot be set any more (CR033), so no link to Edit deal
    await expect(card).toContainText("This deal was marked funded without a product, so it cannot be compared with what lenders ask for. Set the product on this business's next deal.");
    await expect(card.getByRole("link")).toHaveCount(0);
    await expect(card.getByRole("button", { name: /^Email .+ the growth steps$/ })).toHaveCount(0); // no contact, nothing to send
    await axe(page);
    await shot("funded-1440");
    await open(deals.funded, 390);
    await noSideways();
    await shot("funded-390");
  });

  test("a typed demo client: the card says why it sends nothing, in place of the email", async () => {
    const card = await open(deals.demo);
    await expect(card.getByRole("list", { name: "What the lenders ask for" }).getByRole("listitem")).toHaveCount(2); // one lender here
    await expect(card.getByRole("button", { name: /^Email .+ the growth steps$/ })).toHaveCount(0);
    await expect(card).toContainText("Typed demo: no calls or messages");
    await expect(card.getByRole("button", { name: /^Recheck on / })).toBeVisible();
    await axe(page);
  });
});
