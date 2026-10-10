import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { AUTH_KIND_LABELS } from "../../src/lib/funding/authorizations";
import { claimProblems } from "../../src/lib/funding/claims";
import { MATCH_WORDS, PACKAGE_WORDS } from "../../src/lib/funding/submissions";
import { LINK_COPY } from "../../src/lib/funding/templates";
import { ageMfa, type Credentials, deleteE2eAuthorizations, expand, hydrated, localQuery, loginWithMfa, stepUp } from "./helpers";
import {
  createMember, createPackClient, deleteClientsNamed, deleteUserByEmail, enrollTotp, publishAuthorizationTexts, seedDeal, seedFundingLenders, seedSubmissionLenders,
  SUBMISSION_TEXTS,
} from "./users";

// The matching panel, packaging and submit on a funding deal (Funding Task 24, spec §5.4, §5.5). This spec's own owner (with a TOTP factor
// of its own, signed in once in a context of its own: a code is not used twice) makes a funding client with five fictional lenders
// (seedFundingLenders, seedSubmissionLenders), a business funding deal with figures and a personal funding deal. The client gives the four
// authorizations the package check reads through the document link, so those authorizations are removed as the superuser before the
// client is (FR26: deleteE2eAuthorizations, also run by global setup after a crashed run). No step sets a legal hold (FR22).
const ownerEmail = "e2e-submissions-owner@example.com";
const CLIENT = "E2E Submissions";
const EXAMPLE = "Example Capital (Demo)";
const PDF = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
let owner: Credentials;
let clientId = 0;
let dealId = 0;
let personalId = 0;
let lenders: { active: number; paused: number };
let staff: Page | null = null;

async function axe(page: Page) {
  const { violations } = await new AxeBuilder({ page }).exclude("nextjs-portal").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
}

async function dealPage(id = dealId) {
  await staff!.goto(`/clients/${clientId}/opportunities/${id}`);
  await hydrated(staff!);
  return staff!.getByRole("region", { name: "Lenders", exact: true });
}
const group = (section: ReturnType<Page["getByRole"]>, heading: string) => section.getByRole("region", { name: `${heading}: lenders` });
const lenderItem = (section: ReturnType<Page["getByRole"]>, heading: string, name: string) =>
  group(section, heading).getByRole("listitem").filter({ has: staff!.getByText(name, { exact: true }) });
// a submission of Example Capital's on the deal, by the status its line starts with ("Submitted · Lender portal · …")
const logItem = (section: ReturnType<Page["getByRole"]>, status: string) =>
  section
    .getByRole("list", { name: PACKAGE_WORDS.heading })
    .getByRole("listitem")
    .filter({ has: staff!.getByRole("heading", { name: `${EXAMPLE}: Merchant cash advance` }) })
    .filter({ has: staff!.getByText(new RegExp(`^${status} ·`)) });

test.describe.serial("matching, packaging and submit", () => {
  test.beforeAll(async () => {
    deleteE2eAuthorizations(); // left by an interrupted run
    await deleteClientsNamed(CLIENT);
    const made = await createMember(ownerEmail, { role: "owner" });
    owner = { email: ownerEmail, password: made.password, totpSecret: await enrollTotp(ownerEmail, made.password) };
    clientId = await createPackClient(owner, CLIENT, "funding");
    lenders = await seedFundingLenders(clientId);
    await seedSubmissionLenders(clientId);
    await publishAuthorizationTexts(clientId, SUBMISSION_TEXTS);
    dealId = await seedDeal(clientId, {
      name: "Bakery expansion", stageKey: "matching", pipelineKey: "business_funding", company: "Acme Bakery LLC", contactFirst: "Robin", contactLast: "Baker", ownerEmail,
      custom: { product: "Merchant cash advance", amount_requested: 5_000_000, months_in_business: 12, avg_monthly_deposits: 2_000_000, state: "TX", industry: "Restaurants" },
    });
    personalId = await seedDeal(clientId, {
      name: "Debt consolidation", stageKey: "pre_qualified", pipelineKey: "personal_funding", company: "Sam Lee household", contactFirst: "Sam", contactLast: "Lee", ownerEmail,
      custom: { product: "Personal loan", amount_requested: 1_500_000, annual_income_stated: 5_000_000, monthly_debt_stated: 200_000 },
    });
  });
  test.afterAll(async () => {
    await staff?.context().close();
    deleteE2eAuthorizations();
    await deleteClientsNamed(CLIENT); // its vault file too
    await deleteUserByEmail(ownerEmail);
  });

  test("the matching panel lists a fit, an exclusion in words and an unknown", async ({ browser }) => {
    staff = await (await browser.newContext()).newPage();
    await loginWithMfa(staff, owner);
    const section = await dealPage();
    await expect(section.getByRole("heading", { level: 3, name: MATCH_WORDS.heading })).toBeVisible();

    const fit = lenderItem(section, MATCH_WORDS.fits, EXAMPLE);
    await expect(fit).toContainText("Active");
    await expect(fit).toContainText(`${MATCH_WORDS.meets}: 12 months in business (needs 6)`);
    await expect(fit.locator("summary", { hasText: `Package for ${EXAMPLE}` })).toHaveCount(1);
    await expect(lenderItem(section, MATCH_WORDS.excluded, "Third Lender (Demo)")).toContainText("needs 24 months in business; this file has 12");

    const unknown = lenderItem(section, MATCH_WORDS.unknown, "Fourth Lender (Demo)");
    await expect(unknown).toContainText(`${MATCH_WORDS.missing}: credit range`);
    await expect(unknown.getByRole("link", { name: "see how to join" })).toHaveAttribute("href", `/clients/${clientId}/funding/programs#program-fourth_demo`);
    await expect(unknown.locator("summary")).toHaveCount(0); // FR45: a lender files cannot go to yet has no package
    await expect(lenderItem(section, MATCH_WORDS.unknown, "Personal Lender (Demo)")).toContainText(`${MATCH_WORDS.missing}: criteria for Merchant cash advance not entered`);
    await expect(section.getByText("Sample Funding (Demo)")).toHaveCount(0); // FR40: paused, so left out of matching

    const text = await section.innerText();
    for (const code of ["mca", "prospect", "min_months", "packaged", "_cents"]) expect(text).not.toContain(code);
    expect(claimProblems(text)).toEqual([]);
    await axe(staff);
  });

  test("packaging names the missing authorization until the client accepts it on the link", async ({ browser }) => {
    let section = await dealPage();
    let fit = lenderItem(section, MATCH_WORDS.fits, EXAMPLE);
    await fit.locator("summary", { hasText: `Package for ${EXAMPLE}` }).click();
    await expect(fit.getByRole("radio", { name: "Lender portal" })).toBeChecked(); // its own channel
    await fit.getByRole("button", { name: MATCH_WORDS.make }).click();
    const missing = fit.getByRole("alert");
    await expect(missing).toBeFocused();
    for (const words of [
      `Get the client's authorization to share their file with ${EXAMPLE}`,
      `Get the client's soft credit pull authorization for ${EXAMPLE}`,
      `Get the client's application authorization for ${EXAMPLE}, Merchant cash advance`,
      "Get the client's acceptance of the fee terms",
    ]) {
      await expect(missing).toContainText(words);
    }
    expect(localQuery<{ n: number }>(`select count(*)::int as n from public.submissions s join public.clients c on c.id = s.client_id where c.name = '${CLIENT}'`)).toEqual([{ n: 0 }]);

    // staff ask for the four through the link, naming the lenders (carry 5), and a bank statement
    const form = await expand(staff!, "Request documents");
    await form.getByRole("button", { name: "Add a document" }).click();
    await form.getByLabel("What the client uploads").fill("Bank statements");
    await form.getByLabel("Type").selectOption("bank_statement");
    for (const kind of ["data_sharing", "credit_pull", "application", "fee_terms"] as const) await form.getByRole("checkbox", { name: AUTH_KIND_LABELS[kind] }).check();
    const pick = (legend: string, name: string) => form.getByRole("group", { name: legend }).getByRole("checkbox", { name, exact: true }).check();
    await pick("Lenders it may go to", EXAMPLE);
    await pick("Lenders it may go to", "Sample Funding (Demo)");
    await pick("Lenders that may check (optional)", EXAMPLE);
    await pick("Lenders that receive the application", EXAMPLE);
    await expect(form.getByLabel("Product")).toHaveValue("Merchant cash advance");
    await form.getByRole("button", { name: "Make the link" }).click();
    await expect(form.getByRole("status")).toHaveText("Link made. Copy it from the box above: it is shown only once.");
    const url = await staff!.getByRole("region", { name: "Documents" }).getByLabel("Document link").inputValue();

    // the client reads the lenders by name before each tick, agrees to all four and uploads the statement
    const client = await (await browser.newContext()).newPage();
    await client.goto(url);
    await hydrated(client);
    const sharing = client.getByRole("article", { name: SUBMISSION_TEXTS.data_sharing.title });
    await expect(sharing).toContainText(`${LINK_COPY.scopeLenderNames}${EXAMPLE}, Sample Funding (Demo)`);
    // fix round 1, M6: each box says what the client agrees the lender may do
    await expect(client.getByRole("article", { name: SUBMISSION_TEXTS.credit_pull.title })).toContainText(`${LINK_COPY.scopeLenderNamesPull}${EXAMPLE}`);
    await expect(client.getByRole("article", { name: SUBMISSION_TEXTS.application.title })).toContainText(`${LINK_COPY.scopeLenderNamesApplication}${EXAMPLE}`);
    await expect(client.getByText(LINK_COPY.scopeLenderNames, { exact: true })).toHaveCount(1); // the data-sharing box only
    for (const kind of ["data_sharing", "credit_pull", "application", "fee_terms"] as const) {
      const box = client.getByRole("article", { name: SUBMISSION_TEXTS[kind].title });
      await box.getByRole("checkbox").check();
      await box.getByRole("button", { name: /^Confirm/ }).click();
      await expect(box.getByRole("status")).toHaveText(LINK_COPY.agreed);
    }
    const statement = client.getByRole("listitem").filter({ has: client.getByRole("heading", { name: "Bank statements" }) });
    await statement.getByLabel(LINK_COPY.uploadLabel).setInputFiles({ name: "March statement.pdf", mimeType: "application/pdf", buffer: PDF });
    await statement.getByRole("button", { name: /^Upload/ }).click();
    await expect(statement.getByRole("status")).toHaveText(LINK_COPY.uploaded);
    await client.context().close();

    // now the check passes and the package is made
    section = await dealPage();
    fit = lenderItem(section, MATCH_WORDS.fits, EXAMPLE);
    await fit.locator("summary", { hasText: `Package for ${EXAMPLE}` }).click();
    await fit.getByRole("button", { name: MATCH_WORDS.make }).click();
    await expect(fit.getByRole("status")).toHaveText(MATCH_WORDS.packaged);
    await expect(fit).toContainText(`${MATCH_WORDS.open}: Packaged, not sent yet`);
    await expect(fit.locator("summary")).toHaveCount(0); // one open submission per lender
    await expect(logItem(section, "Packaged, not sent yet")).toContainText("Lender portal");
    const [row] = localQuery<{ status: string; channel: string; grants: number }>(
      `select s.status, s.channel, cardinality(s.authorization_ids) as grants from public.submissions s join public.clients c on c.id = s.client_id where c.name = '${CLIENT}'`,
    );
    expect(row).toEqual({ status: "packaged", channel: "portal", grants: 4 });
    await axe(staff!);
  });

  test("each document download in a package is a logged vault open with the lender's name", async () => {
    test.setTimeout(120_000); // stepUp waits up to 30 seconds for a new code
    await ageMfa(staff!, owner.email); // signed in "long ago": the download must ask for a fresh code
    const section = await dealPage();
    const sent = logItem(section, "Packaged, not sent yet");
    await sent.locator("summary", { hasText: PACKAGE_WORDS.open }).click();
    const pack = sent.getByRole("region", { name: `Package for ${EXAMPLE}` });
    await expect(pack.getByRole("heading", { name: PACKAGE_WORDS.answers })).toBeVisible();
    await expect(pack.getByRole("button", { name: "Copy Business name" })).toBeVisible();
    await expect(pack.getByRole("button", { name: "Copy Amount requested" })).toBeVisible();
    await expect(pack).toContainText("$50,000.00");
    await expect(pack).toContainText("Bank statement: bank-statement-1.pdf");
    expect(await pack.innerText()).not.toMatch(/zip|download all/i);

    await pack.getByRole("button", { name: "Download bank-statement-1.pdf" }).click();
    const dialog = staff!.getByRole("dialog", { name: "Open bank-statement-1.pdf" });
    await expect(dialog.getByLabel("Submission to a lender")).toBeChecked();
    await dialog.getByRole("button", { name: "Open", exact: true }).click();
    await expect(dialog.getByLabel("6-digit code")).toBeFocused(); // the server said STEP_UP
    const download = staff!.waitForEvent("download");
    await stepUp(staff!, owner);
    expect((await download).suggestedFilename()).toBe("bank-statement-1.pdf");
    await expect(dialog.getByRole("status")).toHaveText("Downloaded bank-statement-1.pdf.");
    await dialog.getByRole("button", { name: "Close" }).click();
    const logged = localQuery<{ action: string; reason: string; reason_text: string; refusal: string | null; file_name: string }>(
      `select l.action, l.reason, l.reason_text, l.refusal, d.file_name from public.vault_access_log l join public.vault_documents d on d.id = l.item_id where l.client_id = ${clientId} and l.item_kind = 'document' and l.action in ('download', 'failed_attempt') order by l.id`,
    );
    expect(logged).toEqual([
      { action: "failed_attempt", reason: "submission", reason_text: `Submission to ${EXAMPLE}`, refusal: "STEP_UP", file_name: "bank-statement-1.pdf" },
      { action: "download", reason: "submission", reason_text: `Submission to ${EXAMPLE}`, refusal: null, file_name: "bank-statement-1.pdf" },
    ]);

    // Mark submitted records the files and answers ticked as used
    await pack.getByRole("checkbox", { name: `${PACKAGE_WORDS.used}: Contact name` }).uncheck();
    await pack.getByRole("button", { name: PACKAGE_WORDS.markSubmitted }).click();
    const done = logItem(section, "Submitted");
    await expect(done.getByRole("status").filter({ hasText: PACKAGE_WORDS.marked })).toBeFocused();
    await expect(done).toContainText("Submitted · Lender portal");
    const [row] = localQuery<{ status: string; documents: string[]; keys: string[] }>(
      `select s.status, array(select d.file_name from public.vault_documents d where d.id = any (s.document_ids)) as documents, s.field_keys as keys from public.submissions s join public.clients c on c.id = s.client_id where c.name = '${CLIENT}'`,
    );
    expect(row).toEqual({ status: "submitted", documents: ["bank-statement-1.pdf"], keys: expect.arrayContaining(["business_name", "amount_requested", "product"]) });
    expect(row!.keys).not.toContain("contact_name");
    await expect(staff!.getByRole("region", { name: "Tasks" })).toContainText(`Follow up: ${EXAMPLE}, Merchant cash advance submission`);
  });

  test("the email package has no send button and no attachment", async () => {
    // a stacking situation (carry 8): Example Capital bans double funding and the statements show a position
    localQuery(`update public.lenders set bans_double_funding = true where id = ${lenders.active} returning id`);
    localQuery(`update public.opportunities set custom = custom || '{"positions": 1}' where id = ${dealId} returning id`);
    let section = await dealPage();
    // a submission is withdrawn while its status allows it (FR46), and the lender can be packaged again
    const sent = logItem(section, "Submitted");
    await sent.locator("summary", { hasText: PACKAGE_WORDS.withdraw }).click();
    await sent.getByRole("button", { name: `${PACKAGE_WORDS.withdrawButton}: ${EXAMPLE}` }).click();
    const withdrawn = logItem(section, "Withdrawn");
    await expect(withdrawn.getByRole("status").filter({ hasText: PACKAGE_WORDS.withdrawn })).toBeFocused();
    await expect(withdrawn.locator("summary")).toHaveCount(0);

    const fit = lenderItem(section, MATCH_WORDS.fits, EXAMPLE);
    await fit.locator("summary", { hasText: `Package for ${EXAMPLE}` }).click();
    await fit.getByRole("radio", { name: "Email" }).check();
    await expect(fit).toContainText(`${MATCH_WORDS.stacking}: ${EXAMPLE} bans double funding and this file shows 1 position`);
    await fit.getByRole("button", { name: MATCH_WORDS.make }).click();
    const ack = fit.getByRole("checkbox", { name: MATCH_WORDS.acknowledge });
    await expect(fit.getByText(MATCH_WORDS.ackNeeded)).toBeVisible(); // required whenever the stacking line shows
    await expect(ack).toBeFocused();
    await ack.check();
    await fit.getByRole("button", { name: MATCH_WORDS.make }).click();
    await expect(fit.getByRole("status")).toHaveText(MATCH_WORDS.packaged);
    expect(
      localQuery<{ acknowledged: boolean }>(`select stacking_ack_by is not null as acknowledged from public.submissions where opportunity_id = ${dealId} and status = 'packaged'`),
    ).toEqual([{ acknowledged: true }]);

    section = await dealPage();
    const packaged = logItem(section, "Packaged, not sent yet");
    await expect(packaged).toContainText("Packaged, not sent yet · Email");
    await packaged.locator("summary", { hasText: PACKAGE_WORDS.open }).click();
    const pack = packaged.getByRole("region", { name: `Package for ${EXAMPLE}` });
    const note = await pack.getByLabel(PACKAGE_WORDS.coverNote).inputValue();
    expect(note).toContain(`Hello ${EXAMPLE} team,`);
    expect(note).toContain("- Bank statement (bank-statement-1.pdf)");
    expect(note).toContain("- Business name: Acme Bakery LLC");
    expect(note).toContain("- Amount requested: $50,000.00");
    // fix round 1, M5: the note follows the answers ticked as used, in email too
    await pack.getByRole("checkbox", { name: `${PACKAGE_WORDS.used}: Amount requested` }).uncheck();
    expect(await pack.getByLabel(PACKAGE_WORDS.coverNote).inputValue()).not.toContain("Amount requested");
    expect(claimProblems(note)).toEqual([]);
    await expect(pack.getByText(PACKAGE_WORDS.coverHint)).toBeVisible();
    await expect(pack.getByRole("button", { name: PACKAGE_WORDS.copyNote })).toBeVisible();
    await expect(pack.getByRole("button", { name: "Download bank-statement-1.pdf" })).toBeVisible(); // attached by the person, from their own mailbox
    await expect(pack.getByRole("button", { name: /send/i })).toHaveCount(0);
    await expect(pack.locator('input[type="file"], a[href^="mailto:"]')).toHaveCount(0);
    expect(await pack.innerText()).not.toMatch(/attachment|\bsend\b/i);
    await axe(staff!);
  });

  test("once a lender is chosen, the readiness card judges debt-to-income and documents against that lender", async () => {
    await dealPage(personalId);
    const card = staff!.getByRole("region", { name: "Readiness checklist" });
    await expect(card).toContainText("Debt-to-income: needs a chosen lender");
    await expect(card).toContainText("Minimum income: needs a chosen lender");
    await expect(card).toContainText("Documents for the lender: needs a chosen lender");

    // the deal's open submission chooses the lender; seeded as the superuser (the package itself is the test above)
    localQuery(
      `insert into public.submissions (client_id, opportunity_id, lender_id, product, authorization_ids) select l.client_id, ${personalId}, l.id, 'Personal loan', '{}' from public.lenders l where l.client_id = ${clientId} and l.name = 'Personal Lender (Demo)' returning id`,
    );
    const section = await dealPage(personalId);
    await expect(card).toContainText("Debt-to-income is 48%, above Personal Lender (Demo)'s stated maximum of 40%");
    await expect(card).toContainText("Stated annual income of $50,000.00 is below Personal Lender (Demo)'s stated minimum of $60,000.00");
    await expect(card).toContainText("Documents for Personal Lender (Demo) are not all on file: Bank statement, Tax return");
    expect(await card.innerText()).not.toMatch(/bank_statement|tax_return/);
    await expect(section.getByRole("list", { name: PACKAGE_WORDS.heading })).toContainText("Personal Lender (Demo): Personal loan");
    await axe(staff!);
  });

  test("a lender paused after a submission keeps that open submission on the deal, and drops out of new matches", async () => {
    await staff!.goto(`/clients/${clientId}/funding/lenders/${lenders.active}`);
    await hydrated(staff!);
    const status = staff!.getByRole("region", { name: "Status" });
    await status.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(status.getByRole("status").filter({ hasText: "Status changed." })).toBeVisible();

    const section = await dealPage();
    const packaged = logItem(section, "Packaged, not sent yet");
    await expect(packaged).toContainText("Packaged, not sent yet · Email"); // the open submission stays on the deal
    for (const heading of [MATCH_WORDS.fits, MATCH_WORDS.unknown, MATCH_WORDS.excluded]) await expect(group(section, heading).getByText(EXAMPLE, { exact: true })).toHaveCount(0);
    // the database checks again at the send: a paused lender's package is not sent, and its own message says why
    await packaged.locator("summary", { hasText: PACKAGE_WORDS.open }).click();
    await packaged.getByRole("button", { name: PACKAGE_WORDS.markSubmitted }).click();
    await expect(packaged.getByRole("alert")).toHaveText("The package check did not pass. Open the deal to see what is missing.");
    expect(localQuery<{ status: string }>(`select s.status from public.submissions s join public.lenders l on l.id = s.lender_id where l.client_id = ${clientId} and l.id = ${lenders.active} order by s.id`)).toEqual([
      { status: "withdrawn" },
      { status: "packaged" },
    ]);
  });
});
