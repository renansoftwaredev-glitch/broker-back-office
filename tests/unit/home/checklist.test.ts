import { describe, expect, it } from "vitest";
import { agencyChecklist, clientChecklist, gettingStartedCookie, isHidden } from "@/lib/home/checklist";

const none = { business: false, contacts: 0, texting: false, email: false, workflowOn: false, leadWorkflow: null, ghlOnly: false };

describe("clientChecklist", () => {
  it("has five steps in order, the first not done being the current one", () => {
    const list = clientChecklist(7, none);
    expect(list.steps.map((s) => s.title)).toEqual([
      "Add your business details",
      "Bring in your contacts",
      "Set up texting",
      "Choose who emails come from",
      "Switch on your first workflow",
    ]);
    expect(list.current).toBe("business");
    expect(list.done).toBe(0);
    expect(list.complete).toBe(false);
  });
  it("derives each step from the client's own data", () => {
    const list = clientChecklist(7, { ...none, business: true, contacts: 42, workflowOn: true });
    expect(list.steps.map((s) => s.done)).toEqual([true, true, false, false, true]);
    expect(list.current).toBe("texting");
    expect(list.done).toBe(3);
    expect(list.steps[1]!.sentence).toBe("42 contacts so far.");
  });
  it("moves on to choosing a sender once texting is set up, and is complete with all five", () => {
    expect(clientChecklist(7, { ...none, business: true, contacts: 1, texting: true }).current).toBe("email");
    const all = clientChecklist(7, { ...none, business: true, contacts: 1, texting: true, email: true, workflowOn: true });
    expect(all).toMatchObject({ complete: true, current: null, done: 5 });
    expect(clientChecklist(7, { ...none, contacts: 1 }).steps[1]!.sentence).toBe("1 contact so far.");
  });
  it("sends each step's one button to where it is done", () => {
    const hrefs = Object.fromEntries(clientChecklist(7, none).steps.map((s) => [s.key, s.action.href]));
    expect(hrefs).toEqual({
      business: "/clients/7/settings/locations",
      contacts: "/clients/7/contacts/import",
      texting: "/clients/7/settings/connections",
      email: "/clients/7/settings/connections",
      workflow: "/clients/7/workflows/new",
    });
    const lead = clientChecklist(7, { ...none, leadWorkflow: { id: 12, name: "Speed to lead" } }).steps[4]!;
    expect(lead.action).toEqual({ label: "Open Speed to lead", href: "/clients/7/workflows/12" });
  });
  it("names only GoHighLevel texting where Twilio is not offered", () => {
    expect(clientChecklist(7, none).steps[2]!.sentence).toMatch(/^Connect a Twilio account or texting through GoHighLevel\./);
    expect(clientChecklist(7, { ...none, ghlOnly: true }).steps[2]!.sentence).toMatch(/^Connect texting through GoHighLevel\./);
  });
  // UI-1 (EN858): the email step names no email vendor
  it("says how to choose who emails come from without naming a vendor", () => {
    for (const facts of [none, { ...none, ghlOnly: true }]) {
      const step = clientChecklist(7, facts).steps[3]!;
      expect(step.sentence).toBe("Connect your Google account or another email service so emails come from your business.");
      expect(step.sentence).not.toMatch(/Resend/);
    }
  });
});

describe("hiding", () => {
  it("is per client and per user", () => {
    expect(gettingStartedCookie(7)).toBe("getting-started-7");
    expect(isHidden("u1", "u1")).toBe(true);
    expect(isHidden("u2", "u1")).toBe(false);
    expect(isHidden(undefined, "u1")).toBe(false);
  });
});

describe("agencyChecklist", () => {
  it("has the agency's four steps, from its own data", () => {
    const list = agencyChecklist({ offer: true, team: 1, clients: 2, firstClientId: 4, alerts: false });
    expect(list.steps.map((s) => [s.title, s.done])).toEqual([
      ["Save your plans and prices", true],
      ["Invite your team", false],
      ["Create your first client", true],
      ["Choose where agency alerts come from", false],
    ]);
    expect(list.current).toBe("team");
    expect(list.steps[3]!.action.href).toBe("/clients/4/settings/connections");
  });
  it("sends the alerts step to the clients list while there is no client", () => {
    expect(agencyChecklist({ offer: false, team: 1, clients: 0, firstClientId: null, alerts: false }).steps[3]!.action.href).toBe("/clients");
  });
});
