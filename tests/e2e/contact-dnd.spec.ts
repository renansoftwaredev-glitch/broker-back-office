import { expect, test, type Page } from "@playwright/test";
import { axe, hydrated, localQuery, loginWithMfa, owner } from "./helpers";
import { createClientAsAdmin, deleteClientsNamed } from "./users";

// Do not disturb on the contact page (engine Task 28b, rulings EN127 and EN128). Usability acceptance: one click turns a channel or all of
// them on or off; a STOP shows the texts switch on at once with "They texted STOP on <date>"; turning that off asks first, in plain words,
// and the card then says texts are still blocked until they text START. The contacts are made as the superuser; the STOP goes through
// sms_opt_out, the function the inbound text route calls.
const CLIENT = "E2E Do Not Disturb";
let clientId = 0;
let plain = 0;
let stopped = 0;

const contactOf = (first: string, phone: string) =>
  localQuery<{ id: number }>(`insert into public.contacts (client_id, first_name, phone) values (${clientId}, '${first}', '${phone}') returning id`)[0]!.id;

async function open(page: Page, contactId: number) {
  await page.goto(`/clients/${clientId}/contacts/${contactId}`);
  await hydrated(page);
  return page.getByRole("region", { name: "Do not disturb" });
}

test.describe.serial("do not disturb", () => {
  test.beforeAll(async () => {
    await deleteClientsNamed(CLIENT);
    clientId = await createClientAsAdmin(CLIENT);
    plain = contactOf("Dana", "+12125550191");
    stopped = contactOf("Sam", "+12125550192");
    localQuery(`select public.sms_opt_out(${clientId}, '+12125550192', 'stop') as made`);
  });
  test.afterAll(async () => {
    await deleteClientsNamed(CLIENT);
  });
  test.beforeEach(async ({ page }) => {
    await loginWithMfa(page);
  });

  test("one click turns a channel, or all of them, on and off, and says where each came from", async ({ page }) => {
    const card = await open(page, plain);
    const texts = card.getByRole("switch", { name: "Texts" });
    const all = card.getByRole("switch", { name: "All channels" });
    await expect(texts).not.toBeChecked();
    await expect(all).not.toBeChecked();

    await texts.click();
    await expect(card.getByRole("status")).toHaveText("Do not disturb is on for texts.");
    await expect(texts).toBeChecked();
    await expect(card.getByText(new RegExp(`^Turned on by ${owner().email} on `))).toBeVisible();

    await all.click();
    await expect(card.getByRole("status")).toHaveText("Do not disturb is on for all channels.");
    for (const name of ["All channels", "Texts", "Email", "Calls"]) await expect(card.getByRole("switch", { name })).toBeChecked();

    await card.getByRole("switch", { name: "Email" }).click(); // a switch a person set goes off at once, no question
    await expect(card.getByRole("status")).toHaveText("Do not disturb is off for email.");
    await expect(card.getByRole("switch", { name: "Email" })).not.toBeChecked();
    await expect(all).not.toBeChecked();

    await page.reload();
    await hydrated(page);
    await expect(card.getByRole("switch", { name: "Texts" })).toBeChecked();
    await expect(card.getByRole("switch", { name: "Email" })).not.toBeChecked();
    await axe(page);
  });

  test("a STOP shows texts on with the date; turning it off asks first, then says texts are still blocked until START", async ({ page }) => {
    const card = await open(page, stopped);
    const texts = card.getByRole("switch", { name: "Texts" });
    await expect(texts).toBeChecked();
    await expect(card.getByText(/^They texted STOP on /)).toBeVisible();

    // the question, by keyboard: Cancel keeps it on and gives the focus back to the switch
    await texts.focus();
    await page.keyboard.press("Space");
    const question = card.getByRole("group", { name: /^They opted out themselves on .+\. Turning this off can bring fines if they did not ask you to\. Turn it off\?$/ });
    await expect(question).toBeVisible();
    await expect(question).toBeFocused();
    await axe(page);
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect(question).toBeHidden();
    await expect(texts).toBeFocused();
    await expect(texts).toBeChecked();

    await texts.click();
    await card.getByRole("button", { name: "Yes, turn it off" }).click();
    await expect(card.getByRole("status")).toHaveText("Do not disturb is off for texts.");
    await expect(texts).not.toBeChecked();
    await expect(card.getByText("Texts are still blocked: they texted STOP. They can text START to allow them again.")).toBeVisible();
    // audited with the source removed
    const audit = localQuery<{ before: { channel: string; source: string } }>(
      `select before from public.audit_log where client_id = ${clientId} and action = 'contact.dnd_off' and object_id = '${stopped}'`,
    );
    expect(audit.map((a) => a.before)).toEqual([{ channel: "sms", source: "sms_stop" }]);
  });
});
