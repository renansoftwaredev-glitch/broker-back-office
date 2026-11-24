// Phase 3 Task 25 fix round 1 (ruling T25-a, review M-2): private.grant_rule_fits, the SQL shape check a drafted rule passes (carry 2),
// names the kinds, keys, states and flag names RULE_SCHEMAS, STATES and FLAG_PARTS name. Read from the newest migration that defines it, as
// error-codes.test.ts reads the migrations.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { RULE_SCHEMAS } from "@/lib/grants/eligibility/comparators";
import { STATES } from "@/lib/grants/facts";
import { FLAG_PARTS } from "@/lib/grants/wizard";

const dir = join("supabase", "migrations");
const file = readdirSync(dir).filter((f) => /function private\.grant_rule_fits\(/.test(readFileSync(join(dir, f), "utf8"))).sort().at(-1)!;
const sql = readFileSync(join(dir, file), "utf8");
const body = sql.slice(sql.search(/function private\.grant_rule_fits\(/), sql.indexOf("$$;", sql.search(/function private\.grant_rule_fits\(/)));
const quoted = (s: string) => [...s.matchAll(/'([^']+)'/g)].map((m) => m[1]!);
// each branch: when '<kind>' then r - '<key>' | r - array[<keys>]
const branches = new Map([...body.matchAll(/when '(\w+)' then\s+r - (?:'(\w+)'|array\[([^\]]+)\])/g)].map((m) => [m[1]!, m[2] ? [m[2]] : quoted(m[3]!)]));
// a JSON string the branch compares with: r -> '<key>' in ('"a"', '"b"')
const listed = (kind: string) => {
  const branch = body.slice(body.indexOf(`when '${kind}' then`)).split(/\n {4}when '/)[0]!;
  return [...branch.matchAll(/'"(\w+)"'/g)].map((m) => m[1]!);
};
const keysOf = (kind: keyof typeof RULE_SCHEMAS) => Object.keys((RULE_SCHEMAS[kind] as unknown as { shape: Record<string, unknown> }).shape).sort();

test("the newest grant_rule_fits is the one this test reads", () => {
  expect(file).toMatch(/^2026\d+_grants_[a-z_]+\.sql$/);
  expect(branches.size).toBeGreaterThan(0);
});

test("it checks every kind RULE_SCHEMAS has, except the two spec §8.3 never drafts with a rule", () => {
  expect([...branches.keys()].sort()).toEqual(Object.keys(RULE_SCHEMAS).filter((k) => k !== "request_range" && k !== "other").sort());
});

test("each kind allows exactly the keys its schema names", () => {
  for (const [kind, keys] of branches) expect([...keys].sort(), kind).toEqual(keysOf(kind as keyof typeof RULE_SCHEMAS));
});

// ruling T25-b (N-3): the shape table grants_p3_drafted_rules.test.sql runs through grant_rule_fits, each case with the SQL's answer. Zod
// gives the same answer once the two documented differences are applied: only the kinds spec §8.3 drafts with a rule, and a key the
// schema does not name fails (zod strips it).
const table = [...readFileSync(join("supabase", "tests", "grants_p3_drafted_rules.test.sql"), "utf8")
  .matchAll(/\((\d+), (?:null|'(\w+)'), '([^']*)', (true|false)\)/g)].map((m) => ({ n: Number(m[1]), kind: m[2] ?? null, rule: m[3]!, want: m[4] === "true" }));

test("every case of the SQL shape table gets the same answer from RULE_SCHEMAS", () => {
  expect(table.map((c) => c.n)).toEqual(Array.from({ length: 39 }, (_, i) => i + 1));
  for (const c of table) {
    const raw: unknown = JSON.parse(c.rule);
    const schema = c.kind !== null && branches.has(c.kind) ? RULE_SCHEMAS[c.kind as keyof typeof RULE_SCHEMAS] : null;
    const named = schema !== null && typeof raw === "object" && raw !== null && !Array.isArray(raw)
      && Object.keys(raw).every((k) => keysOf(c.kind as keyof typeof RULE_SCHEMAS).includes(k));
    expect(named && schema !== null && schema.safeParse(raw).success, `case ${c.n}: ${c.kind} ${c.rule}`).toBe(c.want);
  }
});

test("the states are STATES, and the certification and registration names are FLAG_PARTS'", () => {
  const states = body.match(/'\^\(([A-Z|]+)\)\$'/)?.[1]?.split("|");
  expect(states).toEqual([...STATES]);
  expect(listed("certification")).toEqual(Object.keys(FLAG_PARTS.certifications));
  expect(listed("registration")).toEqual(Object.keys(FLAG_PARTS.registrations));
});
