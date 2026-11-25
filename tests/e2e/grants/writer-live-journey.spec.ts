import { expect, test } from "@playwright/test";
import { axe, loginWithMfa } from "../helpers";
import { docxText, FACT_SENTENCE, LEGAL, liveJourney, MARKER, one, open, pdfText, TEST_MARK } from "./live-journey";

// The live journey (grant writer Phase 4 Task 27 Step 1): the writer on live rows, end to end, from the application page to the client
// package, on the rows and steps of live-journey.ts (seedRows, seedApplication).
// S, staff on the workspace: opens the application, follows its Writing link, starts writing (the research taken from Phase 3 then, origin
// phase3), confirms the plan. A cited fact is then edited on the customer's Evidence page: the brief goes stale and Phase 3 holds the new research back.
// The pages name what comes first (Phase 5 bridge B6): the check that runs, then S builds the brief again, records the client's confirmations and submits
// it, O approves it, the application still at drafting; a take pressed on a page left open while the brief went stale again is refused in GR100's words;
// then S takes the new research, drafts the section, builds and confirms the budget by hand and asks for a review. O, owner:
// sends the text to internal review, waives the grant professional review, ticks the hand checks, releases it to the client and downloads the
// client package. The application is at client_review; the package is the workspace's platform_export document, its bytes the stored ones,
// and its narrative (PDF and DOCX) holds the drafted text with no test mark and no citation marker. Every page passes axe.
const live = liveJourney({
  src: "e2e-writer-live", grant: "Rural Equipment Grant E2E", client: "E2E Grant Writer Live Journey", company: "Harbor Mill Co (synthetic)",
  ownerEmail: "e2e-writer-live-owner@example.com", staffEmail: "e2e-writer-live-staff@example.com",
});

test.describe.serial("grant writer live journey", () => {
  test.beforeAll(async () => {
    test.setTimeout(300_000); // the rows, two worker runs
    await live.seedRows();
    await live.seedApplication();
    expect(one<{ n: number }>(`select count(*)::int as n from grant_writer_inputs where application_id = ${live.j.appId}`).n).toBe(0); // nothing taken before Start writing
  });
  test.afterAll(async () => {
    await live.teardown();
  });

  test("S starts writing from the application page, gets past a fact edit with the Strategy page's buttons, drafts, budgets and asks for a review", async ({ page, browser }) => {
    test.setTimeout(1_200_000); // one journey: the plan, the brief again, the take twice, the worker's runs, many saves, axe on every page
    await loginWithMfa(page, live.j.staff);
    await live.prepare(page);
    await live.startWriting(page);
    await live.wayBack(page, browser, { refused: true });
    await live.draft(page);
    await live.budget(page);
    await live.review(page);
    expect(live.j.claude!.requests.length).toBe(10); // the brief's four calls twice, one draft, one review of the one criterion
  });

  test("O sends it to internal review, waives the review, ticks the hand checks, releases it and downloads the client package", async ({ page }) => {
    test.setTimeout(500_000);
    await loginWithMfa(page, live.j.owner);
    await live.internalReview(page);
    const stored = await live.release(page);
    const entries = await live.downloadPackage(page, stored);
    expect([...entries.keys()]).toEqual(expect.arrayContaining(["narrative.docx", "narrative.pdf", "budget.docx", "budget.pdf", "README.txt"]));
    // the narrative, in both files: the drafted text with no test mark and no source marker
    for (const [name, text] of [["narrative.pdf", await pdfText(entries.get("narrative.pdf")!)], ["narrative.docx", await docxText(entries.get("narrative.docx")!)]] as const) {
      expect(text, name).toContain(FACT_SENTENCE);
      expect(text, name).toContain(`Applicant: ${LEGAL}`);
      expect(text, name).not.toContain(TEST_MARK);
      expect(text, name).not.toMatch(MARKER);
    }
    await axe(page);

    // back on the Writing page: the guide stands at the client's approval
    await open(page, live.writing());
    await expect(live.current(page)).toContainText("Client approval and submission");
    await expect(page.getByRole("region", { name: "Budget, review and sign-offs" })).toContainText("Released to the client on");
    await axe(page);

    // and on the application page Phase 5's step leads: the package is the version the client approves (bridge B4)
    await expect(live.current(page).getByRole("link", { name: "Go to Versions and client approval" })).toHaveAttribute("href", `${live.application()}#ops-versions`);
    await live.versionOfRelease(page, stored);
  });
});
