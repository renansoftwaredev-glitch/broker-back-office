import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

// Go-live blocker (P1): a pgTAP file empties the agencies table to be self-contained. That delete must sit in a DO block that refuses to run
// outside the file's own transaction, so a file (or its delete) run by mistake against a real database cannot commit the deletion.
const dir = join("supabase", "tests");
const files = readdirSync(dir).filter((f) => f.endsWith(".test.sql"));

test("there are pgTAP files to check", () => {
  expect(files.length).toBeGreaterThanOrEqual(11);
});

test.each(files)("%s deletes agencies only inside the transaction guard", (file) => {
  const sql = readFileSync(join(dir, file), "utf8").replace(/\r\n/g, "\n");
  const deletes = sql.match(/delete\s+from\s+public\.agencies/gi) ?? [];
  expect(deletes, "exactly one delete of agencies").toHaveLength(1);

  const guard = /do \$\$ begin\n\s*if statement_timestamp\(\) = transaction_timestamp\(\) then\n\s*raise exception 'run inside the test file''s transaction';\n\s*end if;\n\s*delete from public\.agencies;\nend \$\$;/;
  expect(sql).toMatch(guard);
  // The guard only works after the transaction has started: it comes after `begin;` and is not the first statement.
  expect(sql.indexOf("begin;")).toBeGreaterThanOrEqual(0);
  expect(sql.indexOf("begin;")).toBeLessThan(sql.search(guard));
  expect(sql.indexOf("select plan(")).toBeLessThan(sql.search(guard));
});
