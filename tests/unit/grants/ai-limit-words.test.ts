import { expect, test } from "vitest";
import { aiLimitWords } from "@/components/grants/ai-limit-notice";

// Phase 3 Task 16 (spec §6.7, §14, §16.2): what a person reads when research would pass the client account's monthly AI limit. Dollar figures
// and the Raise limit link are for owners and admins only; staff are told to ask one, with no figure.
test("staff read no figure and get no link", () => {
  for (const reserve of [150, null]) {
    const words = aiLimitWords("staff", reserve, 7);
    expect(words).toEqual({ text: "This month's AI limit would be passed. Ask an owner or admin.", link: null });
    expect(words.text).not.toContain("$");
  }
});

test("owners and admins read the reserve figure and get the Raise limit link to the client's settings", () => {
  for (const role of ["owner", "admin"] as const) {
    const words = aiLimitWords(role, 150, 7);
    expect(words.text).toContain("$1.50");
    expect(words.text).toBe("Research needs about $1.50 more than this month's AI limit allows. Raise the limit to go on.");
    expect(words.link).toEqual({ label: "Raise limit", href: "/clients/7/settings/connections" });
  }
  expect(aiLimitWords("owner", 123_456, 7).text).toContain("$1,234.56");
});

test("with no reserve figure (the limit is already reached), owners and admins read the limit's own words, with the link", () => {
  expect(aiLimitWords("admin", null, 7)).toEqual({
    text: "This client account has reached its monthly AI limit. An owner or admin can raise it in Settings.",
    link: { label: "Raise limit", href: "/clients/7/settings/connections" },
  });
});
