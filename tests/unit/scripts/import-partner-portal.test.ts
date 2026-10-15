import { expect, test } from "vitest";
import { targetProblem } from "../../../scripts/import-partner-portal";

// Task 94e: the import runs against this machine's Supabase, or against another only when --target names that exact host.
test.each([
  ["http://127.0.0.1:56321", undefined, null],
  ["http://localhost:56321", undefined, null],
  ["http://[::1]:56321", undefined, null],
  ["http://127.0.0.1:56321", "127.0.0.1:56321", null],
  ["https://abcdefgh.supabase.co", "abcdefgh.supabase.co", null],
  ["https://abcdefgh.supabase.co", undefined, "add --target abcdefgh.supabase.co"],
  ["http://localhost.example.com:56321", undefined, "not this machine"],
  ["https://abcdefgh.supabase.co", "other.supabase.co", "does not match"],
  ["https://abcdefgh.supabase.co", "https://abcdefgh.supabase.co", "does not match"],
  ["http://127.0.0.1:56321", "abcdefgh.supabase.co", "does not match"],
  ["", undefined, "not an address"],
])("targetProblem(%j, %j)", (url, target, problem) => {
  const said = targetProblem(url, target);
  if (problem === null) expect(said).toBeNull();
  else expect(said).toContain(problem);
});
