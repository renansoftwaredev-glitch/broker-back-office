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
  // Qualified or not: `delete from agencies` empties the table as well, and must not sit outside the guard. The one exception is a statement
  // handed to throws_ok as a dollar-quoted string, which runs as a member and must be refused (rls.test.sql: "member cannot delete an agency").
  const deletes = sql.replace(/\$\$delete from [^$]*\$\$/gi, "").match(/delete\s+from\s+(?:public\.)?agencies\b/gi) ?? [];
  expect(deletes, "exactly one delete of agencies, the one in the guard").toHaveLength(1);

  const guard = /do \$\$ begin\n\s*if statement_timestamp\(\) = transaction_timestamp\(\) then\n\s*raise exception 'run inside the test file''s transaction';\n\s*end if;\n\s*delete from public\.agencies;\nend \$\$;/;
  expect(sql).toMatch(guard);
  // The guard only works after the transaction has started: the file opens with `begin;` and the guard comes after `select plan(`.
  expect(sql.startsWith("begin;\n")).toBe(true);
  expect(sql.indexOf("select plan(")).toBeGreaterThan(0);
  expect(sql.indexOf("select plan(")).toBeLessThan(sql.search(guard));
});
