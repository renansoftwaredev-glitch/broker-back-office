import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});

import { createCompany, updateCompany } from "@/lib/actions/companies";
import { fake } from "./fake-supabase";

const industry = { key: "industry", type: "dropdown", options: ["HVAC", "Legal"], required: true };

beforeEach(() => {
  fake.reset();
  fake.ok("field_definitions.select", []);
  fake.ok("companies.insert", [{ id: 8 }]);
  fake.ok("companies.update", [{ id: 8 }]);
});

test("creates a company; custom values are checked against the client's company fields", async () => {
  fake.ok("field_definitions.select", [industry]);
  const result = await createCompany({ client_id: 7, name: " Acme ", domain: "acme.com", custom: { industry: "HVAC" } });
  expect(result).toEqual({ ok: true, data: { id: 8 } });
  expect(fake.one("field_definitions.select").filters).toEqual(
    expect.arrayContaining([["eq", "client_id", 7], ["eq", "object", "company"]]),
  );
  expect(fake.one("companies.insert").payload).toEqual({ client_id: 7, name: "Acme", domain: "acme.com", custom: { industry: "HVAC" } });
});

test("a company needs a name; a blank domain is stored as null", async () => {
  expect(await createCompany({ client_id: 7, name: "  " })).toMatchObject({ ok: false, fieldErrors: { name: "Enter a name" } });
  await createCompany({ client_id: 7, name: "Acme", domain: " " });
  expect(fake.one("companies.insert").payload).toMatchObject({ domain: null });
});

test("required and unknown custom fields are refused", async () => {
  fake.ok("field_definitions.select", [industry]);
  const result = await createCompany({ client_id: 7, name: "Acme", custom: { colour: "red" } });
  expect(result).toEqual({
    ok: false,
    error: "Check the highlighted fields.",
    fieldErrors: { "custom.industry": "Required", "custom.colour": "Unknown field" },
  });
  expect(fake.all("companies.insert")).toHaveLength(0);
});

test("updates only the given fields, scoped to the client", async () => {
  expect(await updateCompany({ client_id: 7, id: 8, domain: null })).toEqual({ ok: true, data: { id: 8 } });
  const call = fake.one("companies.update");
  expect(call.payload).toEqual({ domain: null });
  expect(call.filters).toEqual(expect.arrayContaining([["eq", "client_id", 7], ["eq", "id", 8]]));
});

test("custom is merged over the stored values on update; null removes a key", async () => {
  fake.ok("field_definitions.select", [industry, { key: "employees", type: "number", options: null, required: false }]);
  fake.ok("companies.select", { custom: { industry: "HVAC", employees: 12 } });
  await updateCompany({ client_id: 7, id: 8, custom: { employees: "15" } });
  expect(fake.one("companies.update").payload).toEqual({ custom: { industry: "HVAC", employees: 15 } });
  await updateCompany({ client_id: 7, id: 8, custom: { employees: null } });
  expect(fake.all("companies.update")[1]?.payload).toEqual({ custom: { industry: "HVAC" } });
  expect(await updateCompany({ client_id: 7, id: 8, custom: { industry: null } })).toMatchObject({
    ok: false,
    fieldErrors: { "custom.industry": "Required" },
  });
  expect(fake.all("companies.update")).toHaveLength(2);
});

test("update of a company that is not there is not found, before any validation", async () => {
  fake.ok("companies.select", null);
  expect(await updateCompany({ client_id: 7, id: 8, custom: {} })).toEqual({ ok: false, error: "Company not found." });
});

test("update: nothing to change, not found, and database errors", async () => {
  expect(await updateCompany({ client_id: 7, id: 8 })).toEqual({ ok: false, error: "Nothing to change." });
  fake.ok("companies.update", []);
  expect(await updateCompany({ client_id: 7, id: 8, name: "B" })).toEqual({ ok: false, error: "Company not found." });
  vi.spyOn(console, "error").mockImplementation(() => {});
  fake.fail("companies.update", { code: "XX000", message: "secret" });
  expect(await updateCompany({ client_id: 7, id: 8, name: "B" })).toEqual({
    ok: false,
    error: "Could not save the company. Please try again.",
  });
});

test("fails when signed out", async () => {
  fake.user = null;
  expect(await createCompany({ client_id: 7, name: "Acme" })).toEqual({ ok: false, error: "Sign in to continue." });
});
