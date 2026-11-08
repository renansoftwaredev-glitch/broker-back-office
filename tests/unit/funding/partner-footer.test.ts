import { isValidElement, type ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/admin", async () => {
  const { fake } = await import("../actions/fake-supabase");
  return { createAdminSupabase: () => fake.client() };
});

import PartnerPortalLayout from "@/app/(public)/partners/[code]/layout";
import { fake, failure } from "../actions/fake-supabase";

// F1-7 fix round 1 (EN672 M5): the partner pages end with the program business's footer line, and a failed read of it is logged by code and
// the page renders without the footer (the page never turns into the error page over its footer). The broker profile is read once.

const CODE = "abcd1234efgh";
const text = (node: ReactNode): string =>
  Array.isArray(node) ? node.map(text).join("") : typeof node === "string" ? node : isValidElement<{ children?: ReactNode }>(node) ? text(node.props.children) : "";
const render = async () => text(await PartnerPortalLayout({ children: "The page.", params: Promise.resolve({ code: CODE }) } as never));
const errors = vi.spyOn(console, "error").mockImplementation(() => {});

beforeEach(() => {
  fake.reset();
  fake.ok("partner_programs.select", { client_id: 7, clients: { name: "Brightline Funding", pack_key: "funding", deleted_at: null } });
  fake.ok("locations.select", { phone: "+14075550199" });
  fake.ok("broker_profiles.select", { legal_name: "Brightline Funding LLC", dba: null, address: "100 Example St\nOrlando, FL 32801", phone: null, privacy_policy_url: "https://example.com/privacy" });
});
afterEach(() => errors.mockClear());

test("the page ends with the footer line and the privacy link, from one read of the broker profile", async () => {
  expect(await render()).toBe("The page.Brightline Funding LLC · 100 Example St, Orlando, FL 32801 · (407) 555-0199Privacy policy");
  expect(fake.all("broker_profiles.select")).toHaveLength(1);
  expect(errors).not.toHaveBeenCalled();
});

test.each(["partner_programs.select", "locations.select", "broker_profiles.select"])("a failed read (%s) is logged by code and the page shows without a footer", async (key) => {
  fake.fail(key, failure("XX000"));
  expect(await render()).toBe("The page.");
  expect(errors).toHaveBeenCalledOnce();
  expect(JSON.stringify(errors.mock.calls[0])).not.toContain("raw database text");
  expect(errors.mock.calls[0]![1]).toMatchObject({ code: "XX000" });
});
