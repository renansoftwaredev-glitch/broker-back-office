// @vitest-environment happy-dom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

// Task F2-K (ruling EN947). C586: after the client's choice the header names the phase the file is really in and never says Funded before
// Mark funded; the Lenders step is done once a choice is made unless a lender row still needs a person; staff screens name the items the
// client is asked for in staff words ("the business's EIN"), the client's own link keeps "your". C585 (1): the photo ID card never names
// an owner whose ID is in, and an owner's link nobody was handed asks nothing yet.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/actions/links", () => ({ askFeeAgreement: vi.fn(), createDocumentLink: vi.fn(), reviewDocumentRequest: vi.fn(), turnOffDocumentLink: vi.fn() }));
vi.mock("@/lib/actions/offers", () => ({ askClientForStips: vi.fn(), askClientForStip: vi.fn(), deleteStip: vi.fn(), saveStip: vi.fn() }));
vi.mock("@/lib/actions/client-messages", () => ({ approveClientMessage: vi.fn(), cancelClientMessages: vi.fn() }));
vi.mock("@/lib/actions/vault", () => ({ openVaultItem: vi.fn() }));

import { askAllLabel, type BandRequest, idsOfOthers, missingBand, ownerIdRequests, type OwnerRow, waitingApprovals } from "@/components/funding/deal/band";
import { type RouteInput, routeFacts } from "@/components/funding/deal/facts";
import { MissingBand } from "@/components/funding/deal/missing-band";
import { LinkPanel } from "@/components/funding/link-panel";
import { StipsList } from "@/components/funding/stips-list";
import { phaseLines } from "@/lib/funding/headline";
import { ITEMS, staffTitle } from "@/lib/funding/items";
import { missingItems, type WantedItem } from "@/lib/funding/missing";
import { phaseNeeds, whereWords } from "@/lib/funding/phases";

const YOUR = /\byour\b/i;

describe("C586 (1): the header's phase after the client's choice", () => {
  test("before Mark funded the Funded phase reads Closing, never Funded", () => {
    expect(whereWords("funded", "lenders", "Submitted", false)).toEqual({ phase: "Closing", detail: "stage still Submitted" });
    expect(whereWords("funded", "funded", "Closing", false)).toEqual({ phase: "Closing", detail: null });
  });
  test("once marked funded it reads Funded", () => {
    expect(whereWords("funded", "funded", "Funded", true)).toEqual({ phase: "Funded", detail: null });
  });
  test("every other phase is as before", () => {
    expect(whereWords("documents", "apply", "New Application", false)).toEqual({ phase: "Documents", detail: "stage still New Application" });
  });
});

describe("C586 (2): the Lenders step once the client chose", () => {
  const sub = (status: string, stips: { status: string }[] = []) => ({ status, stips, offers: [] });
  test("a lender still to answer needs nobody once a choice is made", () => {
    expect(phaseNeeds({ requests: [], submissions: [sub("submitted"), sub("offer_received")] }).lenders).toBe(true);
    expect(phaseNeeds({ requests: [], submissions: [sub("submitted"), sub("offer_received")], chosen: true }).lenders).toBe(false);
    expect(phaseNeeds({ requests: [], submissions: [sub("packaged")], chosen: true }).lenders).toBe(false);
  });
  test("a lender row with an open condition still needs a person", () => {
    expect(phaseNeeds({ requests: [], submissions: [sub("offer_received", [{ status: "requested" }])], chosen: true }).lenders).toBe(true);
  });

  const base: RouteInput = {
    stage: { name: "Submitted", kind: "open" }, dealStatus: "open", timeZone: "America/Chicago", first: "Dana", hasContact: true, business: "Copperline Bakery LLC",
    phone: null, hasEmail: true, custom: {}, grants: [], requests: [], numbers: null, checklistReady: null, hub: true, application: { signedAt: null }, wanted: [],
    statements: null, lenders: [], mark: "hidden", fee: null, smsConsent: null, smsDnd: false,
    submissions: [
      { lender: "Sample Funding", status: "submitted", submitted_at: "2026-11-03T15:00:00Z", stips: [], offers: [] },
      {
        lender: "Example Capital", status: "offer_received", submitted_at: "2026-11-03T15:00:00Z", stips: [],
        offers: [{ amount_cents: 6_000_000, lender_fees_cents: null, net_disbursed_cents: 5_880_000, total_repayment_cents: 7_200_000, payoff_cents: null, published_at: "2026-11-05T15:00:00Z", client_choice: "accepted" }],
      },
    ],
  };
  test("the route reads Lenders as not needing anyone after Dana chose", () => {
    expect(routeFacts(base).needs.lenders).toBe(false);
    const open = { ...base, submissions: base.submissions.map((s) => ({ ...s, offers: s.offers.map((o) => ({ ...o, client_choice: null })) })) };
    expect(routeFacts(open).needs.lenders).toBe(true); // before the choice, Sample Funding's answer waits on a person
  });

  test("the Documents line on staff screens speaks about the client", () => {
    const f = routeFacts({ ...base, wanted: [{ title: "The IRS letter with your EIN", state: "asked" }] });
    expect(f.facts.documents.items.map((i) => i.title)).toEqual(["The IRS letter with the business's EIN"]);
    expect(phaseLines({ ...f.facts, phase: "documents", status: "stage" }).documents.folded).not.toMatch(YOUR);
  });
});

describe("C586 (3): item names on staff screens", () => {
  test("every catalogue title in the client's words has staff words without 'your'", () => {
    for (const item of ITEMS) expect(staffTitle(item.title), item.key).not.toMatch(YOUR);
    expect(staffTitle("The IRS letter with your EIN")).toBe("The IRS letter with the business's EIN");
    expect(staffTitle("Your photo ID")).toBe("Photo ID"); // an owner's own link (owner_link_ask)
    expect(staffTitle("Your identity numbers (secure)")).toBe("Identity numbers (secure)");
    expect(staffTitle("A voided business check")).toBe("A voided business check"); // no client words: as it is
  });

  test("the Missing card and its one-item ask speak about the client", () => {
    const card = { id: "ein_letter", title: "The IRS letter with your EIN", line: "Not asked yet", ask: null, note: null };
    const html = renderToStaticMarkup(
      createElement(MissingBand, {
        heading: "Missing · 1 item, for the application", cards: [card], askAll: { documents: [{ key: "ein_letter", title: "The IRS letter with your EIN", class: "business_document" }], stips: [] },
        requests: [], stips: [], to: { first: "Dana", name: "Dana Wells", email: "dana@example.test" }, business: "Trifecta Funding", footer: null,
        ids: { client: 7, contact: 5, opportunity: 21 },
      }),
    );
    expect(html).toContain("The IRS letter with the business&#x27;s EIN");
    expect(html).not.toMatch(/with your EIN/);
    expect(askAllLabel("Dana", [{ title: "The IRS letter with your EIN" }])).toBe("Ask Dana for the IRS letter with the business's EIN");
  });

  test("Cancel reminders names the items in staff words", () => {
    const [row] = waitingApprovals([{ id: 1, template: "documents_missing", approved_at: "2026-11-05T15:00:00Z", due_at: "2026-11-06T15:00:00Z", item_keys: ["ein_letter"] }], "America/Chicago");
    expect(row!.label).toBe("Documents needed: The IRS letter with the business's EIN");
  });

  test("a link's requests and a lender's conditions read in staff words", () => {
    const link = { id: 2, who: "Luis Ortega", made: "Nov 3, 2026", expires: "Nov 17, 2026", state: "active" as const, requests: [{ id: 9, kind: "document", title: "Your photo ID", status: "received", reason: null }] };
    const panel = renderToStaticMarkup(
      createElement(LinkPanel, {
        clientId: 7, contactId: 5, opportunityId: 21, business: "Trifecta Funding", firstName: "Dana", checklist: [], publishedKinds: [], targets: [], figures: {},
        product: null, canReview: true, canSetFee: false, links: [link], grants: [],
      }),
    );
    expect(panel).toContain('aria-label="Accept Photo ID"');
    expect(panel).not.toContain("Your photo ID");
    const stips = renderToStaticMarkup(
      createElement(StipsList, {
        submissionId: 7, names: { business: "Trifecta", firstName: "Dana" }, open: true, press: [],
        stips: [{ id: 2, title: "A letter from your landlord", requested_on: "2026-11-05", due_on: null, status: "requested", deletable: true }],
      }),
    );
    expect(stips).toContain("A letter from the business&#x27;s landlord");
    expect(stips).toContain("Change: A letter from the business&#x27;s landlord");
    // only its Change form keeps the title as stored: the client reads it when asked ("The client reads this when you ask them for it.")
    expect(stips.match(/your landlord/g)).toEqual(["your landlord"]);
    expect(stips).toContain('value="A letter from your landlord"');
  });
});

describe("C585 (1): the photo ID card's owners", () => {
  const OWNERS: OwnerRow[] = [
    { id: 1, name: "Dana Wells", first: "Dana", share: 50, email: "dana@example.com", applicant: true, signedAt: "2026-11-02T15:00:00Z", askedAt: null },
    { id: 2, name: "Luis Ortega", first: "Luis", share: 25, email: "luis@example.com", applicant: false, signedAt: "2026-11-03T15:00:00Z", askedAt: null },
    { id: 3, name: "Sam Reyes", first: "Sam", share: 25, email: "sam@example.com", applicant: false, signedAt: null, askedAt: null },
  ];
  const ID: WantedItem = { key: "owner_id", stipId: null, title: "A photo ID for each owner", phase: "application", askedBy: [null], state: "not_asked", dueOn: null };
  const req = (over: Partial<BandRequest>): BandRequest => ({
    itemKey: "owner_id", stipId: null, status: "accepted", createdAt: "2026-11-04T15:00:00Z", receivedAt: null, open: true, linkId: 1, linkMade: "2026-11-01T15:00:00Z", ...over,
  });
  const danaGave = req({});
  const luisGave = req({ linkId: 2, owner: "Luis", ownerId: 2 }); // as ownerIdRequests reads Luis's own link (F2-L: with his id)

  test("an owner whose ID is in is never named", () => {
    expect(idsOfOthers(ID, [danaGave, luisGave], OWNERS)).toEqual(["Sam"]);
    const b = missingBand({ first: "Dana", missing: [ID], requests: [danaGave, luisGave], stips: [], timeZone: "America/Chicago", canAsk: true, owners: OWNERS })!;
    expect(b.cards[0]!.line).toBe("Not asked yet · on Sam's own link, with the signature · for the application");
  });

  const links = [
    { id: 2, contact_id: 2, created_at: "2026-11-03T15:00:00Z", state: "active", document_requests: [{ status: "needed", item_key: "owner_id", stip_id: null, created_at: "2026-11-03T15:00:00Z" }] },
    { id: 3, contact_id: 3, created_at: "2026-11-03T15:00:00Z", state: "active", document_requests: [{ status: "needed", item_key: "owner_id", stip_id: null, created_at: "2026-11-03T15:00:00Z" }] },
  ];
  test("an owner's link counts as asked only once someone was handed it (deal_links_handed_out)", () => {
    expect(ownerIdRequests(links, OWNERS, [])).toEqual([]);
    expect(ownerIdRequests(links, OWNERS, [3]).map((r) => [r.linkId, r.owner, r.status])).toEqual([[3, "Sam", "needed"]]);
  });
  test("so the file never calls a link nobody was handed asked", () => {
    const asked = [danaGave, luisGave, ...ownerIdRequests(links.slice(1), OWNERS, [])]; // Sam's link was made, never handed out
    const id = missingItems({ product: null, submissions: [], stips: [], requests: asked, held: [] }).missing.find((i) => i.key === "owner_id")!;
    expect(id.state).toBe("not_asked");
    const b = missingBand({ first: "Dana", missing: [id], requests: asked, stips: [], timeZone: "America/Chicago", canAsk: true, owners: OWNERS })!;
    expect(b.cards[0]!.line).toBe("Not asked yet · on Sam's own link, with the signature · for the application");
  });
});
