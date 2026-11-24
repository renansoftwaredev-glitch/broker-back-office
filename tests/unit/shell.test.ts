import { describe, expect, it, test } from "vitest";
import { noEntitlements } from "@/lib/plans/setup";
import { asksGrantPrograms, asksGrantReview, clientIdIn, clientNav, currentClient, menuClientId, monogram, showDemoBadge, type SidebarClient, switcherClients, toSidebarClients } from "@/lib/shell";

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

  // QA-1 G24: the industry only ("Chicago · HVAC"), as the Clients list names it; never "pack v20"
  it("names the city from the time zone and the industry by the newest version's pack name, with no version", () => {
    expect(toSidebarClients([row], packs)).toEqual([{ id: 1, name: "A", city: "Chicago", pack: "HVAC", packKey: "hvac", demo: false }]);
  });
  it("has no pack for a client without one, and falls back to the key for a pack that is not listed", () => {
    expect(toSidebarClients([{ ...row, pack_key: null, pack_version: null }], packs)[0]).toMatchObject({ pack: null, packKey: null });
    expect(toSidebarClients([{ ...row, pack_key: "roofing", pack_version: 1 }], packs)[0]!.pack).toBe("roofing");
  });
  it("marks a client of a demo agency, whether the embed arrives as an object or a list", () => {
    expect(toSidebarClients([{ ...row, agencies: { is_demo: true } }], packs)[0]!.demo).toBe(true);
    expect(toSidebarClients([{ ...row, agencies: [{ is_demo: true }] }], packs)[0]!.demo).toBe(true);
    expect(toSidebarClients([{ ...row, agencies: { is_demo: false } }], packs)[0]!.demo).toBe(false);
    expect(toSidebarClients([{ ...row, agencies: null }, row], packs).map((c) => c.demo)).toEqual([false, false]);
  });
  // Task DS-4: a demo prospect's client (the owner's demo line) is marked, so the switcher can leave it out
  it("marks the clients that are demo prospects, and no other", () => {
    expect(toSidebarClients([row, { ...row, id: 2 }], packs, new Set([2])).map((c) => [c.id, c.prospect === true])).toEqual([[1, false], [2, true]]);
    expect(toSidebarClients([row], packs)[0]).not.toHaveProperty("prospect");
  });
});

// Task DS-4 (demo-sprint-spec.md §8, §12 risk 4): the switcher never lists a demo prospect's client, so no prospect's name shows on a screen
// share; the one open stays (its own pages keep its name and menu).
describe("switcherClients", () => {
  const prospect: SidebarClient = { id: 30, name: "Valley Heating (Demo)", city: "New York", pack: "HVAC", packKey: "hvac", demo: false, prospect: true };
  it("leaves demo prospects' clients out and keeps the rest in order", () => {
    expect(switcherClients([clients[0]!, prospect, clients[1]!], undefined).map((c) => c.id)).toEqual([4, 12]);
    expect(switcherClients([clients[0]!, prospect], clients[0]).map((c) => c.id)).toEqual([4]);
  });
  it("keeps the prospect's client while its own page is open", () => {
    expect(switcherClients([clients[0]!, prospect], prospect).map((c) => c.id)).toEqual([4, 30]);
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
  // QA-1 G24: "TD" for Trifecta (Demo), not "T("; a word with no letter at all is skipped
  it("takes each word's first letter, past any punctuation, and skips words with no letter", () => {
    expect(monogram("Trifecta (Demo)")).toBe("TD");
    expect(monogram("Hartley & Cole Law")).toBe("HC");
    expect(monogram("#1 Plumbing & Air")).toBe("PA");
    expect(monogram("\"Élan\" studio")).toBe("ÉS");
    expect(monogram("& 123")).toBe("");
    // QA-1 fix round 1, M4: a name with no letter has no monogram (the switcher's tile then shows its building icon)
    expect(monogram("360")).toBe("");
    expect(monogram("24/7")).toBe("");
  });
});

// QA-1 G1: the address names a client the list does not hold. Until the list has been read for that address (the page's own render, or the
// sidebar's one refresh) the client may be new, so its menu stays; once the list read there still lacks it, the user cannot see that client.
describe("menuClientId", () => {
  it("is the client in the address when the list holds it, whatever the list was read for", () => {
    expect(menuClientId("/clients/4/contacts", clients, undefined)).toBe(4);
    expect(menuClientId("/clients/4", clients, 4)).toBe(4);
  });
  it("keeps the address's client while the list was read for another address (a client made meanwhile)", () => {
    expect(menuClientId("/clients/99", clients, undefined)).toBe(99);
    expect(menuClientId("/clients/99/contacts", clients, 4)).toBe(99);
  });
  it("is none (the agency menu) once a list read for this client's address does not hold it", () => {
    expect(menuClientId("/clients/99", clients, 99)).toBeUndefined();
    expect(menuClientId("/clients/99/settings/plan", clients, 99)).toBeUndefined();
  });
  it("is none outside a client's pages", () => {
    for (const path of ["/hq", "/clients", "/clients/new"]) expect(menuClientId(path, clients, undefined)).toBeUndefined();
  });
  // QA-1 fix round 1, M2: a failed shell read leaves the list unknown (null), which proves nothing about access: the client's menu stays
  it("keeps the address's client when the list could not be read", () => {
    expect(menuClientId("/clients/99", null, 99)).toBe(99);
    expect(menuClientId("/clients/4/contacts", null, 4)).toBe(4);
    expect(menuClientId("/hq", null, undefined)).toBeUndefined();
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

// Grant intelligence Task 22 fix round 1 (review 1, Minor 9): the grants Review count is asked for only where the Review item can show:
// an owner or admin of a funding client whose plan has the grant desk
test("asksGrantReview: an owner or admin of a funding client with the grant desk only", () => {
  const funding = (over: Partial<SidebarClient>): SidebarClient => ({ ...clients[0]!, packKey: "funding", admin: true, entitlements: { ...noEntitlements(4), modules: ["grant_desk"] }, ...over });
  expect(asksGrantReview(funding({}))).toBe(true);
  expect(asksGrantReview(funding({ entitlements: { ...noEntitlements(4), all: true } }))).toBe(true);
  expect(asksGrantReview(funding({ entitlements: noEntitlements(4) }))).toBe(false); // no grant desk on the plan
  expect(asksGrantReview(funding({ entitlements: undefined }))).toBe(false); // the plan could not be read
  expect(asksGrantReview(funding({ admin: false }))).toBe(false);
  expect(asksGrantReview(funding({ packKey: "hvac" }))).toBe(false);
  expect(asksGrantReview(undefined)).toBe(false);
});

// Phase 3 Task 44: the Programs to verify count is asked for every member, staff too, where its item shows: a funding client with the grant desk
test("asksGrantPrograms: any member of a funding client with the grant desk", () => {
  const funding = (over: Partial<SidebarClient>): SidebarClient => ({ ...clients[0]!, packKey: "funding", admin: false, entitlements: { ...noEntitlements(4), modules: ["grant_desk"] }, ...over });
  expect(asksGrantPrograms(funding({}))).toBe(true); // staff
  expect(asksGrantPrograms(funding({ admin: true }))).toBe(true);
  expect(asksGrantPrograms(funding({ entitlements: noEntitlements(4) }))).toBe(false); // no grant desk on the plan
  expect(asksGrantPrograms(funding({ entitlements: undefined }))).toBe(false); // the plan could not be read
  expect(asksGrantPrograms(funding({ packKey: "hvac" }))).toBe(false);
  expect(asksGrantPrograms(undefined)).toBe(false);
});
