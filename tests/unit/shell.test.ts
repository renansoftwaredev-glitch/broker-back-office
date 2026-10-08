import { describe, expect, it, test } from "vitest";
import { clientIdIn, currentClient, inDemoAgency, monogram, type SidebarClient, toSidebarClients } from "@/lib/shell";

const clients: SidebarClient[] = [
  { id: 4, name: "Smith Heating", city: "Chicago", pack: "HVAC pack v1" },
  { id: 12, name: "Acme", city: "New York", pack: null },
];

describe("toSidebarClients", () => {
  const packs = [
    { key: "hvac", name: "HVAC" },
    { key: "hvac", name: "HVAC (old name)" }, // an older version of the same pack comes later
    { key: "plumbing", name: "Plumbing" },
  ];
  const row = { id: 1, name: "A", timezone: "America/Chicago", pack_key: "hvac" as string | null, pack_version: 2 as number | null };

  it("names the city from the time zone and the pack from the newest version's name", () => {
    expect(toSidebarClients([row], packs)).toEqual([{ id: 1, name: "A", city: "Chicago", pack: "HVAC pack v2" }]);
  });
  it("has no pack for a client without one, and falls back to the key for a pack that is not listed", () => {
    expect(toSidebarClients([{ ...row, pack_key: null, pack_version: null }], packs)[0]!.pack).toBeNull();
    expect(toSidebarClients([{ ...row, pack_key: "roofing", pack_version: 1 }], packs)[0]!.pack).toBe("roofing pack v1");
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

describe("inDemoAgency", () => {
  test("is true when a client's agency is flagged, whether the embed arrives as an object or a list", () => {
    expect(inDemoAgency([{ agencies: { is_demo: true } }])).toBe(true);
    expect(inDemoAgency([{ agencies: [{ is_demo: true }] }])).toBe(true);
  });
  test("is false for an ordinary agency, no embed and no clients", () => {
    expect(inDemoAgency([{ agencies: { is_demo: false } }, { agencies: null }, {}])).toBe(false);
    expect(inDemoAgency([])).toBe(false);
  });
});
