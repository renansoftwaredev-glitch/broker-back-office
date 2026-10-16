import { expect, test } from "vitest";
import { cityFromAddress, type SetupFacts, setUpClients } from "@/lib/hq/setup";

// Client 1 has every step; each other client misses exactly one. Each row is a client's facts as agency_hq_summary sends them (C126).
const ready: Omit<SetupFacts, "client_id"> = {
  location_phone: "+13125550100",
  location_address: "1 Main St, Chicago, IL 60601",
  email_provider: "resend",
  sms_provider: "twilio",
  connections: [
    { provider: "resend", status: "connected", scopes: [] },
    { provider: "twilio", status: "connected", scopes: [] },
  ],
  has_contact: true,
  workflow_on: true,
};
const rows: SetupFacts[] = [
  { client_id: 1, ...ready },
  { client_id: 2, ...ready, location_address: " " }, // no address
  { client_id: 3, ...ready, workflow_on: false }, // no workflow on
  { client_id: 4, ...ready, sms_provider: "ghl" }, // texts through GHL, not connected
  { client_id: 5, ...ready, connections: [{ provider: "resend", status: "invalid", scopes: [] }, ready.connections[1]!] }, // email connection broken
  { client_id: 6, ...ready, has_contact: false }, // no contact yet
  { client_id: 7, location_phone: null, location_address: null, email_provider: null, sms_provider: null, connections: [], has_contact: false, workflow_on: false },
];

test("a client is set up when every Getting started step is done, judged as Home judges it", () => {
  expect([...setUpClients(rows)]).toEqual([1]);
  expect(setUpClients([]).size).toBe(0);
});

test("the city comes from a written address only, never from the time zone", () => {
  expect(cityFromAddress("1 Main St, Chicago, IL 60601")).toBe("Chicago");
  expect(cityFromAddress("1 Main St, Suite 4, Dallas, TX")).toBe("Dallas");
  expect(cityFromAddress("310 Meridian Plaza, Suite 1200")).toBeNull();
  expect(cityFromAddress("2200 Industrial Park Road")).toBeNull();
  expect(cityFromAddress(null)).toBeNull();
});
