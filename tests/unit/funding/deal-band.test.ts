import { describe, expect, test } from "vitest";
import {
  type AppRequest, applicationSignedAt, askAllLabel, signedLine, askStipsLabel, type BandRequest, bandRequests, leftLive, missingBand, type OwnerRow, ownerLine, ownerRows,
  stipsBatch, stipsEmail, unsentApplicantLinks, waitingApprovals,
} from "@/components/funding/deal/band";
import { approvedState } from "@/lib/connectors/client-messages";
import { claimProblems } from "@/lib/funding/claims";
import type { WantedItem } from "@/lib/funding/missing";

// F1-6b (spec §14.3, §15.2, §17.1 item 3): the Missing band's heading and cards, what Ask and Remind send, the approvals Cancel reminders
// stops, and the application's one record (C433) with the staff request a portal sign left live (C428). The client is in Chicago.

const item = (over: Partial<WantedItem>): WantedItem => ({ key: "bank_statements", stipId: null, title: "Business bank statements", phase: "application", askedBy: [null], state: "not_asked", dueOn: null, ...over });
// one open link (id 1) unless a test says otherwise (fix round 1, B2: the email reads one link)
const req = (over: Partial<BandRequest>): BandRequest => ({
  itemKey: "bank_statements", stipId: null, status: "needed", createdAt: "2026-11-04T15:00:00Z", receivedAt: null, open: true, linkId: 1, linkMade: "2026-11-01T15:00:00Z", ...over,
});
const band = (missing: WantedItem[], over: Partial<Parameters<typeof missingBand>[0]> = {}) =>
  missingBand({ first: "Dana", missing, requests: [], stips: [], timeZone: "America/Chicago", canAsk: true, ...over });

describe("the heading: how many, and for whom", () => {
  test("nothing missing: no band", () => expect(band([])).toBeNull());
  test("one asker for every item; several; Trifecta's own items are the application's", () => {
    expect(band([item({ askedBy: ["Bayview"] }), item({ key: "voided_check", askedBy: ["Bayview"] })])!.heading).toBe("Missing · 2 items, all for Bayview");
    expect(band([item({ askedBy: ["Harbor", "Bayview"] })])!.heading).toBe("Missing · 1 item, for Harbor and Bayview");
    expect(band([item({}), item({ key: "voided_check", askedBy: ["Bayview"] })])!.heading).toBe("Missing · 2 items, for the application and Bayview");
    expect(band([item({}), item({ key: "owner_id" }), item({ key: "articles" })])!.heading).toBe("Missing · 3 items, all for the application");
    // mutants B1, B2: one item is not "all"; the application comes first whatever the order of the items
    expect(band([item({})])!.heading).toBe("Missing · 1 item, for the application");
    expect(band([item({ key: "voided_check", askedBy: ["Bayview"] }), item({})])!.heading).toBe("Missing · 2 items, for the application and Bayview");
  });
});

describe("each card's line", () => {
  test("not asked yet, for whom, and its due date", () =>
    expect(band([item({ askedBy: ["Bayview"], dueOn: "2026-11-07" })])!.cards[0]!.line).toBe("Not asked yet · for Bayview · due Nov 7, 2026"));
  test("asked on the link, the first ask's day in the client's zone", () => {
    const requests = [req({ createdAt: "2026-11-05T03:00:00Z" }), req({ createdAt: "2026-11-06T15:00:00Z" })];
    expect(band([item({ state: "asked", dueOn: "2026-11-07" })], { requests })!.cards[0]!.line).toBe("Asked on Dana's link Nov 4, 2026 · for the application · due Nov 7, 2026");
    expect(band([item({ state: "asked" })], { requests, first: "" })!.cards[0]!.line).toBe("Asked on the client's link Nov 4, 2026 · for the application");
  });
  test("asked to replace; received, to accept; a title-only stip matched by its own id", () => {
    expect(band([item({ state: "replace" })], { requests: [req({ status: "replace" })] })!.cards[0]!.line).toBe("Asked to replace · for the application");
    const received = band([item({ state: "received" })], { requests: [req({ status: "received", receivedAt: "2026-11-06T15:00:00Z" })] })!.cards[0]!;
    expect(received).toMatchObject({ line: "Received Nov 6, 2026 · accept it in Documents · for the application", ask: null });
    const other = band([item({ key: "other", stipId: 9, title: "Letter from the landlord", askedBy: ["Bayview"], state: "asked" })], {
      requests: [req({ itemKey: "other", stipId: 8, createdAt: "2026-11-01T15:00:00Z" }), req({ itemKey: "other", stipId: 9 })],
    })!.cards[0]!;
    expect(other).toMatchObject({ id: "other:9", title: "Letter from the landlord", line: "Asked on Dana's link Nov 4, 2026 · for Bayview" });
  });
  test("the identity numbers are never asked on a staff link: no Ask, and on a business file the line points at the application's link in Apply", () => {
    // F2-H fix round 1 (EN933, 6): the card's line links to the Apply phase (`apply`), where Send the application or Copy link is
    expect(band([item({ key: "details", title: "Your identity numbers (secure)" })], { viaApply: [] })!.cards[0]).toMatchObject({ line: "Not asked yet", apply: true, ask: null });
    // a personal funding file has no applicant's link to point at
    const personal = band([item({ key: "details", title: "Your identity numbers (secure)" })])!.cards[0]!;
    expect(personal).toMatchObject({ line: "Not asked yet", ask: null });
    expect(personal.apply).toBeUndefined();
  });
  // F2-H fix round 1 (EN933, 1): an item only the applicant's link asks, while no token of it was handed out, is not asked yet: its card
  // points at the application's link in Apply, with no Ask of its own (never a second link beside the application's)
  test("an item the unsent applicant's link asks reads not asked, pointing at Apply, with no Ask and outside Ask for these items", () => {
    const shown = band([item({}), item({ key: "articles", title: "Articles of organization" })], { viaApply: ["bank_statements", "details", "owner_id"] })!;
    expect(shown.cards[0]).toMatchObject({ id: "bank_statements", line: "Not asked yet", apply: true, ask: null });
    expect(shown.cards[1]!.apply).toBeUndefined();
    expect(shown.askAll).toEqual({ documents: [{ key: "articles", title: "Articles of organization", class: "business_document" }], stips: [] });
  });
});

describe("F2-H fix round 1 (EN933, 1): the applicant's link not handed out yet", () => {
  const link = (over: Partial<{ id: number; contact_id: number; state: string; document_requests: { kind: string }[] }>) => ({
    id: 1, contact_id: 5, state: "active", document_requests: [{ kind: "details" }, { kind: "document" }, { kind: "application" }], ...over,
  });
  test("the deal contact's open link that asks the application, with no token handed out, is the unsent one", () => {
    const links = [link({}), link({ id: 2, document_requests: [{ kind: "document" }] }), link({ id: 3, contact_id: 6 }), link({ id: 4, state: "off" }), link({ id: 5 })];
    expect(unsentApplicantLinks(links, 5, [5]).map((l) => l.id)).toEqual([1]); // a staff link, an owner's, one turned off, one handed out: none
    expect(unsentApplicantLinks(links, null, [])).toEqual([]);
  });
});

describe("what Ask and Remind send (§15.2)", () => {
  test("not asked: a lender's condition is asked through its stip, catalogue items and conditions each only all together (I3, C464)", () => {
    const other = band([item({ key: "other", stipId: 9, title: "Letter", askedBy: ["Bayview"] })], { stips: [{ id: 9, itemKey: null, status: "requested" }] })!;
    expect(other.cards[0]!.ask).toBeNull();
    expect(other.askAll).toEqual({ documents: [], stips: [{ ids: [9], key: "other", title: "Letter" }] });
    // fix round 1 (EN745): one asked on a link no longer open (still waiting there) is asked again in the same press
    const stips = [{ id: 4, itemKey: "voided_check", status: "asked_of_client" }, { id: 5, itemKey: "voided_check", status: "requested" }];
    expect(band([item({ key: "voided_check", title: "A voided business check", askedBy: ["Bayview"] })], { stips })!.askAll).toEqual({
      documents: [],
      stips: [{ ids: [4, 5], key: "voided_check", title: "A voided business check" }], // F1-8 (C474): every live condition of the item
    });
    expect(band([item({ key: "articles", title: "Articles" })])!.cards[0]!.ask).toBeNull();
  });
  test("asked: Remind, the stip email for a lender's condition, else the documents email", () => {
    expect(band([item({ state: "asked" })])!.cards[0]!.ask).toEqual({ kind: "remind", template: "documents_missing", key: "bank_statements", values: {} });
    expect(band([item({ key: "other", stipId: 9, state: "replace" })])!.cards[0]!.ask).toEqual({ kind: "remind", template: "stip_requested", key: "other", values: {} });
    expect(band([item({ key: "voided_check", state: "asked" })], { stips: [{ id: 5, itemKey: "voided_check", status: "asked_of_client" }] })!.cards[0]!.ask).toEqual({
      kind: "remind",
      template: "stip_requested",
      key: "voided_check",
      values: {},
    });
  });
  test("nobody to ask (no contact, or no lender hub): no button", () => {
    expect(band([item({}), item({ state: "asked" })], { canAsk: false })!.cards.map((c) => c.ask)).toEqual([null, null]);
    expect(band([item({}), item({ key: "articles", title: "Articles" })], { canAsk: false })!.askAll).toBeNull();
  });
});

// F2-B (funding F-2 spec §5.2 (b), §5.4): the fee agreement is one card with one button, Ask Dana, whether or not it was asked before (the
// press asks it on the newest open link, or makes one, then the Send dialog sends fee_agreement_ready); never in the documents press
describe("the fee agreement's card (F2-B)", () => {
  const agreement = (over: Partial<WantedItem> = {}) => item({ key: "fee_agreement", title: "Fee agreement", ...over });
  test("not signed yet, with Ask Dana; asked, it says when; it never joins the documents press", () => {
    const fresh = band([agreement(), item({})])!;
    expect(fresh.cards[0]).toEqual({ id: "fee_agreement", title: "Fee agreement", line: "Not signed yet", ask: { kind: "fee_agreement" }, note: null });
    expect(fresh.askAll!.documents.map((d) => d.key)).toEqual(["bank_statements"]);
    const asked = band([agreement({ state: "asked" })], { requests: [req({ itemKey: "fee_agreement", createdAt: "2026-11-05T15:00:00Z" })] })!;
    expect(asked.cards[0]).toMatchObject({ line: "Not signed yet · asked on Dana's link Nov 5, 2026", ask: { kind: "fee_agreement" } });
    expect(asked.askAll).toBeNull();
    expect(band([agreement()], { canAsk: false })!.cards[0]!.ask).toBeNull();
    // EN901 (M7): any member may ask it, with or without the lender hub: its own switch, the deal open with a contact
    expect(band([agreement()], { canAsk: false, canAskAgreement: true })!.cards[0]!.ask).toEqual({ kind: "fee_agreement" });
    expect(band([agreement(), item({})], { canAsk: false, canAskAgreement: true })!.cards[1]!.ask).toBeNull();
    for (const c of [...fresh.cards, ...asked.cards]) expect(claimProblems(c.line)).toEqual([]);
  });
});

// Task F1-11 (C480, lane 2's part; F1-8's review M3): a catalogue request makes an item read asked (F1-2i's "Photo ID, owner 2 of 2"), but
// a lender's condition of that key still Requested is not on the link: it goes in the lenders' press too (F1-2h keeps base items and
// conditions as separate requests). Only a live condition counts: an ended submission's asks for nothing, so it never makes Remind the
// lenders' email. Remind's own template is part B (F1-2j)
describe("a lender's condition behind a catalogue request (C480)", () => {
  const owner = item({ key: "owner_id", title: "A photo ID for each owner", askedBy: [null, "Harbor"], state: "asked" });
  const harbor = { id: 7, itemKey: "owner_id", status: "requested" };
  test("co-owner: owner 2 of 2's photo ID open on the link, Harbor's photo ID Requested: Remind stays, and the condition is in the press", () => {
    const out = band([owner], { requests: [req({ itemKey: "owner_id", status: "accepted" }), req({ itemKey: "owner_id" })], stips: [harbor] })!;
    expect(out.cards[0]!.ask).toMatchObject({ kind: "remind", key: "owner_id" });
    expect(out.askAll).toEqual({ documents: [], stips: [{ ids: [7], key: "owner_id", title: "A photo ID for each owner" }] });
    expect(askStipsLabel("Dana", out.askAll!.stips)).toBe("Ask Dana for a photo ID for each owner");
    // asked to replace reads asked too
    expect(band([{ ...owner, state: "replace" }], { stips: [harbor] })!.askAll!.stips).toEqual([{ ids: [7], key: "owner_id", title: "A photo ID for each owner" }]);
  });
  test("only a live Requested condition goes: not one already asked, an ended submission's, a received item's, or with nobody to ask", () => {
    // already asked: its own request waits on the open link (part B, M3: without one, its link is no longer open and it is asked again)
    expect(band([owner], { requests: [req({ itemKey: "owner_id", stipId: 7 })], stips: [{ ...harbor, status: "asked_of_client" }] })!.askAll).toBeNull();
    expect(band([owner], { stips: [{ ...harbor, ended: true }] })!.askAll).toBeNull();
    expect(band([{ ...owner, state: "received" }], { stips: [harbor] })!.askAll).toBeNull();
    expect(band([owner], { stips: [harbor], canAsk: false })!.askAll).toBeNull();
  });
  test("an ended submission's condition does not make Remind the lenders' email", () =>
    expect(band([item({ key: "voided_check", state: "asked" })], { stips: [{ id: 5, itemKey: "voided_check", status: "requested", ended: true }] })!.cards[0]!.ask).toEqual({
      kind: "remind",
      template: "documents_missing",
      key: "voided_check",
      values: {},
    }));
});

// Task F1-11 part B (C480's rest, F1-2j's review M2): Remind's template is the kind of the key's request still open on the link, key by key,
// as client_message_approve now sends it (F1-2j fix round 2): the stip email while a lender's request of the key waits there, else the
// documents email while a catalogue request of it waits there. The Send dialog previews the email the send fills (approvedState over
// client_message_link_items): the documents email counts the key's requests on the open link, the stip email names the open conditions
describe("Remind's email is the one that goes (C480, F1-2j review M2)", () => {
  const owner = item({ key: "owner_id", title: "A photo ID for each owner", askedBy: [null, "Harbor"], state: "asked" });
  const harbor = { id: 7, itemKey: "owner_id", status: "requested", title: "A photo ID", lender: "Harbor" };
  const one = req({ itemKey: "owner_id", status: "accepted" }); // owner 1 of 2's photo ID, accepted on the link
  const two = req({ itemKey: "owner_id" }); // "Photo ID, owner 2 of 2", open on the same link
  const remind = (over: Partial<Parameters<typeof missingBand>[0]>) => band([owner], over)!.cards[0]!.ask;

  test("co-owner before the press: Harbor's condition is not on the link, so the documents email, 1 of the link's 2 photo IDs", () =>
    expect(remind({ requests: [one, two], stips: [harbor] })).toEqual({ kind: "remind", template: "documents_missing", key: "owner_id", values: { missing: "1", total: "2" } }));

  test("after the press the condition waits on the link as its own request: the stip email, naming the condition", () =>
    expect(remind({ requests: [one, two, req({ itemKey: "owner_id", stipId: 7 })], stips: [{ ...harbor, status: "asked_of_client" }] })).toEqual({
      kind: "remind",
      template: "stip_requested",
      key: "owner_id",
      values: { stip: "A photo ID", count: "1" },
    }));

  test("a lender's request whose file was sent in no longer waits: the documents email, which counts it as given", () => {
    for (const status of ["received", "sent_to_lender"]) {
      expect(remind({ requests: [one, two, req({ itemKey: "owner_id", stipId: 7 })], stips: [{ ...harbor, status }] }), status).toEqual({
        kind: "remind",
        template: "documents_missing",
        key: "owner_id",
        values: { missing: "1", total: "3" },
      });
    }
  });

  test("only the open link's requests are the email's; an ended submission's request is not listed", () => {
    expect(remind({ requests: [{ ...one, open: false }, two], stips: [harbor] })).toMatchObject({ template: "documents_missing", values: { missing: "1", total: "1" } });
    const ended = { ...harbor, status: "asked_of_client", ended: true };
    expect(remind({ requests: [one, two, req({ itemKey: "owner_id", stipId: 7 })], stips: [ended] })).toMatchObject({ template: "documents_missing", values: { missing: "1", total: "2" } });
  });

  test("two lenders' conditions sharing one request (C474) are one line of the stip email", () => {
    const stips = [{ ...harbor, status: "asked_of_client" }, { id: 8, itemKey: "owner_id", status: "asked_of_client", title: "Owner's photo ID", lender: "Bayview" }];
    expect(remind({ requests: [two, req({ itemKey: "owner_id", stipId: 7 })], stips })).toMatchObject({ template: "stip_requested", values: { stip: "A photo ID", count: "1" } });
  });

  test("a lender's title-only item: the stip email names every open title-only item on the link (M8)", () => {
    const letter = item({ key: "other", stipId: 9, title: "Letter", askedBy: ["Bayview"], state: "asked" });
    const stips = [{ id: 8, itemKey: null, status: "asked_of_client", title: "Lease" }, { id: 9, itemKey: null, status: "asked_of_client", title: "Letter" }];
    const requests = [req({ itemKey: "other", stipId: 8 }), req({ itemKey: "other", stipId: 9 })];
    expect(band([letter], { requests, stips })!.cards[0]!.ask).toEqual({ kind: "remind", template: "stip_requested", key: "other", values: { stip: "Lease, Letter", count: "2" } });
  });

  test("a catalogue item: the documents email, counting its requests on the link", () =>
    expect(band([item({ state: "replace" })], { requests: [req({ status: "replace" })] })!.cards[0]!.ask).toEqual({
      kind: "remind",
      template: "documents_missing",
      key: "bank_statements",
      values: { missing: "1", total: "1" },
    }));
});

// Fix round 1 (EN771, B1, B2, B5): the Send dialog previews the email that goes. B1: the lenders' press lists each condition by the title its
// request carries (stip_ask_client writes the first condition's own title), not the card's. B2: the approval sends on one link, the newest
// open link that asks the key under the template, and the send names and counts that link's requests only; the press goes to the newest
// open link. B5: M3's re-ask waits only on a lender's request still open for the client (one whose condition was sent in no longer waits)
describe("the dialog previews the one link the email reads, with the conditions' own titles (B1, B2, B5)", () => {
  const owner = item({ key: "owner_id", title: "A photo ID for each owner", askedBy: [null, "Harbor"], state: "asked" });
  const harbor = { id: 7, itemKey: "owner_id", status: "requested", title: "A photo ID", lender: "Harbor" };
  const two = req({ itemKey: "owner_id" });

  test("B1: the press lists a keyed condition by its own title, the card keeps its own", () => {
    const out = band([owner], { requests: [req({ itemKey: "owner_id", status: "accepted" }), two], stips: [harbor] })!;
    expect(out.askAll!.stips).toEqual([{ ids: [7], key: "owner_id", title: "A photo ID for each owner" }]);
    expect(stipsEmail(out.askAll!.stips, [], [harbor])).toEqual(["A photo ID"]);
    expect(askStipsLabel("Dana", out.askAll!.stips)).toBe("Ask Dana for a photo ID for each owner"); // the button and dialog title stay the card's
    // two lenders' conditions of one key share one request, which carries the first condition's title
    const guarantor = { id: 8, itemKey: "owner_id", status: "requested", title: "Driver's license, guarantor", lender: "Bayview" };
    expect(stipsEmail([{ ids: [8, 7], key: "owner_id", title: "A photo ID for each owner" }], [], [harbor, guarantor])).toEqual(["Driver's license, guarantor"]);
  });

  test("B2: title-only items on two open links: Remind on the older card previews the newest link's item, as the approval sends it", () => {
    const lease = item({ key: "other", stipId: 8, title: "Lease", askedBy: ["Harbor"], state: "asked" });
    const stips = [{ id: 8, itemKey: null, status: "asked_of_client", title: "Lease" }, { id: 9, itemKey: null, status: "asked_of_client", title: "Letter" }];
    const requests = [req({ itemKey: "other", stipId: 8, linkId: 2, linkMade: "2026-11-02T15:00:00Z" }), req({ itemKey: "other", stipId: 9, linkId: 3, linkMade: "2026-11-05T15:00:00Z" })];
    const ask = band([lease], { requests, stips })!.cards[0]!.ask;
    expect(ask).toEqual({ kind: "remind", template: "stip_requested", key: "other", values: { stip: "Letter", count: "1" } });
    // the send's own fill over that link's items gives the same values
    expect(approvedState("stip_requested", { link_off: false, deal_open: true, replaced: false, items: [{ item_key: "other", title: "Letter", status: "needed" }] })).toEqual({
      values: (ask as { values: Record<string, string> }).values,
    });
  });

  test("B2: a keyed item on two open links: the documents email counts the newest link's requests only", () => {
    const requests = [req({ itemKey: "owner_id", status: "accepted", linkId: 2, linkMade: "2026-11-02T15:00:00Z" }), req({ itemKey: "owner_id", linkId: 2, linkMade: "2026-11-02T15:00:00Z" }), req({ itemKey: "owner_id", linkId: 3, linkMade: "2026-11-05T15:00:00Z" })];
    const ask = band([owner], { requests, stips: [harbor] })!.cards[0]!.ask;
    expect(ask).toMatchObject({ template: "documents_missing", values: { missing: "1", total: "1" } });
    expect(approvedState("documents_missing", { link_off: false, deal_open: true, replaced: false, items: [{ item_key: "owner_id", title: "Photo ID, owner 2 of 2", status: "needed" }] })).toEqual({
      values: (ask as { values: Record<string, string> }).values,
    });
    // same made time: the higher link id is the newer, as the approval orders them
    const tie = requests.map((r) => ({ ...r, linkMade: "2026-11-02T15:00:00Z" }));
    expect(band([owner], { requests: tie, stips: [harbor] })!.cards[0]!.ask).toMatchObject({ values: { missing: "1", total: "1" } });
  });

  test("B2: the press's 'asked before' lines are the newest open link's only (the press goes there)", () => {
    const stips = [{ id: 4, itemKey: "voided_check", status: "asked_of_client", title: "A voided business check" }, { id: 5, itemKey: "voided_check", status: "requested", title: "Voided check, second account" }];
    const older = [req({ itemKey: "voided_check", stipId: 4, linkId: 2, linkMade: "2026-11-02T15:00:00Z" }), req({ itemKey: "bank_statements", linkId: 3, linkMade: "2026-11-05T15:00:00Z" })];
    // the voided check waits on the older link: the newest link has none, so the new condition gets its own request there and is listed
    expect(stipsEmail([{ ids: [5], key: "voided_check", title: "A voided business check" }], older, stips)).toEqual(["Voided check, second account"]);
    // on the newest link it waits: the new condition shares that request, and the email lists it once, by the request's own title
    const newest = [req({ itemKey: "voided_check", stipId: 4, linkId: 3, linkMade: "2026-11-05T15:00:00Z" })];
    expect(stipsEmail([{ ids: [5], key: "voided_check", title: "A voided business check" }], newest, stips)).toEqual(["A voided business check"]);
  });

  test("B5: a lender's request whose condition was sent in no longer blocks a dead link's condition from the press", () => {
    const sent = { ...harbor, status: "received" };
    const bayview = { id: 8, itemKey: "owner_id", status: "asked_of_client", title: "Owner's photo ID", lender: "Bayview" }; // asked on a link since closed
    const out = band([{ ...owner, askedBy: [null, "Harbor", "Bayview"] }], { requests: [two, req({ itemKey: "owner_id", stipId: 7 })], stips: [sent, bayview] })!;
    expect(out.askAll!.stips).toEqual([{ ids: [8], key: "owner_id", title: "A photo ID for each owner" }]);
    expect(out.cards[0]!.line).toContain("asked for Bayview on a link that is no longer open");
  });
});

// Task F1-11 part B (F1-11's review M1, M3): the co-owner card no longer says the lender was asked while its condition is not on the link;
// and a condition asked on a link that has since closed, behind a catalogue request that makes the item read asked, is asked again. Tested
// by key, not by condition: C474's shared request carries only its first condition's id
describe("the card says which lender's ask is not on the link (M1), and a dead link's is asked again (M3)", () => {
  const owner = item({ key: "owner_id", title: "A photo ID for each owner", askedBy: [null, "Harbor"], state: "asked" });
  const harbor = { id: 7, itemKey: "owner_id", status: "requested", title: "A photo ID", lender: "Harbor" };
  const requests = [req({ itemKey: "owner_id", status: "accepted" }), req({ itemKey: "owner_id" })];
  const ASKED = "Asked on Dana's link Nov 4, 2026";

  test("M1: Harbor's condition still Requested: asked for the application, not asked yet for Harbor", () => {
    expect(band([owner], { requests, stips: [harbor] })!.cards[0]!.line).toBe(`${ASKED} · for the application · not asked yet for Harbor`);
    // with nobody to ask (no contact, no lender hub) the words are the same: they say what is on the link, not what can be pressed
    expect(band([owner], { requests, stips: [harbor], canAsk: false })!.cards[0]!.line).toBe(`${ASKED} · for the application · not asked yet for Harbor`);
  });

  test("M1: once the condition waits on the link, the line names Harbor as asked", () =>
    expect(band([owner], { requests: [...requests, req({ itemKey: "owner_id", stipId: 7 })], stips: [{ ...harbor, status: "asked_of_client" }] })!.cards[0]!.line).toBe(
      `${ASKED} · for the application and Harbor`,
    ));

  test("M3: asked on a link no longer open (its request is not read), behind owner 2 of 2: in the press again, and the card says where", () => {
    const out = band([owner], { requests, stips: [{ ...harbor, status: "asked_of_client" }] })!;
    expect(out.askAll).toEqual({ documents: [], stips: [{ ids: [7], key: "owner_id", title: "A photo ID for each owner" }] });
    expect(out.cards[0]!.line).toBe(`${ASKED} · for the application · asked for Harbor on a link that is no longer open`);
    expect(out.cards[0]!.ask).toMatchObject({ kind: "remind", template: "documents_missing" });
  });

  test("M3: by key: a condition that joined another's open request (C474) is on the link, so it is not asked twice", () => {
    const stips = [{ ...harbor, status: "asked_of_client" }, { id: 8, itemKey: "owner_id", status: "asked_of_client", title: "Owner's photo ID", lender: "Bayview" }];
    const out = band([{ ...owner, askedBy: [null, "Harbor", "Bayview"] }], { requests: [...requests, req({ itemKey: "owner_id", stipId: 7 })], stips })!;
    expect(out.askAll).toBeNull();
    expect(out.cards[0]!.line).toBe(`${ASKED} · for the application, Harbor and Bayview`);
  });

  test("M1, M3: one lender not asked yet and another asked on a dead link, each named once", () => {
    const stips = [harbor, { id: 8, itemKey: "owner_id", status: "asked_of_client", title: "Owner's photo ID", lender: "Bayview" }];
    const out = band([{ ...owner, askedBy: [null, "Harbor", "Bayview"] }], { requests, stips })!;
    expect(out.cards[0]!.line).toBe(`${ASKED} · for the application · not asked yet for Harbor · asked for Bayview on a link that is no longer open`);
    expect(out.askAll!.stips).toEqual([{ ids: [7, 8], key: "owner_id", title: "A photo ID for each owner" }]);
  });

  test("the words pass the claims check", () => {
    for (const line of [band([owner], { requests, stips: [harbor] })!.cards[0]!.line, band([owner], { requests, stips: [{ ...harbor, status: "asked_of_client" }] })!.cards[0]!.line]) {
      expect(claimProblems(line)).toEqual([]);
    }
  });
});

describe("Cancel reminders: the approvals still waiting", () => {
  test("one per approval, its first row's id, how many still go and the next day", () => {
    const rows = [
      { id: 12, template: "documents_missing", approved_at: "2026-11-04T15:00:00Z", due_at: "2026-11-08T03:00:00Z", item_keys: ["bank_statements"] },
      { id: 11, template: "documents_missing", approved_at: "2026-11-04T15:00:00Z", due_at: "2026-11-05T15:00:00Z", item_keys: ["bank_statements"] },
      { id: 20, template: "stip_requested", approved_at: "2026-11-06T15:00:00Z", due_at: "2026-11-07T15:00:00Z", item_keys: ["other"] },
    ];
    expect(waitingApprovals(rows, "America/Chicago")).toEqual([
      { id: 11, label: "Documents needed: Business bank statements, last 3 months, all pages", line: "2 still to go, the next on Nov 5, 2026" },
      { id: 20, label: "A lender's item: Another document", line: "1 still to go, the next on Nov 7, 2026" },
    ]);
  });
  test("two approvals of one template are two lines (mutant B9)", () =>
    expect(
      waitingApprovals(
        [
          { id: 3, template: "documents_missing", approved_at: "2026-11-04T15:00:00Z", due_at: "2026-11-05T15:00:00Z", item_keys: ["articles"] },
          { id: 7, template: "documents_missing", approved_at: "2026-11-06T15:00:00Z", due_at: "2026-11-07T15:00:00Z", item_keys: ["ein_letter"] },
        ],
        "America/Chicago",
      ).map((w) => w.id),
    ).toEqual([3, 7]));
  test("every item (no keys) and an application", () =>
    expect(
      waitingApprovals(
        [
          { id: 3, template: "documents_missing", approved_at: "2026-11-04T15:00:00Z", due_at: "2026-11-05T15:00:00Z", item_keys: [] },
          { id: 4, template: "application_ready", approved_at: "2026-11-04T16:00:00Z", due_at: "2026-11-05T15:00:00Z", item_keys: [] },
        ],
        "America/Chicago",
      ).map((w) => w.label),
    ).toEqual(["Documents needed: every item on the link", "Sign your application"]));
});

describe("the application's one record (C433) and a staff request left live (C428)", () => {
  const signed = (over: Partial<AppRequest>): AppRequest => ({
    id: 2,
    status: "signed",
    signed_at: "2026-11-03T15:00:00Z",
    sent_by: null,
    contact_id: 7,
    signing_signers: [{ contact_id: 7, status: "signed" }],
    ...over,
  });
  test("signed: the first signed request of the deal's contact, signed by that contact", () => {
    expect(applicationSignedAt([signed({}), signed({ id: 3, signed_at: "2026-11-05T15:00:00Z" })], 7)).toBe("2026-11-03T15:00:00Z");
    expect(applicationSignedAt([signed({ contact_id: 8, signing_signers: [{ contact_id: 8, status: "signed" }] })], 7)).toBeNull();
    expect(applicationSignedAt([signed({ signing_signers: [{ contact_id: 9, status: "signed" }] })], 7)).toBeNull();
    expect(applicationSignedAt([signed({ status: "sent", signed_at: null })], 7)).toBeNull();
    expect(applicationSignedAt([signed({})], null)).toBeNull();
  });
  test("left live: a staff-emailed request still waiting, older than a signed one", () => {
    const emailed = signed({ id: 1, status: "sent", signed_at: null, sent_by: "user-1", signing_signers: [{ contact_id: 7, status: "sent" }] });
    expect(leftLive([emailed, signed({})]).map((r) => r.id)).toEqual([1]);
    expect(leftLive([emailed])).toEqual([]); // nothing signed: it is the one waiting
    expect(leftLive([{ ...emailed, id: 5 }, signed({})])).toEqual([]); // newer than the signature: a new send
    expect(leftLive([{ ...emailed, sent_by: null }, signed({})])).toEqual([]); // the portal's own, emailed to nobody
    expect(leftLive([{ ...emailed, status: "voided" }, signed({})])).toEqual([]);
  });
});

test("every line and heading passes the claims check", () => {
  const b = band([item({ askedBy: ["Bayview"], dueOn: "2026-11-07" }), item({ key: "details", title: "Your identity numbers (secure)" }), item({ state: "received" })]);
  const words = [b!.heading, ...b!.cards.map((c) => c.line)];
  expect(words.flatMap((w) => claimProblems(w))).toEqual([]);
});

// Fix round 1 (EN729, review I3): the catalogue items not asked yet are asked in one press, one link, one approval and one email that
// counts them all; never one link and one email chain per item. Lender conditions keep their own Ask (their stip on the open link).
describe("Ask for every catalogue item not asked yet, in one press (I3)", () => {
  test("five not asked: one action holding all five, in the catalogue's order; the identity numbers and the asked ones left out", () => {
    const out = band([
      item({ key: "bank_statements", title: "Business bank statements" }),
      item({ key: "owner_id", title: "A photo ID" }),
      item({ key: "details", title: "Your identity numbers (secure)" }),
      item({ key: "articles", title: "Articles" }),
      item({ key: "ein_letter", title: "EIN letter" }),
      item({ key: "operating_agreement", title: "Operating agreement" }),
      item({ key: "tax_return", title: "Tax return", state: "asked" }),
      item({ key: "other", stipId: 9, title: "Letter", askedBy: ["Bayview"] }),
    ], { stips: [{ id: 9, itemKey: null, status: "requested" }] })!;
    expect(out.askAll).toEqual({
      documents: [
        { key: "bank_statements", title: "Business bank statements", class: "bank_statement" },
        { key: "owner_id", title: "A photo ID", class: "identity" },
        { key: "articles", title: "Articles", class: "business_document" },
        { key: "ein_letter", title: "EIN letter", class: "business_document" },
        { key: "operating_agreement", title: "Operating agreement", class: "business_document" },
      ],
      stips: [{ ids: [9], key: "other", title: "Letter" }],
    });
    expect(out.cards.filter((c) => c.ask !== null).map((c) => c.ask!.kind)).toEqual(["remind"]);
  });
  test("nothing of the catalogue left to ask: no action", () => expect(band([item({ state: "asked" }), item({ key: "details" })])!.askAll).toBeNull());
});

// Fix round 1 (EN729, review I2): what the band reads from the deal's links. A request still waiting on a link that is turned off or
// expired is no longer asked (no Remind can reach it, so the item is asked again); one received, accepted or given counts wherever it is.
describe("the requests the band reads (I2)", () => {
  const q = (status: string, itemKey = "bank_statements") => ({ kind: "document", title: null, status, item_key: itemKey, stip_id: null, created_at: "2026-11-04T15:00:00Z", received_at: null });
  test("an open link's requests all count; an off or expired link's only once received, accepted or given", () => {
    const links = [
      { id: 3, created_at: "2026-11-05T15:00:00Z", state: "active", document_requests: [q("needed", "articles"), q("replace", "owner_id")] },
      { id: 2, created_at: "2026-11-02T15:00:00Z", state: "off", document_requests: [q("accepted"), q("needed", "ein_letter"), q("received", "tax_return")] },
      { id: 1, created_at: "2026-11-01T15:00:00Z", state: "expired", document_requests: [q("needed", "operating_agreement"), q("done", "details"), q("replace", "voided_check")] },
    ];
    // fix round 1 (B2): each carries its link and when the link was made, as the approval orders links
    expect(bandRequests(links).map((r) => [r.linkId, r.linkMade])).toEqual([[3, "2026-11-05T15:00:00Z"], [3, "2026-11-05T15:00:00Z"], [2, "2026-11-02T15:00:00Z"], [2, "2026-11-02T15:00:00Z"], [1, "2026-11-01T15:00:00Z"]]);
    // Task F1-11 part B (C480): whether each is on a link still open, for the email Remind previews
    expect(bandRequests(links).map((r) => r.open)).toEqual([true, true, false, false, false]);
    expect(bandRequests(links).map((r) => [r.itemKey, r.status])).toEqual([
      ["articles", "needed"],
      ["owner_id", "replace"],
      ["bank_statements", "accepted"],
      ["tax_return", "received"],
      ["details", "done"],
    ]);
  });
  test("an item accepted on a link turned off is not missing; one asked only on an expired link is not asked (Ask, never a refused Remind)", () => {
    const wanted = [item({ state: "accepted" }), item({ key: "articles", title: "Articles", state: "not_asked" })];
    expect(band(wanted.filter((w) => w.state !== "accepted"))!.cards.map((c) => c.line)).toEqual(["Not asked yet · for the application"]);
    expect(band([item({ key: "articles", title: "Articles" })])!.askAll!.documents.map((d) => d.key)).toEqual(["articles"]);
  });
});

// Fix round 1 (EN729, review M8): a Remind for a lender's title-only item: the email names every open title-only item on the link
test("a Remind for a title-only lender item says the email lists every open one (M8)", () => {
  expect(band([item({ key: "other", stipId: 9, title: "Letter", state: "asked", askedBy: ["Bayview"] })])!.cards[0]!.note).toBe("The email lists every open item from the lender on the link.");
  expect(band([item({ state: "asked" })])!.cards[0]!.note).toBeNull();
});

// Fix round 2 (EN731, re-review N1), then Task F1-10 fix round 1 (EN745, the review's concern 5): a lender's condition asked only on a link
// that is no longer open, with nothing received, is asked again by the band's one press (F1-2g's stip_ask_client takes it); the card says
// where it was asked, and gives no advice to set it back to Requested (that led to the one-by-one Ask in Lenders, I1)
test("a condition asked on a link no longer open: the line says so, and the band's one press asks it again (N1, concern 5)", () => {
  const condition = item({ key: "other", stipId: 9, title: "Letter explaining the March dip", askedBy: ["Bayview"] });
  const out = band([condition], { stips: [{ id: 9, itemKey: null, status: "asked_of_client" }] })!;
  expect(out.cards[0]).toMatchObject({ ask: null, line: "Asked on a link that is no longer open · for Bayview" });
  expect(out.askAll).toEqual({ documents: [], stips: [{ ids: [9], key: "other", title: "Letter explaining the March dip" }] });
  const keyed = band([item({ key: "payoff_letter", title: "A payoff letter", askedBy: ["Harbor"] })], { stips: [{ id: 3, itemKey: "payoff_letter", status: "asked_of_client" }] })!;
  expect(keyed.cards[0]!.line).toBe("Asked on a link that is no longer open · for Harbor");
  expect(keyed.askAll!.stips).toEqual([{ ids: [3], key: "payoff_letter", title: "A payoff letter" }]);
  expect(JSON.stringify(out)).not.toMatch(/Requested in Lenders/);
});

// Task F1-10, C464 (release condition; EN731 N2, F1-2g's askClientForStips): a lender's conditions not asked yet are asked in one press,
// one link and one approval whose one email chain counts them, never one chain per condition; the conditions of every lender of the deal
// in one press (askClientForStips takes one deal's), the ones already asked, received or past Requested left out
describe("Ask for every lender condition not asked yet, in one press (C464)", () => {
  test("three conditions of two lenders, keyed and title-only: one action holding all three; none keeps a button of its own", () => {
    const out = band(
      [
        item({ key: "voided_check", title: "A voided business check", askedBy: ["Harbor"] }),
        item({ key: "landlord_letter", title: "A letter from the landlord", askedBy: ["Harbor"] }),
        item({ key: "other", stipId: 12, title: "Letter explaining the March dip", askedBy: ["Bayview"] }),
        item({ key: "payoff_letter", title: "A payoff letter", askedBy: ["Bayview"], state: "asked" }),
      ],
      {
        stips: [
          { id: 10, itemKey: "voided_check", status: "requested" },
          { id: 11, itemKey: "landlord_letter", status: "requested" },
          { id: 12, itemKey: null, status: "requested" },
          { id: 13, itemKey: "payoff_letter", status: "asked_of_client" },
        ],
        requests: [req({ itemKey: "payoff_letter", stipId: 13 })], // asked: its request waits on the open link (part B, M3)
      },
    )!;
    expect(out.askAll).toEqual({
      documents: [],
      stips: [
        { ids: [10], key: "voided_check", title: "A voided business check" },
        { ids: [11], key: "landlord_letter", title: "A letter from the landlord" },
        { ids: [12], key: "other", title: "Letter explaining the March dip" },
      ],
    });
    expect(out.cards.map((c) => c.ask?.kind ?? null)).toEqual([null, null, null, "remind"]);
  });
  test("nobody to ask: no action", () =>
    expect(band([item({ key: "other", stipId: 9, askedBy: ["Bayview"] })], { canAsk: false, stips: [{ id: 9, itemKey: null, status: "requested" }] })!.askAll).toBeNull());
  test("the press's words: the condition itself when it is the only one, else how many, for the lenders", () => {
    expect(askAllLabel("Dana", [{ title: "A voided business check" }], "lender items")).toBe("Ask Dana for a voided business check");
    expect(askAllLabel("Dana", [{ title: "A" }, { title: "B" }, { title: "C" }], "lender items")).toBe("Ask Dana for these 3 lender items");
    expect(claimProblems("Ask Dana for these 3 lender items")).toEqual([]);
  });
});

// Fix round 2 (EN731, re-review N6): the one Ask names its item when it is the only one (WCAG 2.4.6), else counts them
test("the one Ask's words: the item itself when it is the only one (N6)", () => {
  const doc = (title: string) => ({ key: "x", title, class: "business_document" as const });
  expect(askAllLabel("Dana", [doc("Operating agreement")])).toBe("Ask Dana for operating agreement");
  expect(askAllLabel("Dana", [doc("A photo ID for each owner")])).toBe("Ask Dana for a photo ID for each owner");
  expect(askAllLabel("", [doc("SBA Form 1919")])).toBe("Ask the client for SBA Form 1919");
  expect(askAllLabel("Dana", [doc("Operating agreement"), doc("Articles")])).toBe("Ask Dana for these 2 items");
});

// Task F1-10 fix round 1 (EN745): M2 every open lender condition of a key, across lenders, goes in the press; M3 at most 20 conditions a press
// (askClientForStips' limit), the rest left for the next press; M4 the preview counts every open item of those keys on the link, as the
// email does
describe("the lenders' press: across lenders, 20 at a time, and the email's own count (M2, M3, M4)", () => {
  // fix round 2 (EN747, N1): two lenders asking for one item put ONE request on the link, so the client sees one card, the email counts the
  // document once and one upload stops its reminders. Task F1-8 (C474, lane 1's F1-2h): the press passes every live condition of the item;
  // stip_ask_client puts the first on the link and the others share its request, so each is marked asked (the stopgap of one is gone)
  test("C474: Harbor and Bayview both ask for a voided check: both conditions in the press, one card, the email counts it once", () => {
    const out = band([item({ key: "voided_check", title: "A voided business check", askedBy: ["Harbor", "Bayview"] })], {
      stips: [
        { id: 10, itemKey: "voided_check", status: "requested" },
        { id: 14, itemKey: "voided_check", status: "requested" },
        { id: 15, itemKey: "voided_check", status: "received" },
      ],
    })!;
    expect(out.cards).toHaveLength(1);
    expect(out.askAll!.stips).toEqual([{ ids: [10, 14], key: "voided_check", title: "A voided business check" }]);
    expect(stipsEmail(out.askAll!.stips, [], [])).toEqual(["A voided business check"]);
  });
  // the one condition is a live lender's: stip_ask_client refuses a declined or withdrawn submission's, and the press is all or nothing
  test("N1: Harbor declined: the press asks Bayview's voided check, never Harbor's", () => {
    const out = band([item({ key: "voided_check", title: "A voided business check", askedBy: ["Bayview"] })], {
      stips: [
        { id: 10, itemKey: "voided_check", status: "requested", ended: true },
        { id: 14, itemKey: "voided_check", status: "requested" },
      ],
    })!;
    expect(out.askAll!.stips).toEqual([{ ids: [14], key: "voided_check", title: "A voided business check" }]);
  });
  test("M3: 23 conditions: the first 20 in this press, 3 left for the next; the words say so", () => {
    const many = Array.from({ length: 23 }, (_, n) => ({ ids: [100 + n], key: "other", title: `Item ${n + 1}` }));
    const { batch, left } = stipsBatch(many);
    expect(batch.flatMap((s) => s.ids)).toHaveLength(20);
    expect(left).toBe(3);
    expect(askStipsLabel("Dana", many)).toBe("Ask Dana for the first 20 of these 23 lender items");
    expect(askStipsLabel("Dana", many.slice(0, 3))).toBe("Ask Dana for these 3 lender items");
    expect(askStipsLabel("Dana", many.slice(0, 1))).toBe("Ask Dana for item 1");
    // an item whose conditions would pass 20 waits for the next press whole
    const split = [...many.slice(0, 19), { ids: [500, 501], key: "voided_check", title: "A voided business check" }];
    expect(stipsBatch(split)).toMatchObject({ left: 1 });
    expect(claimProblems("Ask Dana for the first 20 of these 23 lender items")).toEqual([]);
  });
  test("M4: the email lists every open condition of those keys on the link, the ones asked before first, as it is sent", () => {
    const requests = [
      req({ itemKey: "other", stipId: 7, status: "needed" }), // a title-only condition asked last week, still open
      req({ itemKey: "other", stipId: 8, status: "received" }), // one the client sent: not open
      req({ itemKey: "tax_return", stipId: 6, status: "needed" }), // another key: not in this email
    ];
    const stips = [
      { id: 7, itemKey: null, status: "asked_of_client", title: "Letter from the landlord" },
      { id: 8, itemKey: null, status: "asked_of_client", title: "Bank letter" },
      { id: 6, itemKey: "tax_return", status: "asked_of_client", title: "The 2025 tax return" },
    ];
    const batch = [
      { ids: [9], key: "other", title: "Letter explaining the March dip" },
      { ids: [10, 14], key: "voided_check", title: "A voided business check" },
    ];
    // C474: the email counts each request on the link once, and two lenders' conditions of one key share one request: one line
    expect(stipsEmail(batch, requests, stips)).toEqual(["Letter from the landlord", "Letter explaining the March dip", "A voided business check"]);
    // a condition the client sent, as the lender records it (received), is not open either
    expect(stipsEmail(batch, requests, stips.map((s) => (s.id === 7 ? { ...s, status: "received" } : s)))).toHaveLength(2);
  });
  // Task F1-8 (C474): a key already open on the link is one line with this press's conditions of it (they share its request)
  test("C474: a key already open on the link and this press's conditions of it are one line; title-only items each keep their own", () => {
    const requests = [req({ itemKey: "voided_check", stipId: 3, status: "needed" }), req({ itemKey: "other", stipId: 7, status: "needed" })];
    const stips = [
      { id: 3, itemKey: "voided_check", status: "asked_of_client", title: "A voided business check" },
      { id: 7, itemKey: null, status: "asked_of_client", title: "Letter from the landlord" },
    ];
    const batch = [
      { ids: [10, 14], key: "voided_check", title: "A voided business check" },
      { ids: [9], key: "other", title: "Letter explaining the March dip" },
    ];
    expect(stipsEmail(batch, requests, stips)).toEqual(["A voided business check", "Letter from the landlord", "Letter explaining the March dip"]);
  });
  // fix round 2 (EN747, N3): a condition of a submission that ended (declined, withdrawn) leaves the email, so it leaves the preview too
  test("N3: an open condition of an ended submission is not in the email, nor in the preview", () => {
    const requests = [req({ itemKey: "other", stipId: 7, status: "needed" })];
    const stips = [{ id: 7, itemKey: null, status: "asked_of_client", title: "Letter from the landlord", ended: true }];
    expect(stipsEmail([{ ids: [9], key: "other", title: "Letter explaining the March dip" }], requests, stips)).toEqual(["Letter explaining the March dip"]);
  });
});

// F2-B (§5.3): the Apply phase's line once signed names the fee agreement too: one day when both were signed on it
describe("the Apply phase's signed line (F2-B)", () => {
  test("the application alone; the application and the fee agreement on one day; on two days", () => {
    expect(signedLine("Dana", "2026-10-30T15:00:00Z", null, "America/Chicago")).toBe("Dana signed the application on Oct 30, 2026.");
    expect(signedLine("Dana", "2026-10-30T15:00:00Z", "2026-10-30T15:01:00Z", "America/Chicago")).toBe("Dana signed the application and the fee agreement on Oct 30, 2026.");
    expect(signedLine("Dana", "2026-10-30T15:00:00Z", "2026-11-02T15:00:00Z", "America/Chicago")).toBe("Dana signed the application on Oct 30, 2026 and the fee agreement on Nov 2, 2026.");
  });
});

// Task F2-C2 (funding F-2 spec §6.3, §6.4): each owner with 20% or more on the Apply phase, and the unsigned ones on the Missing band
describe("F2-C2: the owners who sign", () => {
  const person = (id: number, first: string, share: unknown, email: string | null = `${first.toLowerCase()}@example.test`) => ({
    id, first_name: first, last_name: first === "Dana" ? "Whitfield" : "Ortiz", email, phone: null, custom: { ownership_percent: share },
  });
  const copy = (id: number, contact: number, over: Partial<AppRequest> = {}): AppRequest => ({
    id, status: "signed", signed_at: "2026-10-30T15:00:00Z", sent_by: null, contact_id: contact, signing_signers: [{ contact_id: contact, status: "signed" }], ...over,
  });
  // a link the server issued (its token sent or copied) unless a test says otherwise (EN908 M2: a link nobody holds asks nobody)
  const link = (contact: number, created: string, over: { state?: string; status?: string; issued?: string | null } = {}) => ({
    contact_id: contact, created_at: created, issued_at: over.issued === undefined ? created : over.issued, state: over.state ?? "active",
    document_requests: [{ kind: "application", status: over.status ?? "needed" }],
  });

  test("ownerRows: the applicant first, then each other contact with a whole share of 20% to 100%, with when each signed or was asked", () => {
    const rows = ownerRows(
      [person(8, "Luis", 40), person(7, "Dana", 60), person(9, "Ana", 15), person(10, "Kim", "30"), person(11, "Bo", 25, null)],
      [copy(1, 7), copy(2, 8, { status: "sent", signed_at: null, signing_signers: [{ contact_id: 8, status: "sent" }] })],
      [link(8, "2026-10-31T15:00:00Z"), link(8, "2026-10-20T15:00:00Z", { state: "expired" }), link(11, "2026-10-31T15:00:00Z", { status: "done" })],
      7,
    );
    expect(rows).toEqual([
      { id: 7, name: "Dana Whitfield", first: "Dana", share: 60, email: "dana@example.test", applicant: true, signedAt: "2026-10-30T15:00:00Z", askedAt: null },
      { id: 8, name: "Luis Ortiz", first: "Luis", share: 40, email: "luis@example.test", applicant: false, signedAt: null, askedAt: "2026-10-31T15:00:00Z" },
      { id: 11, name: "Bo Ortiz", first: "Bo", share: 25, email: null, applicant: false, signedAt: null, askedAt: null },
    ]);
  });

  // EN908 (M2): asked only once the server issued the owner's link, or a person approved owner_sign_ready to them (when they approved it)
  test("ownerRows: a link never issued asks nobody; an approved owner_sign_ready to the owner counts from its approval", () => {
    const people = [person(7, "Dana", 60), person(8, "Luis", 40)];
    const made = [link(8, "2026-10-31T15:00:00Z", { issued: null })];
    expect(ownerRows(people, [], made, 7)[1]!.askedAt).toBeNull();
    expect(ownerRows(people, [], made, 7, [{ contact_id: 8, approved_at: "2026-10-31T15:00:05Z" }])[1]!.askedAt).toBe("2026-10-31T15:00:05Z");
    expect(ownerRows(people, [], made, 7, [{ contact_id: 9, approved_at: "2026-10-31T15:00:05Z" }])[1]!.askedAt).toBeNull(); // another contact's
    expect(ownerRows(people, [], [link(8, "2026-10-31T15:00:00Z", { issued: "2026-11-01T15:00:00Z" })], 7)[1]!.askedAt).toBe("2026-11-01T15:00:00Z");
  });

  const row = (over: Partial<OwnerRow>): OwnerRow => ({ id: 8, name: "Luis Ortiz", first: "Luis", share: 40, email: "luis@example.test", applicant: false, signedAt: null, askedAt: null, ...over });
  test("ownerLine: signed, asked, not asked yet, or the email to add first", () => {
    const tz = "America/Chicago";
    expect(ownerLine(row({ id: 7, name: "Dana Whitfield", share: 60, applicant: true, signedAt: "2026-10-30T15:00:00Z" }), tz)).toBe("Dana Whitfield · 60% · signed Oct 30, 2026");
    expect(ownerLine(row({}), tz)).toBe("Luis Ortiz · 40% · not asked yet");
    expect(ownerLine(row({ askedAt: "2026-10-30T15:00:00Z" }), tz)).toBe("Luis Ortiz · 40% · asked Oct 30, 2026");
    expect(ownerLine(row({ email: null }), tz)).toBe("Luis Ortiz · 40% · Add Luis's email to ask them.");
    expect(ownerLine(row({ applicant: true, name: "Dana Whitfield", share: 60 }), tz)).toBe("Dana Whitfield · 60% · not signed yet");
  });

  test("the Missing band names each owner who has not signed, one row each, under the item's own title", () => {
    const owners = [row({}), row({ id: 9, name: "Ana Ruiz", first: "Ana", share: 25, askedAt: "2026-11-05T15:00:00Z" })];
    const made = band([item({ key: "owner_sign", title: "Signature from each owner with 20% or more" })], { owners })!;
    expect(made.cards[0]).toMatchObject({
      id: "owner_sign",
      title: "Signature from each owner with 20% or more",
      line: "Luis Ortiz and Ana Ruiz have not signed the application",
      ask: null,
      owners: [
        { id: 8, first: "Luis", name: "Luis Ortiz", line: "Luis Ortiz · not asked yet", canAsk: true },
        { id: 9, first: "Ana", name: "Ana Ruiz", line: "Ana Ruiz · asked Nov 5, 2026", canAsk: true },
      ],
    });
    expect(band([item({ key: "owner_sign", title: "Signature from each owner with 20% or more" })], { owners: [row({})] })!.cards[0]!.line).toBe("Luis Ortiz has not signed the application");
    // no email: said, and nothing to press; nobody may ask on a closed file (canAskAgreement's rule)
    const noEmail = band([item({ key: "owner_sign" })], { owners: [row({ email: null })] })!.cards[0]!.owners![0]!;
    expect(noEmail).toMatchObject({ line: "Luis Ortiz · Add Luis's email to ask them.", canAsk: false });
    expect(band([item({ key: "owner_sign" })], { owners: [row({})], canAsk: false, canAskAgreement: false })!.cards[0]!.owners![0]!.canAsk).toBe(false);
    expect(band([item({ key: "owner_sign" })], { owners: [row({})], canAsk: false, canAskAgreement: true })!.cards[0]!.owners![0]!.canAsk).toBe(true);
    // signed owners and the applicant are never on it
    expect(band([item({ key: "owner_sign" })], { owners: [row({ applicant: true }), row({ id: 9, signedAt: "2026-11-05T15:00:00Z" }), row({ id: 10 })] })!.cards[0]!.owners!.map((o) => o.id)).toEqual([10]);
  });

  test("left live reads one contact's requests: an owner's newer signed copy leaves the applicant's emailed request alone", () => {
    const emailed = copy(1, 7, { status: "sent", signed_at: null, sent_by: "user-1", signing_signers: [{ contact_id: 7, status: "sent" }] });
    expect(leftLive([emailed, copy(2, 8)])).toEqual([]);
    expect(leftLive([emailed, copy(3, 7)]).map((r) => r.id)).toEqual([1]);
  });
});
