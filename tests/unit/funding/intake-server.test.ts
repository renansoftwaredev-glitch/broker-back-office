// The online application's per-IP limit key (Task F1-2a fix round 1, EN661 m-5): an IPv6 caller is counted by its /64, since one
// household or server gets a whole /64 and can rotate within it for free; IPv4 and anything that is not an address stay as given.
import { expect, test } from "vitest";
import { ipLimitKey } from "@/lib/funding/intake-server";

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
