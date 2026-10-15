import { expect, test } from "vitest";
import { cityFromAddress, type SetupRows, setUpClients } from "@/lib/hq/setup";

// Client 1 has every step; each other client misses exactly one.
const rows: SetupRows = {
  locations: [
    { client_id: 1, id: 10, phone: "+13125550100", address: "1 Main St, Chicago, IL 60601" },
    { client_id: 1, id: 11, phone: null, address: null }, // a later location does not count
    { client_id: 2, id: 20, phone: "+13125550101", address: " " }, // no address
    { client_id: 3, id: 30, phone: "+13125550102", address: "2 Elm St" },
    { client_id: 4, id: 40, phone: "+13125550103", address: "3 Oak St" },
    { client_id: 5, id: 50, phone: "+13125550104", address: "4 Pine St" },
  ],
  settings: [1, 2, 3, 4, 5].map((client_id) => ({ client_id, email_provider: "resend", sms_provider: client_id === 4 ? "ghl" : "twilio" })),
  connections: [1, 2, 3, 4, 5].flatMap((client_id) => [
    { client_id, provider: "resend", status: client_id === 5 ? "invalid" : "connected", scopes: [] },
    { client_id, provider: "twilio", status: "connected", scopes: [] },
  ]),
  enabled: [{ client_id: 1 }, { client_id: 2 }, { client_id: 4 }, { client_id: 5 }], // 3 has no workflow on
  withContacts: new Set([1, 2, 3, 4, 5]),
};

test("a client is set up when every Getting started step is done, judged as Home judges it", () => {
  expect([...setUpClients([1, 2, 3, 4, 5, 6], rows)]).toEqual([1]); // 2 no address, 3 no workflow on, 4 texts through GHL (not connected), 5 email connection broken, 6 nothing
  expect(setUpClients([1], { ...rows, withContacts: new Set() }).size).toBe(0); // no contact yet
});

test("the city comes from a written address only, never from the time zone", () => {
  expect(cityFromAddress("1 Main St, Chicago, IL 60601")).toBe("Chicago");
  expect(cityFromAddress("1 Main St, Suite 4, Dallas, TX")).toBe("Dallas");
  expect(cityFromAddress("310 Meridian Plaza, Suite 1200")).toBeNull();
  expect(cityFromAddress("2200 Industrial Park Road")).toBeNull();
  expect(cityFromAddress(null)).toBeNull();
});
