// What is missing for a funding file (Task F1-2b, funding spec §14.3), for the deal page's Missing band and the portal's "What we still need".
// Pure: the caller reads the deal's product, its submissions with each lender's required items (lender_criteria.required_items for the
// product), its stips and the requests on its links, and gets every item the file needs:
//  * wanted = the product's base items (the catalogue's application phase) ∪ the required items of every lender the file has a live
//    submission for (packaged or sent) ∪ every open stip;
//  * each with who asked (null: Trifecta; else the lender's name), its state, its earliest due date and its phase;
//  * missing = wanted minus the items with an accepted document: one accepted upload satisfies an item for every lender that asked for it.
// A submission that ended (declined, withdrawn, or another submission of the file funded) asks for nothing more: no lender waits for it.
// A stip with a title only (no item key) is its own item, keyed other and matched by its stip id.
// Task F1-2g (C463): `held`, the items the deal's vault holds (deal_items_held for the deal page, link_items_held for the portal; the send
// reads the same rule in SQL), each accepted whatever its links say: staff never ask a client for what they already hold. Optional, so a
// caller without it reads only the links, as before.
// Task F1-2i (C476): with `held`, a photo ID is counted against the owners who need one (held's rule: F2-J fix round 1, EN944, the
// applicant and each other owner who signs): one owner's accepted ID does not make the item accepted while held lacks it; the next owner's
// own request decides (F2-J: "Your photo ID" on that owner's own link, which the deal page passes in with the file's), so the deal page and
// the portal agree. A lender's own condition keeps its state.
import { ITEMS, type ItemKey, type ItemPhase, itemOf, itemsFor } from "./items";

export type MissingState = "not_asked" | "asked" | "received" | "accepted" | "replace";
export type WantedItem = {
  key: ItemKey;
  stipId: number | null; // a title-only stip's own item
  title: string;
  phase: ItemPhase;
  askedBy: (string | null)[];
  state: MissingState;
  dueOn: string | null;
};
type Submission = { id: number; lender: string; status: string; requiredItems: readonly string[] };
export type DealItems = {
  product: string | null;
  submissions: readonly Submission[];
  stips: readonly { id: number; submissionId: number; itemKey: string | null; title: string; phase: "underwriting" | "funding"; dueOn: string | null; status: string }[];
  requests: readonly { itemKey: string | null; stipId: number | null; status: string }[];
  held?: readonly string[];
  business?: boolean; // F2-B: a business funding file, the only one the fee agreement is wanted on
  // F2-C2: the owners with 20% or more other than the applicant who have not signed, each asked on their own link or not
  owners?: readonly { asked: boolean }[];
};

/** A submission no lender waits on: declined, withdrawn, or another submission of the same file funded. */
export const submissionEnded = (s: Pick<Submission, "id" | "status">, all: readonly Pick<Submission, "id" | "status">[]): boolean =>
  s.status === "declined" || s.status === "withdrawn" || all.some((o) => o.status === "funded" && o.id !== s.id);

// A request's status as the item's state; the best one wins (a new upload beats an older "please replace").
const RANK: Record<MissingState, number> = { not_asked: 0, asked: 1, replace: 2, received: 3, accepted: 4 };
const stateOf = (status: string): MissingState =>
  status === "accepted" || status === "done" ? "accepted" : status === "received" ? "received" : status === "replace" ? "replace" : "asked";

const AGREEMENT = "fee_agreement";
const OWNERS = "owner_sign"; // F2-C2: Trifecta's own too, read from the owners, never a lender's

export function missingItems(deal: DealItems): { items: WantedItem[]; missing: WantedItem[] } {
  const live = new Map(deal.submissions.filter((s) => !submissionEnded(s, deal.submissions)).map((s) => [s.id, s]));
  const wanted = new Map<string, WantedItem & { stipIds: number[] }>();
  const want = (id: string, base: Omit<WantedItem, "askedBy" | "state" | "dueOn">, by: string | null) => {
    const item = wanted.get(id) ?? { ...base, askedBy: [], state: "not_asked" as MissingState, dueOn: null, stipIds: [] };
    if (!item.askedBy.includes(by)) item.askedBy.push(by);
    wanted.set(id, item);
    return item;
  };
  const keyed = (key: ItemKey, by: string | null) => want(key, { key, stipId: null, title: itemOf(key).title, phase: itemOf(key).phase }, by);

  // F2-B: the fee agreement is Trifecta's own, on business funding only: never a personal file's, never a lender's
  for (const item of itemsFor(deal.product)) {
    if (item.phase !== "application" || (item.key === AGREEMENT && !deal.business) || (item.key === OWNERS && !deal.owners?.length)) continue;
    const wanted = keyed(item.key as ItemKey, null);
    if (item.key === OWNERS && deal.owners!.every((o) => o.asked)) wanted.state = "asked";
  }
  for (const s of live.values()) {
    for (const key of s.requiredItems) if (key !== "other" && key !== AGREEMENT && key !== OWNERS && ITEMS.some((i) => i.key === key)) keyed(key as ItemKey, s.lender);
  }
  for (const stip of deal.stips) {
    const s = live.get(stip.submissionId);
    if (!s || stip.status === "cleared") continue;
    const item =
      stip.itemKey !== null && stip.itemKey !== "other" && ITEMS.some((i) => i.key === stip.itemKey)
        ? keyed(stip.itemKey as ItemKey, s.lender)
        : want(`other:${stip.id}`, { key: "other", stipId: stip.id, title: stip.title, phase: stip.phase }, s.lender);
    item.stipIds.push(stip.id);
    if (stip.phase === "funding") item.phase = "funding"; // a condition to fund
    if (stip.dueOn !== null && (item.dueOn === null || stip.dueOn < item.dueOn)) item.dueOn = stip.dueOn;
  }
  for (const item of wanted.values()) {
    // a title-only stip is never held; fix round 1 (EN734, I1): nor an item a lender asks as an open condition, which wants a new file
    if (item.stipId === null && item.stipIds.length === 0 && deal.held?.includes(item.key)) item.state = "accepted";
    // F1-2i (C476): photo IDs count against owners: one owner's accepted ID on the link is not the item while held says an owner's is missing
    const ownersShort = item.key === "owner_id" && deal.held !== undefined && !deal.held.includes("owner_id");
    // fix round 1 (EN754, M2): while an owner's request is still open on the link, a lender's answered condition does not mark it accepted
    const ownerOpen = ownersShort && deal.requests.some((r) => r.itemKey === "owner_id" && r.stipId === null && ["needed", "received", "replace"].includes(r.status));
    for (const r of deal.requests) {
      const mine = item.stipId === null ? r.itemKey === item.key || (r.stipId !== null && item.stipIds.includes(r.stipId)) : r.stipId === item.stipId;
      if (mine && ownersShort && (r.stipId === null || ownerOpen) && stateOf(r.status) === "accepted") continue;
      if (mine && RANK[stateOf(r.status)] > RANK[item.state]) item.state = stateOf(r.status);
    }
  }

  const order = (i: WantedItem) => ITEMS.findIndex((x) => x.key === i.key);
  const items: WantedItem[] = [...wanted.values()]
    .sort((a, b) => order(a) - order(b) || (a.stipId ?? 0) - (b.stipId ?? 0))
    .map((item) => ({ key: item.key, stipId: item.stipId, title: item.title, phase: item.phase, askedBy: item.askedBy, state: item.state, dueOn: item.dueOn }));
  return { items, missing: items.filter((i) => i.state !== "accepted") };
}
