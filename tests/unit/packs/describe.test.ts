import { expect, test } from "vitest";
import { describeFilter } from "@/lib/packs/describe";

const labels = new Map([["membership_renewal_date", "Plan renewal date"], ["membership_plan", "Maintenance plan"]]);

test("a condition reads as a sentence, with the pack's field label instead of custom.<key>", () => {
  expect(describeFilter({ all: [{ field: "custom.membership_renewal_date", op: "older_than_days", value: 1 }] }, labels)).toBe(
    "Plan renewal date is older than 1 day",
  );
  expect(describeFilter({ all: [{ field: "custom.membership_renewal_date", op: "newer_than_days", value: 30 }] }, labels)).toBe(
    "Plan renewal date is newer than 30 days",
  );
  expect(describeFilter({ all: [{ field: "custom.membership_plan", op: "not_empty" }] }, labels)).toBe("Maintenance plan is not filled in");
  expect(describeFilter({ all: [{ field: "custom.membership_plan", op: "is_empty" }] }, labels)).toBe("Maintenance plan is empty");
});

test("every operator has words and conditions are joined with and", () => {
  const all = [
    { field: "source", op: "eq" as const, value: "Google" },
    { field: "source", op: "neq" as const, value: "Yelp" },
    { field: "tags", op: "contains" as const, value: "vip" },
    { field: "created_at", op: "gte" as const, value: "2026-01-01" },
    { field: "email", op: "lte" as const, value: 5 },
  ];
  expect(describeFilter({ all }, labels)).toBe(
    "Source is Google and Source is not Yelp and Tags include vip and Created is at least 2026-01-01 and Email is at most 5",
  );
});

test("a field the pack does not label is shown as it is stored and an empty filter matches every contact", () => {
  expect(describeFilter({ all: [{ field: "custom.unknown_key", op: "is_empty" }] }, labels)).toBe("custom.unknown_key is empty");
  expect(describeFilter({ all: [] }, labels)).toBe("Every contact");
});
