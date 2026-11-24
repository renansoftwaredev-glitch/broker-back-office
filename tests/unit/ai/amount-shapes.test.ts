import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { hasAmount } from "@/lib/ai/amounts";

// C600 fix round 2 (ruling EN1002, item 4): the AI text check finds an amount exactly where private.mask_amounts masks one. Both run the one
// case table in supabase/tests/amount_shapes.test.sql (the rows between its two markers), so the two shape sets cannot drift. Fix 2b: a row
// marked funding_only (a bare shape with no money mark) counts only for a funding client; every row counts for one.
const decode = (prefix: string | undefined, body: string) => {
  const text = body.replace(/''/g, "'");
  return prefix ? text.replace(/\\\+([0-9A-Fa-f]{6})|\\([0-9A-Fa-f]{4})/g, (_, long: string | undefined, short: string | undefined) => String.fromCodePoint(parseInt(long ?? short!, 16))) : text;
};
function cases(): { said: string; masked: string; fundingOnly: boolean }[] {
  const sql = readFileSync("supabase/tests/amount_shapes.test.sql", "utf8");
  const block = sql.slice(sql.indexOf("-- shapes:begin"), sql.indexOf("-- shapes:end"));
  return block
    .split(/\r?\n/)
    .filter((line) => line.startsWith("("))
    .map((line) => {
      const [said, masked] = [...line.matchAll(/(U&)?'((?:[^']|'')*)'/g)].map((m) => decode(m[1], m[2]!));
      const flag = /,\s*(true|false)\),$/.exec(line)?.[1];
      if (!flag) throw new Error(`a row without its funding_only: ${line}`);
      return { said: said!, masked: masked!, fundingOnly: flag === "true" };
    });
}

test("the case table is read whole", () => {
  const rows = cases();
  expect(rows).toHaveLength(78);
  expect(rows[0]).toEqual({ said: "Pay $400.00 now", masked: "Pay [amount] now", fundingOnly: false });
  expect(rows.find(({ said }) => said.startsWith("Room "))).toBeDefined();
  expect(rows.filter(({ fundingOnly }) => fundingOnly).length).toBeGreaterThan(5);
});

test("for a funding client, hasAmount finds an amount in every case the mask changes, and in none it leaves as said", () => {
  const wrong = cases().filter(({ said, masked }) => hasAmount(said, { funding: true }) !== (masked !== said)).map(({ said }) => said);
  expect(wrong).toEqual([]);
});

test("for any other client, only the cases with a money mark count; the bare ones (funding_only) pass", () => {
  const wrong = cases().filter(({ said, masked, fundingOnly }) => hasAmount(said, { funding: false }) !== (masked !== said && !fundingOnly)).map(({ said }) => said);
  expect(wrong).toEqual([]);
});

test("fix 2b's own cases: hvac talk passes for hvac and not for funding; a money mark counts for both", () => {
  expect(hasAmount("We put in a 50k BTU unit", { funding: false })).toBe(false);
  expect(hasAmount("We put in a 50k BTU unit", { funding: true })).toBe(true);
  for (const text of ["$5k", "5 grand", "about $5k for the job", "it ran five grand"]) {
    expect(hasAmount(text, { funding: false }), text).toBe(true);
    expect(hasAmount(text, { funding: true }), text).toBe(true);
  }
});
