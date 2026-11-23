// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// Task F2-J fix round 1 (ruling EN944). (1) Another owner's photo ID, asked on their own link, reads asked or received; the band never asks
// or reminds the applicant for it, and the headline never says she uploads it. (4) "N in, accept them next" stays ahead of the lenders.
// (5) Each link's heading names its contact. (7) Confirm all waits while a number's Correct is open. (8) The owner's lead names the photo ID.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/actions/statements", () => ({ confirmStatementFigure: vi.fn(), readStatementAgain: vi.fn(), readStatements: vi.fn() }));
vi.mock("@/lib/actions/links", () => ({ createDocumentLink: vi.fn(), reviewDocumentRequest: vi.fn(), turnOffDocumentLink: vi.fn() }));
vi.mock("@/lib/actions/vault", () => ({ openVaultItem: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { type BandRequest, idsOfOthers, missingBand, type OwnerRow } from "@/components/funding/deal/band";
import type { ReviewNumber } from "@/components/funding/deal/review";
import { ReviewPanel } from "@/components/funding/deal/review-panel";
import { LinkPanel } from "@/components/funding/link-panel";
import { headline, type HeadlineFacts } from "@/lib/funding/headline";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { missingItems, type WantedItem } from "@/lib/funding/missing";

const DANA_LINK = { open: true, linkId: 1, linkMade: "2026-11-01T15:00:00Z" };
const LUIS_LINK = { open: true, linkId: 2, linkMade: "2026-11-03T15:00:00Z", owner: "Luis" };
const req = (over: Partial<BandRequest>): BandRequest => ({
  itemKey: "owner_id", stipId: null, status: "needed", createdAt: "2026-11-04T15:00:00Z", receivedAt: null, ...DANA_LINK, ...over,
});
const OWNERS: OwnerRow[] = [
  { id: 1, name: "Dana Wells", first: "Dana", share: 60, email: "dana@example.com", applicant: true, signedAt: "2026-11-02T15:00:00Z", askedAt: null },
  { id: 2, name: "Luis Ortega", first: "Luis", share: 40, email: "luis@example.com", applicant: false, signedAt: null, askedAt: null },
];
const ID: WantedItem = { key: "owner_id", stipId: null, title: "A photo ID for each owner", phase: "application", askedBy: [null], state: "asked", dueOn: null };
const band = (requests: BandRequest[], over: Partial<Parameters<typeof missingBand>[0]> = {}) =>
  missingBand({ first: "Dana", missing: [ID], requests, stips: [], timeZone: "America/Chicago", canAsk: true, owners: OWNERS, ...over })!;

describe("(1) another owner's photo ID, asked on their own link", () => {
  const danaGave = req({ status: "accepted" });
  const luisAsked = req({ ...LUIS_LINK, createdAt: "2026-11-05T15:00:00Z" });

  test("the file reads it asked: Dana's own is in, Luis's waits on his link", () => {
    const deal = { product: "Term loan", submissions: [], stips: [], held: [] };
    expect(missingItems({ ...deal, requests: [danaGave, luisAsked] }).items.find((i) => i.key === "owner_id")?.state).toBe("asked");
    expect(missingItems({ ...deal, requests: [danaGave, { ...luisAsked, status: "received" }] }).items.find((i) => i.key === "owner_id")?.state).toBe("received");
  });

  test("the card says it is asked of Luis on his own link, and offers Dana no Remind and no ask", () => {
    const b = band([danaGave, luisAsked]);
    expect(b.cards[0]!.line).toBe("Asked of Luis on their own link Nov 5, 2026 · for the application");
    expect(b.cards[0]!.ask).toBeNull();
    expect(b.askAll).toBeNull();
  });

  test("not asked yet (no link of his): it is his own link's, with his signature; never a document ask of Dana", () => {
    const b = band([danaGave], { missing: [{ ...ID, state: "not_asked" }] });
    expect(b.cards[0]!.line).toBe("Not asked yet · on Luis's own link, with the signature · for the application");
    expect(b.cards[0]!.ask).toBeNull();
    expect(b.askAll).toBeNull();
  });

  test("a lender's photo ID condition is still asked of Dana, through the press", () => {
    const b = band([danaGave, luisAsked], { missing: [{ ...ID, askedBy: [null, "Harbor"] }], stips: [{ id: 7, itemKey: "owner_id", status: "requested", lender: "Harbor" }] });
    expect(b.cards[0]!.ask).toBeNull();
    expect(b.askAll?.stips).toEqual([{ ids: [7], key: "owner_id", title: "A photo ID for each owner" }]);
  });

  test("while Dana's own still waits, the card is today's: on Dana's link, with its Remind on her link alone", () => {
    const b = band([req({}), luisAsked]);
    expect(b.cards[0]!.line).toBe("Asked on Dana's link Nov 4, 2026 · for the application");
    expect(b.cards[0]!.ask).toMatchObject({ kind: "remind", template: "documents_missing", values: { missing: "1", total: "1" } });
  });

  test("idsOfOthers names whom the item waits on once Dana's own is in", () => {
    expect(idsOfOthers(ID, [danaGave, luisAsked], OWNERS)).toEqual(["Luis"]);
    expect(idsOfOthers({ ...ID, state: "not_asked" }, [danaGave], OWNERS)).toEqual(["Luis"]);
    expect(idsOfOthers(ID, [req({}), luisAsked], OWNERS)).toEqual([]); // hers still waits
    expect(idsOfOthers({ ...ID, state: "received" }, [danaGave, { ...luisAsked, status: "received" }], OWNERS)).toEqual([]); // a person accepts it
    expect(idsOfOthers({ ...ID, key: "bank_statements" }, [danaGave], OWNERS)).toEqual([]);
  });
});

const base: HeadlineFacts = {
  phase: "documents", status: "stage", stageName: "Docs Needed", first: "Dana", hasContact: true, business: "Copperline Bakery LLC", amountCents: 6_000_000,
  phone: null, hasEmail: true, signedOn: null, grants: [], documents: { received: 0, items: [] }, numbers: { typed: 0, total: 6 }, hub: true, fits: [],
  declined: [], packaged: [], open: [], sent: { names: [], firstOn: null }, offers: [], chosen: null, mark: "hidden", fundedOn: null, fee: null, textsSince: null,
  statements: null, conditions: 0,
};
const said = (over: Partial<HeadlineFacts>) => {
  const h = headline({ ...base, ...over });
  return { sentence: h.sentence.join(" "), actions: h.actions.map((a) => `${a.key}: ${a.label}`) };
};

describe("the headline's documents step", () => {
  test("(1) an item only Luis uploads is his next, never Dana's", () => {
    const items = [{ title: "Bank statements", accepted: true }, { title: "A photo ID for each owner", accepted: false, by: "Luis" }];
    expect(said({ documents: { received: 0, items } })).toEqual({ sentence: "1 document to go. Luis uploads next.", actions: ["missing: Ask Luis"] });
    // one of Dana's own still to go: she is next
    expect(said({ documents: { received: 0, items: [...items, { title: "Articles", accepted: false }] } }).sentence).toBe("2 documents to go. Dana uploads next.");
  });

  test("(4) files in to accept stay ahead of numbers in, lenders lead", () => {
    const READ = { unread: 0, toCheck: 0, toType: 0, confirmed: 6, proposed: true, flags: 0 };
    const items = [{ title: "Bank statements", accepted: true }, { title: "A photo ID for each owner", accepted: false }];
    expect(said({ statements: READ, fits: ["Harbor"], documents: { received: 1, items } })).toEqual({
      sentence: "1 document in. Accept them next.",
      actions: ["documents: Check the documents"],
    });
    expect(said({ statements: READ, fits: ["Harbor"], documents: { received: 0, items } }).sentence).toBe("1 lender fits. Send the file next.");
  });
});

test("(5) each link's heading names its contact, so two photo ID rows can be told apart", () => {
  const link = (id: number, who: string | null) => ({ id, who, made: "Nov 3, 2026", expires: "Nov 17, 2026", state: "active" as const, requests: [] });
  const html = renderToStaticMarkup(
    createElement(LinkPanel, {
      clientId: 7, contactId: 5, opportunityId: 21, business: "Trifecta Funding", firstName: "Dana", checklist: [], publishedKinds: [], targets: [], figures: {},
      product: null, canReview: true, canSetFee: false, links: [link(1, "Dana Wells"), link(2, "Luis Ortega"), link(3, null)], grants: [],
    }),
  );
  expect(html).toContain(">Link for Dana Wells, made Nov 3, 2026<");
  expect(html).toContain(">Link for Luis Ortega, made Nov 3, 2026<");
  expect(html).toContain(">Link made Nov 3, 2026<");
});

describe("(7) Confirm all waits while a correction is open", () => {
  let root: Root | null = null;
  let host: HTMLElement;
  beforeEach(() => {
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    document.body.replaceChildren();
  });
  const n = (key: ReviewNumber["key"]): ReviewNumber => ({ key, label: key, value: "1", proposed: 1, input: "count", source: null, detail: [], kept: null, state: { kind: "check" } });
  const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === name)!;

  test("opening a number's Correct turns Confirm all off until it closes", async () => {
    await act(async () =>
      root!.render(createElement(ReviewPanel, { opportunityId: 5, files: [], cards: [{ id: "c", title: "Deposits", numbers: [n("nsfs_90d"), n("positions")] }], flags: [], seenAt: "2026-11-04T15:00:00Z" })),
    );
    expect(button("Confirm all").disabled).toBe(false);
    const correct = [...host.querySelectorAll("button")].find((b) => b.getAttribute("aria-expanded") === "false")!;
    await act(async () => correct.click());
    expect(button("Confirm all").disabled).toBe(true);
    expect(host.textContent).toContain("Save or close the open correction first.");
    await act(async () => correct.click());
    expect(button("Confirm all").disabled).toBe(false);
  });
});

test("(8) the owner's page names the photo ID up front", () => {
  for (const lead of [LINK_COPY.ownerLead, LINK_COPY.ownerLeadNamed, LINK_COPY.ownerNumbersLead]) expect(lead).toMatch(/photo of your ID/);
});
