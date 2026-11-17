// Grant writer Phase 4 Task 8 (spec §11, History): a sentence-level compare of two versions, by the longest common run of sentence texts.
// Between two kept sentences, removed and added sentences pair up in order as changed ones. Paragraph breaks are not compared. Pure.
import type { SectionBody } from "./body";

export type DiffOp = { op: "same" | "added" | "removed" | "changed"; before?: string; after?: string };

export function diffBodies(a: SectionBody, b: SectionBody): DiffOp[] {
  const x = a.paragraphs.flatMap((p) => p.sentences.map((s) => s.text));
  const y = b.paragraphs.flatMap((p) => p.sentences.map((s) => s.text));
  // lcs[i][j]: the longest common run of x from i and y from j (bodies hold at most BODY_SENTENCES_MAX sentences)
  const lcs = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--) lcs[i]![j] = x[i] === y[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);

  const out: DiffOp[] = [];
  let removed: string[] = [];
  let added: string[] = [];
  const flush = () => {
    const paired = Math.min(removed.length, added.length);
    for (let k = 0; k < paired; k++) out.push({ op: "changed", before: removed[k], after: added[k] });
    for (const before of removed.slice(paired)) out.push({ op: "removed", before });
    for (const after of added.slice(paired)) out.push({ op: "added", after });
    removed = [];
    added = [];
  };
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      flush();
      out.push({ op: "same", before: x[i++], after: y[j++] });
    } else if (j < y.length && (i === x.length || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) added.push(y[j++]!);
    else removed.push(x[i++]!);
  }
  flush();
  return out;
}
