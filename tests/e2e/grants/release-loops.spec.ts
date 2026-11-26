import { expect, type Page, test } from "@playwright/test";
import { isoToWallClock } from "@/lib/time";
import { type Credentials, hydrated, loginWithMfa, PAGE_LOAD_MS } from "../helpers";
import { deleteUserByEmail, signedUp } from "../users";
import { bothWidths, CHANGED_AT_REVIEW, HELD, liveJourney, one, open, region, RELEASE_NOTE, sentence, sql } from "./live-journey";

// The ways back of a released application (Phase 5 bridges B4 and B6, fix round 1): the states the full journey does not pass, on the rows and steps of
// live-journey.ts, every step pressed in the app by the person who takes it. A fact changes at internal review (B6): the check that runs, the brief
// again, back to drafting, the new research, a new budget and a new review. A release whose registration fails (B4-c): the package is used from the
// application by another admin, who approves it in their own words (S I-2). The client asks for changes: the text goes back, is changed and is released
// again as version 2, whose stored file is checked by hand first (I5). Version 2 is withdrawn (I3): the way on is the writing again, never an upload. Last,
// the grant closes while it is being written (I1): the one step left is Withdraw. The two failures are the database's, from a trigger on this application's
// version rows that only this spec makes and drops. Every new state passes axe at 1280 and at 390 px and never scrolls sideways; screenshots go to the
// ledger's screens folder (git-ignored, never staged).
const GRANT = "Rural Kiln Grant E2E";
const live = liveJourney({
  src: "e2e-release-loops", grant: GRANT, client: "E2E Grant Release Loops", company: "Cedar Kiln Co (synthetic)",
  ownerEmail: "e2e-release-loops-owner@example.com", staffEmail: "e2e-release-loops-staff@example.com", check: bothWidths,
});
const ADMIN = "e2e-release-loops-admin@example.com";
const ADMIN_NOTE = "The missing form is on its way from the county (synthetic).";
const USE = "Use the released package";
const TO_VERSIONS = "Go to Versions and client approval";
const CLOSED = "The grant is closed. Withdraw the application and tell the client.";
const OPENING = "This section opens with the project and why it matters."; // the first sentence after the client's changes
const PENDING = { said: "The package was released. Open the application and press Use the released package.",
  kept: "The package is not a version of the application yet: an owner or admin uses it on the application page." };
const UNCHECKED = { said: "The released package is registered as a version. This file is still being checked. Try again in a minute. Press Check again on the application.",
  kept: "The package is version 2 of the application. Its stored file is still to be checked on the application page." };
const stage = () => one<{ stage: string }>(`select stage from grant_applications where id = ${live.j.appId}`).stage;
const versionRows = () => one<{ n: number }>(`select count(*)::int as n from grant_application_versions where application_id = ${live.j.appId}`).n;
const versions = (page: Page) => region(page, "Versions and client approval");
const version = (page: Page, n: number) => versions(page).getByRole("list", { name: "Versions" }).getByRole("listitem", { name: `Version ${n}` });
const now = (page: Page) => region(page, "What to do next").locator("li[aria-current='step']");
const openUpload = (page: Page) => versions(page).locator("details[open] > summary", { hasText: /^Upload/ });

// test only: the database refuses this application's version rows, as they are made (the registration fails, B4-c) or as their checked file is recorded.
// Fix round 2 (M-k): no API role may call it, even while a killed run leaves it until the next run's repair.
const repair = () => sql(`do $$ begin drop trigger if exists e2e_release_loops_refuse on public.grant_application_versions;
  drop function if exists private.e2e_release_loops_refuse(); end $$`);
const refuse = (at: "insert" | "update") => {
  sql(`do $$ begin
  create function private.e2e_release_loops_refuse() returns trigger language plpgsql set search_path = '' as $f$ begin
    if new.application_id = ${live.j.appId} and (tg_op = 'INSERT' or new.status = 'registered') then raise exception 'refused for the test'; end if;
    return new;
  end $f$;
  revoke execute on function private.e2e_release_loops_refuse() from public, anon, authenticated, service_role;
  create trigger e2e_release_loops_refuse before ${at} on public.grant_application_versions for each row execute function private.e2e_release_loops_refuse(); end $$`);
  expect(one<{ api: boolean }>(`select bool_or(has_function_privilege(r, 'private.e2e_release_loops_refuse()', 'execute')) as api
    from unnest(array['anon', 'authenticated', 'service_role']) r`)).toEqual({ api: false });
};

test.describe.serial("grant release loops", () => {
  let admin: Credentials;
  test.beforeAll(async () => {
    test.setTimeout(300_000);
    repair(); // left by an interrupted run
    await live.seedRows();
    await live.seedApplication();
    admin = await signedUp(ADMIN, { role: "admin" });
  });
  test.afterAll(async () => {
    repair();
    await live.teardown();
    await deleteUserByEmail(ADMIN);
  });

  test("a fact changes at internal review: the check, the brief again, back to drafting, the new research, a new budget and a new review (B6)", async ({ page, browser }) => {
    test.setTimeout(1_200_000);
    await loginWithMfa(page, live.j.staff);
    await live.prepare(page);
    await live.startWriting(page);
    await live.draft(page);
    await live.budget(page);
    await live.review(page);
    await live.asOwner(browser, live.internalReview);

    // S saves the customer's state again after checking it: a fact the text does not cite
    await live.editFact(page, "State", async () => {}, "The county record (synthetic)");
    await live.checking(page, "loops-review-checking");
    await live.work();
    expect(one(`select stage, eligibility_decision from grant_applications where id = ${live.j.appId}`)).toEqual({ stage: "internal_review", eligibility_decision: "eligible" });
    await open(page, live.writing());
    await expect(live.current(page).getByRole("note")).toHaveText(HELD);
    await bothWidths(page, "loops-review-writing-held");
    await live.briefAgain(page, browser, "loops-review");
    expect(one<{ text: string }>(`select n.text from notifications n join auth.users u on u.id = n.user_id where n.client_id = ${live.j.clientId}
      and n.engine_key like 'grant_brief_approved:%' and u.email = '${live.j.staff.email}' order by n.id desc limit 1`).text)
      .toContain("Proceed. Next: send the writing back to drafting on the Writing page, then take the new research there."); // M9
    // the research is taken at drafting only: every page says the same, with the way back as its link
    await live.applicationGuide(page, "Release to the client", "Send back to drafting", "loops-review-application"); // the review and the checks were done
    await expect(now(page)).toContainText(CHANGED_AT_REVIEW);
    await expect(now(page)).not.toContainText("An owner or admin"); // anyone sends it back
    await open(page, live.writing());
    await expect(live.current(page).getByRole("note")).toHaveText(CHANGED_AT_REVIEW);
    await expect(page.getByRole("button", { name: "Take the new research" })).toHaveCount(0);
    await bothWidths(page, "loops-review-writing-changed");
    for (const path of live.writingPages()) {
      await open(page, `${live.writing()}/${path}`);
      await expect(page.getByRole("note").filter({ hasText: CHANGED_AT_REVIEW }).getByRole("link", { name: "Send back to drafting" })).toHaveAttribute("href", `${live.writing()}#send-back`);
      await expect(page.getByRole("button", { name: "Take the new research" })).toHaveCount(0);
      await bothWidths(page, `loops-review-${path.split("/")[0]}`);
    }
    await live.sendBack(page, "The research changed (synthetic).");
    await live.takeResearch(page, "Our own review"); // the text and the budget were done
    await live.budget(page, true); // the confirmed budget was on the earlier research
    await live.review(page);
    await live.asOwner(browser, live.internalReview);
  });

  test("a release whose registration fails: another admin uses the package and approves it in their own words (B4-c)", async ({ page, browser }) => {
    test.setTimeout(900_000);
    await loginWithMfa(page, live.j.owner);
    refuse("insert");
    const stored = await live.release(page, PENDING);
    repair();
    expect(versionRows()).toBe(0);
    await bothWidths(page, "loops-pending-release");
    await open(page, live.writing());
    await expect(live.current(page)).toContainText("Client approval and submission");
    await expect(live.current(page).getByRole("link", { name: TO_VERSIONS })).toHaveAttribute("href", `${live.application()}#ops-versions`);
    await bothWidths(page, "loops-pending-writing");
    await live.applicationGuide(page, USE, TO_VERSIONS, "loops-pending-application");
    await expect(versions(page)).toContainText("A client package was released and is not a version yet.");
    await expect(versions(page).getByRole("button", { name: USE })).toBeVisible();
    await expect(versions(page)).not.toContainText("I have read version"); // nothing to approve yet
    await expect(openUpload(page)).toHaveCount(0);
    await open(page, `/clients/${live.j.clientId}/grants/my-work`);
    const mine = region(page, "Released packages to use");
    await expect(mine.getByRole("listitem")).toHaveCount(1);
    await expect(mine.getByRole("listitem")).toContainText(GRANT);
    await expect(mine.getByRole("link", { name: USE })).toHaveAttribute("href", `${live.application()}#ops-versions`);
    await bothWidths(page, "loops-pending-my-work");

    // S sees who uses it, and no button
    await live.asPerson(browser, live.j.staff, async (staff) => {
      await live.applicationGuide(staff, USE, TO_VERSIONS, "loops-pending-staff");
      await expect(now(staff)).toContainText("An owner or admin");
      await expect(versions(staff)).toContainText("An owner or admin needs to use the released package.");
      await expect(versions(staff).getByRole("button", { name: USE })).toHaveCount(0);
      await open(staff, `${live.writing()}/approve`);
      await expect(region(staff, "Release to the client")).toContainText(PENDING.kept);
      await open(staff, `/clients/${live.j.clientId}/grants/my-work`);
      await expect(region(staff, "Released packages to use")).toHaveCount(0);
    });

    // an admin who did not release it: O's note is not theirs, so the version asks them why it can go ahead (the checklist is not complete)
    await live.asPerson(browser, admin, async (a) => {
      await open(a, live.application());
      await versions(a).getByRole("button", { name: USE }).click();
      await expect(versions(a).getByRole("status").first()).toHaveText(
        "The released package is version 1, but it is not approved inside the agency yet. Some required documents are not ready. Add a note saying why it can go ahead anyway. Then press Approve for the client on the application.",
        { timeout: PAGE_LOAD_MS });
      await live.applicationGuide(a, "Approve the file inside the agency", TO_VERSIONS, "loops-registered-application");
      await expect(version(a, 1)).toContainText(`Client package · ${live.packageName(1)}`);
      await expect(version(a, 1)).not.toContainText(RELEASE_NOTE);
      const form = versions(a).getByRole("form", { name: "Approve version 1 for the client" });
      await form.getByLabel("Why it can go ahead (required)").fill(ADMIN_NOTE);
      await form.getByRole("button", { name: "Approve for the client" }).click();
      await expect(versions(a).getByRole("status").first()).toContainText("Version 1 is approved inside the agency.", { timeout: PAGE_LOAD_MS });
    });
    expect(one(`select v.version_no, v.export_ref, v.status, v.internal_note, u.email from grant_application_versions v join auth.users u on u.id = v.internal_approved_by
      where v.application_id = ${live.j.appId}`)).toEqual({ version_no: 1, export_ref: stored.id, status: "internal_approved", internal_note: ADMIN_NOTE, email: ADMIN });
    await live.applicationGuide(page, "Get the client's written approval", TO_VERSIONS);
    await open(page, `${live.writing()}/approve`);
    await expect(region(page, "Release to the client")).toContainText("The package is version 1 of the application, approved inside the agency.");
  });

  test("the client asks for changes: the text goes back, is changed and is released again as version 2, its file checked by hand", async ({ page, browser }) => {
    test.setTimeout(1_200_000);
    await loginWithMfa(page, live.j.staff);
    await open(page, live.application());
    const decision = versions(page).getByRole("form", { name: "Record the client's decision" });
    await decision.getByLabel("The client's decision", { exact: true }).selectOption({ label: "Asked for changes" });
    await decision.getByLabel("Who decided").selectOption({ label: "Ines Synthetic" });
    await decision.getByLabel("Their name, as they gave it").fill("Ines Synthetic");
    await decision.getByLabel("How they decided").selectOption("phone");
    await decision.getByLabel("When they decided").fill(isoToWallClock(new Date().toISOString(), "America/New_York"));
    await decision.getByLabel("Note (optional)").fill("Open with the project (synthetic).");
    await decision.getByRole("button", { name: "Record the decision" }).click();
    await expect(versions(page).getByRole("status").first()).toHaveText("Recorded. The lead is told.", { timeout: PAGE_LOAD_MS });
    expect(stage()).toBe("client_review");

    await live.applicationGuide(page, "Change the text and release it again", TO_VERSIONS, "loops-changes-application");
    await expect(now(page)).toContainText("The client asked for changes. Send the writing back to drafting, change it and release it again.");
    const back = versions(page).getByRole("note").filter({ hasText: "The client asked for changes." });
    await expect(openUpload(page)).toHaveCount(0); // a hand upload stays possible lower down, never the step
    await back.getByRole("link", { name: "Send the writing back to drafting" }).click();
    await expect(page).toHaveURL(new RegExp(`${live.writing()}#send-back$`), { timeout: PAGE_LOAD_MS });
    await hydrated(page);
    await bothWidths(page, "loops-changes-writing");
    await live.sendBack(page, "The client asked for another opening (synthetic).");

    const section = live.writingPages().at(-1)!;
    await open(page, `${live.writing()}/${section}`);
    await sentence(page, 1).getByRole("textbox").fill(OPENING);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(region(page, "History")).toContainText("Saved by hand", { timeout: PAGE_LOAD_MS });
    await live.review(page);
    await live.asOwner(browser, async (owner) => {
      await live.internalReview(owner);
      refuse("update");
      await live.release(owner, UNCHECKED);
      repair();
      await bothWidths(owner, "loops-unchecked-release");
    });
    expect(one(`select status, fingerprint from grant_application_versions where application_id = ${live.j.appId} and version_no = 2`)).toEqual({ status: "fingerprinting", fingerprint: null });

    // I5: anyone checks it again; the words are the package's, never an upload
    await live.applicationGuide(page, "Check the released package again", TO_VERSIONS, "loops-unchecked-application");
    await expect(now(page)).toContainText("Press Check again on its version.");
    await expect(versions(page)).not.toContainText("Upload the final file again");
    await expect(openUpload(page)).toHaveCount(0);
    await version(page, 2).getByRole("button", { name: "Check again: version 2" }).click();
    await expect(versions(page).getByRole("status").first()).toHaveText("Version 2 is checked. Its fingerprint is recorded.", { timeout: PAGE_LOAD_MS });
    await live.applicationGuide(page, "Approve the file inside the agency", TO_VERSIONS);
    await live.asOwner(browser, async (owner) => {
      await open(owner, live.application());
      const form = versions(owner).getByRole("form", { name: "Approve version 2 for the client" });
      await form.getByLabel("Why it can go ahead (required)").fill(RELEASE_NOTE);
      await form.getByRole("button", { name: "Approve for the client" }).click();
      await expect(versions(owner).getByRole("status").first()).toContainText("Version 2 is approved inside the agency.", { timeout: PAGE_LOAD_MS });
      const stored = one<{ content_hash: string }>(`select e.content_hash from grant_exports e join grant_application_versions v on v.export_ref = e.id
        where v.application_id = ${live.j.appId} and v.version_no = 2`);
      await live.versionOfRelease(owner, stored, "loops-version-2", 2);
      await expect(version(owner, 1)).toContainText("Replaced by a newer version");
      await open(owner, `${live.writing()}/approve`);
      expect([...(await live.downloadPackage(owner, stored, 2)).keys()]).toContain("README.txt");
    });
  });

  test("version 2 is withdrawn: the way on is the writing; the grant closes while it is written again, and the one step left is Withdraw", async ({ page, browser }) => {
    test.setTimeout(900_000);
    await loginWithMfa(page, live.j.owner);
    await open(page, live.application());
    await version(page, 2).locator("summary", { hasText: "Withdraw this version" }).click();
    const form = versions(page).getByRole("form", { name: "Withdraw version 2" });
    await form.getByLabel("Why it is withdrawn (required)").fill("The client found an old address in it (synthetic).");
    await form.getByRole("button", { name: "Withdraw the version" }).click();
    await expect(versions(page).getByRole("status").first()).toHaveText("Version 2 is withdrawn.", { timeout: PAGE_LOAD_MS });
    expect(stage()).toBe("client_review");
    await live.applicationGuide(page, "Change the text and release it again", TO_VERSIONS, "loops-withdrawn-application");
    await expect(now(page)).toContainText("The version the release made was withdrawn. Send the writing back to drafting, change it and release it again.");
    await expect(openUpload(page)).toHaveCount(0);
    await expect(versions(page).getByRole("note").filter({ hasText: "The version the release made was withdrawn." }).getByRole("link", { name: "Send the writing back to drafting" }))
      .toHaveAttribute("href", `${live.writing()}#send-back`);
    await open(page, `${live.writing()}/approve`);
    await expect(region(page, "Release to the client")).toContainText("The package was version 2 of the application and is not the newest one now.");
    await bothWidths(page, "loops-withdrawn-release");

    await live.asPerson(browser, live.j.staff, async (staff) => {
      await live.sendBack(staff, "The old address (synthetic).");
      // I1: the grant's source closes it (as its sync writes it); every page names the one step left
      live.closeGrant();
      await live.work();
      expect(stage()).toBe("drafting");
      await open(staff, live.application());
      await expect(now(staff)).toContainText(CLOSED);
      await expect(now(staff).getByRole("link")).toHaveText(["Withdraw"]);
      await bothWidths(staff, "loops-closed-application");
      await open(staff, live.strategy());
      await expect(region(staff, "Status and approval")).toContainText(CLOSED);
      await expect(staff.getByRole("button", { name: /^Build the|^Submit for|^Check eligibility/ })).toHaveCount(0);
      await bothWidths(staff, "loops-closed-strategy");
      await open(staff, live.writing());
      await expect(live.current(staff).getByRole("note")).toContainText(CLOSED);
      await expect(staff.getByRole("button", { name: "Take the new research" })).toHaveCount(0);
      await bothWidths(staff, "loops-closed-writing");
      await live.current(staff).getByRole("link", { name: "Withdraw" }).click();
      await expect(staff).toHaveURL(new RegExp(`${live.application()}(#.*)?$`), { timeout: PAGE_LOAD_MS });
      await hydrated(staff);
      await staff.getByRole("button", { name: "Withdraw", exact: true }).click();
      const why = staff.getByRole("form", { name: "Withdraw this application" });
      await why.getByLabel("Why is the customer withdrawing? (required)").fill("The grant closed (synthetic).");
      await why.getByRole("button", { name: "Withdraw the application" }).click();
      await expect(staff.getByRole("main")).toContainText("Stage: Withdrawn", { timeout: PAGE_LOAD_MS });
      await bothWidths(staff, "loops-closed-withdrawn");
    });
    expect(stage()).toBe("withdrawn");
  });
});
