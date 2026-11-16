// What is missing for a funding file (Task F1-2b, funding spec §14.3): the product's base items, each live lender's required items and every
// open stip, with who asked, its state, due date and phase; an item with an accepted document is not missing.
import { expect, test } from "vitest";
import { ITEMS } from "@/lib/funding/items";
import { type DealItems, missingItems, submissionEnded } from "@/lib/funding/missing";

// F2-B: the fee agreement is a business funding file's only (DealItems.business), so a deal that does not say so never wants it
// F2-C2: each owner's signature is wanted only while an owner with 20% or more has not signed (DealItems.owners)
const BASE = ITEMS.filter((i) => i.phase === "application" && i.key !== "fee_agreement" && i.key !== "owner_sign").map((i) => i.key);
const deal = (over: Partial<DealItems> = {}): DealItems => ({ product: "Term loan", submissions: [], stips: [], requests: [], ...over });
const sub = (id: number, lender: string, requiredItems: string[] = [], status = "submitted") => ({ id, lender, status, requiredItems });
const stip = (id: number, submissionId: number, itemKey: string | null, over: Partial<DealItems["stips"][number]> = {}) => ({
  id, submissionId, itemKey, title: `Stip ${id}`, phase: "underwriting" as const, dueOn: null, status: "requested", ...over,
});
const at = (items: ReturnType<typeof missingItems>["items"], key: string) => items.find((i) => i.key === key)!;

test("wanted = the product's base items, each lender's required items and every open stip; minus the accepted ones", () => {
  const { items, missing } = missingItems(
    deal({
      submissions: [sub(1, "Bayview", ["voided_check", "tax_return"]), sub(2, "Harbor")],
      stips: [stip(10, 2, "merchant_statements")],
      requests: [{ itemKey: "bank_statements", stipId: null, status: "accepted" }],
    }),
  );
  expect(items.map((i) => i.key)).toEqual([...BASE, "tax_return", "merchant_statements", "voided_check"]); // the catalogue's order
  expect(at(items, "bank_statements")).toMatchObject({ askedBy: [null], state: "accepted" });
  expect(at(items, "voided_check")).toMatchObject({ askedBy: ["Bayview"], state: "not_asked", phase: "funding" });
  expect(at(items, "merchant_statements")).toMatchObject({ askedBy: ["Harbor"], phase: "underwriting", title: ITEMS.find((i) => i.key === "merchant_statements")!.title });
  expect(missing.map((i) => i.key)).toEqual(items.filter((i) => i.key !== "bank_statements").map((i) => i.key));
});

test("one accepted upload satisfies an item for every lender that asked for it", () => {
  const { items, missing } = missingItems(
    deal({
      submissions: [sub(1, "Bayview", ["tax_return"]), sub(2, "Harbor", ["tax_return"])],
      stips: [stip(10, 2, "tax_return")],
      requests: [{ itemKey: "tax_return", stipId: 10, status: "accepted" }],
    }),
  );
  expect(items.filter((i) => i.key === "tax_return")).toEqual([expect.objectContaining({ askedBy: ["Bayview", "Harbor"], state: "accepted" })]);
  expect(missing.some((i) => i.key === "tax_return")).toBe(false);
});

test("each item's state: not asked, asked on the link, received, accepted, please replace (a new upload beats an old replace)", () => {
  const states = (requests: DealItems["requests"]) => at(missingItems(deal({ requests })).items, "owner_id").state;
  expect(states([])).toBe("not_asked");
  expect(states([{ itemKey: "owner_id", stipId: null, status: "needed" }])).toBe("asked");
  expect(states([{ itemKey: "owner_id", stipId: null, status: "replace" }])).toBe("replace");
  expect(states([{ itemKey: "owner_id", stipId: null, status: "replace" }, { itemKey: "owner_id", stipId: null, status: "received" }])).toBe("received");
  expect(states([{ itemKey: "owner_id", stipId: null, status: "accepted" }, { itemKey: "owner_id", stipId: null, status: "needed" }])).toBe("accepted");
  // the identity numbers are given (done), never uploaded
  expect(at(missingItems(deal({ requests: [{ itemKey: "details", stipId: null, status: "done" }] })).items, "details").state).toBe("accepted");
});

test("phases: a stip's funding phase makes its item a condition to fund; a title-only stip is its own item, in its own phase", () => {
  const { items } = missingItems(
    deal({
      submissions: [sub(1, "Bayview")],
      stips: [
        stip(10, 1, "voided_check", { phase: "funding" }), stip(11, 1, null, { title: "A letter about the lease", phase: "funding" }), stip(12, 1, null, { title: "A menu" }),
        stip(13, 1, "tax_return", { phase: "funding" }),
      ],
      requests: [{ itemKey: "other", stipId: 11, status: "received" }],
    }),
  );
  expect(at(items, "voided_check").phase).toBe("funding");
  expect(at(items, "tax_return").phase).toBe("funding"); // an underwriting item asked as a condition to fund
  expect(items.filter((i) => i.key === "other")).toEqual([
    expect.objectContaining({ stipId: 11, title: "A letter about the lease", phase: "funding", state: "received", askedBy: ["Bayview"] }),
    expect.objectContaining({ stipId: 12, title: "A menu", phase: "underwriting", state: "not_asked" }),
  ]);
  expect(at(items, "bank_statements").phase).toBe("application");
});

test("the earliest due date of the stips that ask for an item", () => {
  const { items } = missingItems(
    deal({ submissions: [sub(1, "Bayview"), sub(2, "Harbor")], stips: [stip(10, 1, "pnl_ytd", { dueOn: "2026-11-20" }), stip(11, 2, "pnl_ytd", { dueOn: "2026-11-12" })] }),
  );
  expect(at(items, "pnl_ytd")).toMatchObject({ dueOn: "2026-11-12", askedBy: ["Bayview", "Harbor"] });
  expect(at(items, "owner_id").dueOn).toBeNull();
});

test("a cleared stip and the items of an ended submission are not wanted (declined, withdrawn, or another lender funded the file)", () => {
  const ended = missingItems(
    deal({
      submissions: [sub(1, "Bayview", ["voided_check"], "declined"), sub(2, "Harbor", ["landlord_letter"], "withdrawn"), sub(3, "Cove", [], "offer")],
      stips: [stip(10, 1, "tax_return"), stip(11, 3, "pnl_ytd", { status: "cleared" }), stip(12, 3, "ar_aging")],
    }),
  ).items.map((i) => i.key);
  expect(ended).toEqual([...BASE, "ar_aging"]);
  const funded = missingItems(
    deal({ submissions: [sub(1, "Bayview", ["voided_check"], "funded"), sub(2, "Harbor", ["landlord_letter"])], stips: [stip(10, 2, "tax_return"), stip(11, 1, "payoff_letter")] }),
  ).items.map((i) => i.key);
  expect(funded).toEqual([...BASE, "voided_check", "payoff_letter"]);
});

test("submissionEnded: declined, withdrawn, or another submission of the file funded", () => {
  const all = [sub(1, "A", [], "funded"), sub(2, "B", [], "offer"), sub(3, "C", [], "declined")];
  expect(all.map((s) => submissionEnded(s, all))).toEqual([false, true, true]);
  const open = [sub(4, "D", [], "withdrawn"), sub(5, "E", [], "stips_requested")];
  expect(open.map((s) => submissionEnded(s, open))).toEqual([true, false]);
});

// Task F1-2g (C463): what the deal's vault holds (deal_items_held, the portal's link_items_held) counts as accepted, whoever put it there and
// on any link or none; it never adds an item nobody wants, and never satisfies a title-only stip.
test("C463: an item the deal's vault holds is accepted whatever its links say, and leaves the missing list", () => {
  const { items, missing } = missingItems(
    deal({
      submissions: [sub(1, "Bayview", ["tax_return"])],
      stips: [stip(10, 1, "tax_return"), stip(11, 1, null, { title: "A menu" })],
      requests: [
        { itemKey: "bank_statements", stipId: null, status: "needed" },
        { itemKey: "owner_id", stipId: null, status: "replace" },
        { itemKey: "tax_return", stipId: 10, status: "received" },
      ],
      held: ["bank_statements", "details", "tax_return", "other", "voided_check"],
    }),
  );
  expect(["bank_statements", "details"].map((k) => at(items, k).state)).toEqual(["accepted", "accepted"]);
  expect(at(items, "tax_return").state).toBe("received"); // fix round 1 (I1): Bayview's condition asks it, so its own request decides
  expect(at(items, "owner_id").state).toBe("replace"); // not held: its own request decides
  expect(items.find((i) => i.stipId === 11)!.state).toBe("not_asked"); // a title-only stip is never held
  expect(items.some((i) => i.key === "voided_check")).toBe(false); // held, but nobody asked for it
  expect(missing.map((i) => i.key)).toEqual(["owner_id", "articles", "ein_letter", "operating_agreement", "tax_return", "other"]);
});

// Fix round 1 (EN734, review I1): held fills the catalogue's own asks, never a lender's condition. A lender asking for the newest statement
// or a second owner's ID wants a new file, so the item stays as its requests say while the condition is open.
test("I1: an item a lender asks as an open condition is not held, though the vault holds it; once cleared, it is", () => {
  const harbor = (status: string) =>
    missingItems(
      deal({
        submissions: [sub(1, "Harbor")],
        stips: [stip(10, 1, "bank_statements", { status })],
        requests: [{ itemKey: "bank_statements", stipId: null, status: "needed" }, { itemKey: "bank_statements", stipId: 10, status: "needed" }],
        held: ["bank_statements", "owner_id"],
      }),
    ).items;
  expect(at(harbor("asked_of_client"), "bank_statements")).toMatchObject({ state: "asked", askedBy: [null, "Harbor"] });
  expect(at(harbor("asked_of_client"), "owner_id").state).toBe("accepted"); // no condition asks it: held
  expect(at(harbor("cleared"), "bank_statements").state).toBe("accepted");
});

// Task F1-2i (EN753, C476; F1-2h review M2): a photo ID per owner. Accepting one owner's ID on the link no longer makes the item accepted
// while the deal's vault holds fewer IDs than the application names owners (held, the rule the portal and the email read): the item is
// as the requests still open say (the link asks the next owner's ID: "Photo ID, owner 2 of 2"), so the deal page, the portal and the
// email agree on 1 of 2. A lender's own condition keeps its own state, and a caller without held reads the links as before.
test("F1-2i: an accepted photo ID counts only once the vault holds one per owner; the next owner's request decides", () => {
  const ids = (requests: DealItems["requests"], held?: string[], stips: DealItems["stips"] = []) =>
    at(missingItems(deal({ submissions: stips.length > 0 ? [sub(1, "Harbor")] : [], stips, requests, held })).items, "owner_id").state;
  const first = { itemKey: "owner_id", stipId: null, status: "accepted" };
  expect(ids([first, { itemKey: "owner_id", stipId: null, status: "needed" }], [])).toBe("asked"); // 1 of 2: the second owner's is asked
  expect(ids([first, { itemKey: "owner_id", stipId: null, status: "received" }], [])).toBe("received"); // ... sent, waiting for a person
  expect(ids([first, { itemKey: "owner_id", stipId: null, status: "replace" }], ["bank_statements"])).toBe("replace");
  expect(ids([first], [])).toBe("not_asked"); // no request open for the owners still missing: the band asks again
  expect(ids([first, { itemKey: "owner_id", stipId: null, status: "needed" }], ["owner_id"])).toBe("accepted"); // one ID per owner
  expect(ids([first, { itemKey: "owner_id", stipId: null, status: "needed" }])).toBe("accepted"); // no held given: the links only, as before
  expect(ids([{ itemKey: "bank_statements", stipId: null, status: "accepted" }], [])).toBe("not_asked");
  // another item's accepted request still counts whatever held says (only the photo ID is counted against owners)
  expect(at(missingItems(deal({ requests: [{ itemKey: "articles", stipId: null, status: "accepted" }], held: [] })).items, "articles").state).toBe("accepted");
  // (c) a lender's photo ID condition answered on its own request keeps its state, as F1-2h left it
  expect(ids([first, { itemKey: "owner_id", stipId: 10, status: "accepted" }], [], [stip(10, 1, "owner_id", { status: "received" })])).toBe("accepted");
  expect(ids([first, { itemKey: "owner_id", stipId: 10, status: "needed" }], [], [stip(10, 1, "owner_id", { status: "asked_of_client" })])).toBe("asked");
});

// Fix round 1 (EN754, review M2): while owners are short and a catalogue photo ID request is still open on the link, a lender's answered
// photo ID condition does not mark the item accepted either: the deal page shows what the portal and the email still ask.
test("M2: a lender's answered photo ID condition does not mark the item accepted while an owner's request is still open", () => {
  const ids = (requests: DealItems["requests"], held: string[]) =>
    at(missingItems(deal({ submissions: [sub(1, "Harbor")], stips: [stip(10, 1, "owner_id", { status: "received" })], requests, held })).items, "owner_id").state;
  const harbor = { itemKey: "owner_id", stipId: 10, status: "accepted" };
  // three owners: Dana's accepted on the link, owners 2 and 3 asked, Harbor's condition answered with Ravi's (2 IDs of 3)
  const three = [{ itemKey: "owner_id", stipId: null, status: "accepted" }, { itemKey: "owner_id", stipId: null, status: "needed" }, { itemKey: "owner_id", stipId: null, status: "needed" }];
  expect(ids([...three, harbor], [])).toBe("asked");
  expect(ids([{ itemKey: "owner_id", stipId: null, status: "received" }, harbor], [])).toBe("received"); // two owners: the catalogue file waits for review
  expect(ids([{ itemKey: "owner_id", stipId: null, status: "replace" }, harbor], [])).toBe("replace");
  expect(ids([{ itemKey: "owner_id", stipId: null, status: "accepted" }, harbor], [])).toBe("accepted"); // nothing open on the link: as F1-2h left it
  // only an owner's catalogue request decides: another lender's open condition leaves the answered one as F1-2h left it
  expect(ids([{ itemKey: "owner_id", stipId: null, status: "accepted" }, harbor, { itemKey: "owner_id", stipId: 11, status: "needed" }], [])).toBe("accepted");
  expect(ids([...three, harbor], ["owner_id"])).toBe("accepted"); // one ID per owner held
});

test("the base items follow the product: a product's own items are never base items, and an unknown product still asks the base", () => {
  expect(missingItems(deal({ product: "SBA" })).items.map((i) => i.key)).toEqual(BASE);
  expect(missingItems(deal({ product: null })).items.map((i) => i.key)).toEqual(BASE);
});

// F2-B (funding F-2 spec §5.2 (b)): the fee agreement is wanted on a business funding file only; its request on a link makes it asked, and a
// grant in force (held, from the deal page's reading of the contact's grants) makes it signed
test("F2-B: the fee agreement is wanted on business funding only, asked by its request, and signed once held", () => {
  expect(missingItems(deal({ business: false })).items.some((i) => i.key === "fee_agreement")).toBe(false);
  const business = missingItems(deal({ business: true }));
  expect(at(business.items, "fee_agreement")).toMatchObject({ title: "Fee agreement", phase: "application", askedBy: [null], state: "not_asked" });
  expect(business.items.map((i) => i.key)).toEqual(ITEMS.filter((i) => i.phase === "application" && i.key !== "owner_sign").map((i) => i.key));
  expect(at(missingItems(deal({ business: true, requests: [{ itemKey: "fee_agreement", stipId: null, status: "needed" }] })).items, "fee_agreement").state).toBe("asked");
  expect(at(missingItems(deal({ business: true, requests: [{ itemKey: "fee_agreement", stipId: null, status: "done" }] })).items, "fee_agreement").state).toBe("accepted");
  expect(missingItems(deal({ business: true, held: ["fee_agreement"] })).missing.some((i) => i.key === "fee_agreement")).toBe(false);
  // a lender's list never asks it: it is Trifecta's own document
  expect(at(missingItems(deal({ business: true, submissions: [sub(1, "Bayview", ["fee_agreement"])] })).items, "fee_agreement").askedBy).toEqual([null]);
});

// F2-C2 (funding F-2 spec §6.3): the owners with 20% or more other than the applicant who have not signed make one item, asked once each
// was asked on their own link; none left, no item. Never a lender's: a lender naming the key asks nothing.
test("F2-C2: each owner's signature is wanted while an owner has not signed, asked once every one of them was asked", () => {
  expect(missingItems(deal({ business: true })).items.some((i) => i.key === "owner_sign")).toBe(false);
  expect(missingItems(deal({ business: true, owners: [] })).items.some((i) => i.key === "owner_sign")).toBe(false);
  const two = missingItems(deal({ business: true, owners: [{ asked: true }, { asked: false }] }));
  expect(at(two.items, "owner_sign")).toMatchObject({ title: "Signature from each owner with 20% or more", phase: "application", askedBy: [null], state: "not_asked" });
  expect(two.missing.some((i) => i.key === "owner_sign")).toBe(true);
  expect(at(missingItems(deal({ owners: [{ asked: true }] })).items, "owner_sign").state).toBe("asked");
  expect(missingItems(deal({ submissions: [sub(1, "Bayview", ["owner_sign"])] })).items.some((i) => i.key === "owner_sign")).toBe(false);
  // after the fee agreement, as the catalogue orders them
  const keys = missingItems(deal({ business: true, owners: [{ asked: false }] })).items.map((i) => i.key);
  expect(keys.indexOf("owner_sign")).toBe(keys.indexOf("fee_agreement") + 1);
});
