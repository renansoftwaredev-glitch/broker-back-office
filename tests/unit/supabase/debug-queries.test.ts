import { expect, test } from "vitest";
import { queryFetch, slowMs } from "@/lib/supabase/debug-queries";

// Task 99: the query counter wraps fetch only under `next dev` with DEBUG_QUERIES=1; a production build never counts, whatever the flag.
test("the query counter runs only with DEBUG_QUERIES=1 outside production", () => {
  expect(queryFetch({ DEBUG_QUERIES: "1", NODE_ENV: "production" })).toBeUndefined();
  expect(queryFetch({ NODE_ENV: "development" })).toBeUndefined();
  expect(queryFetch({ DEBUG_QUERIES: "true", NODE_ENV: "development" })).toBeUndefined();
  expect(queryFetch({ DEBUG_QUERIES: "1", NODE_ENV: "development" })).toBeTypeOf("function");
});

// Task 99: the e2e check of the loading states slows a render with a header; production refuses it, and a delay is capped at 5 s.
test("the test-only slow render header does nothing in production and is capped", () => {
  expect(slowMs("2000", { NODE_ENV: "production" })).toBe(0);
  expect(slowMs("2000", { NODE_ENV: "development" })).toBe(2000);
  expect(slowMs("999999", { NODE_ENV: "development" })).toBe(5000);
  for (const bad of [null, "", "abc", "-5", "1.5"]) expect(slowMs(bad, { NODE_ENV: "development" })).toBe(0);
});
