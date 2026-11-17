// Grant writer Phase 4 Task 8 (spec §10.6): a body moved onto new research. A cite carries only when its key is in both inputs with the
// same text hash (contract §5.2); any other ref cite is removed and its sentence flagged source_changed. Budget lines are the proposal's,
// not the research's, so they carry. grant_section_rebase writes the result as a rebase version. Pure.
import type { Ref } from "../contract/refs";
import type { SectionBody } from "./body";
import type { Flag } from "./check";

export function rebaseBody(body: SectionBody, oldRefs: Ref[], newRefs: Ref[]): { body: SectionBody; flags: Flag[] } {
  const before = new Map(oldRefs.map((r) => [r.key, r.textHash]));
  const after = new Map(newRefs.map((r) => [r.key, r.textHash]));
  const flags: Flag[] = [];
  const paragraphs = body.paragraphs.map((p) => ({
    sentences: p.sentences.map((s) => {
      const gone = s.cites.filter((c) => !c.startsWith("budget:") && (!before.has(c) || before.get(c) !== after.get(c)));
      if (gone.length === 0) return s;
      const words = gone.map((c) => (after.has(c) ? `${c} changed` : `${c} is not in it`));
      flags.push({ sentenceId: s.id, rule: "source_changed", detail: `The research changed: ${words.join(", ")}.` });
      return { ...s, cites: s.cites.filter((c) => !gone.includes(c)) };
    }),
  }));
  return { body: { paragraphs }, flags };
}
