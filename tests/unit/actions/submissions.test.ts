import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", async () => {
  const { fake } = await import("./fake-supabase");
  return { createServerSupabase: async () => fake.client() };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
// The vault's open (Task 8) needs the KEK and Storage; the panels only name it.
vi.mock("@/lib/actions/vault", () => ({ openVaultItem: vi.fn() }));

import { LenderMatchPanel } from "@/components/funding/lender-match-panel";
import { PackageDialog } from "@/components/funding/package-dialog";
import { PackageLendersDialog, PressResults } from "@/components/funding/package-lenders-dialog";
import { SubmissionsPanel, type SubmissionRow } from "@/components/funding/submissions-panel";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { markSubmissionSent, packageSubmissions, withdrawSubmission } from "@/lib/actions/submissions";
import { FUNDING_PRODUCTS } from "@/lib/funding/authorizations";
import { claimProblems } from "@/lib/funding/claims";
import { type Criteria, type LenderForMatch, matchLenders } from "@/lib/funding/match";
import { DIRECTORY } from "@/lib/funding/programs";
import {
  CARD_PRODUCTS, chosenLender, coverNote, JOINED_WORDS, MATCH_WORDS, type MatchRow, matchRows, nextLenders, PACKAGE_WORDS, type PackageAnswer, packageAnswers, packageDocuments,
  pressRows, SEND_WORDS, signedCopies, SUBMISSION_STATUS_WORDS, submissionReason, unsignedOwners,
} from "@/lib/funding/submissions";
import { dealFacts } from "@/lib/funding/deal-facts";
import { fake, failure, textOf } from "./fake-supabase";

// The matching panel, the per-lender packages and the send log on a funding deal (Funding Task 24, spec §5.4, §5.5).

beforeEach(() => {
  fake.reset();
  // made after the plans migration, so not an own account by the launch backfill: answer as one (plans Task 8, PE1)
  fake.allModulesOn(7);
});

// ---------------------------------------------------------------- the actions

// F2-2b (F-2 spec §9.3): several lenders in one press, the one way a deal is packaged (fix round 1, M6: the one-lender actions went with the
// one-lender form). The server runs the check and the package per lender, one after another; each stands alone, so a lender that fails
// says why in words and the others still package.
describe("packageSubmissions", () => {
  const press = {
    opportunity_id: 21,
    product: "Merchant cash advance",
    stacking_ack: false,
    lenders: [
      { lender_id: 5, channel: "portal" as const, issuer: null },
      { lender_id: 6, channel: "email" as const, issuer: null },
      { lender_id: 7, channel: "portal" as const, issuer: null },
    ],
  };
  const passes = { ok: true, problems: [], authorization_ids: [] };
  const made = (lender_id: number, id: number) => ({ lender_id, id, problems: [], why: null, consent: false });
  const one = { ...press, lenders: [press.lenders[0]!] };

  test("three lenders in one press: the one that fails its check says why in words, and the other two still package", async () => {
    const problem = { code: "data_sharing", message: "Get the client's authorization to share their file with Pinecrest Funding (Demo)" };
    fake.okOnce("rpc.package_check", passes);
    fake.okOnce("rpc.package_check", { ok: false, problems: [problem], authorization_ids: [] });
    fake.okOnce("rpc.package_check", passes);
    fake.okOnce("rpc.submission_package", 61);
    fake.okOnce("rpc.submission_package", 62);
    expect(await packageSubmissions({ ...press, stacking_ack: true })).toEqual({
      ok: true,
      data: { results: [made(5, 61), { lender_id: 6, id: null, problems: [problem.message], why: "check", consent: false }, made(7, 62)] },
    });
    expect(fake.all("rpc.package_check").map((c) => c.payload)).toEqual(
      [5, 6, 7].map((id) => ({ p_opportunity_id: 21, p_lender_id: id, p_product: "Merchant cash advance", p_issuer: null })),
    );
    expect(fake.all("rpc.submission_package").map((c) => c.payload)).toEqual([
      { p_opportunity_id: 21, p_lender_id: 5, p_product: "Merchant cash advance", p_issuer: null, p_channel: "portal", p_stacking_ack: true },
      { p_opportunity_id: 21, p_lender_id: 7, p_product: "Merchant cash advance", p_issuer: null, p_channel: "portal", p_stacking_ack: true },
    ]);
  });

  test("a refusal at packaging is that lender's own line in words; the next lender still packages", async () => {
    fake.ok("rpc.package_check", passes);
    fake.failOnce("rpc.submission_package", failure("CR022", "The package check did not pass. Open the deal to see what is missing."));
    fake.failOnce("rpc.submission_package", failure("22023", "lender not found"));
    fake.okOnce("rpc.submission_package", 63);
    expect(await packageSubmissions(press)).toEqual({
      ok: true,
      data: {
        results: [
          { lender_id: 5, id: null, problems: [CODE_MESSAGES.CR022], why: "refused", consent: false },
          { lender_id: 6, id: null, problems: ["Choose one of this client's lenders and a funding product."], why: "refused", consent: false },
          made(7, 63),
        ],
      },
    });
  });

  test("fix round 1, I1: a lender with a package already open on the deal is not packaged again, and its line says where it is", async () => {
    fake.ok("submissions.select", [{ lender_id: 6, status: "packaged" }, { lender_id: 5, status: "withdrawn" }, { lender_id: 7, status: "declined" }]);
    fake.ok("rpc.package_check", passes);
    fake.okOnce("rpc.submission_package", 61);
    fake.okOnce("rpc.submission_package", 62);
    expect(await packageSubmissions(press)).toEqual({
      ok: true,
      data: { results: [made(5, 61), { lender_id: 6, id: null, problems: [SEND_WORDS.alreadyOpen], why: "open", consent: false }, made(7, 62)] },
    });
    expect(fake.one("submissions.select").filters).toEqual([["eq", "opportunity_id", 21]]); // read once, before the lenders
    expect(fake.all("rpc.package_check").map((c) => (c.payload as { p_lender_id: number }).p_lender_id)).toEqual([5, 7]);
  });

  test("fix round 1 of Q-1 (EN892): a card lender's open package for one issuer leaves room for another issuer, never a second for the same one", async () => {
    const card = { ...press, product: "Business credit card" };
    fake.ok("submissions.select", [{ lender_id: 5, issuer: "Issuer A", status: "packaged" }]);
    fake.ok("rpc.package_check", passes);
    fake.ok("rpc.submission_package", 64);
    expect(await packageSubmissions({ ...card, lenders: [{ lender_id: 5, channel: "portal", issuer: "Issuer B" }] })).toEqual({ ok: true, data: { results: [made(5, 64)] } });
    expect(await packageSubmissions({ ...card, lenders: [{ lender_id: 5, channel: "portal", issuer: "Issuer A" }] })).toEqual({
      ok: true,
      data: { results: [{ lender_id: 5, id: null, problems: [SEND_WORDS.alreadyOpen], why: "open", consent: false }] },
    });
    expect(fake.all("rpc.package_check").map((c) => (c.payload as { p_issuer: string }).p_issuer)).toEqual(["Issuer B"]);
  });

  test("C572: a second press at the same moment that the database refuses (CR042) is the lender's open-package line, in F2-2b's words", async () => {
    fake.ok("rpc.package_check", passes);
    fake.failOnce("rpc.submission_package", failure("CR042", "duplicate"));
    expect(await packageSubmissions(one)).toEqual({
      ok: true,
      data: { results: [{ lender_id: 5, id: null, problems: ["This lender already has a package open on this deal. Find it in its row."], why: "open", consent: false }] },
    });
  });

  test("a lender or deal the database cannot match, or a member without access, is that lender's line in words, never the database's text", async () => {
    fake.failOnce("rpc.package_check", failure("22023", "lender not found"));
    expect(await packageSubmissions(one)).toEqual({ ok: true, data: { results: [{ lender_id: 5, id: null, problems: ["Choose one of this client's lenders and a funding product."], why: "refused", consent: false }] } });
    fake.failOnce("rpc.package_check", failure("42501", "client not found"));
    expect(await packageSubmissions(one)).toEqual({
      ok: true,
      data: { results: [{ lender_id: 5, id: null, problems: ["You do not have access to this client. Sign in again with MFA and retry."], why: "refused", consent: false }] },
    });
  });

  test("the press is checked before any call: the product, the acknowledgement, one lender at least, each once, up to 20, each card package with its issuer", async () => {
    expect(await packageSubmissions({ ...press, product: "Payday loan" })).toMatchObject({ ok: false, fieldErrors: { product: "Choose the product from the list" } });
    expect(await packageSubmissions({ ...press, stacking_ack: "yes" as unknown as boolean })).toMatchObject({ ok: false, fieldErrors: { stacking_ack: expect.any(String) } });
    expect(await packageSubmissions({ ...press, lenders: [] })).toMatchObject({ ok: false, fieldErrors: { lenders: "Tick at least one lender" } });
    expect(await packageSubmissions({ ...press, lenders: [press.lenders[0]!, press.lenders[0]!] })).toMatchObject({ ok: false, fieldErrors: { lenders: "Tick each lender once" } });
    const many = Array.from({ length: 21 }, (_, i) => ({ lender_id: i + 1, channel: "portal" as const, issuer: null }));
    expect(await packageSubmissions({ ...press, lenders: many })).toMatchObject({ ok: false, fieldErrors: { lenders: "Package up to 20 lenders at a time" } });
    const issuers = [{ lender_id: 5, channel: "portal" as const, issuer: "Issuer A" }, { lender_id: 6, channel: "portal" as const, issuer: "  " }];
    for (const product of CARD_PRODUCTS) {
      expect(await packageSubmissions({ ...press, product, lenders: issuers }), product).toMatchObject({
        ok: false,
        fieldErrors: { "lenders.1.issuer": "Enter the card issuer: one package per issuer" },
      });
    }
    // fix round 1 of Task 24, M7: a deal marked as a card product needs the issuer too, whatever its product
    expect(await packageSubmissions({ ...press, product: "Term loan", card: true, lenders: issuers })).toMatchObject({ ok: false, fieldErrors: { "lenders.1.issuer": expect.any(String) } });
    expect(await packageSubmissions({ ...press, lenders: [{ lender_id: 5, channel: "api" as "portal", issuer: null }] })).toMatchObject({
      ok: false,
      fieldErrors: { "lenders.0.channel": "Choose the lender portal or email" },
    });
    expect(fake.calls).toEqual([]);
  });

  test("a card package sends its issuer", async () => {
    fake.ok("rpc.package_check", passes);
    fake.ok("rpc.submission_package", 64);
    await packageSubmissions({ ...press, product: "Term loan", card: true, lenders: [{ lender_id: 5, channel: "portal", issuer: "Issuer B" }] });
    expect(fake.one("rpc.package_check").payload).toEqual({ p_opportunity_id: 21, p_lender_id: 5, p_product: "Term loan", p_issuer: "Issuer B" });
  });

  test("a deal of a client on another pack, or without the lender hub on its plan, is refused once, before any lender is checked", async () => {
    fake.ok("opportunities.select", { client_id: 7 });
    fake.ok("clients.select", { pack_key: "credit-repair" });
    expect(await packageSubmissions(press)).toEqual({ ok: false, error: "Lender submissions are for deals of clients on the funding pack." });
    expect(fake.all("opportunities.select")[0]!.filters).toEqual([["eq", "id", 21], ["maybeSingle"]]);
    fake.ok("clients.select", { pack_key: "funding" });
    fake.ok("rpc.client_entitlements", [{ client_id: 7, all_modules: false, modules: ["crm"], usage: {} }]);
    expect(await packageSubmissions(press)).toEqual({ ok: false, error: CODE_MESSAGES.PL001 });
    expect(fake.calls.filter((c) => c.key.startsWith("rpc.") && c.key !== "rpc.client_entitlements")).toEqual([]);
    expect(fake.all("submissions.select")).toEqual([]);
  });
});

test("fix round 1 of Task 24, M8: a submission of a client on another pack is refused before anything is called", async () => {
  fake.ok("submissions.select", { client_id: 7 });
  fake.ok("clients.select", { pack_key: "credit-repair" });
  const refused = { ok: false, error: "Lender submissions are for deals of clients on the funding pack." };
  expect(await markSubmissionSent({ submission_id: 61, document_ids: [], field_keys: [] })).toEqual(refused);
  expect(await withdrawSubmission({ submission_id: 61 })).toEqual(refused);
  expect(fake.calls.filter((c) => c.key.startsWith("rpc."))).toEqual([]);
  expect(fake.all("submissions.select")[0]!.filters).toEqual([["eq", "id", 61], ["maybeSingle"]]);
  fake.ok("clients.select", { pack_key: "funding" });
  fake.ok("rpc.submission_set_status", null);
  expect(await withdrawSubmission({ submission_id: 61 })).toEqual({ ok: true, data: { id: 61 } });
});

describe("markSubmissionSent", () => {
  test("records the documents and the answers actually used", async () => {
    fake.ok("rpc.submission_mark_sent", null);
    expect(await markSubmissionSent({ submission_id: 61, document_ids: [8, 9], field_keys: ["amount_requested", "vault:ein"] })).toEqual({ ok: true, data: { id: 61 } });
    expect(fake.one("rpc.submission_mark_sent").payload).toEqual({ p_submission_id: 61, p_document_ids: [8, 9], p_field_keys: ["amount_requested", "vault:ein"] });
  });

  test("a package already sent, a document no longer on file, or a check that fails at the send says so in words", async () => {
    fake.fail("rpc.submission_mark_sent", failure("22023", "This submission was already sent."));
    expect(await markSubmissionSent({ submission_id: 61, document_ids: [], field_keys: [] })).toEqual({ ok: false, error: "This submission was already sent." });
    fake.fail("rpc.submission_mark_sent", failure("22023", "the documents are this client's stored files, and each field key 1 to 100 characters"));
    expect(await markSubmissionSent({ submission_id: 61, document_ids: [8], field_keys: [] })).toEqual({
      ok: false,
      error: "A document is no longer on file. Reload the page and choose again.",
    });
    fake.fail("rpc.submission_mark_sent", failure("CR022"));
    expect(await markSubmissionSent({ submission_id: 61, document_ids: [], field_keys: [] })).toEqual({ ok: false, error: CODE_MESSAGES.CR022 });
    expect(await markSubmissionSent({ submission_id: 61, document_ids: [0], field_keys: [""] })).toMatchObject({ ok: false, fieldErrors: expect.any(Object) });
  });
});

describe("withdrawSubmission", () => {
  test("withdraws through the status function, with no decline code", async () => {
    fake.ok("rpc.submission_set_status", null);
    expect(await withdrawSubmission({ submission_id: 61 })).toEqual({ ok: true, data: { id: 61 } });
    expect(fake.one("rpc.submission_set_status").payload).toEqual({ p_submission_id: 61, p_status: "withdrawn", p_decline_code: null });
    fake.fail("rpc.submission_set_status", failure("22023", "A submission cannot go from offer to withdrawn."));
    expect(await withdrawSubmission({ submission_id: 61 })).toEqual({ ok: false, error: "This submission can no longer be withdrawn." });
  });
});

// ---------------------------------------------------------------- the matching panel

const criteria = (o: Partial<Criteria>): Criteria => ({
  bankruptcy_rule: null, client_id: 1, created_at: "2026-10-09T00:00:00Z", required_items: [], entity_types: null, excluded_industries: null, excluded_states: null,
  hard_pull_when: null, id: 1, lender_id: 1, max_amount_cents: null, max_dti_bp: null, max_negative_days_90d: null, max_nsfs_90d: null,
  max_positions: null, max_term_months: null, min_amount_cents: null, min_annual_income_cents: null, min_annual_revenue_cents: null,
  min_avg_daily_balance_cents: null, min_avg_deposits_cents: null, min_monthly_revenue_cents: null, min_months: null, min_score: null,
  min_term_months: null, product: "Merchant cash advance", pull_type: null, required_documents: null, score_model: null, sources: {},
  updated_at: "2026-10-09T00:00:00Z", ...o,
});
const lender = (id: number, name: string, o: Partial<LenderForMatch>, c: Partial<Criteria> | null): LenderForMatch => ({
  id, name, status: "active", hasActiveAgreement: true, bans_double_funding: null, criteria: c ? [criteria({ lender_id: id, ...c })] : [], ...o,
});
const LENDERS = [
  lender(1, "Example Capital (Demo)", {}, { min_months: 6, required_documents: ["bank_statement"] }),
  lender(2, "Third Lender (Demo)", {}, { min_months: 24 }),
  lender(3, "Fourth Lender (Demo)", { status: "prospect", hasActiveAgreement: false }, { min_score: 650 }),
  lender(4, "Income Lender (Demo)", {}, { min_annual_income_cents: 6_000_000 }),
  lender(5, "Stacking Lender (Demo)", { bans_double_funding: true }, { min_months: 6 }),
  lender(6, "Paused Lender (Demo)", { status: "paused" }, { min_months: 6 }),
];
const facts = dealFacts({ product: "Merchant cash advance", months_in_business: 12, positions: 1 }, [], []);
const extras = new Map(
  LENDERS.map((l) => [
    l.id,
    { channel: l.id === 1 ? "email" : null, hasActiveAgreement: l.hasActiveAgreement, joinHref: l.status === "prospect" ? `/clients/7/funding/programs#program-p${l.id}` : null, bansDoubleFunding: l.bans_double_funding },
  ]),
);
const panel = (submissions: { lender_id: number; status: string }[] = [], product: string | null = "Merchant cash advance") => {
  const matches = matchLenders({ ...facts, product }, LENDERS);
  const rows = matchRows(matches, extras, submissions);
  return renderToStaticMarkup(createElement(LenderMatchPanel, { opportunityId: 21, product, card: false, rows, next: null }));
};

describe("LenderMatchPanel", () => {
  test("ranks the joined lenders with their reasons in words; the ones not joined, folded, keep their standing; a prospect links to how to join", () => {
    const html = panel();
    const text = textOf(html);
    // F1-6a (look C): the joined lenders ranked, fits first, then the rest as "Out: …"; the lenders not joined yet folded under them
    expect(html).toContain(`aria-label="${JOINED_WORDS.list}"`);
    expect(text).toMatch(/1 Example Capital \(Demo\) Fits, rank 1: .* 2 Stacking Lender \(Demo\) Fits, rank 2: .* – Income Lender \(Demo\) .* – Third Lender \(Demo\) Out: /);
    expect(text).toContain(`${JOINED_WORDS.only} ${JOINED_WORDS.others(1)} Fourth Lender (Demo)`);
    expect(text).toContain("12 months in business (needs 6)");
    expect(text).toContain("needs 24 months in business; this file has 12");
    expect(text).toContain(`${MATCH_WORDS.missing}: credit range`);
    expect(text).toContain("Not applied yet — see how to join");
    expect(html).toContain('href="/clients/7/funding/programs#program-p3"');
    expect(text).not.toContain("Paused Lender (Demo)"); // FR40: left out of matching
    expect(text).not.toMatch(/\bprospect\b|\bactive\b|\bmca\b|\bmin_|_cents|\bnull\b|undefined/);
  });

  test("FR44: every fit lists what this page cannot check, and an unknown with nothing missing says only such rules are entered", () => {
    const text = textOf(panel());
    expect(text).toContain("needs these documents: Bank statement (not checked here)");
    expect(text).toContain(`${MATCH_WORDS.onlyUnchecked} needs $60,000 a year in income (not checked here)`);
  });

  // F2-2b (F-2 spec §9.3): each lender you work with that fits, or is unknown, gets a Send to box; one press packages them all
  test("Send to is offered only to a lender files can go to, never to a prospect, an excluded lender, one with an open submission or one that declined", () => {
    const html = panel();
    const box = (name: string) => `aria-label="${SEND_WORDS.sendTo} ${name}"`;
    expect(html).toContain(box("Example Capital (Demo)"));
    expect(html).toContain(box("Stacking Lender (Demo)"));
    expect(html).toContain(box("Income Lender (Demo)")); // unknown: only rules this page cannot check
    expect(html).not.toContain(box("Fourth Lender (Demo)"));
    expect(html).not.toContain(box("Third Lender (Demo)")); // fix round 1, M3: files can go to it, but its stated rules exclude this deal
    expect(html).not.toMatch(/<summary[^>]*>(?:(?!<\/summary>).)*Package for/); // no one-lender form: one press packages one lender or several
    const open = panel([{ lender_id: 1, status: "submitted" }]);
    expect(open).not.toContain(box("Example Capital (Demo)"));
    expect(textOf(open)).toContain(`needs these documents: Bank statement (not checked here) ${SUBMISSION_STATUS_WORDS.submitted} 2 Stacking Lender`); // its status chip
    expect(panel([{ lender_id: 1, status: "declined" }])).not.toContain(box("Example Capital (Demo)"));
  });

  test("the bar says what opens it while nothing is ticked; no product, no box and no bar, only what to do first", () => {
    expect(textOf(panel())).toContain(SEND_WORDS.pick);
    const none = panel([], null);
    expect(textOf(none)).toContain(MATCH_WORDS.noProduct);
    expect(none).not.toContain(SEND_WORDS.sendTo);
    expect(none).not.toContain('type="checkbox"');
  });

  // F1-6a fix round 1 (EN654 (f)): a joined lender's submissions fold into its row, under one disclosure; its chip counts the open
  // conditions; the submissions of a lender no longer in the list follow it; a lender not joined keeps its "Open submission" line (m11)
  test("each joined lender's submissions fold into its row; the others follow the list", () => {
    const matches = matchLenders(facts, LENDERS);
    const rows = matchRows(matches, extras, [{ lender_id: 1, status: "stips_requested" }, { lender_id: 3, status: "submitted" }]);
    const html = renderToStaticMarkup(
      createElement(LenderMatchPanel, {
        opportunityId: 21, product: "Merchant cash advance", card: false, rows, next: null,
        answers: { 1: { status: "stips_requested", channel: "portal", clock: null, decline: null, openStips: 2 } },
        submissions: { 1: { packaged: false, node: createElement("p", null, "THE SUBMISSION") }, 2: { packaged: true, node: createElement("p", null, "THE PACKAGE") } },
        otherSubmissions: createElement("p", null, "THE OTHERS"),
      }),
    );
    const text = textOf(html);
    expect(text).toContain(`Example Capital (Demo) Fits, rank 1: 12 months in business (needs 6) needs these documents: Bank statement (not checked here) ${SUBMISSION_STATUS_WORDS.stips_requested} · 2 open Lender portal ${JOINED_WORDS.answer} THE SUBMISSION`);
    expect(html).toContain(`aria-label="${JOINED_WORDS.send}: Third Lender (Demo)"`);
    expect(text).toContain(`${JOINED_WORDS.otherSubmissions} ${JOINED_WORDS.otherLead} THE OTHERS`);
    expect(text).toContain(`Fourth Lender (Demo) Not applied yet — see how to join Missing: credit range ${MATCH_WORDS.open}: ${SUBMISSION_STATUS_WORDS.submitted}`);
  });

  test("after a decline, the next lenders that fit are listed, the declined one not among them", () => {
    const matches = matchLenders({ ...facts, declinedLenderIds: [1] }, LENDERS);
    const rows = matchRows(matches, extras, [{ lender_id: 1, status: "declined" }]);
    const html = renderToStaticMarkup(createElement(LenderMatchPanel, { opportunityId: 21, product: "Merchant cash advance", card: false, rows, next: ["Stacking Lender (Demo)"] }));
    const text = textOf(html);
    expect(text).toContain(`${MATCH_WORDS.next} Stacking Lender (Demo)`);
    expect(text).toContain(MATCH_WORDS.declined);
    expect(html).not.toContain(`${SEND_WORDS.sendTo} Example Capital (Demo)`);
  });

  test("every panel sentence passes the claims check, for every directory lender's name and every product", () => {
    const names = [...new Set(DIRECTORY.map((p) => p.lender))];
    const all = names.map((name, i) => lender(100 + i, name, { bans_double_funding: true }, { min_months: 6, max_dti_bp: 4000, required_documents: ["tax_return"] }));
    for (const product of FUNDING_PRODUCTS) {
      const matches = matchLenders(dealFacts({ product, months_in_business: 12, positions: 2 }, [], []), all.map((l) => ({ ...l, criteria: l.criteria.map((c) => ({ ...c, product })) })));
      const rows = matchRows(matches, new Map(), []);
      const html = renderToStaticMarkup(createElement(LenderMatchPanel, { opportunityId: 21, product, card: CARD_PRODUCTS.includes(product), rows, next: names.slice(0, 2) }));
      expect(claimProblems(textOf(html), { cardProduct: CARD_PRODUCTS.includes(product) }), product).toEqual([]);
    }
    expect(Object.values(MATCH_WORDS).flatMap((w) => claimProblems(w))).toEqual([]);
    expect(Object.values(JOINED_WORDS).flatMap((w) => claimProblems(typeof w === "string" ? w : w(3)))).toEqual([]);
    expect(Object.values(PACKAGE_WORDS).flatMap((w) => claimProblems(w))).toEqual([]);
    expect(Object.values(SUBMISSION_STATUS_WORDS).flatMap((w) => claimProblems(w))).toEqual([]);
    const w = SEND_WORDS;
    const send = [
      w.sendTo, w.pick, w.goesTo(names.slice(0, 3)), w.press(3), w.lead, w.ackNeeded, w.package, w.made(2, 3), w.notPackaged, w.next, w.tasks, w.again, w.alreadyOpen, w.close,
      w.notAllowed, w.waiting("dana", names.slice(0, 3)), w.checking, // F2-J
    ];
    expect(send.length).toBe(Object.keys(w).length - 2); // every word, product and others below
    expect([...send, ...FUNDING_PRODUCTS.map(w.product), ...names.map(w.others)].flatMap((s) => claimProblems(s))).toEqual([]);
  });
});

// ---------------------------------------------------------------- F2-2b: the press, its dialog and its result

describe("the several-lenders dialog", () => {
  const rowsOf = (ids: number[], positions = 1) =>
    ids.map((id) => matchRows(matchLenders({ ...facts, positions }, LENDERS), extras, []).find((r) => r.lenderId === id)!);
  const dialog = (rows: MatchRow[], o: { product?: string; card?: boolean } = {}) =>
    renderToStaticMarkup(
      createElement(PackageLendersDialog, {
        dialog: createRef<HTMLDialogElement>(), opportunityId: 21, product: o.product ?? "Merchant cash advance", card: o.card ?? false, rows, refreshing: false,
        onPackaged: () => {}, onOpen: () => {}, onClose: () => {},
      }),
    );

  test("names the deal's product and each lender with its channel, its own first, then Package", () => {
    const html = dialog(rowsOf([1, 4]));
    const text = textOf(html);
    expect(text).toContain(SEND_WORDS.press(2));
    expect(text).toContain(SEND_WORDS.product("Merchant cash advance"));
    expect(html).toMatch(/<legend[^>]*>Example Capital \(Demo\)<\/legend>/);
    expect(html).toMatch(/<legend[^>]*>Income Lender \(Demo\)<\/legend>/);
    expect(html.match(/checked=""/g)?.length).toBe(2); // one channel per lender
    expect(html).toMatch(/checked="" value="email"/); // Example Capital's own channel is email
    expect(html).toMatch(/checked="" value="portal"/); // Income Lender states none: the portal
    expect(html).toContain(`>${SEND_WORDS.package}<`);
    expect(html).not.toContain(MATCH_WORDS.acknowledge); // no stacking in this press
    expect(html).not.toContain(MATCH_WORDS.issuer);
  });

  test("one stacking tick when any lender needs it: its own sentence, or the press's when it bans double funding and others get the file too", () => {
    const own = dialog(rowsOf([1, 5]));
    expect(textOf(own)).toContain(`${MATCH_WORDS.stacking}: Stacking Lender (Demo) bans double funding and this file shows 1 position`);
    expect(own.match(new RegExp(MATCH_WORDS.acknowledge, "g"))?.length).toBe(1);
    const press = dialog(rowsOf([1, 5], 0));
    expect(textOf(press)).toContain(`${MATCH_WORDS.stacking}: ${SEND_WORDS.others("Stacking Lender (Demo)")}`);
    expect(dialog(rowsOf([5], 0))).not.toContain(MATCH_WORDS.acknowledge); // alone, with no position: no stacking
  });

  test("the lenders that ban double funding are packaged last, so the acknowledgement is recorded where the stacking is", () => {
    expect(pressRows(rowsOf([5, 1, 4], 0)).rows.map((r) => r.lenderId)).toEqual([1, 4, 5]);
    expect(pressRows(rowsOf([5, 1], 0)).stacking).toEqual([SEND_WORDS.others("Stacking Lender (Demo)")]);
    expect(pressRows(rowsOf([1], 1)).stacking).toEqual([]);
    expect(SEND_WORDS.others("Harbor Capital (Demo)")).toBe("Harbor Capital (Demo) bans double funding and this file is going to other lenders too"); // fix round 1, M3
  });

  test("a card product asks each lender's package for its card issuer", () => {
    const html = dialog(rowsOf([1, 4]), { product: "Business credit card", card: true });
    expect(html.match(new RegExp(`>${MATCH_WORDS.issuer}<`, "g"))?.length).toBe(2);
  });

  test("the result: how many were packaged, each one's channel and Open the package, each refusal in words, and the next step", () => {
    const result = (lines: Parameters<typeof PressResults>[0]["lines"]) =>
      renderToStaticMarkup(createElement(PressResults, { lines, refreshing: false, onOpen: () => {}, onClose: () => {} }));
    const harbor = { lenderId: 1, name: "Harbor Capital (Demo)", channel: "portal" as const, id: 61, problems: [], why: null, consent: false, issuer: null };
    const checked = { lenderId: 2, name: "Pinecrest Funding (Demo)", channel: "email" as const, id: null, why: "check" as const, consent: false, issuer: null,
      problems: ["Get the client's authorization to share their file with Pinecrest Funding (Demo)", "Get the client's acceptance of the fee terms"] };
    const html = result([harbor, checked, { lenderId: 3, name: "Example Capital (Demo)", channel: "email", id: 62, problems: [], why: null, consent: false, issuer: null }]);
    const text = textOf(html);
    expect(text).toContain(SEND_WORDS.made(2, 3));
    expect(text).toContain(`Harbor Capital (Demo) · Lender portal ${PACKAGE_WORDS.open}`);
    expect(text).toContain(`Example Capital (Demo) · Email ${PACKAGE_WORDS.open}`);
    expect(text).toContain(`Pinecrest Funding (Demo) · ${SEND_WORDS.notPackaged}: Get the client's authorization to share their file with Pinecrest Funding (Demo) Get the client's acceptance of the fee terms`);
    expect(html).toMatch(/<li>Get the client&#x27;s acceptance of the fee terms<\/li>/); // each missing item on a line of its own
    expect(html).toContain(`aria-label="${PACKAGE_WORDS.open}: Harbor Capital (Demo)"`);
    expect(text).toContain(SEND_WORDS.next);
    expect(text).toContain(`${SEND_WORDS.tasks} ${SEND_WORDS.again}`); // the check's problems are tasks too
    const none = textOf(result([checked]));
    expect(none).toContain(SEND_WORDS.made(0, 1));
    expect(none).not.toContain(SEND_WORDS.next);
    expect(none).toContain(`${SEND_WORDS.tasks} ${SEND_WORDS.again}`);
    expect(textOf(result([harbor]))).not.toContain(SEND_WORDS.again);
  });

  // F2-H (Must fix 2): the lenders refused for want of the client's application consent get one button that asks for all of them
  test("F2-H: one Ask for every lender the application consent refused, with the issuer each was packaged for", () => {
    const line = (lenderId: number, name: string, consent: boolean) =>
      ({ lenderId, name, channel: "portal" as const, id: null, why: "check" as const, problems: ["A problem"], consent, issuer: null });
    const ask = { first: "Dana", to: "Dana Wells · dana@example.test", business: "Trifecta Funding", footer: null, copyLink: false };
    const consent = { opportunityId: 21, product: "Merchant cash advance", card: false, ask };
    const html = (lines: ReturnType<typeof line>[], with_ = consent as typeof consent | null) =>
      renderToStaticMarkup(createElement(PressResults, { lines, refreshing: false, onOpen: () => {}, onClose: () => {}, consent: with_ }));
    const two = html([line(1, "Harbor Capital (Demo)", true), line(2, "Pinecrest Funding (Demo)", false), line(3, "Summit Ridge (Demo)", true)]);
    expect(textOf(two)).toContain("Dana has not allowed us to send the application to Harbor Capital (Demo), Summit Ridge (Demo) yet.");
    expect(two.match(/Ask Dana to allow these lenders/g)?.length).toBe(2); // the button, and the Send dialog's title
    expect(claimProblems(textOf(two))).toEqual([]);
    expect(html([line(2, "Pinecrest Funding (Demo)", false)])).not.toContain("allow these lenders");
    expect(html([line(1, "Harbor Capital (Demo)", true)], null)).not.toContain("allow these lenders"); // no contact to ask
  });

  test("F2-H: packageSubmissions says which lenders the application consent refused", async () => {
    const consent = { code: "application", message: "Get the client's application authorization for Pinecrest Funding (Demo), Merchant cash advance" };
    fake.okOnce("rpc.package_check", { ok: false, problems: [consent], authorization_ids: [] });
    fake.okOnce("rpc.package_check", { ok: false, problems: [{ code: "fee_terms", message: "Get the client's acceptance of the fee terms" }], authorization_ids: [] });
    const done = await packageSubmissions({ opportunity_id: 21, product: "Merchant cash advance", stacking_ack: false, lenders: [{ lender_id: 5, channel: "portal", issuer: null }, { lender_id: 6, channel: "portal", issuer: null }] });
    expect(done.ok && done.data.results.map((r) => [r.lender_id, r.consent])).toEqual([[5, true], [6, false]]);
  });

  test("fix round 1, M2: a refusal that is not the check's says no task; a package already open says only where it is", () => {
    const result = (lines: Parameters<typeof PressResults>[0]["lines"]) =>
      textOf(renderToStaticMarkup(createElement(PressResults, { lines, refreshing: false, onOpen: () => {}, onClose: () => {} })));
    const refused = result([{ lenderId: 2, name: "Pinecrest Funding (Demo)", channel: "portal", id: null, problems: [CODE_MESSAGES.CR022!], why: "refused", consent: false, issuer: null }]);
    expect(refused).toContain(SEND_WORDS.again);
    expect(refused).not.toContain(SEND_WORDS.tasks);
    const open = result([{ lenderId: 2, name: "Harbor Capital (Demo)", channel: "portal", id: null, problems: [SEND_WORDS.alreadyOpen], why: "open", consent: false, issuer: null }]);
    expect(open).toContain(`Harbor Capital (Demo) · ${SEND_WORDS.notPackaged}: ${SEND_WORDS.alreadyOpen}`);
    expect(open).not.toContain(SEND_WORDS.again);
    expect(open).not.toContain(SEND_WORDS.tasks);
  });
});

// ---------------------------------------------------------------- F2-2b (I11): the signed copies in every package

describe("the signed application copies", () => {
  const contracts = [
    { id: 20, class: "contract", file_name: "contract-1.pdf", status: "stored" }, // the application as sent, not signed
    { id: 21, class: "contract", file_name: "contract-2.pdf", status: "stored" }, // Dana's signed copy
    { id: 22, class: "contract", file_name: "contract-3.pdf", status: "stored" }, // Luis's signed copy
    { id: 23, class: "contract", file_name: "contract-4.pdf", status: "stored" }, // the signed Fee Agreement
  ];
  const signed = [{ documentId: 21, name: "Dana Whitfield" }, { documentId: 22, name: "Luis Ortiz" }];
  const copy = (id: number, name: string, file: string) => ({ id, label: `${PACKAGE_WORDS.signedBy} ${name}`, file_name: file });

  test("every package lists each signed application copy by who signed it, and never the Fee Agreement or another contract", () => {
    expect(packageDocuments([...stored, ...contracts], ["bank_statement"], signed).documents).toEqual([
      { id: 8, label: "Bank statement", file_name: "bank-statement-1.pdf" },
      { id: 9, label: "ID document", file_name: "identity-1.pdf" },
      copy(21, "Dana Whitfield", "contract-2.pdf"),
      copy(22, "Luis Ortiz", "contract-3.pdf"),
    ]);
    // a lender that asks for contracts still gets only the signed application copies
    expect(packageDocuments(contracts, ["contract"], signed)).toEqual({ documents: [copy(21, "Dana Whitfield", "contract-2.pdf"), copy(22, "Luis Ortiz", "contract-3.pdf")], missing: [] });
    expect(packageDocuments(contracts, ["contract"])).toEqual({ documents: [], missing: ["Contract"] });
    expect(packageDocuments(contracts, [], [{ documentId: 21, name: null }]).documents).toEqual([{ id: 21, label: PACKAGE_WORDS.signedApplication, file_name: "contract-2.pdf" }]);
  });

  test("the signed copies are the deal's signed application requests (the page reads only purpose funding_application), each by its signer", () => {
    const requests = [
      { status: "signed", signed_document_id: 21, signing_signers: [{ contact_id: 1, status: "signed", name: "Dana Whitfield" }] },
      { status: "sent", signed_document_id: null, signing_signers: [{ contact_id: 2, status: "sent", name: "Luis Ortiz" }] },
      { status: "signed", signed_document_id: 22, signing_signers: [{ contact_id: 2, status: "signed", name: null }] },
    ]; // as the page reads them
    expect(signedCopies(requests)).toEqual([{ documentId: 21, name: "Dana Whitfield" }, { documentId: 22, name: null }]);
    // fix round 1, M5: a copy with several signers names each of them
    const both = [{ status: "signed", signed_document_id: 23, signing_signers: [{ name: "Dana Whitfield" }, { name: null }, { name: "Luis Ortiz" }] }];
    expect(signedCopies(both)).toEqual([{ documentId: 23, name: "Dana Whitfield and Luis Ortiz" }]);
  });

  test("the cover note lists the signed copies like any other document", () => {
    const { documents } = packageDocuments(contracts, [], signed);
    const note = coverNote({ lender: "Example Capital (Demo)", business: "Acme Bakery LLC", product: "Merchant cash advance", answers: [], documents });
    expect(note).toContain(`- ${PACKAGE_WORDS.signedBy} Dana Whitfield (contract-2.pdf)`);
    expect(note).not.toContain("contract-4.pdf");
  });

  const owners = [
    { id: 1, first_name: "Dana", last_name: "Whitfield", email: null, phone: null, custom: { ownership_percent: 60 } },
    { id: 2, first_name: "Luis", last_name: "Ortiz", email: null, phone: null, custom: { ownership_percent: 40 } },
    { id: 3, first_name: "Kim", last_name: "Lee", email: null, phone: null, custom: { ownership_percent: 15 } }, // under 20%: listed only
    { id: 4, first_name: "Sam", last_name: "Ruiz", email: null, phone: null, custom: {} }, // not an owner
  ];
  const by = (contactId: number, status = "signed") => ({ status, signing_signers: [{ contact_id: contactId, status }] });

  test("names each owner with 20% or more who has not signed, with the reason in words; null when every one has", () => {
    expect(unsignedOwners(owners, [by(1)])).toBe("Luis Ortiz (40%) has not signed. Some lenders ask for every owner's signature.");
    expect(unsignedOwners(owners, [by(1), by(2, "sent")])).toBe("Luis Ortiz (40%) has not signed. Some lenders ask for every owner's signature."); // asked, not signed yet
    expect(unsignedOwners(owners, [])).toBe("Dana Whitfield (60%) and Luis Ortiz (40%) have not signed. Some lenders ask for every owner's signature.");
    expect(unsignedOwners(owners, [by(1), by(2)])).toBeNull();
    expect(unsignedOwners([{ id: 5, first_name: null, last_name: null, email: "ana@example.com", phone: null, custom: { ownership_percent: 20 } }], [])).toBe(
      "ana@example.com (20%) has not signed. Some lenders ask for every owner's signature.",
    );
    expect(claimProblems(unsignedOwners(owners, [])!)).toEqual([]);
  });

  test("a package names them by the documents, and Mark submitted stays: no gate", () => {
    const line = unsignedOwners(owners, [by(1)])!;
    const html = renderToStaticMarkup(
      createElement(PackageDialog, {
        submission: { id: 61, lender: "Example Capital (Demo)", product: "Merchant cash advance", channel: "portal" }, business: "Acme Bakery LLC", answers,
        ...packageDocuments(contracts, [], signed), unsigned: line, canOpen: true,
      }),
    );
    const text = textOf(html);
    expect(text).toContain(`${PACKAGE_WORDS.signedBy} Dana Whitfield: contract-2.pdf`);
    expect(text).toContain(line);
    expect(html).toContain(`aria-label="Download contract-3.pdf"`);
    expect(html).not.toContain("contract-4.pdf");
    expect(html).toContain(PACKAGE_WORDS.markSubmitted);
  });
});

// ---------------------------------------------------------------- what the page derives (fix round 1, M4)

describe("the chosen lender and the next lenders", () => {
  const rules = (id: number, name: string, c: Partial<Criteria>) => ({ id, name, criteria: [criteria({ lender_id: id, product: "Personal loan", ...c })] });
  const lenders = [
    rules(7, "Personal Lender (Demo)", { max_dti_bp: 4000, min_annual_income_cents: 6_000_000, required_documents: ["bank_statement", "tax_return"] }),
    rules(8, "Plain Lender (Demo)", { max_dti_bp: 3600 }),
  ];
  const statement = { id: 1, class: "bank_statement", file_name: "bank-statement-1.pdf", status: "stored" };
  const taxReturn = { id: 2, class: "tax_return", file_name: "tax-return-1.pdf", status: "stored" };

  test("the newest open submission's lender, with its rules for that product; documents judged against its list", () => {
    const subs = [{ lender_id: 7, product: "Personal loan", status: "packaged" }, { lender_id: 8, product: "Personal loan", status: "submitted" }];
    expect(chosenLender(subs, lenders, [statement], [])).toEqual({
      lender: { id: 7, name: "Personal Lender (Demo)", max_dti_bp: 4000, min_annual_income_cents: 6_000_000 }, // the id: the soft pull it names (Task 25 carry 11)
      documents: { ready: false, missing: ["Tax return"] },
    });
    expect(chosenLender(subs, lenders, [statement, taxReturn], [])?.documents).toEqual({ ready: true, missing: [] });
    expect(chosenLender(subs, lenders, [statement, { ...taxReturn, status: "pending" }], [])?.documents).toEqual({ ready: false, missing: ["Tax return"] });
  });

  test("a lender that lists no documents leaves them not judged (null), never ready; closed submissions choose no lender", () => {
    expect(chosenLender([{ lender_id: 8, product: "Personal loan", status: "submitted" }], lenders, [], [])).toEqual({
      lender: { id: 8, name: "Plain Lender (Demo)", max_dti_bp: 3600, min_annual_income_cents: null },
      documents: { ready: null, missing: [] },
    });
    const closed = ["declined", "funded", "withdrawn"].map((status) => ({ lender_id: 7, product: "Personal loan", status }));
    expect(chosenLender(closed, lenders, [], [])).toBeNull();
    expect(chosenLender([...closed, { lender_id: 8, product: "Personal loan", status: "offer" }], lenders, [], [])?.lender.name).toBe("Plain Lender (Demo)");
  });

  test("fix round 1, I2: a lender that asks for a contract is ready once a signed application copy is on file", () => {
    const asks = [rules(9, "Contract Lender (Demo)", { required_documents: ["contract"] })];
    const subs = [{ lender_id: 9, product: "Personal loan", status: "submitted" }];
    const copy = { id: 30, class: "contract", file_name: "contract-2.pdf", status: "stored" };
    expect(chosenLender(subs, asks, [copy], [{ documentId: 30, name: "Dana Whitfield" }])?.documents).toEqual({ ready: true, missing: [] });
    expect(chosenLender(subs, asks, [copy], [])?.documents).toEqual({ ready: false, missing: ["Contract"] }); // the Fee Agreement or the copy as sent
  });

  test("the next lenders are listed only after a decline, and never the one that declined", () => {
    const matches = matchLenders(facts, LENDERS);
    expect(nextLenders(matches, [])).toBeNull();
    expect(nextLenders(matches, [1])).toEqual(["Stacking Lender (Demo)"]);
  });
});

// ---------------------------------------------------------------- the package

const answers: PackageAnswer[] = packageAnswers({
  business: "Acme Bakery LLC",
  contact: { first_name: "Robin", last_name: "Baker", email: "robin@example.com", phone: "+12125551234" },
  fields: [{ key: "amount_requested", label: "Amount requested", type: "money" }, { key: "use_of_funds", label: "Use of funds", type: "text" }, { key: "industry", label: "Industry", type: "text" }],
  custom: { amount_requested: 5_000_000, use_of_funds: "Equipment repair" },
  values: [{ id: 70, kind: "ssn", last4: "6789", disposed_at: null }, { id: 71, kind: "ein", last4: "4321", disposed_at: null }, { id: 72, kind: "dob", last4: "1980", disposed_at: "2026-10-01T00:00:00Z" }],
});
const stored = [
  { id: 8, class: "bank_statement", file_name: "bank-statement-1.pdf", status: "stored" },
  { id: 9, class: "identity", file_name: "identity-1.pdf", status: "stored" },
  { id: 10, class: "lender_disclosure", file_name: "lender-disclosure-1.pdf", status: "stored" },
  { id: 11, class: "tax_return", file_name: "tax-return-1.pdf", status: "pending" },
];
const pack = (channel: "portal" | "email") => {
  const { documents, missing } = packageDocuments(stored, ["bank_statement", "tax_return"]);
  return renderToStaticMarkup(
    createElement(PackageDialog, { submission: { id: 61, lender: "Example Capital (Demo)", product: "Merchant cash advance", channel }, business: "Acme Bakery LLC", answers, documents, missing, canOpen: true }),
  );
};

describe("the package", () => {
  test("answers come from the deal's fields and the client's records; vault numbers stay masked; empty fields and disposed numbers are left out", () => {
    expect(answers).toEqual([
      { kind: "text", key: "business_name", label: "Business name", text: "Acme Bakery LLC" },
      { kind: "text", key: "contact_name", label: "Contact name", text: "Robin Baker" },
      { kind: "text", key: "contact_email", label: "Contact email", text: "robin@example.com" },
      { kind: "text", key: "contact_phone", label: "Contact phone", text: "(212) 555-1234" },
      { kind: "text", key: "amount_requested", label: "Amount requested", text: "$50,000.00" },
      { kind: "text", key: "use_of_funds", label: "Use of funds", text: "Equipment repair" },
      { kind: "vault", key: "vault:ssn", label: "SSN", valueId: 70, last4: "6789" },
      { kind: "vault", key: "vault:ein", label: "EIN", valueId: 71, last4: "4321" },
    ]);
  });

  test("documents: the deal's stored files a lender reads, by label; the lender's required classes not on file are named in words", () => {
    expect(packageDocuments(stored, ["bank_statement", "tax_return"])).toEqual({
      documents: [{ id: 8, label: "Bank statement", file_name: "bank-statement-1.pdf" }, { id: 9, label: "ID document", file_name: "identity-1.pdf" }],
      missing: ["Tax return"],
    });
  });

  test("portal: each answer with Copy, each number masked with Reveal, each file its own download, and Mark submitted", () => {
    const html = pack("portal");
    expect(html).toContain('aria-label="Copy Amount requested"');
    expect(html).toContain("•••• 6789");
    expect(html).toContain('aria-label="Reveal SSN"');
    expect(html).not.toMatch(/123-?45-?6789/);
    expect(html).toContain('aria-label="Download bank-statement-1.pdf"');
    expect(html).not.toContain("lender-disclosure-1.pdf");
    expect(textOf(html)).toContain(`${PACKAGE_WORDS.notOnFile}: Tax return`);
    expect(html).toContain(PACKAGE_WORDS.markSubmitted);
    expect(html).not.toMatch(/zip|download all/i);
  });

  test("the email package has no send button and no attachment: a cover note to copy into your own mailbox", () => {
    const html = pack("email");
    expect(html).toContain(PACKAGE_WORDS.coverNote);
    expect(html).toContain(PACKAGE_WORDS.copyNote);
    expect(html).not.toMatch(/<button[^>]*>\s*Send|type="file"|mailto:|attachment/i);
    expect(html).toContain('aria-label="Download bank-statement-1.pdf"'); // attached by the person, from their own mailbox
  });

  test("fix round 1, M5: the email package's answers can be left out too; vault numbers start unticked there, with no Reveal", () => {
    const box = (html: string, label: string) => html.match(new RegExp(`<input[^>]*aria-label="${PACKAGE_WORDS.used}: ${label}"[^>]*>`))?.[0] ?? "";
    const email = pack("email");
    expect(textOf(email)).toContain(PACKAGE_WORDS.emailAnswers);
    expect(box(email, "Amount requested")).toContain('checked=""');
    expect(box(email, "SSN")).not.toBe("");
    expect(box(email, "SSN")).not.toContain('checked=""');
    expect(email).not.toContain('aria-label="Reveal SSN"');
    expect(email).not.toContain(`SSN: ${PACKAGE_WORDS.secureCopy}`); // the note follows the ticks
    const portal = pack("portal");
    expect(box(portal, "SSN")).toContain('checked=""');
    expect(portal).toContain('aria-label="Reveal SSN"');
  });

  test("the cover note is fixed text: documents by label, answers by question label, vault numbers only as see the secure copy", () => {
    const { documents } = packageDocuments(stored, []);
    const note = coverNote({ lender: "Example Capital (Demo)", business: "Acme Bakery LLC", product: "Merchant cash advance", answers, documents });
    expect(note).toBe(
      [
        "Subject: Submission for Acme Bakery LLC: Merchant cash advance",
        "",
        "Hello Example Capital (Demo) team,",
        "",
        "Please find our submission for Acme Bakery LLC: Merchant cash advance.",
        "",
        "Documents:",
        "- Bank statement (bank-statement-1.pdf)",
        "- ID document (identity-1.pdf)",
        "",
        "Answers:",
        "- Business name: Acme Bakery LLC",
        "- Contact name: Robin Baker",
        "- Contact email: robin@example.com",
        "- Contact phone: (212) 555-1234",
        "- Amount requested: $50,000.00",
        "- Use of funds: Equipment repair",
        "- SSN: see the secure copy",
        "- EIN: see the secure copy",
        "",
        "Thank you.",
      ].join("\n"),
    );
    expect(note).not.toMatch(/6789|4321/);
  });

  test("the cover note passes the claims check for every directory lender and every product", () => {
    const { documents } = packageDocuments(stored, []);
    for (const name of new Set(DIRECTORY.map((p) => p.lender))) {
      for (const product of FUNDING_PRODUCTS) {
        const note = coverNote({ lender: name, business: "Acme Bakery LLC", product, answers, documents });
        expect(claimProblems(note, { cardProduct: CARD_PRODUCTS.includes(product) }), `${name}, ${product}`).toEqual([]);
      }
    }
  });

  test("a download or reveal from a package is opened for a submission to that lender, by name", () => {
    expect(submissionReason("Example Capital (Demo)")).toBe("Submission to Example Capital (Demo)");
  });
});

// ---------------------------------------------------------------- the send log

describe("SubmissionsPanel", () => {
  const row = (o: Partial<SubmissionRow>): SubmissionRow => ({
    id: 61, lender: "Example Capital (Demo)", product: "Merchant cash advance", channel: "portal", status: "packaged", packaged: "Oct 10, 2026, 9:00 AM CDT", sent: null,
    pack: null, decline: null, clocks: [], stips: [], offers: [], ...o, // Task 25: tests/unit/funding/offers.test.ts
  });
  const render = (rows: SubmissionRow[]) =>
    renderToStaticMarkup(createElement(SubmissionsPanel, { business: "Acme Bakery LLC", answers, canOpen: true, rows, disclosures: [], names: { business: "Trifecta Funding", firstName: "Robin" } }));

  test("each submission's status in words, and Withdraw only while the status allows it (FR46)", () => {
    const statuses = Object.keys(SUBMISSION_STATUS_WORDS);
    const html = render(statuses.map((status, i) => row({ id: i + 1, status, sent: status === "packaged" ? null : "Oct 10, 2026, 10:00 AM CDT" })));
    const text = textOf(html);
    for (const words of Object.values(SUBMISSION_STATUS_WORDS)) expect(text).toContain(words);
    expect(html.match(/>Withdraw</g)?.length).toBe(5); // packaged, submitted, acknowledged, in underwriting, stips requested
    expect(text).not.toMatch(/in_underwriting|stips_requested|\bpackaged\b/);
  });

  test("an empty log says so; a packaged submission opens its package", () => {
    expect(textOf(render([]))).toContain(PACKAGE_WORDS.empty);
    const html = render([row({ pack: { documents: [], missing: [], unsigned: null } })]);
    expect(html).toContain(PACKAGE_WORDS.open);
  });

  test("F2-2b: the package names the owners who have not signed, and can be opened by its submission (the press's Open the package)", () => {
    const html = render([row({ pack: { documents: [], missing: [], unsigned: "Luis Ortiz (40%) has not signed. Some lenders ask for every owner's signature." } })]);
    expect(textOf(html)).toContain("Luis Ortiz (40%) has not signed.");
    expect(html).toMatch(/<details id="package-61"/);
  });
});
