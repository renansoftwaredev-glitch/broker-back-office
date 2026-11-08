import { createElement } from "react";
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
import { SubmissionsPanel, type SubmissionRow } from "@/components/funding/submissions-panel";
import { CODE_MESSAGES } from "@/lib/actions/common";
import { checkPackage, markSubmissionSent, packageSubmission, withdrawSubmission } from "@/lib/actions/submissions";
import { FUNDING_PRODUCTS } from "@/lib/funding/authorizations";
import { claimProblems } from "@/lib/funding/claims";
import { type Criteria, type LenderForMatch, matchLenders } from "@/lib/funding/match";
import { DIRECTORY } from "@/lib/funding/programs";
import {
  CARD_PRODUCTS, chosenLender, coverNote, JOINED_WORDS, MATCH_WORDS, matchRows, nextLenders, PACKAGE_WORDS, type PackageAnswer, packageAnswers, packageDocuments,
  SUBMISSION_STATUS_WORDS, submissionReason,
} from "@/lib/funding/submissions";
import { dealFacts } from "@/lib/funding/deal-facts";
import { fake, failure, textOf } from "./fake-supabase";

// The matching panel, the per-lender packages and the send log on a funding deal (Funding Task 24, spec §5.4, §5.5).
const input = { opportunity_id: 21, lender_id: 5, product: "Merchant cash advance", issuer: null };

beforeEach(() => {
  fake.reset();
  // made after the plans migration, so not an own account by the launch backfill: answer as one (plans Task 8, PE1)
  fake.allModulesOn(7);
});

// ---------------------------------------------------------------- the actions

describe("checkPackage", () => {
  test("returns the check's verdict and its problems in words, and sends the deal, lender, product and issuer", async () => {
    const problems = [{ code: "data_sharing", message: "Get the client's authorization to share their file with Example Capital (Demo)" }];
    fake.ok("rpc.package_check", { ok: false, problems, authorization_ids: [] });
    expect(await checkPackage(input)).toEqual({ ok: true, data: { ok: false, problems } });
    expect(fake.one("rpc.package_check").payload).toEqual({ p_opportunity_id: 21, p_lender_id: 5, p_product: "Merchant cash advance", p_issuer: null });
  });

  test("a product off the list, or a card with no issuer, is a field error before any call", async () => {
    expect(await checkPackage({ ...input, product: "Payday loan" })).toMatchObject({ ok: false, fieldErrors: { product: "Choose the product from the list" } });
    for (const product of CARD_PRODUCTS) {
      expect(await checkPackage({ ...input, product, issuer: "  " }), product).toMatchObject({ ok: false, fieldErrors: { issuer: "Enter the card issuer: one package per issuer" } });
    }
    expect(fake.calls).toEqual([]);
  });

  test("fix round 1, M7: a deal marked as a card product needs the issuer too, whatever its product", async () => {
    expect(await checkPackage({ ...input, product: "Term loan", card: true })).toMatchObject({ ok: false, fieldErrors: { issuer: "Enter the card issuer: one package per issuer" } });
    expect(await packageSubmission({ ...input, product: "Term loan", card: true, channel: "portal", stacking_ack: false })).toMatchObject({ ok: false, fieldErrors: { issuer: expect.any(String) } });
    expect(fake.calls).toEqual([]);
    fake.ok("rpc.package_check", { ok: true, problems: [], authorization_ids: [] });
    expect(await checkPackage({ ...input, product: "Term loan", card: true, issuer: "Issuer B" })).toEqual({ ok: true, data: { ok: true, problems: [] } });
    expect(fake.one("rpc.package_check").payload).toEqual({ p_opportunity_id: 21, p_lender_id: 5, p_product: "Term loan", p_issuer: "Issuer B" });
  });

  test("fix round 1, M8: a deal or submission of a client on another pack is refused before anything is called", async () => {
    fake.ok("opportunities.select", { client_id: 7 });
    fake.ok("submissions.select", { client_id: 7 });
    fake.ok("clients.select", { pack_key: "credit-repair" });
    const refused = { ok: false, error: "Lender submissions are for deals of clients on the funding pack." };
    expect(await checkPackage(input)).toEqual(refused);
    expect(await packageSubmission({ ...input, channel: "portal", stacking_ack: false })).toEqual(refused);
    expect(await markSubmissionSent({ submission_id: 61, document_ids: [], field_keys: [] })).toEqual(refused);
    expect(await withdrawSubmission({ submission_id: 61 })).toEqual(refused);
    expect(fake.calls.filter((c) => c.key.startsWith("rpc."))).toEqual([]);
    expect(fake.all("opportunities.select")[0]!.filters).toEqual([["eq", "id", 21], ["maybeSingle"]]);
    expect(fake.all("submissions.select")[0]!.filters).toEqual([["eq", "id", 61], ["maybeSingle"]]);
    fake.ok("clients.select", { pack_key: "funding" });
    fake.ok("rpc.submission_set_status", null);
    expect(await withdrawSubmission({ submission_id: 61 })).toEqual({ ok: true, data: { id: 61 } });
  });

  test("a lender or deal the database cannot match says so in words, never its text", async () => {
    fake.fail("rpc.package_check", failure("22023", "lender not found"));
    expect(await checkPackage(input)).toEqual({ ok: false, error: "Choose one of this client's lenders and a funding product." });
    fake.fail("rpc.package_check", failure("42501", "client not found"));
    expect(await checkPackage(input)).toEqual({ ok: false, error: "You do not have access to this client. Sign in again with MFA and retry." });
  });
});

describe("packageSubmission", () => {
  test("packages with the channel and the stacking acknowledgement as given", async () => {
    fake.ok("rpc.submission_package", 61);
    expect(await packageSubmission({ ...input, issuer: null, channel: "email", stacking_ack: true })).toEqual({ ok: true, data: { id: 61 } });
    expect(fake.one("rpc.submission_package").payload).toEqual({
      p_opportunity_id: 21, p_lender_id: 5, p_product: "Merchant cash advance", p_issuer: null, p_channel: "email", p_stacking_ack: true,
    });
  });

  test("packaging refused by the database shows the check's message", async () => {
    fake.fail("rpc.submission_package", failure("CR022", "The package check did not pass. Open the deal to see what is missing."));
    expect(await packageSubmission({ ...input, channel: "portal", stacking_ack: false })).toEqual({ ok: false, error: CODE_MESSAGES.CR022 });
  });

  test("only the portal and email channels are offered: an API submission is not a channel here", async () => {
    expect(await packageSubmission({ ...input, channel: "api" as "portal", stacking_ack: false })).toMatchObject({ ok: false, fieldErrors: { channel: "Choose the lender portal or email" } });
    expect(await packageSubmission({ ...input, channel: "portal", stacking_ack: "yes" as unknown as boolean })).toMatchObject({ ok: false, fieldErrors: { stacking_ack: expect.any(String) } });
    expect(fake.calls).toEqual([]);
  });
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
const extras = new Map(LENDERS.map((l) => [l.id, { channel: l.id === 1 ? "email" : null, hasActiveAgreement: l.hasActiveAgreement, joinHref: l.status === "prospect" ? `/clients/7/funding/programs#program-p${l.id}` : null }]));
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

  test("Package is offered only to a lender files can go to, never to a prospect or to a lender with an open submission", () => {
    const html = panel();
    expect(html).toContain(`Package for Example Capital (Demo)`);
    expect(html).not.toContain(`Package for Fourth Lender (Demo)`);
    expect(html).not.toContain(`Package for Third Lender (Demo)`); // fix round 1, M3: files can go to it, but its stated rules exclude this deal
    const open = panel([{ lender_id: 1, status: "submitted" }]);
    expect(open).not.toContain(`Package for Example Capital (Demo)`);
    expect(textOf(open)).toContain(`needs these documents: Bank statement (not checked here) ${SUBMISSION_STATUS_WORDS.submitted} 2 Stacking Lender`); // its status chip
  });

  test("the stacking line shows with an I acknowledge box; a lender's own channel is the default; no product, no package", () => {
    const html = panel();
    expect(textOf(html)).toContain("Stacking Lender (Demo) bans double funding and this file shows 1 position");
    expect(html).toContain(MATCH_WORDS.acknowledge);
    expect(html).toMatch(/checked="" value="email"/); // Example Capital's own channel is email
    expect(textOf(panel([], null))).toContain(MATCH_WORDS.noProduct);
    expect(panel([], null)).not.toContain(MATCH_WORDS.make);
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
    expect(html).not.toContain("Package for Example Capital (Demo)");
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
    expect(chosenLender(subs, lenders, [statement])).toEqual({
      lender: { id: 7, name: "Personal Lender (Demo)", max_dti_bp: 4000, min_annual_income_cents: 6_000_000 }, // the id: the soft pull it names (Task 25 carry 11)
      documents: { ready: false, missing: ["Tax return"] },
    });
    expect(chosenLender(subs, lenders, [statement, taxReturn])?.documents).toEqual({ ready: true, missing: [] });
    expect(chosenLender(subs, lenders, [statement, { ...taxReturn, status: "pending" }])?.documents).toEqual({ ready: false, missing: ["Tax return"] });
  });

  test("a lender that lists no documents leaves them not judged (null), never ready; closed submissions choose no lender", () => {
    expect(chosenLender([{ lender_id: 8, product: "Personal loan", status: "submitted" }], lenders, [])).toEqual({
      lender: { id: 8, name: "Plain Lender (Demo)", max_dti_bp: 3600, min_annual_income_cents: null },
      documents: { ready: null, missing: [] },
    });
    const closed = ["declined", "funded", "withdrawn"].map((status) => ({ lender_id: 7, product: "Personal loan", status }));
    expect(chosenLender(closed, lenders, [])).toBeNull();
    expect(chosenLender([...closed, { lender_id: 8, product: "Personal loan", status: "offer" }], lenders, [])?.lender.name).toBe("Plain Lender (Demo)");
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
    const html = render([row({ pack: { documents: [], missing: [] } })]);
    expect(html).toContain(PACKAGE_WORDS.open);
  });
});
