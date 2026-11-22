// Task 40b (ruling T40a-c): builds E9's blind second-label file from gold: every 4th pair of gold's list, each a requirement against a packet,
// with the packet's evidence as the code sees it (e9Packets: the brief inputs, facts in factText's words). No list of gaps, no evidence label,
// no expected claims. Packet and item ids are opaque (a hash of the gold id) and listed in that id's order. The worked examples are invented,
// not drawn from the set. Skipped in the normal run; `EVAL_TOOLS=1 npx vitest run --config vitest.evals.config.ts tests/grants/evals/v1/tools`
// writes it to the system temp folder and prints the path.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "vitest";
import { GRANT_DOC_KINDS } from "@/lib/grants/documents";
import { FACT_CATALOGUE } from "@/lib/grants/facts";
import { factText } from "@/lib/grants/research/prompts/brief";
import { e9Packets } from "../../score";

const V1 = "tests/grants/evals/v1";
/** The opaque id of a gold id (pass 2 maps the answers back the same way). */
const opaque = (prefix: string, id: string) => `${prefix}${createHash("sha256").update(`e9:${id}`).digest("hex").slice(0, 8)}`;

const RULE = "Every 4th pair of gold.json's pairs list, by position (0-based index divisible by 4). Pairs are listed packet by packet, each packet's 20 requirements in their NOFO's order. Ids are opaque and the items are listed in id order.";
const INSTRUCTION = "For each item write { id, evidence, needed }. evidence: \"in_hand\", \"not_needed\" or \"missing\", by need_rule, for this requirement against this packet's evidence; needed: null unless missing, then exactly one of { \"fact_key\": <a key of fact_keys> }, { \"doc_kind\": <one of doc_kinds> } or { \"other\": <a few words> }. Label from the item and its packet alone.";
const EXAMPLES = [
  { requirement: "Applicants must hold a state food handler permit.", evidence: { confirmed_facts: ["Certifications: holds a county health inspection pass"] }, answer: { evidence: "missing", needed: { doc_kind: "registration" } } },
  { requirement: "The budget narrative must use 12-point type.", evidence: {}, answer: { evidence: "not_needed", needed: null } },
  { requirement: "Applicants must have operated for at least five years.", evidence: { findings: ["met: At least five years in operation; the customer was founded in 2012"] }, answer: { evidence: "in_hand", needed: null } },
  { requirement: "Applicants must have at least 10 employees.", evidence: { not_yet_confirmed: ["Employees: 14 employees on the payroll"] }, answer: { evidence: "missing", needed: { fact_key: "employees" } } },
];

it.skipIf(!process.env.EVAL_TOOLS)("writes the E9 second-label file", () => {
  const gold = JSON.parse(readFileSync(`${V1}/e9-missing-evidence/gold.json`, "utf8"));
  const sampled = new Set((gold.pairs as { id: string }[]).filter((_, i) => i % 4 === 0).map((p) => p.id));
  const packets: Record<string, unknown> = {};
  const items: Record<string, unknown>[] = [];
  for (const { packet, inputs, pairs } of e9Packets(gold)) {
    const id = opaque("P", packet.key);
    for (const p of pairs.filter((x) => sampled.has(x.id))) {
      const item = inputs.items.find((i) => i.id === p.item)!;
      items.push({ id: opaque("Q", p.id), packet: id, requirement: { part: item.part, text: item.text, quote: item.citation?.quote ?? null } });
      packets[id] ??= {
        approved_rules: inputs.requirements.map((r) => ({ id: r.id, text: r.text })),
        confirmed_facts: inputs.facts.map((f) => ({ id: f.id, text: factText(f) })),
        not_yet_confirmed: inputs.unconfirmed.map((f) => ({ id: f.id, text: factText(f) })),
        document_disposed: inputs.evidenceGone.map((f) => ({ id: f.id, text: factText(f) })),
        findings: inputs.findings.map((f) => ({ id: f.id, rule: f.requirementId, outcome: f.outcome, text: f.text, missing: f.missing })),
      };
    }
  }
  items.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  if (new Set(items.map((x) => x.id)).size !== items.length) throw new Error("opaque ids collide");
  const facts = Object.fromEntries(Object.entries(FACT_CATALOGUE).map(([k, v]) => [k, v.label]));
  const out = join(tmpdir(), "e9-second-label.json");
  writeFileSync(out, `${JSON.stringify({ set: "e9", rule: RULE, instruction: INSTRUCTION, need_rule: gold.need_rule, fact_keys: facts, doc_kinds: GRANT_DOC_KINDS, examples: EXAMPLES, packets, items }, null, 2)}\n`);
  console.log(`E9 second-label file written to ${out}`);
});
