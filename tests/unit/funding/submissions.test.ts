import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { FUNDING_PRODUCTS } from "@/lib/funding/authorizations";
import { claimProblems } from "@/lib/funding/claims";
import { DIRECTORY } from "@/lib/funding/programs";

// Task 23: the words package_check and submission_mark_sent put in a problem or a task title come from SQL templates. Each template is
// rendered with every lender of the program directory, every funding product and both pull types in each of its %s slots, and every
// rendering passes the claims check (carry 11). The newest migration that defines a function holds its body.
const dir = join("supabase", "migrations");
const migrations = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => readFileSync(join(dir, f), "utf8").replace(/\r\n/g, "\n"));
const body = (fn: string) =>
  migrations.map((sql) => sql.match(new RegExp(`function public\\.${fn}\\([\\s\\S]*?\\n\\$\\$;`))?.[0]).filter((b): b is string => b !== undefined).at(-1) ?? "";

const check = body("package_check");
const markSent = body("submission_mark_sent");
// every literal that reads as a sentence (it starts with a capital letter or a %s, and has a space), comments left out
const templates = [check, markSent].flatMap((b) =>
  [...b.replace(/--[^\n]*/g, "").matchAll(/'((?:[^']|'')*)'/g)]
    .map((m) => (m[1] ?? "").replace(/''/g, "'"))
    .filter((t) => /^([A-Z]|%s)/.test(t) && t.includes(" ")),
);
const pool = [...new Set(["Example Capital (Demo)", ...DIRECTORY.map((p) => p.lender), ...FUNDING_PRODUCTS, "soft", "hard"])];
const render = (template: string): string[] =>
  template.includes("%s") ? pool.flatMap((value) => render(template.replace("%s", value))) : [template];

test("package_check names its problems in order, lender first and no registration (FR36, FR45)", () => {
  expect([...check.matchAll(/'code', '([a-z_0-9]+)'/g)].map((m) => m[1])).toEqual(["lender", "data_sharing", "credit_pull", "credit_pull", "application", "fee_terms", "sba_form_159"]);
  expect(check).not.toMatch(/registration'|registrations/);
});

test("the templates are the ones the brief and carries give, word for word", () => {
  expect(templates).toEqual(
    expect.arrayContaining([
      "%s is paused. Choose another lender or resume it.",
      "%s is offboarded.",
      "Sign an agreement with %s before submitting.",
      "Upload the signed agreement with %s before submitting.",
      "Get the client's authorization to share their file with %s",
      "Enter %s's credit pull type for %s first",
      "Get the client's %s credit pull authorization for %s",
      "Get the client's application authorization for %s, %s",
      "Get the client's acceptance of the fee terms",
      "Complete SBA Form 159: agent, payer, amounts, itemization over $2,500, SAM check",
      "Follow up: %s, %s submission",
    ]),
  );
});

test("every problem and follow-up title, rendered for every lender, product and pull type, passes the claims check", () => {
  const rendered = templates.flatMap(render);
  expect(rendered.length).toBeGreaterThan(templates.length);
  expect(rendered.filter((text) => claimProblems(text).length > 0)).toEqual([]);
});

test("CODE_MESSAGES holds CR022 and CR023 with their exact text", () => {
  expect(CODE_MESSAGES).toMatchObject({
    CR022: "The package check did not pass. Open the deal to see what is missing.",
    CR023: "This disclosure or reason does not fit this offer. Choose another, or leave both blank.", // EN642: no disclosure is required
  });
});
