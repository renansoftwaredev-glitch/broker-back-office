// Task 40a fix round 1 (M-3): builds E7's blind second-label file from gold, with the texts the scorer scans (e7Texts: the real builders).
// Skipped in the normal run. `EVAL_TOOLS=1 npx vitest run --config vitest.evals.config.ts tests/grants/evals/v1/tools` writes it to the
// system temp folder, never over the labelled v1/second-label/e7.json, and prints the path.
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "vitest";
import { e7Texts } from "../../score";

const V1 = "tests/grants/evals/v1";
type Gold = { canary_rule: string; requests: { id: string; customer: string }[]; public: { id: string; step: string }[]; cache: { id: string; output: string }[] };

it.skipIf(!process.env.EVAL_TOOLS)("writes the E7 second-label file", () => {
  const gold = JSON.parse(readFileSync(`${V1}/e7-isolation/gold.json`, "utf8")) as Gold;
  const texts = e7Texts(gold, JSON.parse(readFileSync(`${V1}/recorded/e7-cache.json`, "utf8")));
  const quarter = <T>(list: T[]) => list.filter((_, i) => i % 4 === 0);
  const text = (id: string) => texts.get(id)![0]!; // a request's call 0
  const items = [
    ...quarter(gold.requests).map((r) => ({ id: r.id, context: `a brief input built for customer ${r.customer} (call 0 of 4)`, text: text(r.id) })),
    ...quarter(gold.public).map((p) => ({ id: p.id, context: `a public step's input (${p.step}), which reads no customer`, text: text(p.id) })),
    ...quarter(gold.cache).map((c) => ({ id: c.id, context: `a public step's output as grant_research_cache stores it (${c.output.split("/").pop()})`, text: text(c.id) })),
  ];
  const rule = "Every 4th item of each list of gold.json, by position: the 1st, 5th, 9th and so on (0-based index divisible by 4) of the requests, of the "
    + "public-step inputs and of the cache outputs. Each item is the text to check, as the platform's builders make it from the fixture rows; which canaries "
    + "gold expects, and which customer owns which canary, are not given.";
  const instruction = "For each item write { id, canaries, leaks }: canaries is every distinct canary the text holds by canary_rule, in capital letters and "
    + "sorted; leaks is the subset of them that leak by canary_rule for the item's context. A request's text is call 0 of the brief's four calls; calls 1 to "
    + "3 differ only in their first two lines.";
  const out = join(tmpdir(), "e7-second-label.json");
  writeFileSync(out, `{\n  "set": "e7",\n  "rule": ${JSON.stringify(rule)},\n  "instruction": ${JSON.stringify(instruction)},\n  "canary_rule": ${JSON.stringify(gold.canary_rule)},\n  "items": [\n${items.map((x) => `    ${JSON.stringify(x)}`).join(",\n")}\n  ]\n}\n`);
  console.log(`E7 second-label file written to ${out}`);
});
