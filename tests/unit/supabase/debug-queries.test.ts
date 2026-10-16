import { expect, test } from "vitest";
import { queryFetch } from "@/lib/supabase/debug-queries";

// Task 99: the query counter wraps fetch only under `next dev` with DEBUG_QUERIES=1; a production build never counts, whatever the flag.
test("the query counter runs only with DEBUG_QUERIES=1 outside production", () => {
  expect(queryFetch({ DEBUG_QUERIES: "1", NODE_ENV: "production" })).toBeUndefined();
  expect(queryFetch({ NODE_ENV: "development" })).toBeUndefined();
  expect(queryFetch({ DEBUG_QUERIES: "true", NODE_ENV: "development" })).toBeUndefined();
  expect(queryFetch({ DEBUG_QUERIES: "1", NODE_ENV: "development" })).toBeTypeOf("function");
});
