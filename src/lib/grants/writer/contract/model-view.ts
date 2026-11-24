// Ruling M-k: the frozen input as a model may read it (modelWords): no email in a judged finding, its judgement or a claim that cites either.
// Every model input is built from this view; checks, refs' hashes, screens and exports read the input itself. Pure.
import { modelWords } from "@/lib/grants/eligibility/judged";
import type { WriterInputV1 } from "./packet-v1";

export function modelView(input: WriterInputV1): WriterInputV1 {
  const p = input.packet;
  const words = modelWords(p.eligibility.findings);
  const sections = Object.fromEntries(Object.entries(p.strategy.sections).map(([key, claims]) => [key, claims.map((c) => ({ ...c, text: words(c.text, c.refs) }))]));
  return {
    ...input,
    packet: {
      ...p,
      eligibility: { ...p.eligibility, findings: p.eligibility.findings.map((f) => ({ ...f, text: words(f.text, [{ kind: "finding", id: f.id }]) })) },
      client: { ...p.client, facts: p.client.facts.map((f) => ({ ...f, claim: words(f.claim, [{ kind: "fact", id: f.id }]) })) },
      strategy: { ...p.strategy, sections: sections as typeof p.strategy.sections },
    },
  };
}
