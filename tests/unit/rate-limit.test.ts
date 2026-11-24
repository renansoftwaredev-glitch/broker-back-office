import { expect, test } from "vitest";
import { addressKey } from "@/lib/rate-limit";

// C597 fix round 1 (security L3): a per-address limit counts an IPv6 caller by its /64, the network one customer or one host gets, so a
// sweep across one /64's addresses is one caller; IPv4 stays whole, and an IPv4-mapped address is its IPv4.
test("C597: an IPv6 address counts by its /64, written any way; IPv4 whole", () => {
  const net = addressKey("2001:db8:85a3:8d3:1319:8a2e:370:7348");
  expect(net).toBe("2001:db8:85a3:8d3::/64");
  for (const same of ["2001:0db8:85a3:08d3:ffff:ffff:ffff:ffff", "2001:DB8:85A3:8D3::1", "[2001:db8:85a3:8d3::2]"]) expect(addressKey(same), same).toBe(net);
  expect(addressKey("2001:db8:85a3:8d4::1")).not.toBe(net);
  expect(addressKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
  expect(addressKey("::1")).toBe("0:0:0:0::/64");
  expect(addressKey("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
  expect(addressKey("203.0.113.7")).toBe("203.0.113.7");
  expect(addressKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
  expect(addressKey("unknown")).toBe("unknown");
});
