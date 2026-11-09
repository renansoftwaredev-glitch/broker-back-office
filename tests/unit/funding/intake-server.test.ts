// The online application's per-IP limit key (Task F1-2a fix round 1, EN661 m-5): an IPv6 caller is counted by its /64, since one
// household or server gets a whole /64 and can rotate within it for free; IPv4 and anything that is not an address stay as given.
import { expect, test, vi } from "vitest";
import { FakeSupabase } from "../actions/fake-supabase";

const admin = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => admin.client }));

import { intakePage, ipLimitKey } from "@/lib/funding/intake-server";

// C450 (Task F1-2f, funding spec §11.5): the page's facts carry the business's phone, as its footer shows it (the broker profile's, else the
// first location's, formatted), so "Too many tries" can say "call us at (phone)"; null with neither
test("C450: intakePage gives the business's phone: the broker profile's, else the first location's, else none", async () => {
  const fake = new FakeSupabase();
  admin.client = fake.client();
  fake.ok("rpc.funding_intake_view", { business: "Example Plumbing", summary: { lenders: 0 } });
  fake.ok("clients.select", { id: 7 });
  fake.ok("locations.select", { phone: "+13055550199" });
  fake.ok("broker_profiles.select", { legal_name: "Example Plumbing LLC", dba: null, address: "100 Example St, Orlando, FL 32801", phone: "+14075550100" });
  expect(await intakePage("example-plumbing")).toMatchObject({
    business: "Example Plumbing",
    footer: "Example Plumbing LLC · 100 Example St, Orlando, FL 32801 · (407) 555-0100",
    phone: "(407) 555-0100",
  });
  fake.ok("broker_profiles.select", { legal_name: null, dba: null, address: null, phone: null });
  expect(await intakePage("example-plumbing")).toMatchObject({ footer: null, phone: "(305) 555-0199" }); // no address: no footer, the phone still
  fake.ok("locations.select", null);
  expect((await intakePage("example-plumbing"))!.phone).toBeNull();
  expect(fake.all("broker_profiles.select")).toHaveLength(3); // one read of the broker profile per page
});

test("an IPv6 address is keyed by its /64, however it is written", () => {
  const block = "2001:db8:1:2::/64";
  for (const ip of ["2001:db8:1:2::1", "2001:db8:1:2::ffff", "2001:0db8:0001:0002:0000:0000:0000:0001", "2001:DB8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2:0:0:0:9"]) {
    expect(ipLimitKey(ip), ip).toBe(block);
  }
  expect(ipLimitKey("2001:db8:1:3::1")).toBe("2001:db8:1:3::/64");
  expect(ipLimitKey("::1")).toBe("0:0:0:0::/64");
  expect(ipLimitKey("fe80::1")).toBe("fe80:0:0:0::/64");
});

test("IPv4, an IPv4-mapped IPv6 address and anything else stay one address", () => {
  expect(ipLimitKey("203.0.113.7")).toBe("203.0.113.7");
  expect(ipLimitKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
  expect(ipLimitKey("unknown")).toBe("unknown");
  expect(ipLimitKey("2001:db8::zz")).toBe("2001:db8::zz");
});
