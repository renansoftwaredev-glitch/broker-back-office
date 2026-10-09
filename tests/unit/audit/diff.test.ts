import { expect, test } from "vitest";
import { auditDiff } from "@/lib/audit/diff";

test("auditDiff lists changed fields only", () =>
  expect(auditDiff({ name: "A", position: 1, updated_at: "x" }, { name: "B", position: 1, updated_at: "y" })).toEqual([{ field: "name", from: "A", to: "B" }]));

test("auditDiff leaves the bookkeeping columns out and shows non-text values as JSON", () => {
  expect(
    auditDiff(
      { id: 1, client_id: 2, created_at: "a", updated_at: "a", options: ["x"], required: false },
      { id: 3, client_id: 4, created_at: "b", updated_at: "b", options: ["x", "y"], required: true },
    ),
  ).toEqual([
    { field: "options", from: '["x"]', to: '["x","y"]' },
    { field: "required", from: "false", to: "true" },
  ]);
});

test("auditDiff shows an added or removed row field by field, a missing or null value as empty text", () => {
  expect(auditDiff(null, { id: 1, name: "New", phone: null })).toEqual([{ field: "name", from: "", to: "New" }]);
  expect(auditDiff({ name: "Old" }, null)).toEqual([{ field: "name", from: "Old", to: "" }]);
  expect(auditDiff({ name: "Same" }, { name: "Same" })).toEqual([]);
});
