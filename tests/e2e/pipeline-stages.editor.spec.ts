import { expect, type Page, test } from "@playwright/test";
import { type Credentials, hydrated, loginWithMfa } from "./helpers";
import { createPackClient, deleteClientsNamed, deleteUserByEmail, signedUp } from "./users";

// Task QF-7: QA-3 phase B's SET-016 (passed), ported as an editor spec (Chromium, Firefox and WebKit, playwright.editors.config.ts): a stage
// of the HVAC pack's first pipeline in Settings → Pipelines moved below the next one with the mouse, the order kept after a reload. This
// spec's own owner and HVAC client.
const CLIENT = "E2E Pipeline Stage Editors";
const ownerEmail = "e2e-stages-editor-owner@example.com";
let owner: Credentials;
let clientId = 0;

const stageList = (page: Page) => page.getByRole("list", { name: /^Stages of / }).first();
const stageNames = (page: Page) => stageList(page).getByRole("heading", { level: 3 }).allTextContents();

test.describe("pipeline stages", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT); // left by an interrupted run
    owner = await signedUp(ownerEmail, { role: "owner" });
    clientId = await createPackClient(owner, CLIENT, "hvac");
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
    await deleteUserByEmail(ownerEmail);
  });

  test("a stage moved below the next one, in its new place after a reload", async ({ page, browserName }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginWithMfa(page, owner);
    await page.goto(`/clients/${clientId}/settings/pipelines`);
    await hydrated(page);
    const before = await stageNames(page);
    expect(before.length).toBeGreaterThan(2);
    const [first, second] = [before[0]!, before[1]!];
    const items = stageList(page).getByRole("listitem");

    if (browserName === "webkit") {
      // Playwright's WebKit on Windows never starts an HTML5 drag (the mouse moves, no dragstart fires), so in WebKit the stage moves by its
      // ⋮ menu with the keys: the way a keyboard user moves it (WCAG 2.5.7)
      await page.getByRole("button", { name: `More actions for stage ${first}`, exact: true }).focus();
      await page.keyboard.press("Enter");
      const menu = page.getByRole("menu");
      await expect(menu.locator(":focus")).toHaveCount(1);
      for (let i = 0; i < 5 && (await menu.locator(":focus").textContent())?.trim() !== "Move down"; i++) await page.keyboard.press("ArrowDown");
      await expect(menu.locator(":focus")).toHaveText("Move down");
      await page.keyboard.press("Enter");
    } else {
      // the mouse: the first stage taken by its grip and dropped on the lower part of the second
      const [a, b] = [(await items.nth(0).boundingBox())!, (await items.nth(1).boundingBox())!];
      await page.mouse.move(a.x + 12, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(a.x + 12, a.y + a.height / 2 + 8, { steps: 3 }); // a native drag starts only after the pointer has moved a little
      await page.mouse.move(b.x + 12, b.y + b.height * 0.8, { steps: 12 });
      await page.mouse.up();
    }
    await expect(stageList(page).getByRole("heading", { level: 3 }).nth(0)).toHaveText(second);
    await expect(stageList(page).getByRole("heading", { level: 3 }).nth(1)).toHaveText(first);

    await page.reload();
    await hydrated(page);
    expect(await stageNames(page)).toEqual([second, first, ...before.slice(2)]);
  });
});
