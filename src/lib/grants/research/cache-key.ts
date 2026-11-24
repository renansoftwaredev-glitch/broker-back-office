// Phase 3 Task 19 (spec §6.6): cache keys are the sha-256 of canonical JSON (sorted keys, no timestamps). A public step's key carries origin,
// so an answer made by the mock on a local database is never served to a live run. A brief's key takes no workspace: it is its own cache within
// one application. Pure.
import { sha256Hex } from "@/lib/grants/research/split";

type Common = { prompt_version: string; schema_version: string; model: string; effort: string };
type Origin = { origin: "live" | "simulated" };
export type ExtractKey = Common & Origin & { step: "extract"; section_hash: string };
// extract_prompt_version (Task 23 fix round 1, I-4): the support answers are numbered by the extract answer's order, which a new extract prompt can change
export type SupportKey = Common & Origin & { step: "support"; section_hash: string; items: readonly { text: string; quote: string }[]; extract_prompt_version?: string };
export type InferKey = Common & Origin & { step: "infer"; item_hashes: readonly string[]; pattern_hashes: readonly string[] };
export type BriefKey = Common & {
  step: "brief";
  profile_id: number;
  profile_inputs_hash: string;
  opportunity_hash: string;
  /** final review I-1 (a): the check's decision, status and findings (checkDigest), never its id, so a re-check that changes nothing is no change */
  check: string;
  facts: readonly { fact_id: number; state: string; confirmed_at: string | null; evidence_gone: boolean }[];
  awards: readonly number[];
  /** Task 42c (Gate 3C M-4): the document kinds in hand, which the check reads */
  documents: readonly string[];
  /** Task 43b (ruling T43a-e): the grant's funder (grant_funder_of), whose AI-use rule and research the build reads */
  funder_id: number | null;
  /** Task 47 (spec §12.6): the program's buying rules, only when the grant may cover our services (absent otherwise, so other keys stay as they were) */
  services?: { federal: boolean; quotesRequired: number | null; approvedProvider: string };
  /** final review I-2: the effective AI-use rule (grant_ai_drafting_scope) and its row, which the risk claim and the professional points read */
  ai_rule: { id: number | null; rule: string };
};

/** JSON with every object's keys sorted, so key order never changes a key. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

const sorted = <T extends string | number>(list: readonly T[]) => [...list].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

export function cacheKey(input: ExtractKey | SupportKey | InferKey | BriefKey): string {
  switch (input.step) {
    case "support":
      return sha256Hex(canonicalJson({ ...input, items: sorted(input.items.map((i) => canonicalJson([i.text, i.quote]))) }));
    case "infer":
      return sha256Hex(canonicalJson({ ...input, item_hashes: sorted(input.item_hashes), pattern_hashes: sorted(input.pattern_hashes) }));
    case "brief":
      return sha256Hex(
        canonicalJson({
          ...input, facts: sorted(input.facts.map((f) => `${f.fact_id}:${f.state}:${f.confirmed_at}:${f.evidence_gone}`)), awards: sorted(input.awards),
          documents: sorted(input.documents),
        }),
      );
    default:
      return sha256Hex(canonicalJson(input));
  }
}
