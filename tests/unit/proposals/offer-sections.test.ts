import { expect, test } from "vitest";
import { firstSection, OFFER_SECTIONS, sectionOf } from "@/lib/proposals/offer-sections";

// Task 98-4a: Plans and prices opens one part at a time; a failed save opens the first part, in the page's order, that holds a field in error.
test("each field belongs to its part, by its id", () => {
  expect(sectionOf("plans.growth.monthly")).toBe("growth");
  expect(sectionOf("plans.starter.groups.0.lines.1.title")).toBe("starter");
  expect(sectionOf("plans.nope.monthly")).toBeNull();
  expect(sectionOf("addon_prices.calendar.setup")).toBe("addons");
  expect(sectionOf("ai.unlimited.caps.ai_messages")).toBe("ai");
  expect(sectionOf("service_prices.connection.monthly")).toBe("services");
  expect(sectionOf("annual_discount")).toBe("annual");
  expect(sectionOf("text_seconds")).toBe("guarantee");
  expect(sectionOf("pilot_days")).toBe("terms");
  expect(sectionOf("reply_email")).toBe("terms");
  expect(sectionOf("demo_url")).toBe("proof");
  expect(sectionOf("faq.2.answer")).toBe("faq");
  expect(sectionOf("recommended")).toBeNull();
});

test("the first part with an error, in the page's order, whatever the order of the errors", () => {
  expect(OFFER_SECTIONS).toEqual(["starter", "growth", "complete", "addons", "ai", "services", "annual", "guarantee", "terms", "proof", "faq"]);
  expect(firstSection(["pilot_days", "plans.growth.groups.1.title", "faq.0.question"])).toBe("growth");
  expect(firstSection(["reply_email", "annual_discount"])).toBe("annual");
  expect(firstSection(["recommended"])).toBeNull();
  expect(firstSection([])).toBeNull();
});
