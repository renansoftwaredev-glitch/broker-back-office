// @vitest-environment happy-dom
import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// Task F2-J (ruling EN941, EN942): the walk-through's friction, the screens' part, in a DOM. (2) the several-lenders dialog reads the
// lenders' consent first and leads with it; (3) Record an offer sits on the lender's row; (4) one Confirm all; (5) one rule for the next step
// (the headline and the header's stage button); (6) Paid on starts at today; (7) the words and asks.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/actions/submissions", () => ({ lendersAwaitingConsent: vi.fn(), packageSubmissions: vi.fn() }));
vi.mock("@/lib/actions/links", () => ({ askLenderConsent: vi.fn() }));
vi.mock("@/lib/actions/client-messages", () => ({ approveClientMessage: vi.fn() }));
vi.mock("@/lib/actions/statements", () => ({ confirmStatementFigure: vi.fn(), readStatementAgain: vi.fn(), readStatements: vi.fn() }));
vi.mock("@/lib/actions/offers", () => ({ saveOffer: vi.fn(), publishOffer: vi.fn(), recordClientChoice: vi.fn(), undoClientChoice: vi.fn() }));
vi.mock("@/lib/actions/money", () => ({
  addLateFee: vi.fn(), correctFeePayment: vi.fn(), markFeePaid: vi.fn(), recordClawback: vi.fn(), recordCommission: vi.fn(), recordFeeBill: vi.fn(),
  recordReturned: vi.fn(), voidFee: vi.fn(),
}));
vi.mock("@/lib/actions/vault", () => ({ openVaultItem: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { OwnerSteps } from "@/components/funding/apply/owner-steps";
import type { ReviewNumber } from "@/components/funding/deal/review";
import { ReviewPanel } from "@/components/funding/deal/review-panel";
import { LenderMatchPanel } from "@/components/funding/lender-match-panel";
import { MoneySection } from "@/components/funding/money-section";
import { PackageLendersDialog } from "@/components/funding/package-lenders-dialog";
import { VaultPanel } from "@/components/funding/vault-panel";
import { confirmStatementFigure } from "@/lib/actions/statements";
import { lendersAwaitingConsent } from "@/lib/actions/submissions";
import { businessCreditLine, GROWTH_WORDS } from "@/lib/funding/gaps";
import { headline, type HeadlineFacts } from "@/lib/funding/headline";
import { LINK_COPY } from "@/lib/funding/link-copy";
import { FEE_WORDS, type FeeFigures } from "@/lib/funding/money";
import { OFFER_WORDS } from "@/lib/funding/offers";
import { moveTarget } from "@/lib/funding/phases";
import { contactLanes } from "@/lib/funding/readiness";
import { RENEWAL_WORDS } from "@/lib/funding/renewals";
import { type MatchRow, SEND_WORDS } from "@/lib/funding/submissions";
import type { WatchRow } from "@/lib/funding/watch";
import { copyTitles } from "@/lib/signing/state";

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  vi.clearAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});
const mount = async (element: ReturnType<typeof createElement>) => act(async () => root!.render(element));
const buttons = () => [...host.querySelectorAll("button")].map((b) => b.textContent?.trim());

const row = (lenderId: number, name: string): MatchRow =>
  ({
    lenderId, name, status: "active", canSubmit: true, result: { kind: "fits", met: ["Term loan"] }, notChecked: [], stacking: null, hasActiveAgreement: true, joinHref: null,
    channel: "portal", openStatus: null, declined: false, bansDoubleFunding: false,
  }) as unknown as MatchRow;
const ASK = { first: "Dana", to: "Dana Whitfield · dana@example.com", business: "Example Funding", footer: null, copyLink: false };

describe("(2) the several-lenders dialog reads the lenders' consent first", () => {
  const open = (rows: MatchRow[]) =>
    mount(
      createElement(PackageLendersDialog, {
        dialog: createRef<HTMLDialogElement>(), opportunityId: 21, product: "Term loan", card: false, rows, ask: ASK, refreshing: false,
        onPackaged: () => {}, onOpen: () => {}, onClose: () => {},
      }),
    );

  test("it leads with the lenders the client has not allowed and their one ask, and packages only the others", async () => {
    vi.mocked(lendersAwaitingConsent).mockResolvedValue({ ok: true, data: { lender_ids: [6] } });
    await open([row(5, "Example Capital (Demo)"), row(6, "Harbor Capital (Demo)")]);
    expect(lendersAwaitingConsent).toHaveBeenCalledWith({ opportunity_id: 21, product: "Term loan", lender_ids: [5, 6] });
    expect(host.textContent).toContain("Dana has not allowed these lenders yet: Harbor Capital (Demo).");
    expect(buttons()).toContain("Ask Dana to allow these lenders"); // F2-H's one button
    const legends = [...host.querySelectorAll("legend")].map((l) => l.textContent);
    expect(legends).toEqual(["Example Capital (Demo)"]); // the form holds only the lender allowed
    expect(buttons()).toContain(SEND_WORDS.package);
    expect(host.textContent).not.toContain(SEND_WORDS.checking);
  });

  test("when no lender is allowed yet, there is no Package to press: the ask and Done", async () => {
    vi.mocked(lendersAwaitingConsent).mockResolvedValue({ ok: true, data: { lender_ids: [5, 6] } });
    await open([row(5, "Example Capital (Demo)"), row(6, "Harbor Capital (Demo)")]);
    expect(host.textContent).toContain("Dana has not allowed these lenders yet: Example Capital (Demo) and Harbor Capital (Demo).");
    expect(buttons()).not.toContain(SEND_WORDS.package);
    expect(buttons()).toContain(SEND_WORDS.close);
  });

  test("while the read is out, Package waits and says so", () => {
    vi.mocked(lendersAwaitingConsent).mockReturnValue(new Promise(() => {}));
    const html = renderToStaticMarkup(
      createElement(PackageLendersDialog, {
        dialog: createRef<HTMLDialogElement>(), opportunityId: 21, product: "Term loan", card: false, rows: [row(5, "Example Capital (Demo)")], refreshing: false,
        onPackaged: () => {}, onOpen: () => {}, onClose: () => {},
      }),
    );
    expect(html).toContain(SEND_WORDS.checking);
    expect(html).toMatch(new RegExp(`<button type="submit"[^>]*disabled=""[^>]*>${SEND_WORDS.package}<`));
  });
});

describe("(3) Record an offer on the lender's row", () => {
  test("one click away on the row, beside the lender's submissions", () => {
    const html = renderToStaticMarkup(
      createElement(LenderMatchPanel, {
        opportunityId: 21, product: "Term loan", card: false, rows: [row(5, "Example Capital (Demo)")], next: null,
        submissions: { 5: { node: createElement("p", null, "the submissions"), packaged: false, offer: createElement("p", null, "the offer form") } },
      }),
    );
    expect(html).toContain(`aria-label="${OFFER_WORDS.addOffer}: Example Capital (Demo)"`);
    expect(html.indexOf("the offer form")).toBeLessThan(html.indexOf("the submissions")); // its own fold, not inside Answer
  });
});

describe("(4) Confirm all", () => {
  const n = (key: ReviewNumber["key"], proposed: number, kind: "check" | "confirmed" = "check"): ReviewNumber => ({
    key, label: key, value: String(proposed), proposed, input: "count", source: null, detail: [], kept: null,
    state: kind === "check" ? { kind: "check" } : { kind: "confirmed", words: "Confirmed" },
  });
  const panel = (numbers: ReviewNumber[]) =>
    createElement(ReviewPanel, { opportunityId: 5, files: [], cards: [{ id: "c", title: "Deposits", numbers }], flags: [], seenAt: "2026-11-04T15:00:00Z" });

  test("confirms every number still to check, as read, one after another", async () => {
    vi.mocked(confirmStatementFigure).mockResolvedValue({ ok: true, data: { confirmed: true } });
    await mount(panel([n("nsfs_90d", 1), n("negative_days_90d", 2), n("positions", 1, "confirmed")]));
    const all = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Confirm all")!;
    await act(async () => all.click());
    expect(vi.mocked(confirmStatementFigure).mock.calls.map(([c]) => [c.key, c.value, c.note])).toEqual([["nsfs_90d", 1, ""], ["negative_days_90d", 2, ""]]);
    expect(host.textContent).toContain("Confirmed 2 numbers as read.");
  });

  test("stops at the first refusal and says which number", async () => {
    vi.mocked(confirmStatementFigure).mockResolvedValueOnce({ ok: false, error: "The statements changed. Look again." });
    await mount(panel([n("nsfs_90d", 1), n("negative_days_90d", 2)]));
    await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Confirm all")!.click());
    expect(confirmStatementFigure).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("nsfs_90d: The statements changed. Look again.");
  });

  test("one number, or none left, shows no Confirm all", () => {
    expect(renderToStaticMarkup(panel([n("nsfs_90d", 1)]))).not.toContain("Confirm all");
    expect(renderToStaticMarkup(panel([n("nsfs_90d", 1, "confirmed"), n("positions", 1, "confirmed")]))).not.toContain("Confirm all");
  });
});

// the facts of a file the walk-through reaches, as headline.test.ts's base
const base: HeadlineFacts = {
  phase: "documents", status: "stage", stageName: "Docs Needed", first: "Dana", hasContact: true, business: "Brightline Plumbing LLC", amountCents: 6_000_000,
  phone: "(407) 555-0186", hasEmail: true, signedOn: null, grants: [], documents: { received: 0, items: [] }, numbers: { typed: 0, total: 6 }, hub: true, fits: [],
  declined: [], packaged: [], open: [], sent: { names: [], firstOn: null }, offers: [], chosen: null, mark: "hidden", fundedOn: null, fee: null, textsSince: null,
  statements: null, conditions: 0,
};
const said = (over: Partial<HeadlineFacts>) => {
  const h = headline({ ...base, ...over });
  return { sentence: h.sentence.join(" "), actions: h.actions.map((a) => `${a.key}: ${a.label}`) };
};
const READ = { unread: 0, toCheck: 0, toType: 0, confirmed: 6, proposed: true, flags: 0 };
const docs = (asked: number) => ({ received: 0, items: Array.from({ length: asked }, (_, i) => ({ title: `Item ${i + 1}`, accepted: false })) });

describe("(5) one next step", () => {
  test("numbers in, lenders lead: in Review and in Documents, once the numbers are confirmed and a lender fits", () => {
    const fits = ["Example Capital (Demo)", "Fictional Lending (Demo)", "Harbor Capital (Demo)"];
    const lead = { sentence: "3 lenders fit. Send the file next.", actions: ["lenders: Package for Example Capital (Demo)"] };
    expect(said({ phase: "review", statements: READ, fits })).toEqual(lead);
    expect(said({ phase: "documents", statements: READ, fits, documents: docs(4) })).toEqual(lead); // W-1's step 4: not "4 documents to go"
    expect(said({ phase: "documents", numbers: { typed: 6, total: 6 }, fits, documents: docs(4) })).toEqual(lead); // typed, no reader
    // numbers still to confirm, no lender fitting, or no lender hub: today's rows
    expect(said({ phase: "documents", statements: { ...READ, toCheck: 2 }, fits, documents: docs(4) }).sentence).toBe("4 documents to go. Dana uploads next.");
    expect(said({ phase: "review", statements: READ }).sentence).toBe("The statement numbers are in. Find the lenders next.");
    expect(said({ phase: "documents", statements: READ, fits, hub: false, documents: docs(4) }).sentence).toBe("4 documents to go. Dana uploads next.");
  });

  const stages = [
    { key: "new_application", kind: "open" }, { key: "pre_qualified", kind: "open" }, { key: "docs_needed", kind: "open" }, { key: "docs_complete", kind: "open" },
    { key: "in_review", kind: "open" }, { key: "matching", kind: "open" }, { key: "submitted", kind: "open" }, { key: "decisions_in", kind: "open" },
    { key: "offer_accepted", kind: "open" }, { key: "closing", kind: "open" }, { key: "funded", kind: "won" }, { key: "declined", kind: "lost" },
  ];
  const at = (key: string) => stages[stages.findIndex((s) => s.key === key) + 1]!;
  const target = (step: string | undefined, current: Parameters<typeof moveTarget>[1], stage: string, chosen = false) =>
    moveTarget(step, current, "business_funding", stage, stages, at(stage), chosen)?.key;

  test("the header's stage button moves to the phase of the headline's step", () => {
    expect(target("move", "offers", "submitted", true)).toBe("closing"); // step 6, after the client's choice: both say Closing
    expect(target("lenders", "documents", "new_application")).toBe("matching"); // step 4: Package for a lender, so Lenders
    expect(target("application", "apply", "new_application")).toBe("pre_qualified"); // the next stage, Apply's own
    expect(target("call", "offers", "decisions_in", true)).toBe("offer_accepted"); // a step of no phase: the route's phase now
    expect(target("call", "offers", "decisions_in")).toBeUndefined(); // F2-M (EN956 1): before the client chose, never Offer Accepted
    expect(target("review", "review", "submitted")).toBe("decisions_in"); // the stage is past the step's phase: the next stage
    expect(moveTarget("watch", null, "business_funding", "declined", stages, null, false)).toBeNull(); // a lost file has none
  });

  test("on a copy-link client the headline's action is Get the link, as the Apply phase's button", () => {
    expect(said({ phase: "apply", copyLink: true }).actions).toEqual(["application: Get the link"]);
    expect(said({ phase: "apply" }).actions).toEqual(["application: Send the application"]);
  });

  const WATCH: WatchRow = {
    watch_id: 7, opportunity_id: 3, business: "Brightline Plumbing LLC", lenders: [{ id: 1, name: "Harbor" }], starts_on: "2026-11-30", ends_on: "2027-03-30",
    mid_on: "2027-01-29", mid_done_on: null, outcome: null, outcome_lender: null, outcome_on: null, fee_id: null,
  };
  const lost = (watch: WatchRow, today: string) => said({ phase: null, status: "lost", stageName: "Changed Mind", lost: { byClient: false, watch, growth: null, today } });

  test("an open watch names its next check and its day; after Nothing found at midway, Record what you found waits for the last day", () => {
    expect(lost(WATCH, "2026-12-10")).toEqual({
      sentence: "Closed: Changed Mind. Watching until Mar 30, 2027 for funding from Harbor. Midway check due Jan 29, 2027.",
      actions: ["watch: Record what you found"],
    });
    const midway = { ...WATCH, mid_done_on: "2027-01-29" };
    expect(lost(midway, "2027-02-01")).toEqual({ sentence: "Closed: Changed Mind. Watching until Mar 30, 2027 for funding from Harbor. Last check due Mar 30, 2027.", actions: [] });
    expect(lost(midway, "2027-03-30").actions).toEqual(["watch: Record what you found"]); // its day: due
  });
});

test("(6) Mark paid's Paid on starts at the client's today", async () => {
  const fee: FeeFigures = {
    id: 3, status: "invoiced", rate_bp: 1000, basis: "funded_amount", base_cents: 6_000_000, fixed_cents: null, amount_cents: 600_000, late_fee_cents: 0, paid_cents: null,
    due_on: "2026-11-25", invoiced_on: "2026-11-23", paid_on: null, invoice_ref: null, late_stops_on: null, late: { days: 0, so_far_cents: 0 },
    terms: { due_business_days: 2, late_cents_per_business_day: 2500, late_max_business_days: 100, agreement_version: 1 },
  };
  await mount(createElement(MoneySection, { fee, commission: null, events: [], today: "2026-11-24", business: "Brightline", admin: false }));
  const label = [...host.querySelectorAll("label")].find((l) => l.textContent === FEE_WORDS.paidOn)!;
  expect(host.querySelector<HTMLInputElement>(`[id="${label.htmlFor}"]`)!.value).toBe("2026-11-24");
});

describe("(7) words and asks", () => {
  test("a signing's copies are named by its title and signers; the file name goes under it", () => {
    const titles = copyTitles([
      { title: "Business funding application", original_document_id: 20, signed_document_id: 21, signing_signers: [{ name: "Dana Whitfield", signed_name: "Dana Whitfield" }] },
      { title: "Fee agreement", original_document_id: 22, signed_document_id: null, signing_signers: [{ name: "Dana Whitfield", signed_name: null }] },
      { title: "Business funding application", original_document_id: 23, signed_document_id: 24, signing_signers: [{ name: "Luis Ortiz", signed_name: "Luis M. Ortiz" }, { name: "Ana Ortiz", signed_name: "Ana Ortiz" }] },
    ]);
    expect(Object.fromEntries(titles)).toEqual({
      20: "Business funding application, as sent to Dana Whitfield",
      21: "Business funding application, signed by Dana Whitfield",
      22: "Fee agreement, as sent to Dana Whitfield",
      23: "Business funding application, as sent to Luis Ortiz and Ana Ortiz",
      24: "Business funding application, signed by Luis M. Ortiz and Ana Ortiz",
    });
    const html = renderToStaticMarkup(
      createElement(VaultPanel, {
        clientId: 1, contactId: 2, opportunityId: 3, canOpen: true, upload: false,
        documents: [{ id: 21, class: "contract", file_name: "contract-2.pdf", status: "stored", received_on: null, uploaded_by: "Client link", retain_until: null, title: titles.get(21) }],
      }),
    );
    expect(html).toMatch(/data-slot="file-name"[^>]*>Business funding application, signed by Dana Whitfield</);
    expect(html).toContain("contract-2.pdf");
    expect(html).toContain('aria-label="Open Business funding application, signed by Dana Whitfield"');
  });

  test("the contact page's checklist leads with the lane that fits the contact's newest funding deal", () => {
    expect(contactLanes(["personal_funding", "business_funding"])).toEqual(["business", "personal"]);
    expect(contactLanes(["business_funding", "personal_funding"])).toEqual(["personal", "business"]);
    expect(contactLanes(["business_credit", "sales"])).toEqual(["business", "personal"]);
    expect(contactLanes(["sales", null, undefined])).toEqual(["personal", "business"]);
  });

  test("the growth card speaks to staff, and a funded file's two emails say what they send", () => {
    expect(businessCreditLine(["Verified tradelines"])).not.toMatch(/\byour\b/i);
    expect(GROWTH_WORDS.email("Rosa")).toBe("Email Rosa the growth steps");
    expect(RENEWAL_WORDS.email("Rosa")).toBe("Email Rosa about a renewal");
  });

  test("an owner's own link asks for their own photo ID, beside their numbers", () => {
    const html = renderToStaticMarkup(
      createElement(OwnerSteps, {
        business: "Example Funding", logoUrl: null, intro: "Dana listed you.", startAt: 2, home: {} as never,
        details: { asked: true, done: false, onFile: { ssn: false, itin: false, dob: false, ein: false } },
        documents: [{ requestId: 9, title: "Your photo ID", status: "needed", reason: null, plainText: false }],
        boxes: [], disclosure: [], document: [], heading: "Copperline · $250K", certification: "", today: "Nov 17, 2026", shown: "x",
        footer: { line: null, privacyUrl: null, preferences: { emailMarketing: null, texts: null } as never },
      }),
    );
    expect(html).toContain(`aria-label="${LINK_COPY.ownerDocuments}"`);
    expect(html).toContain("Your photo ID");
  });

  // EN942 (4): the staff form's place choices are in w1-ui.test.ts's staff words test
});
