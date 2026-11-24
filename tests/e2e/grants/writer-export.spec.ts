import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { seedSql, writerFixtures } from "../../../scripts/seed-grant-writer";
import { axe, type Credentials, hydrated, localQuery, loginWithMfa, PAGE_LOAD_MS } from "../helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp, superuser } from "../users";

// The files section of the Release and files page (grant writer Phase 4 Task 22, spec §15, §18). This spec's owner and staff member S join
// the suite's single agency; S is assigned to the grant workspace the writer seed makes in this spec's funding client from the hand-written
// fixture (test data) nsf-rubric-full. S starts the writing and confirms the plan on the pages; the Project Description gets text as the
// database owner (the drafting is not this spec's). From the Writing page S opens the files, makes a PDF draft, sees what it lists to fix,
// downloads it, and reads it back: page 1 carries both marks, "Draft, not for submission" and "TEST DATA. NOT FOR SUBMISSION.". Every state
// passes axe; screenshots go to the plan's own folder (git-ignored).
const ownerEmail = "e2e-writer-export-owner@example.com";
const staffEmail = "e2e-writer-export-staff@example.com";
const CLIENT = "E2E Grant Writer Export";
const SHOTS = ".superpowers/sdd/2026-11-16-grant-writer-phase-4/screens";
const DRAFT_MARK = "Draft, not for submission";
const TEST_MARK = "TEST DATA. NOT FOR SUBMISSION.";
let staff: Credentials;
let clientId = 0;
let app = 0;

async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}

async function shots(page: Page, name: string) {
  const style = "nextjs-portal { display: none !important; }";
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true, animations: "disabled", style });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true, animations: "disabled", style });
  if (size) await page.setViewportSize(size);
}

// superuser, with the database's own words when it refuses (the CLI writes them to stdout)
function sql(statement: string) {
  try {
    superuser(statement);
  } catch (error) {
    throw new Error(`${(error as { stdout?: string }).stdout ?? ""}`.trim() || String(error));
  }
}

// The seed's own statement (scripts/seed-grant-writer.ts) over the one fixture, run as the local superuser from a file, as the seed runs it.
function seed() {
  const dir = mkdtempSync(join(tmpdir(), "e2e-writer-export-"));
  try {
    const file = join(dir, "seed.sql");
    writeFileSync(file, seedSql(clientId, writerFixtures().filter((f) => f.name === "nsf-rubric-full")));
    execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "db", "query", "--local", "--agent", "no", "-f", file], { encoding: "utf8", stdio: "pipe" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const writing = () => `/clients/${clientId}/grants/applications/${app}/writing`;

// A staff version of a section, written as the database owner on top of its current one, with its true body hash (as
// grant_section_version_save writes it: an export checks the stored text against it).
type S = { id: number; text: string; kind: string; cites?: string[] };
function writeText(title: string, sentences: S[]) {
  const body = JSON.stringify({ paragraphs: [{ sentences: sentences.map((s) => ({ cites: [], ...s })) }] }).replaceAll("'", "''");
  sql(`do $$ declare s public.grant_proposal_sections; v bigint; b jsonb := '${body}'::jsonb; begin
  select x.* into s from public.grant_proposal_sections x join public.grant_proposals p on p.id = x.proposal_id where p.application_id = ${app} and x.title = '${title}';
  insert into public.grant_section_versions (client_id, workspace_id, section_id, version_no, parent_version_id, input_id, action, author_kind, body, body_hash,
                                             word_count, char_count, ai_derived)
  values (s.client_id, s.workspace_id, s.id, (select coalesce(max(x.version_no), 0) + 1 from public.grant_section_versions x where x.section_id = s.id),
          s.current_version_id, (select p.input_id from public.grant_proposals p where p.id = s.proposal_id), 'manual_edit', 'staff', b,
          encode(sha256(convert_to(private.grant_json_canonical(b), 'UTF8')), 'hex'), 10, 60, false)
  returning id into v;
  update public.grant_proposal_sections set current_version_id = v where id = s.id;
end $$`);
}

// The text of each page of a PDF, through pdfjs-dist (the app's own reader, loaded here in the test's Node only).
async function pageTexts(bytes: Uint8Array): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: bytes, useSystemFonts: false, verbosity: 0 }); // verbosity 0: no font-data warnings in the run's output
  const doc = await task.promise;
  const texts: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const content = await (await doc.getPage(n)).getTextContent();
    texts.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" ").replace(/\s+/g, " "));
  }
  await task.destroy();
  return texts;
}

test.describe.serial("grant writer export", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run; the client's removal takes its writing and its exports with it
    const owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "funding");
    staff = await signedUp(staffEmail, { role: "staff", clientIds: [clientId] });
    seed();
    app = localQuery<{ id: number }>(`select a.id from grant_applications a join grant_opportunities o on o.id = a.opportunity_id
      where a.client_id = ${clientId} and o.source_id = 'fixture-writer-nsf-rubric-full'`)[0]!.id;
    superuser(`insert into public.grant_workspace_staff (client_id, workspace_id, user_id)
      select a.client_id, a.workspace_id, u.id from public.grant_applications a, auth.users u where a.id = ${app} and u.email = '${staffEmail}'`);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    for (const email of [staffEmail, ownerEmail]) await deleteUserByEmail(email);
  });

  test("S makes a PDF draft from the files section, sees what it lists, downloads it and finds both marks on page 1", async ({ page }) => {
    test.setTimeout(300_000); // one journey: the plan, the file, axe scans, screenshots at two widths
    await loginWithMfa(page, staff);
    await open(page, writing());
    await page.getByRole("button", { name: "Start writing" }).click();
    await expect(page).toHaveURL(new RegExp(`${writing()}/plan$`), { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    const unplaced = page.getByRole("region", { name: /^Not yet placed/ });
    if ((await unplaced.count()) > 0) {
      for (const field of await unplaced.getByLabel("Or say how the sections answer it").all()) await field.fill("Every section answers it together (synthetic).");
      await unplaced.getByRole("button", { name: "Save" }).click();
      await expect(unplaced.getByRole("status")).toHaveText("Saved.");
    }
    await page.getByRole("button", { name: "Confirm plan" }).click();
    await expect(page).toHaveURL(new RegExp(`${writing()}$`), { timeout: PAGE_LOAD_MS });
    writeText("Project Description", [
      { id: 1, text: "This section describes the proposed work and why it matters.", kind: "framing" },
      { id: 2, text: "Quillfeather Robotics LLC designs and builds field sensors for agriculture.", kind: "fact", cites: ["fact:-1106"] },
    ]);

    // the Writing page leads to the files; none yet
    await open(page, writing());
    await page.getByRole("region", { name: "Budget, review and sign-offs" }).getByRole("link", { name: "Open the files" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Release and files" })).toBeVisible({ timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await expect(page.getByRole("note").filter({ hasText: "Test data" })).toBeVisible();
    const files = page.getByRole("region", { name: "Files" });
    await expect(files).toContainText("No files yet.");
    await axe(page);
    await shots(page, "writing-files-empty");

    // a PDF draft: made, then what it lists to fix before the client package
    await files.getByRole("radio", { name: /PDF/ }).check();
    await files.getByRole("button", { name: "Make a draft file" }).click();
    await expect(files.getByRole("form", { name: "Make a draft file" }).getByRole("status")).toContainText("The draft file is made.", { timeout: PAGE_LOAD_MS });
    const listed = files.getByRole("list", { name: "To fix before the client package" });
    await expect(listed).toContainText("\"Project Summary\" is required and has no text.");
    const row = files.getByRole("listitem").filter({ hasText: "Draft, PDF" });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Test data");
    await axe(page);
    await shots(page, "writing-files-draft");

    // the download: the file the route rebuilt and checked, with both marks on page 1
    const download = page.waitForEvent("download");
    await row.getByRole("button", { name: /^Download/ }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("TEST-DATA-Advanced-Sensing-Small-Business-Research-Phase-I-draft.pdf");
    await expect(row.getByRole("status")).toHaveText("Downloaded.");
    const [first] = await pageTexts(new Uint8Array(readFileSync(await file.path())));
    expect(first).toContain(DRAFT_MARK);
    expect(first).toContain(TEST_MARK);
    expect(first).toContain("Quillfeather Robotics LLC designs and builds field sensors for agriculture.");
    const [audit] = localQuery<{ n: number }>(`select count(*)::int as n from audit_log a join auth.users u on u.id = a.actor_user_id
      where a.action = 'grant_export.download' and a.client_id = ${clientId} and u.email = '${staffEmail}'`);
    expect(audit!.n).toBe(1);
    await axe(page);
  });
});
