// Grant writer Phase 4 Task 16 (spec §13.3): the internal practice score, computed by code. It is points only, never a percentage, a
// share or a band, and it is not the funder's score. Task 17's grant_review_save is the SQL twin. Pure.
import type { WriterPacketV1 } from "../contract/packet-v1";

export type ReviewLevel = "meets" | "partly" | "does_not_meet" | "cannot_judge";

/** meets gives the full weight, partly half (rounded down to whole points [A]), does_not_meet none; cannot_judge leaves the criterion out of
 *  points and possible points and counts its weight as not judged. */
export function practiceScore(results: { weightPoints: number; level: ReviewLevel }[]): { points: number; possible: number; notJudged: number } {
  let points = 0;
  let possible = 0;
  let notJudged = 0;
  for (const { weightPoints: w, level } of results) {
    if (level === "cannot_judge") {
      notJudged += w;
      continue;
    }
    possible += w;
    points += level === "meets" ? w : level === "partly" ? Math.floor(w / 2) : 0;
  }
  return { points, possible, notJudged };
}

/** Each scored criterion's weight, in one unit: its published points when every weighted criterion states points, else its published share
 *  as points out of 100 when every weighted criterion states a share. A rubric that mixes the two has no score: points and shares are not
 *  one unit. A weight of 0 is no weight. A criterion under a weighted parent carries none of its own (the parent's points hold it), and an
 *  unscored one carries none. Null when the rubric is not published or states no weight at all: then there is no score. */
export function weightsOf(rubric: WriterPacketV1["rubric"]): { refKey: string; weightPoints: number }[] | null {
  if (!rubric.published) return null;
  const stated = (n: number | null) => (n !== null && n > 0 ? n : null);
  const weighted = rubric.criteria.filter((c) => c.value.scored !== false && (stated(c.value.points) ?? stated(c.value.weight_pct)) !== null);
  const unit = weighted.length === 0 ? null
    : weighted.every((c) => stated(c.value.points) !== null) ? "points"
    : weighted.every((c) => stated(c.value.weight_pct) !== null) ? "weight_pct"
    : null;
  if (unit === null) return null;
  const byId = new Map(rubric.criteria.map((c) => [c.id, c]));
  const weight = (id: number) => {
    const v = byId.get(id)?.value;
    return v === undefined || v.scored === false ? null : stated(v[unit]);
  };
  const underWeighted = (id: number) => {
    const seen = new Set<number>(); // a parent cycle in bad data ends the walk
    for (let p = byId.get(id)?.value.parent_item_id ?? null; p !== null && !seen.has(p); p = byId.get(p)?.value.parent_item_id ?? null) {
      if (weight(p) !== null) return true;
      seen.add(p);
    }
    return false;
  };
  const out = rubric.criteria.flatMap((c) => {
    const w = weight(c.id);
    return w === null || underWeighted(c.id) ? [] : [{ refKey: `item:${c.id}`, weightPoints: w }];
  });
  return out.length === 0 ? null : out;
}
