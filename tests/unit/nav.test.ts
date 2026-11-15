import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { agencyMenu, clientFooter, clientMenu, currentOf, groupOpen, hasAudits, menuHome, NAV_COOKIE, navCookie, readNavCookie, REPLACED_WORDS, SETTINGS_GROUPS, settingsFor } from "@/lib/nav";

const labels = (groups: ReturnType<typeof clientMenu>) => groups.flatMap((g) => g.items.map((i) => i.label));

describe("clientMenu", () => {
  it("holds only the client's jobs, grouped by job, in the order of the day", () => {
    const groups = clientMenu(7, { funding: false });
    expect(groups.map((g) => g.label)).toEqual([null, "Customers", "Automate", "Get paid"]);
    expect(labels(groups)).toEqual(["Home", "Results", "Contacts", "Deals", "Calendar", "Conversations", "Reviews", "Workflows", "Approvals", "Win-back", "Payments", "Documents"]);
    expect(clientFooter(7).map((i) => i.label)).toEqual(["Settings", "Agency HQ"]);
  });
  it("shows Win-back under Automate on the campaigns module (Task R6a-8)", () => {
    expect(clientMenu(7, { funding: false })[2]!.items.at(-1)).toMatchObject({ href: "/clients/7/win-back", label: "Win-back", module: "campaigns" });
  });
  it("adds the funding group on a funding client, its hub items gated by the plan", () => {
    const funding = clientMenu(7, { funding: true })[1]!; // right after Home (Funding Task 29, spec §9.3)
    expect(funding.label).toBe("Funding");
    expect(funding.items.map((i) => [i.label, i.module ?? null])).toEqual([
      ["Funding HQ", null],
      ["Lenders", "lender_hub"],
      ["Programs", "lender_hub"],
      ["Broker profile", "lender_hub"],
      ["Partners", null], // Task 94a: the partner portal's staff side, not on the lender hub's plan
    ]);
  });
  it("never carries an agency admin item", () => {
    const all = [...labels(clientMenu(7, { funding: true })), ...clientFooter(7).map((i) => i.label)];
    for (const admin of ["Plans and prices", "Team", "Audit log", "State rules", "Incidents", "Industry packs", "HQ"]) expect(all).not.toContain(admin);
  });
  it("shows Audits under Customers after Deals only in the agency's own ai-agency account (Audit Task 8)", () => {
    const customers = clientMenu(7, { funding: false, audits: true })[1]!;
    expect(customers.items.map((i) => i.label)).toEqual(["Contacts", "Deals", "Audits", "Calendar", "Conversations", "Reviews"]);
    expect(customers.items[2]).toMatchObject({ href: "/clients/7/business-audits", below: true });
    expect(labels(clientMenu(7, { funding: false }))).not.toContain("Audits");
    expect(hasAudits("ai-agency", { all: true, modules: [] })).toBe(true);
    expect(hasAudits("ai-agency", { all: false, modules: [] })).toBe(false); // a marketing agency on the ai-agency setup (refresh G7)
    expect(hasAudits("hvac", { all: true, modules: [] })).toBe(false);
    expect(hasAudits("ai-agency", undefined)).toBe(false);
  });
  it("shows Find customers with Prospecting after Customers only in Trifecta's own account (Task R6a-7, EN458)", () => {
    const groups = clientMenu(7, { funding: false, prospecting: true });
    expect(groups.map((g) => g.label)).toEqual([null, "Customers", "Find customers", "Automate", "Get paid"]);
    expect(groups[2]!.items).toEqual([expect.objectContaining({ href: "/clients/7/prospecting", label: "Prospecting", below: true, count: "prospecting" })]);
    expect(labels(clientMenu(7, { funding: false, audits: true }))).not.toContain("Prospecting");
    expect(clientMenu(7, { funding: false }).map((g) => g.label)).not.toContain("Find customers");
  });
  it("shows Calendar under Customers, before Conversations, on the calendar module (Task R5a-3)", () => {
    const customers = clientMenu(7, { funding: false })[1]!.items;
    expect(customers.find((i) => i.label === "Calendar")).toMatchObject({ href: "/clients/7/calendar", module: "calendar" });
    expect(customers.map((i) => i.label).indexOf("Calendar")).toBe(customers.map((i) => i.label).indexOf("Conversations") - 1);
  });

  it("shows Conversations under Customers with its unread count, on the inbox module (Task R4a-1)", () => {
    const conversations = clientMenu(7, { funding: false })[1]!.items.find((i) => i.label === "Conversations");
    expect(conversations).toMatchObject({ href: "/clients/7/conversations", count: "unread", module: "inbox" });
  });
  it("keeps Workflows and its count on the same route", () => {
    const workflows = clientMenu(7, { funding: false })[2]!.items[0]!;
    expect(workflows).toMatchObject({ href: "/clients/7/workflows", count: "attention" });
  });
});

describe("agencyMenu", () => {
  it("shows the admin groups by role", () => {
    expect(labels(agencyMenu({ offer: false, owner: false }))).toEqual(["HQ", "Clients", "My tasks", "Industry packs"]);
    expect(labels(agencyMenu({ offer: true, owner: false }))).toEqual(["HQ", "Clients", "My tasks", "Plans and prices", "Team", "Industry packs", "Audit log", "State rules", "Site opt-outs"]);
    expect(agencyMenu({ offer: true, owner: true }).map((g) => g.label)).toEqual([null, "Sales", "Run the agency", "Records and compliance"]);
    expect(labels(agencyMenu({ offer: true, owner: true })).at(-1)).toBe("Incidents");
  });
  // Task DS-4 (demo-sprint-spec.md §2 D-b, D-c): the demo line is for owners only; it is the home of every page under it
  it("shows Demo line to owners only, in its own group", () => {
    const owners = agencyMenu({ offer: true, owner: true });
    expect(owners[1]).toMatchObject({ label: "Sales", items: [{ href: "/agency/demo", label: "Demo line", below: true }] });
    expect(labels(agencyMenu({ offer: true, owner: false }))).not.toContain("Demo line");
    expect(labels(agencyMenu({ offer: false, owner: false }))).not.toContain("Demo line");
  });
});

describe("words", () => {
  it("uses no word the glossary replaced in any menu", () => {
    const words = [
      ...labels(clientMenu(1, { funding: true })),
      ...clientFooter(1).map((i) => i.label),
      ...labels(agencyMenu({ offer: true, owner: true })),
      ...clientMenu(1, { funding: true }).flatMap((g) => (g.label ? [g.label] : [])),
      ...agencyMenu({ offer: true, owner: true }).flatMap((g) => (g.label ? [g.label] : [])),
    ];
    for (const word of words) for (const replaced of REPLACED_WORDS) expect(word.split(/\s+/)).not.toContain(replaced);
    expect(words).toContain("Deals");
    expect(words).toContain("Payments");
  });
});

describe("currentOf", () => {
  const deals = clientMenu(3, { funding: false })[1]!.items[1]!;
  it("marks the page itself, the pages below it and its other homes", () => {
    expect(currentOf(deals, "/clients/3/pipelines")).toBe("page");
    expect(currentOf(deals, "/clients/3/opportunities/9")).toBe("true");
    expect(currentOf(deals, "/clients/3/opportunities/9/proposal")).toBe("true");
    expect(currentOf(deals, "/clients/3/pipelinesx")).toBeUndefined();
    expect(currentOf({ href: "/clients/3" }, "/clients/3/contacts")).toBeUndefined(); // Home is its own page only
  });
});

// Every page under (app) has one menu home: an item, or the item of a page above it (build plan, acceptance test 2).
describe("menuHome", () => {
  const root = join(process.cwd(), "src", "app", "(app)");
  const pages: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name));
      else if (entry.name === "page.tsx") pages.push(relative(root, dir).split(sep).join("/"));
    }
  };
  walk(root);
  const clientItems = [...clientMenu(1, { funding: true, audits: true, prospecting: true }).flatMap((g) => g.items), ...clientFooter(1)];
  const agencyItems = agencyMenu({ offer: true, owner: true }).flatMap((g) => g.items);

  it("finds the pages", () => expect(pages.length).toBeGreaterThan(40));
  it.each(pages)("/%s has a menu home", (page) => {
    // a route group ("(list)", Task 99) is not part of the address
    const path = `/${page}`.replace(/\/\([^)]+\)/g, "").replace(/\[[^\]]+\]/g, (segment) => (segment === "[clientId]" ? "1" : "2"));
    const home = /^\/clients\/1(\/|$)/.test(path) ? menuHome(path, clientItems) : menuHome(path, agencyItems);
    expect(home, path).toBeDefined();
  });
  it("picks the most specific item", () => {
    expect(menuHome("/clients/1/funding/lenders/4", clientItems)?.label).toBe("Lenders");
    expect(menuHome("/clients/1/funding", clientItems)?.label).toBe("Funding HQ");
    expect(menuHome("/clients/1/settings/tags", clientItems)?.label).toBe("Settings");
    expect(menuHome("/alerts", agencyItems)?.label).toBe("HQ");
  });
});

describe("settings", () => {
  it("has the seven groups of the direction, and Prospecting (Task R6c-2)", () => {
    expect(SETTINGS_GROUPS.map((g) => g.label)).toEqual(["Business", "Sales setup", "Messages and connections", "Receptionist", "Prospecting", "Payments", "Team and access", "Plan and billing", "Import and sync"]);
  });
  it("lists every settings route once", () => {
    const slugs = SETTINGS_GROUPS.flatMap((g) => g.pages.map((p) => p.slug)).sort();
    const routes = readdirSync(join(process.cwd(), "src", "app", "(app)", "clients", "[clientId]", "settings"), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
    expect(slugs).toEqual(routes);
  });
  it("leaves out owner-and-admin pages for staff, and other packs' pages", () => {
    const staff = settingsFor({ admin: false, packKey: "hvac" }).flatMap((g) => g.pages.map((p) => p.slug));
    expect(staff).toEqual(["locations", "business-hours", "closed-days", "my-availability", "my-alerts", "my-calendar", "pipelines", "fields", "tags", "scoring", "connections", "phone-numbers", "saved-replies", "ai-replies", "my-calls", "ghl", "sync"]);
    const admin = settingsFor({ admin: true, packKey: "hvac" }).flatMap((g) => g.pages.map((p) => p.slug));
    expect(admin).toEqual(["locations", "business-hours", "closed-days", "calendars", "my-availability", "my-alerts", "my-calendar", "pipelines", "fields", "tags", "scoring", "connections", "phone-numbers", "saved-replies", "ai-replies", "my-calls", "receptionist-knowledge", "payments", "access", "plan", "billing", "ghl", "sync"]);
    const funding = settingsFor({ admin: true, packKey: "funding" }).flatMap((g) => g.pages.map((p) => p.slug));
    expect(funding).toEqual(expect.arrayContaining(["registrations", "authorizations", "vault-log"]));
    expect(funding).not.toContain("fees"); // FX-0: no default fee; staff set each client's fee in its fee consent
    // Task R4b-4: Phone numbers is for clients that text through Twilio; funding and credit repair text through GoHighLevel only
    expect(funding).not.toContain("phone-numbers");
    expect(funding).not.toContain("ai-replies"); // Task R4c-2: never for funding and credit repair
    // Task RXc-1: the receptionist's knowledge is owners' and admins', never for funding and credit repair (RC001)
    expect(funding).not.toContain("receptionist-knowledge");
    expect(settingsFor({ admin: true, packKey: "credit-repair" }).flatMap((g) => g.pages.map((p) => p.slug))).not.toContain("receptionist-knowledge");
    expect(settingsFor({ admin: true, packKey: "credit-repair" }).flatMap((g) => g.pages.map((p) => p.slug))).not.toContain("phone-numbers");
    expect(settingsFor({ admin: true, packKey: null }).flatMap((g) => g.pages.map((p) => p.slug))).toContain("phone-numbers");
    // Task R6c-2 fix round 1 (EN456 I1): Sending is Trifecta's own account's only (the database's private.is_trifecta_account); every member
    // who reaches that account reads it; another ai-agency account (an AI agency client of Trifecta's) never sees it
    expect(staff).not.toContain("sending");
    const slugs = (own: boolean, admin = true) => settingsFor({ admin, packKey: "ai-agency", own }).flatMap((g) => g.pages.map((p) => p.slug));
    expect(slugs(false)).not.toContain("sending");
    expect(slugs(false, false)).not.toContain("sending");
    expect(slugs(true)).toContain("sending");
    expect(slugs(true, false)).toContain("sending");
    // Task R6a-7 (EN458): Data sources likewise (the vendor names, the company facts, the credits)
    expect(slugs(false)).not.toContain("data-sources");
    expect(slugs(true, false)).toEqual(expect.arrayContaining(["sending", "data-sources"]));
    expect(settingsFor({ admin: true, packKey: "ai-agency", own: true }).find((g) => g.label === "Prospecting")!.pages.map((p) => p.slug)).toEqual(["sending", "data-sources"]);
  });
});

// UI-1 (EN858): the menu's groups fold and remember it, and a long client menu starts with Automate and Get paid folded, so a funding
// client's whole menu fits a 1366x768 laptop without scrolling
describe("folding the menu's groups", () => {
  const links = (groups: ReturnType<typeof clientMenu>) => groups.reduce((n, g) => n + g.items.length, 0);
  it("a long client menu (a funding client's, Trifecta's own) starts with Automate and Get paid folded; a shorter one starts open", () => {
    const funding = clientMenu(7, { funding: true });
    expect(links(funding)).toBe(17);
    const open = (groups: ReturnType<typeof clientMenu>) => groups.filter((g) => g.label).map((g) => [g.label, groupOpen(g.label!, {}, links(groups), false)]);
    expect(open(funding)).toEqual([["Funding", true], ["Customers", true], ["Automate", false], ["Get paid", false]]);
    expect(open(clientMenu(7, { funding: false, audits: true, prospecting: true })).filter(([, o]) => !o).map(([l]) => l)).toEqual(["Automate", "Get paid"]);
    expect(open(clientMenu(7, { funding: false })).every(([, o]) => o)).toBe(true);
    expect(open(clientMenu(7, { funding: false, audits: true })).every(([, o]) => o)).toBe(true);
    expect(agencyMenu({ offer: true, owner: true }).filter((g) => g.label).every((g) => groupOpen(g.label!, {}, links(agencyMenu({ offer: true, owner: true })), false))).toBe(true);
  });
  it("a group holding the page opens; the person's own choice wins over both", () => {
    expect(groupOpen("Get paid", {}, 17, true)).toBe(true);
    expect(groupOpen("Get paid", { "Get paid": true }, 17, false)).toBe(true);
    expect(groupOpen("Customers", { Customers: false }, 12, true)).toBe(false);
  });
  it("keeps the choices in one cookie, and reads back only what it wrote", () => {
    const cookie = navCookie({ Automate: true, "Get paid": false });
    expect(cookie).toMatch(new RegExp(`^${NAV_COOKIE}=[^;]+; Path=/; Max-Age=31536000; SameSite=Lax$`));
    expect(readNavCookie(decodeURIComponent(cookie.split(";")[0]!.slice(NAV_COOKIE.length + 1)))).toEqual({ Automate: true, "Get paid": false });
    for (const raw of [undefined, "", "not json", "[1,2]", '{"Automate":"yes"}', "null"]) expect(readNavCookie(raw), String(raw)).toEqual({});
    expect(readNavCookie('{"Automate":true,"x":1}')).toEqual({ Automate: true });
  });
});
