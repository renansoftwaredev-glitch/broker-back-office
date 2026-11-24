// Phase 3 Task 47 (spec §12.6, §13.3; task-47-brief.md, task-47-carries.md): grants that may cover the services we sell. The overlap rule,
// the disclosure read to the client (version 1, word for word), the payment basis in plain words, and the brief's services risk: code's own
// claim in section risks, naming the program's quote, vendor and related-party rules, and for a federal award the two 2 CFR sections in the
// words LIVE CHECK 16 recorded. Pure.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CFR_200_318, CFR_200_319, cites2Cfr200, DISCLOSURE_TEXT, DISCLOSURE_VERSION, EXPENSE_TYPES, mayCoverServices, namesFederalBuyingRules, PAYMENT_BASES, paymentWords,
  servicesRiskClaim,
} from "@/lib/grants/discovery/services";
import { EXPENSE_WORDS } from "@/lib/grants/program-words";
import { type BriefInputs, codeClaimFault, type Ref } from "@/lib/grants/research/brief";
import { bannedWords } from "@/lib/grants/research/claims";

describe("mayCoverServices", () => {
  it("is true when the program pays for a type we sell, false when it names none or none of ours", () => {
    expect(mayCoverServices(["website", "training"], ["crm", "website"])).toBe(true);
    expect(mayCoverServices([], ["crm"])).toBe(false);
    expect(mayCoverServices(["equipment"], ["crm", "website"])).toBe(false);
    expect(mayCoverServices(["website"], [])).toBe(false); // the list starts empty (spec §12.6)
  });

  it("reads the expense types the database checks, with words for each (20261124100142)", () => {
    const sql = readFileSync("supabase/migrations/20261124100142_grants_programs.sql", "utf8");
    const lists = [...sql.matchAll(/(?:eligible_expense_types|excluded_expense_types|service_expense_types) <@ array\[([^\]]*)\]/g)]
      .map((m) => (m[1] ?? "").split(",").map((v) => v.trim().replace(/^'|'$/g, "")));
    expect(lists).toEqual([[...EXPENSE_TYPES], [...EXPENSE_TYPES], [...EXPENSE_TYPES]]);
    expect(Object.keys(EXPENSE_WORDS)).toEqual([...EXPENSE_TYPES]);
  });
});

describe("the disclosure", () => {
  it("is version 1 of spec §12.6's paragraph, word for word, and holds no promise or odds", () => {
    expect(DISCLOSURE_VERSION).toBe(1);
    expect(DISCLOSURE_TEXT.startsWith("This grant may cover services that we sell.")).toBe(true);
    expect(DISCLOSURE_TEXT.endsWith("Our advice on whether to apply does not depend on whether you buy from us.")).toBe(true);
    expect(bannedWords(DISCLOSURE_TEXT)).toBeNull();
    const spec = readFileSync("docs/superpowers/specs/2026-11-15-grant-intelligence-phase-3-design.md", "utf8");
    expect(spec).toContain(`> "${DISCLOSURE_TEXT}"`);
  });
});

describe("paymentWords", () => {
  it("says each payment basis in plain words, reimbursement as spec §12.6 writes it", () => {
    expect(paymentWords("reimbursement")).toBe("The client pays first and is paid back later, and only if the paperwork is accepted.");
    for (const basis of PAYMENT_BASES) {
      expect(paymentWords(basis)).toMatch(/^[A-Z].+\.$/);
      expect(bannedWords(paymentWords(basis))).toBeNull();
    }
    expect(new Set(PAYMENT_BASES.map(paymentWords)).size).toBe(PAYMENT_BASES.length);
  });
});

describe("cites2Cfr200", () => {
  it("finds a citation of 2 CFR 200 in the program's documents, however it is written, and nothing else", () => {
    for (const t of ["Recipients must follow 2 CFR 200.", "under 2 CFR Part 200 (Uniform Guidance)", "see 2 C.F.R. § 200.318", "2 CFR 200.319(b) applies"]) {
      expect(cites2Cfr200(t), t).toBe(true);
    }
    for (const t of ["12 CFR 200 is not it", "2 CFR 2000", "2 CFR 180 (debarment)", "Uniform Guidance"]) expect(cites2Cfr200(t), t).toBe(false);
  });
});

// what the services risk reads of a brief's inputs, and what codeClaims passes as its cause (the research's section)
type Services = NonNullable<BriefInputs["services"]>;
const risk = (services: Services | null | undefined, cause: Ref | null = ["section", 41]) => servicesRiskClaim({ services }, cause);
const NON_FEDERAL: Services = { federal: false, quotesRequired: 3, approvedProvider: "yes" };

describe("servicesRiskClaim", () => {
  it("is none when the grant may not cover our services, or nothing creates the need", () => {
    expect(risk(null)).toBeNull();
    expect(risk(undefined)).toBeNull();
    expect(risk(NON_FEDERAL, null)).toBeNull();
  });

  it("for a federal award names 2 CFR 200.318(c)(1) and 200.319(b) in LIVE CHECK 16's words, says the client may have to buy competitively, and is for a grant professional", () => {
    const c = risk({ federal: true, quotesRequired: 3, approvedProvider: "yes" })!;
    expect(c).toMatchObject({ key: "code.risks.services", section: "risks", claim_type: "missing_evidence", origin: "code", needs: "grant_professional", computed: null });
    expect(c.text).toContain("2 CFR 200.318(c)(1)");
    expect(c.text).toContain("200.319(b)");
    expect(c.text).toContain(`"${CFR_200_318.quote}"`);
    expect(c.text).toContain(`"${CFR_200_319.quote}"`);
    expect(c.text).toContain("the client may have to buy the service competitively from someone else");
    // LIVE CHECK 16 (progress.md): the official eCFR renderer's text, read by the controller; never refetched here
    expect(CFR_200_318).toEqual({ cite: "2 CFR 200.318(c)(1)", quote: "must maintain written standards of conduct covering conflicts of interest",
      url: "https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-2?part=200&section=200.318" });
    expect(CFR_200_319).toEqual({ cite: "2 CFR 200.319(b)", quote: "must be excluded from competing on those procurements",
      url: "https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-2?part=200&section=200.319" });
    // exactly one need, named in words, and what creates it: the cause it is given (grant_claim_valid's missing_evidence rule)
    expect([c.needed_fact_key, c.needed_doc_kind]).toEqual([null, null]);
    expect(c.needed_other).toMatch(/^The client's choice of vendor/);
    expect(c.refs).toEqual([{ kind: "section", id: 41, quote: null }]);
    expect(risk(NON_FEDERAL, ["profile_item", 31])!.refs).toEqual([{ kind: "profile_item", id: 31, quote: null }]);
  });

  it("for a program whose documents do not cite 2 CFR 200 names only the program's quote, vendor and related-party rules", () => {
    const c = risk(NON_FEDERAL)!;
    expect(c).toMatchObject({ section: "risks", claim_type: "missing_evidence", origin: "code" });
    expect(c.needs).toBeUndefined(); // a client item, like any other risk (needsFor: none)
    expect(c.text).not.toContain("CFR");
    expect(c.text).not.toContain("competitively");
    expect(c.text).toContain("3 competing quotes");
    expect(c.text).toContain("approved list");
    expect(c.text).toContain("related-party");
  });

  it("states each rule as the program's details record it, and fits the save's word rules in every case", () => {
    const words = (quotesRequired: number | null, approvedProvider: "yes" | "no" | "not_stated", federal = false) => risk({ federal, quotesRequired, approvedProvider })!;
    // fix round 1 (M-2): a blank count is not recorded, never stated by the program
    expect(words(null, "not_stated").text).toContain("No number of competing quotes is recorded for the program.");
    expect(words(0, "no").text).toContain("requires no competing quotes");
    expect(words(1, "no").text).toContain("1 competing quote.");
    expect(words(2, "no").text).toContain("does not limit which vendors");
    expect(words(2, "not_stated").text).toContain("does not say if it has an approved vendor list");
    for (const federal of [false, true]) {
      for (const q of [null, 0, 1, 12, 100]) {
        for (const p of ["yes", "no", "not_stated"] as const) expect(codeClaimFault([words(q, p, federal)]), `${federal} ${q} ${p}`).toBeNull();
      }
    }
  });

  it("names its federal variant, whose two CFR sections the claim row links, and nothing else (fix round 1, M-1)", () => {
    const federal = risk({ ...NON_FEDERAL, federal: true })!;
    expect(namesFederalBuyingRules(federal)).toBe(true);
    expect(namesFederalBuyingRules(risk(NON_FEDERAL)!)).toBe(false);
    expect(namesFederalBuyingRules({ ...federal, origin: "model" })).toBe(false);
    expect(namesFederalBuyingRules({ ...federal, section: "budget" })).toBe(false);
  });
});
