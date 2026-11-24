// Spec Â§9.1: the plan skeleton, pure. Sections come only from the funder's own instructions and criteria; none is ever invented.
// An empty skeleton is returned as is: the caller raises GR118.
import { fold } from "@/lib/grants/research/split";
import type { CriterionView, WriterInputV1 } from "../contract/packet-v1";
import { CHARS_PER_WORD_GUIDE, splitWordBudget } from "./budget-words";

export type Limit = { kind: "words" | "characters" | "pages"; value: number; refKey: string };
type SubmissionItem = WriterInputV1["packet"]["requirements"]["submission"][number];
export type SkeletonSection = {
  sectionKey: string;
  title: string;
  required: boolean;
  sourceRefKeys: string[];
  criterionRefKeys: string[];
  limit: Limit | null;
  wordBudget: Record<string, number> | null;
};
export type Skeleton = {
  sections: SkeletonSection[];
  unplacedCriteria: string[];
  handChecks: { refKey: string; reason: "unknown_unit" | "no_matching_section" | "second_limit" | "no_typed_value" }[];
  attachments: string[];
  budgetNeeded: boolean;
};

const key = (id: number) => `item:${id}`;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 56).replace(/-+$/, "") || "section";
// a criterion's name is the text before its colon ("Intellectual Merit: the potential ..."), else all of it
const nameOf = (c: CriterionView) => (c.text.includes(":") ? c.text.slice(0, c.text.indexOf(":")) : c.text).trim();

// Task 16: the compliance pass ties a listed registration to its finding with it
export const wordIn = (needle: string, hay: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(hay);

type Work =SkeletonSection & { text: string };
const blank = (title: string, sourceRefKeys: string[], text: string): Work => ({
  sectionKey: "", title, required: true, sourceRefKeys, criterionRefKeys: [], limit: null, wordBudget: null, text,
});

// A word_limit or page_limit item as a section's limit; null for another kind, a number that is missing or not a whole number of at least
// 1, or a unit other than words, characters or pages (a hand check). The Plan page applies the funder's limits through it too (Task 7 I2).
export function limitOf(r: SubmissionItem): Limit | null {
  const v = r.value;
  if (v?.kind !== "word_limit" && v?.kind !== "page_limit") return null;
  const unit = fold(v.unit ?? "").replace(/s$/, "");
  const kind = v.kind === "page_limit" ? "pages" : unit === "word" ? "words" : unit === "character" ? "characters" : null;
  return kind === null || v.number === null || !Number.isInteger(v.number) || v.number < 1 ? null : { kind, value: v.number, refKey: key(r.id) };
}

// Spec §9.3: a section's words per criterion, when it has a word or character limit and two or more leaf criteria; else null. Task 6's
// savePlan recomputes it after staff change a section's criteria or limit.
export function wordBudgetOf(input: WriterInputV1, criterionRefKeys: string[], limit: Limit | null): Record<string, number> | null {
  const all: CriterionView[] = input.packet.rubric.published ? input.packet.rubric.criteria : [];
  const points = new Map(all.map((c) => [key(c.id), c.value?.points ?? null]));
  const parents = new Set(all.map((c) => c.value?.parent_item_id ?? null).filter((p) => p !== null).map((p) => key(p)));
  const leaves = criterionRefKeys.filter((k) => !parents.has(k)); // a parent's points are its children's: count the leaves only
  if (!limit || limit.kind === "pages" || leaves.length < 2) return null;
  const words = limit.kind === "words" ? limit.value : Math.floor(limit.value / CHARS_PER_WORD_GUIDE);
  return splitWordBudget(words, leaves.map((refKey) => ({ refKey, points: points.get(refKey) ?? null })));
}

export function buildSkeleton(input: WriterInputV1): Skeleton {
  const { requirements: req, rubric } = input.packet;
  const all: CriterionView[] = rubric.published ? rubric.criteria : [];
  const top = all.filter((c) => (c.value?.parent_item_id ?? null) === null); // a criterion with no typed value stands on its own
  // every sub-criterion below it, at any depth (sync S4: a notice's "(2)" under 4.e under 4)
  const kids = (c: CriterionView): string[] => all.filter((k) => k.value?.parent_item_id === c.id).flatMap((k) => [key(k.id), ...kids(k)]);
  const sections: Work[] = [];

  const parts = req.instructions.filter((i) => i.value?.name);
  if (parts.length > 0) {
    for (const i of parts) sections.push(blank(i.value!.name!, [key(i.id)], i.text));
    // a top-level criterion maps to a section whose instruction names it or whose title matches its name; children follow their parent
    for (const c of top) {
      const n = fold(nameOf(c));
      // an exact title wins; else exactly one instruction naming it (whole words); two or more is ambiguous and a person places it
      const exact = sections.find((s) => fold(s.title) === n);
      const named = n === "" ? [] : sections.filter((s) => wordIn(n, fold(s.text)));
      const hit = exact ?? (named.length === 1 ? named[0] : undefined);
      hit?.criterionRefKeys.push(key(c.id), ...kids(c));
    }
  } else {
    for (const c of top) {
      const s = blank(nameOf(c), [key(c.id)], c.text);
      s.criterionRefKeys.push(key(c.id), ...kids(c));
      sections.push(s);
    }
  }

  // ruling M-j: every criterion no section answers, sub-criteria too (one whose parent the rubric does not hold among them), for staff to place
  const placed = new Set(sections.flatMap((s) => s.criterionRefKeys));
  const unplacedCriteria = all.map((c) => key(c.id)).filter((k) => !placed.has(k));

  const used = new Set<string>();
  for (const s of sections) {
    const base = slug(s.title);
    let k = base;
    for (let n = 2; used.has(k); n++) k = `${base}-${n}`;
    used.add(k);
    s.sectionKey = k;
  }

  const handChecks: Skeleton["handChecks"] = [];
  const attachments: string[] = [];
  for (const r of req.submission) {
    const v = r.value;
    if (v === null) {
      handChecks.push({ refKey: key(r.id), reason: "no_typed_value" }); // ruling T26b-c: still the funder's rule, checked by hand
      continue;
    }
    if (v.kind === "attachment") {
      attachments.push(v.name ?? r.text);
      continue;
    }
    if (v.kind !== "word_limit" && v.kind !== "page_limit") continue;
    const limit = limitOf(r);
    if (limit === null) {
      handChecks.push({ refKey: key(r.id), reason: "unknown_unit" });
      continue;
    }
    const name = v.name;
    const s = name === null ? undefined : sections.find((x) => fold(x.title) === fold(name));
    if (!s) handChecks.push({ refKey: key(r.id), reason: "no_matching_section" });
    else if (s.limit === null) s.limit = limit;
    else handChecks.push({ refKey: key(r.id), reason: "second_limit" });
  }
  for (const r of req.budgetRules) if (r.value === null) handChecks.push({ refKey: key(r.id), reason: "no_typed_value" }); // T26b-c

  for (const s of sections) s.wordBudget = wordBudgetOf(input, s.criterionRefKeys, s.limit);

  const o = input.opportunity;
  return {
    sections: sections.map((w): SkeletonSection => ({
      sectionKey: w.sectionKey, title: w.title, required: w.required, sourceRefKeys: w.sourceRefKeys,
      criterionRefKeys: w.criterionRefKeys, limit: w.limit, wordBudget: w.wordBudget,
    })),
    unplacedCriteria,
    handChecks,
    attachments,
    budgetNeeded: req.budgetRules.length > 0 || o.awardFloorCents !== null || o.awardCeilingCents !== null,
  };
}

