import { mkdirSync, writeFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { CHECK_KEYS } from "@/lib/business-audit/checks";
import { READINESS_WORDS } from "@/lib/business-audit/readiness";
import { TASK_KEYS } from "@/lib/business-audit/readiness-registry";
import { claimProblems } from "@/lib/funding/claims";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { addMemberToAgency, deleteOpportunitiesNamed, deleteUserByEmail, enrollTotp, seedDeal } from "./users";

// Task AR-4b (ai-readiness-spec.md revision 2.1, §5 item 4, §10.1, §16, §19 "E2E"): page 2, "Your time-back plan", on screen and in print,
// and the freeze form's switch, in the demo agency's own account ("Trifecta (Demo)", as `npm run demo:seed` leaves it: M3). This spec's
// own admin joins the demo agency and leaves it afterwards; its own two prospects (an HVAC shop with a deal, and a property manager with no
// industry, each a full audit in review) are added to the demo account and removed afterwards, so nothing of the demo is changed.
//  * At 390 px with the keyboard only: the interview, the switch on and off in the preview, the freeze with it off, two Letter pages.
//  * The full-caps fixture (§10.1: every task ticked, every setup rule failing, all three blockers, the switch on with no wage, the longest
//    names), frozen with the switch on: two Letter pages, so page 2 is one page; axe on the preview, the switch and page 2; 375, 390 and 1440;
//    320 px at 200% text.
//  * Old reports without `readiness` print one page as before; with the evidence page ticked, it follows page 2.
// Screenshots and the printed PDFs go to the design record (never staged).
const adminEmail = "e2e-plan-admin@example.com";
const SHOP = "E2E Plan Heating (Demo)";
const DEAL = "E2E Plan Heating (Demo) deal";
const FULL = "E2E Plan Sunrise Coast Property Management and Maintenance Services of Southwest Florida (Demo)"; // the longest name we print
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/ar-4b"; // the ledger's design record: never staged
const SWITCH = "Show hours and money back (Assumption)";
const TITLE = new RegExp(`^${READINESS_WORDS.title}: `);
let admin: Credentials;
let clientId = 0;
let shopPath = "";
let fullPath = "";

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style: "nextjs-portal { display: none !important; }" });
}
// the printed report's Letter pages, by the PDF's page objects; the PDF goes to the design record
async function letterPages(page: Page, name: string): Promise<number> {
  const pdf = await page.pdf({ format: "Letter", preferCSSPageSize: true, printBackground: true });
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(`${SHOTS}/${name}.pdf`, pdf);
  return (pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;
}
// what scrolls sideways: [] when nothing does, else the first elements past the window's right edge
const sideways = (page: Page) =>
  page.evaluate(() => (document.documentElement.scrollWidth <= window.innerWidth ? [] : [...document.querySelectorAll("main *")]
    .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1).slice(-3).map((el) => `${el.tagName} ${el.className}`.slice(0, 120))));
// presses Tab (or Shift+Tab) until the target has focus (at most 150 times)
async function tabTo(page: Page, target: Locator, key = "Tab") {
  for (let i = 0; i < 150 && !(await target.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press(key);
  await expect(target).toBeFocused();
}
async function arrowTo(page: Page, target: Locator, key = "ArrowDown") {
  for (let i = 0; i < 20 && !(await target.isChecked()); i++) await page.keyboard.press(key);
  await expect(target).toBeChecked();
}
const auditOf = (path: string) => Number(path.split("/").at(-1));
const frozenPart = (path: string) =>
  localQuery<{ shown: boolean | null; part: boolean }>(`select (report -> 'readiness' ->> 'shown')::boolean as shown, report ? 'readiness' and report -> 'readiness' <> 'null'::jsonb as part
    from public.business_audits where id = ${auditOf(path)} and status = 'done'`)[0];
// a full audit in review with its checks done, as the worker leaves it (superuser; the company is this spec's own)
function seedAudit(company: number, packKey: string | null, deal: number | null = null): string {
  const [row] = localQuery<{ id: number }>(`
    insert into public.business_audits (client_id, company_id, opportunity_id, url, pack_key, status)
    values (${clientId}, ${company}, ${deal ?? "null"}, 'https://plan-e2e.example/', ${packKey ? `'${packKey}'` : "null"}, 'review') returning id`);
  localQuery(`insert into public.business_audit_checks (client_id, audit_id, check_key, status)
    select ${clientId}, ${row!.id}, k, 'done' from unnest(array['${CHECK_KEYS.join("', '")}']) k returning id`);
  return `/clients/${clientId}/business-audits/${row!.id}`;
}
// the two gaps the full caps needs (C3 reads no_privacy_policy, R4 profile_not_found), each with the pages it was judged on
function seedGaps(audit: number, company: number) {
  const [e] = localQuery<{ id: number }>(`insert into public.business_audit_evidence (client_id, audit_id, check_key, kind, url, pages, captured_at)
    values (${clientId}, ${audit}, 'basics', 'pages_read', 'https://plan-e2e.example/', array['https://plan-e2e.example/'], now()) returning id`);
  localQuery(`insert into public.business_audit_findings (client_id, audit_id, company_id, check_key, key, kind, severity, sentence, evidence_ids, measured_at) values
    (${clientId}, ${audit}, ${company}, 'basics', 'no_privacy_policy', 'lack', 3, 'We found no privacy policy on the 1 page we read.', array[${e!.id}]::bigint[], now()),
    (${clientId}, ${audit}, ${company}, 'profile', 'profile_not_found', 'lack', 3, 'We found no Google listing for the business.', array[${e!.id}]::bigint[], now()) returning id`);
}
// §10.1's full caps, finished on a call by phone: every task (property), every setup rule failing, all three blockers, no wage
const FULL_ANSWERS = {
  office_hours_week: 10, tasks: TASK_KEYS, ...Object.fromEntries(TASK_KEYS.map((t) => [`hours_${t}`, 2])), message_channels: ["email", "web_chat", "social"],
  business_line: "personal_cell", customer_records: "paper", card_payments: "square", accounting: "nowhere_yet", list_export: "no", marketing_consent: "no",
  price_list: "no", review_link: "no", handover_person: "no", approver: "nobody_yet", accountant: "no", kickoff: "no", goal: "time",
};
// Fix round 1 (review I1): the longest page 2s we know of, every rule and blocker failing, switched on, no wage, with the longest name an
// audit takes (companyName, 200 characters). Re-run them whenever a workflow line, a task or a cap changes.
//  * b2, the reviewer's shape: fewer short tasks than the full caps, so the printed lines carry the most workflow text. It printed page 2 on
//    two sheets at the caps of 8 lines and 6 fixes, so §10.1's cut order took steps 2 to 4 (4 fixes, the two closing lines as one, 6 lines).
//  * max6, the longest at the new caps (every task set measured with buildReadiness): 6 lines that end with bookkeeping, the books line,
//    all four headings and the overflow line.
const LONGEST_SHAPES = {
  b2: ["scheduling", "billing", "reviews", "messages", "new_leads", "residents", "answering", "bookkeeping", "money_reports"],
  max6: ["answering", "messages", "new_leads", "scheduling", "billing", "bookkeeping", "money_reports"],
} as const;
const longestAnswers = (tasks: readonly string[]) => ({
  ...FULL_ANSWERS, tasks, ...Object.fromEntries(TASK_KEYS.map((t) => [`hours_${t}`, undefined])),
  ...Object.fromEntries(tasks.map((t) => [`hours_${t}`, t === "bookkeeping" ? 9 : 2])),
});
const LONGEST = "E2E Plan Gulf Coast Property Management, Maintenance, Repairs and Tenant Services for Apartments, Condominiums, Townhomes and Homes in Sarasota, Manatee and Charlotte Counties of SW Florida LLC (Demo)";
const longestPaths: Record<string, string> = {};
function cleanup() {
  localQuery(`delete from public.contacts where last_name = 'Plan (Demo)' returning id`);
  localQuery(`delete from public.companies where client_id = ${clientId} and name in ('${SHOP}', '${FULL}', '${LONGEST}') returning id`); // audits and interviews go with them
}
// a finished interview, as the definer leaves one (superuser; the audit is this spec's own)
const seedInterview = (path: string, answers: object) =>
  localQuery(`insert into public.business_audit_interviews (client_id, audit_id, status, business_type, answers, how, owner_agreed_at, not_health_at, finished_at)
    values (${clientId}, ${auditOf(path)}, 'done', 'property', '${JSON.stringify(answers)}'::jsonb, 'phone', now(), now(), now()) returning id`);

test.describe.serial("page 2, Your time-back plan", () => {
  test.beforeAll(async () => {
    const [demo] = localQuery<{ agency: number; client: number }>(`
      select c.agency_id as agency, c.id as client from public.clients c join public.agencies g on g.id = c.agency_id
      where g.is_demo and c.name = 'Trifecta (Demo)'`);
    if (!demo) throw new Error("No demo account: run npm run demo:seed (or demo:reset) before this spec");
    clientId = demo.client;
    await deleteOpportunitiesNamed(DEAL); // left by an interrupted run
    cleanup();
    const made = await addMemberToAgency(adminEmail, demo.agency, "admin");
    admin = { email: adminEmail, password: made.password, totpSecret: await enrollTotp(adminEmail, made.password) };
    const dealId = await seedDeal(clientId, { name: DEAL, stageKey: "discovery_held", custom: {}, company: SHOP, contactFirst: "Pia", contactLast: "Plan (Demo)", ownerEmail: adminEmail });
    const [shop] = localQuery<{ id: number }>(`select company_id as id from public.opportunities where id = ${dealId}`);
    shopPath = seedAudit(shop!.id, "hvac", dealId);
    const [full] = localQuery<{ id: number }>(`insert into public.companies (client_id, name) values (${clientId}, '${FULL}') returning id`);
    fullPath = seedAudit(full!.id, null);
    seedGaps(auditOf(fullPath), full!.id);
    seedInterview(fullPath, FULL_ANSWERS);
    for (const [shape, tasks] of Object.entries(LONGEST_SHAPES)) {
      const [longest] = localQuery<{ id: number }>(`insert into public.companies (client_id, name) values (${clientId}, '${LONGEST}') returning id`);
      longestPaths[shape] = seedAudit(longest!.id, null);
      seedGaps(auditOf(longestPaths[shape]), longest!.id);
      seedInterview(longestPaths[shape], longestAnswers(tasks));
    }
  });
  test.afterAll(async () => {
    await deleteOpportunitiesNamed(DEAL);
    cleanup();
    await deleteUserByEmail(adminEmail); // the membership goes with the user
  });

  test("at 390 with the keyboard only: the interview, the switch on and off in the preview, the freeze with it off, two Letter pages", async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await loginWithMfa(page, admin);
    await open(page, shopPath);
    const card = page.getByRole("region", { name: "Owner interview" });
    await card.getByRole("button", { name: "Take the owner interview" }).focus();
    await page.keyboard.press("Enter");
    const form = card.getByRole("form", { name: "The owner's answers" });
    await expect(form.getByRole("radio", { name: "Phone", exact: true })).toBeFocused();
    await page.keyboard.press("Space");
    await tabTo(page, form.getByRole("checkbox", { name: "The owner agreed to answer these questions and knows the answers stay with this audit." }));
    await page.keyboard.press("Space");
    await tabTo(page, form.getByRole("checkbox", { name: "This business is not a doctor, dentist, therapist or other health provider." }));
    await page.keyboard.press("Space");
    for (const [task, hours] of [["Answering calls and taking messages", "6"], ["Calling back missed calls", "2"]] as const) {
      await tabTo(page, form.getByRole("checkbox", { name: task, exact: true }));
      await page.keyboard.press("Space");
      await page.keyboard.press("Tab");
      await expect(form.getByRole("textbox", { name: `${task}: About how many hours a week?` })).toBeFocused();
      await page.keyboard.type(hours);
    }
    await tabTo(page, form.getByRole("textbox", { name: /how many hours do you and your team spend on office work in total/ }));
    await page.keyboard.type("20");
    await tabTo(page, form.getByRole("radio", { name: "Buy back your time" }));
    await arrowTo(page, form.getByRole("radio", { name: "Make more money" }));
    await tabTo(page, form.getByRole("button", { name: "Save and finish" }));
    await page.keyboard.press("Enter");
    await expect(card.locator('p[tabindex="-1"]')).toHaveText(/^Finished/);

    // the preview shows page 2 after page 1, with the switch off: no hours, no money
    const review = page.getByRole("region", { name: "Review and freeze the report" });
    const two = review.getByRole("region", { name: TITLE });
    const sw = review.getByRole("checkbox", { name: SWITCH });
    await expect(two).toBeVisible();
    await expect(sw).not.toBeChecked();
    await expect(two).toContainText(READINESS_WORDS.lead);
    await expect(two).not.toContainText(/Assumption|\$|hours? a month/);
    expect(await sideways(page)).toEqual([]);
    await axe(page);
    await shot(page, "preview-off-390");
    // on: the 90-day tile and its money; then off again, before the freeze
    await tabTo(page, sw);
    await page.keyboard.press("Space");
    await expect(page).toHaveURL(/[?&]hours=1/);
    await expect(two).toContainText(/By day 90: about \d+(–\d+)? hours? a month back \(Assumption\)/);
    await expect(two).toContainText(/That time is worth about \$\d+/);
    await expect(sw).toBeChecked();
    await axe(page);
    await shot(page, "preview-on-390");
    await page.keyboard.press("Space");
    await expect(page).not.toHaveURL(/hours=1/);
    await expect(two).not.toContainText(/Assumption|\$|hours? a month/);
    await tabTo(page, review.getByRole("button", { name: "Freeze report" }));
    await page.keyboard.press("Enter");
    await expect(page.getByText(/^Reviewed .+\. The report is frozen\.$/)).toBeVisible({ timeout: 20_000 });
    expect(frozenPart(shopPath)).toEqual({ shown: false, part: true });
    // on screen: the frozen report shows page 2 too
    const frozen = page.getByRole("region", { name: "The report" }).getByRole("region", { name: TITLE });
    await expect(frozen).toContainText(READINESS_WORDS.lead);
    await expect(frozen).not.toContainText(/Assumption|\$|hours? a month/);

    await open(page, `${shopPath}/report`);
    const printed = page.getByRole("region", { name: TITLE });
    await expect(printed).not.toContainText(/Assumption|\$|hours? a month/);
    expect(claimProblems(await page.locator("main").innerText())).toEqual([]);
    expect(await sideways(page)).toEqual([]);
    await axe(page);
    await shot(page, "report-off-390");
    expect(await letterPages(page, "report-off")).toBe(2);
  });

  test("the full caps, frozen with the switch on: page 2 is one Letter page; axe on the preview, the switch and page 2", async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, admin);
    await open(page, fullPath);
    const review = page.getByRole("region", { name: "Review and freeze the report" });
    const two = review.getByRole("region", { name: TITLE });
    await expect(two).toContainText(READINESS_WORDS.lead);
    await expect(review.getByRole("checkbox", { name: SWITCH })).not.toBeChecked();
    await review.getByRole("checkbox", { name: SWITCH }).check();
    await expect(page).toHaveURL(/[?&]hours=1/);
    await expect(two).toContainText(/By day 90: about \d+(–\d+)? hours? a month back \(Assumption\)/);
    await expect(two).toContainText("at the national median wage for each job (Assumption).");
    await axe(page);
    await shot(page, "preview-full-1440");
    await review.getByRole("button", { name: "Freeze report" }).click();
    await expect(page.getByText(/^Reviewed .+\. The report is frozen\.$/)).toBeVisible({ timeout: 20_000 });
    expect(frozenPart(fullPath)).toEqual({ shown: true, part: true });
    await shot(page, "frozen-full-1440");

    await open(page, `${fullPath}/report`);
    const printed = page.getByRole("region", { name: TITLE });
    await expect(page.locator("h1")).toHaveCount(1);
    for (const words of [READINESS_WORDS.lead, READINESS_WORDS.build_label, READINESS_WORDS.sheets, READINESS_WORDS.we_build, READINESS_WORDS.closing,
      "and 7 more setup steps we go through with you", "and 7 more tasks we plan with you", "BLS Occupational Outlook Handbook"]) {
      await expect(printed).toContainText(words);
    }
    expect(claimProblems(await page.locator("main").innerText())).toEqual([]);
    await axe(page);
    await shot(page, "report-full-1440");
    expect(await letterPages(page, "report-full"), "page 1 and page 2, each one Letter page").toBe(2);
    for (const [width, height] of [[390, 844], [375, 812]] as const) {
      await page.setViewportSize({ width, height });
      expect(await sideways(page), `${width}`).toEqual([]);
      await shot(page, `report-full-${width}`);
    }
    await axe(page);
    // 320 px at 200% text (a 1280 px window at 200% zoom shows 640 px): page 2 reflows as page 1 does
    for (const width of [320, 640]) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
      expect(await sideways(page), `${width} px at 200% text`).toEqual([]);
      await shot(page, `report-full-${width}-200`);
    }
  });

  // fix round 1 (review I1): the longest page 2s we know of, with a 200-character name, still print on one sheet. What each prints: all four
  // headings, 4 setup fixes and their overflow, 6 plan lines (§10.1's cut order, steps 2 to 4) with every workflow line whole
  const LONGEST_PRINTS: Record<keyof typeof LONGEST_SHAPES, string[]> = {
    b2: ["and 6 more setup steps we go through with you", "and 3 more tasks we plan with you"], // the groundwork's two lines go to the count
    max6: ["and 5 more setup steps we go through with you", "and 1 more task we plan with you", "Bookkeeping: receipts, supplier bills, matching payments", READINESS_WORDS.books],
  };
  for (const shape of Object.keys(LONGEST_SHAPES) as (keyof typeof LONGEST_SHAPES)[]) {
    test(`the longest page 2 (${shape}), frozen with the switch on: two Letter pages, so page 2 is one`, async ({ page }) => {
      test.setTimeout(120_000);
      expect(LONGEST.length).toBe(200);
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginWithMfa(page, admin);
      await open(page, `${longestPaths[shape]}?hours=1`);
      const review = page.getByRole("region", { name: "Review and freeze the report" });
      await expect(review.getByRole("checkbox", { name: SWITCH })).toBeChecked();
      await review.getByRole("button", { name: "Freeze report" }).click();
      await expect(page.getByText(/^Reviewed .+\. The report is frozen\.$/)).toBeVisible({ timeout: 20_000 });
      expect(frozenPart(longestPaths[shape]!)).toEqual({ shown: true, part: true });
      await open(page, `${longestPaths[shape]}/report`);
      const printed = page.getByRole("region", { name: TITLE });
      for (const words of [READINESS_WORDS.windows.first_30, READINESS_WORDS.windows.days_31_60, READINESS_WORDS.windows.days_61_90, READINESS_WORDS.groundwork,
        ...LONGEST_PRINTS[shape], READINESS_WORDS.closing]) {
        await expect(printed).toContainText(words);
      }
      await expect(printed.getByRole("heading", { level: 2 })).toHaveText(`${READINESS_WORDS.title}: ${LONGEST}`);
      expect(claimProblems(await page.locator("main").innerText())).toEqual([]);
      await shot(page, `report-longest-${shape}-1440`);
      expect(await letterPages(page, `report-longest-${shape}`), "page 1 and page 2, each one Letter page").toBe(2);
    });
  }

  test("an old report without readiness prints one page as before; with the evidence page ticked, it follows page 2", async ({ page }) => {
    await loginWithMfa(page, admin);
    const copy = (report: string) => {
      const [row] = localQuery<{ id: number }>(`insert into public.business_audits (client_id, company_id, url, status, report, reviewed_at)
        select client_id, company_id, url, 'done', ${report}, now() from public.business_audits where id = ${auditOf(fullPath)} returning id`);
      return `/clients/${clientId}/business-audits/${row!.id}/report`;
    };
    // fix round 1 (review M4): a report frozen before AR-4a has no readiness key and lists only page 1's own sources, so the copy drops page
    // 2's two entries too (sources 2 and 3: array positions 2 and 1)
    expect(localQuery<{ two: number[] }>(`select report -> 'readiness' -> 'sources' as two from public.business_audits where id = ${auditOf(fullPath)}`)).toEqual([{ two: [2, 3] }]);
    await open(page, copy("jsonb_set(report - 'readiness', '{sources}', (report -> 'sources') - 2 - 1)"));
    await expect(page.getByRole("heading", { level: 1, name: /^Business check: / })).toBeVisible();
    await expect(page.getByRole("region", { name: TITLE })).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText(/What you told us|BLS/);
    await expect(page.getByRole("article").locator("footer ol > li")).toHaveText([/^The pages of your site we read, /]);
    await expect(page.getByRole("article").locator("footer ol > li")).toHaveAttribute("value", "1");
    expect(await letterPages(page, "report-old")).toBe(1);
    await open(page, copy(`jsonb_set(report, '{evidence_page}', '[{"sentence": "We found no Google listing for the business.", "source": 1}]')`));
    await expect(page.getByRole("region", { name: TITLE })).toBeVisible();
    await expect(page.getByRole("heading", { name: "All findings and evidence" })).toBeVisible();
    expect(await letterPages(page, "report-evidence"), "page 1, page 2, then the evidence page").toBe(3);
  });
});
