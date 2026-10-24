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

test("a calendar's people are stored by user id and named by `person` (Task R5a-2 fix round 1, m2); other lists stay JSON", () => {
  const person = (id: string) => ({ u1: "dana@example.com", u2: "sam@example.com" })[id] ?? "Former member";
  expect(auditDiff({ name: "Visit", people: [] }, { name: "Visit", people: ["u1", "u2", "u3"] }, person)).toEqual([
    { field: "people", from: "", to: "dana@example.com, sam@example.com, Former member" },
  ]);
  expect(auditDiff({ options: ["u1"] }, { options: ["u2"] }, person)).toEqual([{ field: "options", from: '["u1"]', to: '["u2"]' }]);
  expect(auditDiff({ people: "a@example.com" }, { people: ["u1"] })).toEqual([{ field: "people", from: "a@example.com", to: '["u1"]' }]); // no names given
});

test("a calendar's owner is named by `person` too (Task R5a-2 fix round 2); none (a team calendar) stays empty", () => {
  const person = (id: string) => ({ u1: "dana@example.com" })[id] ?? "Former member";
  expect(auditDiff({ owner_user_id: null }, { owner_user_id: "u1" }, person)).toEqual([{ field: "owner_user_id", from: "", to: "dana@example.com" }]);
  expect(auditDiff({ owner_user_id: "u1" }, { owner_user_id: "u9" }, person)).toEqual([{ field: "owner_user_id", from: "dana@example.com", to: "Former member" }]);
});
