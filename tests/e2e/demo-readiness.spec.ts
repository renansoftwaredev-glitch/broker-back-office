import { mkdirSync, writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { READINESS_WORDS } from "@/lib/business-audit/readiness";
import { claimProblems } from "@/lib/funding/claims";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa } from "./helpers";
import { addMemberToAgency, deleteUserByEmail, enrollTotp } from "./users";

// Task AR-6 (ai-readiness-spec.md revision 2.1, §16, §19 "E2E"; docs/demo.md "Audit"): the demo's Florida HVAC prospect, as `npm run
// demo:seed` leaves it (the gate seeds the demo before the e2e suite). Its owner interview was saved through the save definer by the demo
// owner and its report frozen with Show hours and money back on and no evidence page. This spec's own admin joins the demo agency and leaves
// it afterwards; nothing of the demo is changed. The printed report is two Letter pages, page 2 one page with the switch's hours; axe on it.
// The PDF and page 2 as printed go to the design record (never staged).
const email = "e2e-demo-readiness@example.com";
const PROSPECT = "Sandpiper Cooling & Heat (Demo)";
const SHOTS = ".superpowers/sdd/2026-10-09-automation-engine/design/built/ar-6";
let admin: Credentials;
let clientId = 0;
let auditId = 0;
let dealId = 0;

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

test.describe.serial("the demo readiness prospect", () => {
  test.beforeAll(async () => {
    const [demo] = localQuery<{ agency: number; client: number; audit: number; deal: number }>(`
      select c.agency_id as agency, c.id as client, a.id as audit, a.opportunity_id as deal
      from public.business_audits a join public.clients c on c.id = a.client_id join public.agencies g on g.id = c.agency_id
      join public.companies co on co.client_id = a.client_id and co.id = a.company_id
      where g.is_demo and c.name = 'Trifecta (Demo)' and co.name = '${PROSPECT}'`);
    if (!demo) throw new Error("No demo readiness prospect: run npm run demo:seed (or demo:reset) before this spec");
    ({ client: clientId, audit: auditId, deal: dealId } = demo);
    const made = await addMemberToAgency(email, demo.agency, "admin");
    admin = { email, password: made.password, totpSecret: await enrollTotp(email, made.password) };
  });
  test.afterAll(async () => {
    await deleteUserByEmail(email); // the membership goes with the user
  });

  test("the interview was finished by the demo owner and the report frozen with the switch on and no evidence page", () => {
    // AR-1's decision: the definer stamps who took it and who ticked each confirmation (auth.uid()), which a direct insert leaves empty
    const [row] = localQuery<{ status: string; taken: boolean; agreed: boolean; healthy: boolean; finished: boolean; audit: string; shown: boolean; evidence: string }>(`
      select i.status, i.taken_by = u.id as taken, i.owner_agreed_by = u.id as agreed, i.not_health_by = u.id as healthy, i.finished_at is not null as finished,
             a.status as audit, (a.report -> 'readiness' ->> 'shown')::boolean as shown, jsonb_typeof(a.report -> 'evidence_page') as evidence
      from public.business_audit_interviews i join public.business_audits a on a.id = i.audit_id, auth.users u
      where i.audit_id = ${auditId} and u.email = 'demo-owner@trifecta.test'`);
    expect(row).toEqual({ status: "done", taken: true, agreed: true, healthy: true, finished: true, audit: "done", shown: true, evidence: "null" });
  });

  test("the deal says the interview is finished, and the printed report is two Letter pages with page 2's hours", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, admin);
    await open(page, `/clients/${clientId}/opportunities/${dealId}`);
    const section = page.getByRole("region", { name: "Audit", exact: true });
    await expect(section).toContainText(/Owner interview: finished .+\./);
    await section.getByRole("link", { name: "Print report" }).click();
    await hydrated(page);
    await expect(page).toHaveURL(new RegExp(`/business-audits/${auditId}/report$`));
    await expect(page.getByRole("heading", { level: 1, name: `Business check: ${PROSPECT}` })).toBeVisible();

    const two = page.getByRole("region", { name: `${READINESS_WORDS.title}: ${PROSPECT}` });
    // every section: the lead line, Before we start with its overflow line, the three windows, the groundwork, and the switch's hours and money
    for (const words of [READINESS_WORDS.lead, READINESS_WORDS.before_we_start, READINESS_WORDS.windows.first_30, READINESS_WORDS.windows.days_31_60,
      READINESS_WORDS.windows.days_61_90, READINESS_WORDS.groundwork, READINESS_WORDS.build_label, READINESS_WORDS.books, READINESS_WORDS.closing]) {
      await expect(two).toContainText(words);
    }
    await expect(two).not.toContainText(READINESS_WORDS.windows.after_90);
    await expect(two).toContainText(/and \d+ more setup steps? we go through with you/);
    await expect(two).toContainText(/By day 90: about \d+–\d+ hours a month back \(Assumption\)/);
    await expect(two).toContainText(/That time is worth about \$\d+ to \$\d+ a month at your \$\d+ an hour \(Assumption\)\./);
    await expect(page.getByRole("heading", { name: "All findings and evidence" })).toHaveCount(0);
    expect(claimProblems(await page.locator("main").innerText())).toEqual([]);
    await axe(page);

    const pdf = await page.pdf({ format: "Letter", preferCSSPageSize: true, printBackground: true });
    mkdirSync(SHOTS, { recursive: true });
    writeFileSync(`${SHOTS}/report.pdf`, pdf);
    expect((pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length, "page 1 and page 2, each one Letter page").toBe(2);
    await page.emulateMedia({ media: "print" });
    await two.screenshot({ path: `${SHOTS}/page-2-print.png`, animations: "disabled" });
  });
});
