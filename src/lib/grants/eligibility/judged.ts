// Ruling M-k: what a model may read of a judged rule. The engine's words for it name who confirmed the judgement by email (comparators.ts
// other), and a person may type one in the judgement's own note. The stored finding, the claim code writes from it and every screen keep
// them; a model reads "staff". A name a person types in a note is not known to be one, so it is not found here. Pure.

const EMAIL = /[^\s@:;,()<>[\]"“”]+@[^\s@:;,()<>[\]"“”…]*[^\s@:;,()<>[\]"“”….]/g;
const CUT = /(\bConfirmed by )[^\s:]+…$/; // a claim cut at 600 characters inside the address

/** The words of a row of a check's input as a model reads them: those of a judged finding (kind other, with its judgement's fact), of that
 *  judgement, and of a claim that cites either, with each email address read as "staff". `sources`: the row itself, or what the claim cites. */
export function modelWords(findings: readonly { id: number; kind: string; factId: number | null }[]) {
  const judged = new Set(findings.filter((f) => f.kind === "other" && f.factId !== null).flatMap((f) => [`finding:${f.id}`, `fact:${f.factId}`]));
  return (text: string, sources: readonly { kind: string; id: number | string }[]): string =>
    sources.some((s) => judged.has(`${s.kind}:${s.id}`)) ? text.replace(EMAIL, "staff").replace(CUT, "$1staff…") : text;
}
