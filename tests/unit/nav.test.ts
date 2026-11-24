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
  it("adds the Grants group after Funding: Review, Sources and Retention (Task 12) for owners and admins only, none off the funding pack (grant desk Task 8)", () => {
    const hrefs = (o: Parameters<typeof clientMenu>[1]) => clientMenu(7, o).flatMap((g) => g.items.map((i) => i.href));
    const staff = hrefs({ funding: true, grants: true, grantAdmin: false });
    expect(staff).toContain("/clients/7/grants");
    expect(staff).toContain("/clients/7/grants/customers");
    expect(staff).toContain("/clients/7/grants/knowledge"); // Phase 3 Task 8: every member searches the knowledge
    expect(staff).toContain("/clients/7/grants/programs"); // Phase 3 Task 44: every member checks programs, with its count
    expect(clientMenu(7, { funding: true, grants: true }).flatMap((g) => g.items).find((i) => i.href === "/clients/7/grants/programs")).toMatchObject({ label: "Programs to verify", count: "grantPrograms" });
    expect(staff).toContain("/clients/7/grants/coverage"); // Phase 3 Task 46: every member reads the coverage report
    expect(staff).not.toContain("/clients/7/grants/review");
    expect(staff).not.toContain("/clients/7/grants/sources");
    expect(staff).not.toContain("/clients/7/grants/retention");
    const admin = clientMenu(7, { funding: true, grants: true, grantAdmin: true });
    expect(hrefs({ funding: true, grants: true, grantAdmin: true })).toEqual(expect.arrayContaining(["/clients/7/grants/review", "/clients/7/grants/sources", "/clients/7/grants/retention"]));
    expect(admin.map((g) => g.label).slice(0, 3)).toEqual([null, "Funding", "Grants"]);
    expect(admin[2]!.items.every((i) => i.module === "grant_desk")).toBe(true);
    expect(clientMenu(7, { funding: false, grants: true, grantAdmin: true }).map((g) => g.label)).not.toContain("Grants");
    expect(clientMenu(7, { funding: true }).map((g) => g.label)).not.toContain("Grants");
  });
  it("Phase 5 Task 12: Applications (the board, with Deadlines under it) and My grant work, for staff and admins alike", () => {
    const grantItems = (grantAdmin: boolean) => clientMenu(7, { funding: true, grants: true, grantAdmin }).find((g) => g.label === "Grants")!.items.map((i) => [i.label, i.href]);
    for (const admin of [false, true]) {
      expect(grantItems(admin)).toEqual(expect.arrayContaining([["Applications", "/clients/7/grants/board"], ["My grant work", "/clients/7/grants/my-work"]]));
    }
    // after the Phase 3 merge staff also see Phase 3's Programs to verify, Knowledge and Coverage
    expect(grantItems(false).map(([label]) => label)).toEqual(["Grant Finder", "Grant customers", "Applications", "My grant work", "Programs to verify", "Knowledge", "Coverage"]);
    // Task 13 (spec §7, §8): Grant analytics for owners and admins only, after My grant work
    expect(grantItems(true).map(([label]) => label).slice(0, 5)).toEqual(["Grant Finder", "Grant customers", "Applications", "My grant work", "Grant analytics"]);
    expect(grantItems(true)).toContainEqual(["Grant analytics", "/clients/7/grants/analytics"]);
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
    expect(agencyMenu({ offer: true, owner: true, demoLine: true }).map((g) => g.label)).toEqual([null, "Sales", "Run the agency", "Records and compliance"]);
    expect(labels(agencyMenu({ offer: true, owner: true })).at(-1)).toBe("Incidents");
  });
  // Task DS-4 (demo-sprint-spec.md §2 D-b, D-c): the demo line is for owners only; it is the home of every page under it
  // AIO-1 fix round 1 (security side note): and only to an owner of our own agency (demo_line_open)
  it("shows Demo line to owners of our own agency only, in its own group", () => {
    const owners = agencyMenu({ offer: true, owner: true, demoLine: true });
    expect(owners[1]).toMatchObject({ label: "Sales", items: [{ href: "/agency/demo", label: "Demo line", below: true }] });
    expect(labels(agencyMenu({ offer: true, owner: true }))).not.toContain("Demo line");
    expect(labels(agencyMenu({ offer: true, owner: true, demoLine: false }))).not.toContain("Demo line");
    expect(labels(agencyMenu({ offer: true, owner: true, demoLine: false })).at(-1)).toBe("Incidents");
    expect(labels(agencyMenu({ offer: true, owner: false, demoLine: true }))).not.toContain("Demo line");
    expect(labels(agencyMenu({ offer: false, owner: false }))).not.toContain("Demo line");
  });
});

describe("words", () => {
  it("uses no word the glossary replaced in any menu", () => {
    const words = [
      ...labels(clientMenu(1, { funding: true })),
      ...clientFooter(1).map((i) => i.label),
      ...labels(agencyMenu({ offer: true, owner: true, demoLine: true })),
      ...clientMenu(1, { funding: true }).flatMap((g) => (g.label ? [g.label] : [])),
      ...agencyMenu({ offer: true, owner: true, demoLine: true }).flatMap((g) => (g.label ? [g.label] : [])),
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
  const clientItems = [...clientMenu(1, { funding: true, audits: true, prospecting: true, grants: true, grantAdmin: true }).flatMap((g) => g.items), ...clientFooter(1)];
  const agencyItems = agencyMenu({ offer: true, owner: true, demoLine: true }).flatMap((g) => g.items);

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
    // grant Task 21: a grant's page is under the Grant Finder; the pages under Grant customers and Retention are theirs alone
    expect(menuHome("/clients/1/grants/2", clientItems)?.label).toBe("Grant Finder");
    expect(menuHome("/clients/1/grants/customers/2/evidence", clientItems)?.label).toBe("Grant customers");
    expect(menuHome("/clients/1/grants/retention", clientItems)?.label).toBe("Retention");
    expect(menuHome("/clients/1/grants/board/deadlines", clientItems)?.label).toBe("Applications"); // Phase 5 Task 12
    expect(menuHome("/clients/1/grants/my-work", clientItems)?.label).toBe("My grant work");
    expect(menuHome("/clients/1/grants/analytics", clientItems)?.label).toBe("Grant analytics"); // Phase 5 Task 13
    expect(menuHome("/clients/1/grants/programs/grant/2", clientItems)?.label).toBe("Programs to verify"); // Task 44: a program's check is the queue's
    expect(menuHome("/clients/1/settings/tags", clientItems)?.label).toBe("Settings");
    expect(menuHome("/alerts", agencyItems)?.label).toBe("HQ");
  });
});

describe("settings", () => {
  it("has the seven groups of the direction, and Prospecting (Task R6c-2)", () => {
    expect(SETTINGS_GROUPS.map((g) => g.label)).toEqual(["Business", "Sales setup", "Messages and connections", "AI", "Receptionist", "Prospecting", "Payments", "Team and access", "Plan and billing", "Import and sync"]);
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
    expect(admin).toEqual(["locations", "business-hours", "closed-days", "calendars", "my-availability", "my-alerts", "my-calendar", "pipelines", "fields", "tags", "scoring", "connections", "phone-numbers", "saved-replies", "ai-replies", "my-calls", "ai", "receptionist-knowledge", "payments", "access", "plan", "billing", "ghl", "sync"]);
    // AIO-1 B3: the AI switch and activity are owners' and admins', on every pack (a funding client's statement reading too)
    expect(settingsFor({ admin: true, packKey: "funding" }).flatMap((g) => g.pages.map((p) => p.slug))).toContain("ai");
    const funding = settingsFor({ admin: true, packKey: "funding" }).flatMap((g) => g.pages.map((p) => p.slug));
    expect(funding).toEqual(expect.arrayContaining(["registrations", "authorizations", "vault-log"]));
    expect(funding).not.toContain("fees"); // FX-0: no default fee; staff set each client's fee in its fee consent
    // Task R4b-4: Phone numbers is for clients that text through Twilio; Ruling EN962: funding may, credit repair texts through GoHighLevel only
    expect(funding).toContain("phone-numbers");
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
  // fix round 1 (EN860, I4): a long menu (more than 13 links: a funding client's, Trifecta's own) starts with every named group folded but
  // the one holding the page (on a page none holds, the first), so it fits a 1366x650 laptop page; a shorter menu starts open
  const opened = (groups: ReturnType<typeof clientMenu>, holding: string | null, saved: Record<string, boolean> = {}) =>
    groups.filter((g) => g.label).map((g) => [g.label, groupOpen(g.label!, { saved, holding, foldedHere: null, links: links(groups), first: groups.find((x) => x.label)!.label })]);
  it("a long client menu starts folded but for the group holding the page, else the first; a shorter one starts open", () => {
    const funding = clientMenu(7, { funding: true });
    expect(links(funding)).toBe(17);
    expect(opened(funding, null)).toEqual([["Funding", true], ["Customers", false], ["Automate", false], ["Get paid", false]]);
    expect(opened(funding, "Customers")).toEqual([["Funding", false], ["Customers", true], ["Automate", false], ["Get paid", false]]);
    const own = clientMenu(7, { funding: false, audits: true, prospecting: true });
    expect(opened(own, null).filter(([, o]) => o).map(([l]) => l)).toEqual(["Customers"]);
    expect(opened(clientMenu(7, { funding: false }), null).every(([, o]) => o)).toBe(true);
    expect(opened(clientMenu(7, { funding: false, audits: true }), "Automate").every(([, o]) => o)).toBe(true);
    const agency = agencyMenu({ offer: true, owner: true, demoLine: true });
    expect(opened(agency, null).every(([, o]) => o)).toBe(true);
  });
  // fix round 1 (EN860, I3): the group holding the page opens on arrival whatever was saved, and folds for this view only; a saved choice
  // holds everywhere else
  it("the person's choice holds on every page but the holding group's own, which opens on arrival and folds for that view only", () => {
    const funding = clientMenu(7, { funding: true });
    expect(opened(funding, "Customers", { Funding: true, Customers: false })).toEqual([["Funding", true], ["Customers", true], ["Automate", false], ["Get paid", false]]);
    expect(opened(funding, null, { Customers: false, Automate: true })).toEqual([["Funding", true], ["Customers", false], ["Automate", true], ["Get paid", false]]);
    const ctx = { saved: { Customers: true }, holding: "Customers", links: 17, first: "Funding" };
    expect(groupOpen("Customers", { ...ctx, foldedHere: "Customers" })).toBe(false);
    expect(groupOpen("Customers", { ...ctx, foldedHere: null })).toBe(true);
    expect(groupOpen("Get paid", { ...ctx, saved: { "Get paid": false }, links: 12, foldedHere: null })).toBe(false);
  });
  it("keeps the choices in one cookie, and reads back only what it wrote", () => {
    const cookie = navCookie({ Automate: true, "Get paid": false });
    expect(cookie).toMatch(new RegExp(`^${NAV_COOKIE}=[^;]+; Path=/; Max-Age=31536000; SameSite=Lax$`));
    expect(readNavCookie(decodeURIComponent(cookie.split(";")[0]!.slice(NAV_COOKIE.length + 1)))).toEqual({ Automate: true, "Get paid": false });
    for (const raw of [undefined, "", "not json", "[1,2]", '{"Automate":"yes"}', "null"]) expect(readNavCookie(raw), String(raw)).toEqual({});
    expect(readNavCookie('{"Automate":true,"x":1}')).toEqual({ Automate: true });
  });
});
