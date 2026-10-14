import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { TEST_OVERRIDES } from "@/lib/connectors/test-override";

// Task 89 (EN178): every environment variable the app reads is in the release checklist (docs/go-live.md section 11 (a)), and every one a
// person sets is in .env.example, so a new variable cannot ship without its line.

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(`${dir}/${entry.name}`) : /\.(ts|tsx)$/.test(entry.name) ? [`${dir}/${entry.name}`] : [],
  );
const read = new Set(
  [...files("src").flatMap((file) => [...readFileSync(file, "utf8").matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]!)), ...Object.keys(TEST_OVERRIDES)],
);
const SET_BY_PLATFORM = ["NODE_ENV", "NEXT_RUNTIME", "VERCEL_ENV"];

test("the app reads the variables this test knows about (a sanity check of the scan)", () => {
  for (const name of ["APP_URL", "WORKER_SECRET", "STRIPE_SECRET_KEY", "TWILIO_BASE_URL", "NODE_ENV"]) expect(read.has(name), name).toBe(true);
});

test("every variable the app reads is in go-live section 11 (a)", () => {
  const doc = readFileSync("docs/go-live.md", "utf8");
  const section = doc.slice(doc.indexOf("### (a) Environment variables"), doc.indexOf("### (b)"));
  expect(section.length).toBeGreaterThan(1000);
  expect([...read].filter((name) => !section.includes(`\`${name}\``))).toEqual([]);
});

test("every variable a person sets is in .env.example", () => {
  const example = readFileSync(".env.example", "utf8");
  expect([...read].filter((name) => !SET_BY_PLATFORM.includes(name) && !new RegExp(`^${name}=`, "m").test(example))).toEqual([]);
});
