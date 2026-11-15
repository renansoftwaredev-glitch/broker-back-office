import { describe, expect, it } from "vitest";
import { clientEntries, filterEntries, groupEntries, pageEntries, parsePaletteQuery, workflowEntries } from "@/lib/palette";

describe("parsePaletteQuery", () => {
  it("searches the current client, or every client when the text starts with /", () => {
    expect(parsePaletteQuery("  mar ")).toEqual({ all: false, q: "mar" });
    expect(parsePaletteQuery("/mar")).toEqual({ all: true, q: "mar" });
    expect(parsePaletteQuery("/")).toEqual({ all: true, q: "" });
    expect(parsePaletteQuery("x".repeat(300)).q).toHaveLength(100); // the database looks at 100 characters too
  });
});

describe("pageEntries", () => {
  const client = pageEntries({ clientId: 5, funding: false, admin: false, packKey: "hvac", offer: false, owner: false });
  const labels = client.map((e) => e.label);
  it("lists the client's pages, its settings and the things to do, from the menu", () => {
    expect(labels).toEqual(expect.arrayContaining(["Home", "Contacts", "Deals", "Workflows", "Payments", "Settings", "Tags", "Connections", "New workflow", "Add a contact"]));
    expect(client.find((e) => e.label === "Tags")).toMatchObject({ group: "Pages and settings", detail: "Settings · Sales setup", href: "/clients/5/settings/tags" });
    expect(client.find((e) => e.label === "New workflow")).toMatchObject({ group: "Do something", href: "/clients/5/workflows/new" });
  });
  it("leaves out what the member cannot open", () => {
    expect(labels).not.toContain("Billing"); // owners and admins only
    expect(labels).not.toContain("Plans and prices");
    expect(pageEntries({ clientId: 5, funding: false, admin: true, packKey: "hvac", offer: true, owner: false }).map((e) => e.label)).toEqual(
      expect.arrayContaining(["Billing", "Plans and prices", "Audit log"]),
    );
  });
  it("finds Audits only in the agency's own ai-agency account (Audit Task 8)", () => {
    const own = pageEntries({ clientId: 5, funding: false, admin: true, packKey: "ai-agency", offer: true, owner: false, access: { all: true, modules: [] } });
    expect(own.find((e) => e.label === "Audits")).toMatchObject({ href: "/clients/5/business-audits", detail: "Customers" });
    expect(own.map((e) => e.label)).toContain("Site opt-outs");
    expect(pageEntries({ clientId: 5, funding: false, admin: true, packKey: "ai-agency", offer: true, owner: false, access: { all: false, modules: [] } }).map((e) => e.label))
      .not.toContain("Audits");
  });
  it("lists the agency's pages at agency level", () => {
    const agency = pageEntries({ clientId: null, funding: false, admin: false, packKey: null, offer: false, owner: false }).map((e) => e.label);
    expect(agency).toEqual(expect.arrayContaining(["HQ", "Clients", "My tasks", "Industry packs"]));
    expect(agency).not.toContain("Contacts");
  });
});

describe("filterEntries", () => {
  const entries = [
    ...pageEntries({ clientId: 5, funding: false, admin: true, packKey: "hvac", offer: false, owner: false }),
    ...workflowEntries(5, [{ id: 9, name: "Speed to lead" }, { id: 10, name: "Invoice chaser" }]),
  ];
  it("matches words in the name or the detail, names that start with the text first", () => {
    expect(filterEntries(entries, "speed").filter((e) => e.group !== "Do something").map((e) => e.label)).toEqual(["Speed to lead"]);
    expect(filterEntries(entries, "texting")[0]!.label).toBe("Set up texting");
    expect(filterEntries(entries, "inv").map((e) => e.label)[0]).toBe("Invoice chaser");
    expect(filterEntries(entries, "tags").map((e) => e.label)).toContain("Tags");
  });
  it("finds a page by another word for it", () => {
    expect(filterEntries(entries, "invoices").map((e) => e.label)).toContain("Payments");
    expect(filterEntries(entries, "pipeline").map((e) => e.label)).toContain("Deals");
    expect(filterEntries(entries, "twilio").map((e) => e.label)).toContain("Connections");
  });
  it("shows the things to do with no text, and nothing else", () => {
    expect(new Set(filterEntries(entries, "").map((e) => e.group))).toEqual(new Set(["Do something"]));
  });
  // UI-1 (EN858): typed words filter the things to do too; "lender" offers no unrelated action
  it("offers only the things to do that match the words typed", () => {
    const actions = (text: string) => filterEntries(entries, text).filter((e) => e.group === "Do something").map((e) => e.label);
    expect(actions("lender")).toEqual([]);
    expect(actions("mar")).toEqual([]);
    expect(actions("import")).toEqual(["Import contacts"]);
    expect(actions("workflow")).toEqual(["New workflow"]);
    expect(actions("twilio")).toEqual(["Set up texting"]); // by another word for it
  });
  // fix round 1 (EN860, I2): every typed word counts, and each thing to do has the words people use for it
  it("finds a thing to do by the words people type for it, and still nothing unrelated", () => {
    const actions = (text: string) => filterEntries(entries, text).filter((e) => e.group === "Do something").map((e) => e.label);
    expect(actions("add contact")).toEqual(["Add a contact"]);
    expect(actions("new contact")).toEqual(["Add a contact"]);
    expect(actions("create contact")).toEqual(["Add a contact"]);
    expect(actions("add workflow")).toEqual(["New workflow"]);
    expect(actions("new workflow")).toEqual(["New workflow"]);
    expect(actions("create")).toEqual(expect.arrayContaining(["Add a contact", "New workflow"]));
    expect(actions("upload")).toEqual(["Import contacts"]);
    expect(actions("upload csv")).toEqual(["Import contacts"]);
    expect(actions("lender")).toEqual([]);
    // a page's own sentence is prose, not words for it: "add contact" offers the action alone, never a page whose sentence says "added"
    expect(filterEntries(entries, "add contact").map((e) => e.label)).toEqual(["Add a contact"]);
    const funding = pageEntries({ clientId: 5, funding: true, admin: true, packKey: "funding", offer: false, owner: false, access: { all: true, modules: [] } });
    expect(filterEntries(funding, "lender").map((e) => e.label)).toEqual(["Lenders"]);
  });
});

describe("clientEntries and groupEntries", () => {
  it("names each client for the all-clients search, and orders the groups", () => {
    const clients = clientEntries([{ id: 3, name: "Northside Heating", city: "Chicago", pack: "HVAC", packKey: "hvac", demo: false }]);
    expect(clients[0]).toMatchObject({ group: "Clients", label: "Northside Heating", detail: "Chicago · HVAC", href: "/clients/3" });
    const groups = groupEntries([
      { id: "a", group: "Do something", label: "New workflow", href: "/x", icon: "plus" },
      { id: "b", group: "Contacts", label: "Marcus", href: "/y", icon: "contact" },
    ]);
    expect(groups.map((g) => g.label)).toEqual(["Contacts", "Do something"]);
  });
});
