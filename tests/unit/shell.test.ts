import { describe, expect, it, test } from "vitest";
import { noEntitlements } from "@/lib/plans/setup";
import { clientIdIn, clientNav, currentClient, monogram, showDemoBadge, type SidebarClient, toSidebarClients } from "@/lib/shell";

const clients: SidebarClient[] = [
  { id: 4, name: "Smith Heating", city: "Chicago", pack: "HVAC pack v1", packKey: "hvac", demo: false },
  { id: 12, name: "Acme", city: "New York", pack: null, packKey: null, demo: false },
];

describe("toSidebarClients", () => {
  const packs = [
    { key: "hvac", name: "HVAC" },
    { key: "hvac", name: "HVAC (old name)" }, // an older version of the same pack comes later
    { key: "plumbing", name: "Plumbing" },
  ];
  const row = { id: 1, name: "A", timezone: "America/Chicago", pack_key: "hvac" as string | null, pack_version: 2 as number | null };

  it("names the city from the time zone and the pack from the newest version's name", () => {
    expect(toSidebarClients([row], packs)).toEqual([{ id: 1, name: "A", city: "Chicago", pack: "HVAC pack v2", packKey: "hvac", demo: false }]);
  });
  it("has no pack for a client without one, and falls back to the key for a pack that is not listed", () => {
    expect(toSidebarClients([{ ...row, pack_key: null, pack_version: null }], packs)[0]).toMatchObject({ pack: null, packKey: null });
    expect(toSidebarClients([{ ...row, pack_key: "roofing", pack_version: 1 }], packs)[0]!.pack).toBe("roofing pack v1");
  });
  it("marks a client of a demo agency, whether the embed arrives as an object or a list", () => {
    expect(toSidebarClients([{ ...row, agencies: { is_demo: true } }], packs)[0]!.demo).toBe(true);
    expect(toSidebarClients([{ ...row, agencies: [{ is_demo: true }] }], packs)[0]!.demo).toBe(true);
    expect(toSidebarClients([{ ...row, agencies: { is_demo: false } }], packs)[0]!.demo).toBe(false);
    expect(toSidebarClients([{ ...row, agencies: null }, row], packs).map((c) => c.demo)).toEqual([false, false]);
  });
});

describe("clientIdIn", () => {
  it("is the id in a client page's address, listed or not", () => {
    expect(clientIdIn("/clients/4")).toBe(4);
    expect(clientIdIn("/clients/99/settings/locations")).toBe(99);
  });
  it("is none for other addresses and for ids that are not safe integers", () => {
    for (const path of ["/clients", "/clients/new", "/tasks", "/clients/4x", "/clients/99999999999999999999/contacts"]) expect(clientIdIn(path)).toBeUndefined();
  });
});

describe("currentClient", () => {
  it("is the client in the address, if the user can see it", () => {
    expect(currentClient("/clients/4", clients)?.name).toBe("Smith Heating");
    expect(currentClient("/clients/12/contacts/7", clients)?.name).toBe("Acme");
    expect(currentClient("/clients/12", clients)?.id).toBe(12);
  });
  it("is none outside a client's pages, for a client that is not listed, and for look-alike paths", () => {
    for (const path of ["/clients", "/clients/new", "/tasks", "/clients/99", "/clients/4x", "/clients/04x/a", "/packs/hvac"])
      expect(currentClient(path, clients)).toBeUndefined();
  });
});

describe("monogram", () => {
  it("is the initials of the first two words, upper case", () => {
    expect(monogram("Smith Heating and Air")).toBe("SH");
    expect(monogram("acme")).toBe("A");
    expect(monogram("  E2E   Design 123 Smith")).toBe("ED");
    expect(monogram("")).toBe("");
  });
});

describe("showDemoBadge", () => {
  const demo = (id: number): SidebarClient => ({ id, name: `Demo ${id}`, city: "Chicago", pack: null, packKey: null, demo: true });
  const real = (id: number): SidebarClient => ({ id, name: `Real ${id}`, city: "Chicago", pack: null, packKey: null, demo: false });

  test("on a client's page it follows that client's agency", () => {
    expect(showDemoBadge("/clients/1/contacts", [demo(1)])).toBe(true);
    expect(showDemoBadge("/clients/1", [real(1)])).toBe(false);
  });
  test("on an agency-level page it shows only when every listed client is a demo client", () => {
    for (const path of ["/hq", "/clients", "/tasks", "/packs"]) {
      expect(showDemoBadge(path, [demo(1), demo(2)]), path).toBe(true);
      expect(showDemoBadge(path, [real(1), real(2)]), path).toBe(false);
    }
  });
  test("a user who reaches both a demo and a real client sees the badge only under the demo client", () => {
    const mixed = [demo(1), real(2)];
    expect(showDemoBadge("/clients/1/pipelines", mixed)).toBe(true);
    expect(showDemoBadge("/clients/2/pipelines", mixed)).toBe(false);
    for (const path of ["/hq", "/clients", "/tasks", "/packs"]) expect(showDemoBadge(path, mixed), path).toBe(false);
  });
  test("shows nothing with no clients, or on a client page whose client is not listed", () => {
    expect(showDemoBadge("/hq", [])).toBe(false);
    expect(showDemoBadge("/clients/99", [demo(1)])).toBe(false);
  });
});

describe("clientNav", () => {
  const items = [{ label: "Contacts" }, { label: "Calendar", module: "calendar" as const }, { label: "Courses", module: "courses" as const }, { label: "Conversations", module: "inbox" as const }];
  const labels = (client: SidebarClient | undefined) => clientNav(items, client).map((item) => item.label);
  const planned = (entitlements: SidebarClient["entitlements"]): SidebarClient => ({ ...clients[0]!, entitlements });

  test("a client item with a module is hidden when the client's plan lacks it", () => {
    expect(labels(planned({ ...noEntitlements(4), modules: ["crm", "automations", "courses"] }))).toEqual(["Contacts", "Calendar", "Courses", "Conversations"]);
    expect(labels(planned(noEntitlements(4)))).toEqual(["Contacts", "Calendar", "Conversations"]); // core items (Rulings EN260, EN368) show with no plan
  });
  test("an own account sees every item", () => {
    expect(labels(planned({ ...noEntitlements(4), all: true }))).toEqual(["Contacts", "Calendar", "Courses", "Conversations"]);
  });
  test("a client with no entitlements read, or not in the list yet, keeps only the items with no module or a core one", () => {
    expect(labels(clients[0])).toEqual(["Contacts", "Calendar", "Conversations"]);
    expect(labels(undefined)).toEqual(["Contacts", "Calendar", "Conversations"]);
  });
});
