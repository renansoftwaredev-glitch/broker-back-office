import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { hasAmount } from "@/lib/ai/amounts";

// C600 fix round 2 (ruling EN1002, item 4): the AI text check finds an amount exactly where private.mask_amounts masks one. Both run the one
// case table in supabase/tests/amount_shapes.test.sql (the rows between its two markers), so the two shape sets cannot drift.
const decode = (prefix: string | undefined, body: string) => {
  const text = body.replace(/''/g, "'");
  return prefix ? text.replace(/\\\+([0-9A-Fa-f]{6})|\\([0-9A-Fa-f]{4})/g, (_, long: string | undefined, short: string | undefined) => String.fromCodePoint(parseInt(long ?? short!, 16))) : text;
};
function cases(): [string, string][] {
  const sql = readFileSync("supabase/tests/amount_shapes.test.sql", "utf8");
  const block = sql.slice(sql.indexOf("-- shapes:begin"), sql.indexOf("-- shapes:end"));
  return block
    .split(/\r?\n/)
    .filter((line) => line.startsWith("("))
    .map((line) => {
      const [said, masked] = [...line.matchAll(/(U&)?'((?:[^']|'')*)'/g)].map((m) => decode(m[1], m[2]!));
      return [said!, masked!];
    });
}

test("the case table is read whole", () => {
  const rows = cases();
  expect(rows).toHaveLength(75);
  expect(rows[0]).toEqual(["Pay $400.00 now", "Pay [amount] now"]);
  expect(rows.find(([said]) => said.startsWith("Room "))).toBeDefined();
});

test("hasAmount finds an amount in every case the mask changes, and in none it leaves as said", () => {
  const wrong = cases().filter(([said, masked]) => hasAmount(said) !== (masked !== said)).map(([said]) => said);
  expect(wrong).toEqual([]);
});
