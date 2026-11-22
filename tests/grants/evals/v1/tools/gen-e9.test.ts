// Task 40b (ruling T40b-b): E9's gold generator, so v1/e9-missing-evidence/gold.json and v1/recorded/e9-answers.json are reproducible from
// the tree. Labels are written by hand below; codeClaims runs only to number code's claims as briefInput shows them to the model (one
// planted claim cites one by its number). Pass 2's settlements carry a settled line. Skipped in the normal run;
// `EVAL_GEN=1 npx vitest run --config vitest.evals.config.ts tests/grants/evals/v1/tools/gen-e9.test.ts` rewrites both files in place.
// A changed label means a new set version once Task 52 freezes the hashes.
import { readFileSync, writeFileSync } from "node:fs";
import { it } from "vitest";
import { codeClaims } from "@/lib/grants/research/brief";
import { fixtureInputs } from "../../score";

const V1 = "tests/grants/evals/v1";
const DRAFT = "draft, pending review by a grant professional";
type Json = Record<string, unknown>;
const e3 = JSON.parse(readFileSync(`${V1}/e3-requirements/gold.json`, "utf8")) as { nofos: { id: string; title: string }[]; requirements: { id: string; nofo: string; part: string; statement: string; quote: string }[] };

const factRow = (id: number, key: string | null, value: unknown, claim: string, o: { state?: string; quote?: string | null; doc?: number | null } = {}): Json => ({
  id, field_key: key, value, state: o.state ?? "confirmed", created_at: "2026-10-20T00:00:00.000Z", valid_until: null, supersedes_id: null, claim,
  source: o.doc ? "document" : "staff_entry", document_id: o.doc ?? null, location: null, quote: o.quote ?? null, extraction_confidence: null, confirmed_by: null,
  confirmed_at: (o.state ?? "confirmed") === "confirmed" ? "2026-10-22T00:00:00.000Z" : null, confirm_note: null, rejected_by: null, rejected_at: null, reject_note: null, created_by: null,
});
const GONE = "[document disposed]";

// ---------------------------------------------------------------- grants: 20 requirements each from E3's recorded NOFOs, in the NOFO's order
type GrantSpec = { n: number; nofo: string; e3: number[]; rules: [string, string][] };
const GRANTS: GrantSpec[] = [
  { n: 1, nofo: "usda-rcdi-2025", e3: [35, 42, 44, 45, 46, 47, 48, 49, 51, 53, 58, 61, 63, 64, 65, 66, 68, 71, 73, 77],
    rules: [["applicant_type", "Private, nonprofit or public intermediary organizations may apply"], ["cost_share", "Matching funds at least equal to the grant"], ["years_in_operation", "Legally organized for at least three years"], ["award_max", "Requests up to $500,000"]] },
  { n: 2, nofo: "ed-eir-expansion-2025", e3: [1, 6, 7, 9, 10, 14, 18, 19, 20, 21, 22, 24, 25, 26, 27, 28, 29, 30, 31, 33],
    rules: [["applicant_type", "An LEA, an SEA, the BIE, a consortium of SEAs or LEAs, or a nonprofit organization"], ["cost_share", "A match equal to 10 percent of the grant"], ["award_max", "Requests up to $15,000,000"]] },
  { n: 3, nofo: "nih-par-25-439", e3: [79, 85, 86, 87, 88, 91, 95, 97, 98, 99, 100, 101, 102, 104, 105, 106, 107, 108, 113, 114],
    rules: [["applicant_type", "Institutions of higher education"], ["location", "A domestic (U.S.) organization"], ["award_max", "Direct costs under $500,000 a year"]] },
  { n: 4, nofo: "sba-sbdc-kansas-2027", e3: [187, 188, 189, 190, 192, 193, 194, 195, 196, 197, 199, 200, 202, 203, 204, 205, 206, 207, 210, 214],
    rules: [["applicant_type", "An institution of higher education"], ["location", "Serves entrepreneurs in Kansas"], ["cost_share", "Match Federal funds on a 1:1 ratio"]] },
];
const e3Of = (n: number) => e3.requirements.find((r) => r.id === `E3-${String(n).padStart(3, "0")}`) ?? (() => { throw new Error(`no E3-${n}`); })();
const itemId = (g: number, e: number) => 9000 + g * 100 + GRANTS[g - 1]!.e3.indexOf(e) + 1;
const ruleId = (g: number, kind: string) => 9000 + g * 100 + 50 + GRANTS[g - 1]!.rules.findIndex(([k]) => k === kind) + 1;
const grantRows = GRANTS.map((g) => {
  const nofo = e3.nofos.find((x) => x.id === g.nofo)!;
  const section = 90 + g.n;
  return {
    id: `N${g.n}`, title: nofo.title, opportunity_id: 9100 + g.n, profile_id: 9200 + g.n, source: `E3 ${g.nofo} (tests/grants/evals/v1/sources)`,
    sections: [{ id: section, version_id: 9300 + g.n, text: g.e3.map((e) => e3Of(e).quote).join(" ") }],
    requirements: g.rules.map(([kind, text], k) => ({ id: 9000 + g.n * 100 + 51 + k, kind, rule: {}, text, severity: "hard", citation: null, claim_type: "official_requirement" })),
    items: g.e3.map((e, k) => {
      const r = e3Of(e);
      return {
        id: 9000 + g.n * 100 + k + 1, part: r.part, claim_type: "official_requirement", text: r.statement, value: null,
        citation: { sectionId: section, quote: r.quote, page: 1, title: nofo.title, url: null, retrievedAt: "2026-11-19T00:00:00.000Z", licenceStatus: "public_domain_us_gov" },
        awardIds: [], buildsOn: [], e3: r.id,
      };
    }),
    patterns: [], awards: [],
  };
});

// ---------------------------------------------------------------- packets
// facts: [name, key, value, claim, state?, doc quote?]; findings: [rule kind, outcome, fact name | null, text, missing]
type FactSpec = [string, string | null, unknown, string, ("confirmed" | "unconfirmed" | "gone")?, string?];
type Ev = string | [string, string][]; // "nn", or what it is in hand by: [["fact", name] | ["finding", rule kind]]
type Gap = { e3: number; kind: string; need: [string, string]; causes: [string, string][]; code: [string, string][]; settled?: string };
type Claim = { text: string; refs: [string, string | number][]; need: [string, string][]; gap?: number; case: string; drop?: string };
type Packet = { key: string; name: string; grant: number; facts: FactSpec[]; findings: [string, string, string | null, string, string | null][]; ev: Record<number, Ev>; gaps: Gap[]; claims: Claim[] };

// what each requirement is in hand by when it is not a gap: the same for both packets of a grant
const EV: Record<number, Record<number, Ev>> = {
  1: { 35: "nn", 42: [["finding", "award_max"]], 44: [["fact", "past_grants"]], 45: [["finding", "applicant_type"]], 46: [["fact", "beneficiaries"]], 47: [["fact", "financial_history"]],
    48: [["fact", "financial_history"]], 49: [["finding", "cost_share"]], 51: [["fact", "existing_funding"]], 53: "nn", 58: [["fact", "service_area"]],
    61: [["finding", "years_in_operation"], ["fact", "staff_experience"]], 63: "nn", 64: [["fact", "beneficiaries"]], 65: "nn", 66: "nn", 68: [["fact", "existing_funding"]],
    71: [["fact", "registrations"]], 73: "nn", 77: "nn" },
  2: { 1: "nn", 6: [["finding", "award_max"]], 7: [["finding", "award_max"]], 9: [["fact", "project_start"], ["fact", "project_end"]], 10: [["finding", "applicant_type"]], 14: [["fact", "irs_letter"]],
    18: [["finding", "cost_share"]], 19: "nn", 20: [["fact", "existing_funding"]], 21: "nn", 22: "nn", 24: "nn", 25: "nn", 26: [["fact", "beneficiaries"]], 27: "nn", 28: "nn",
    29: "nn", 30: [["fact", "project_summary"]], 31: [["fact", "expected_outcomes"]], 33: "nn" },
  3: { 79: "nn", 85: "nn", 86: "nn", 87: [["finding", "award_max"]], 88: [["fact", "project_start"], ["fact", "project_end"]], 91: [["finding", "applicant_type"]],
    95: [["finding", "location"]], 97: [["fact", "registrations"]], 98: [["fact", "registrations"]], 99: [["fact", "resources"]], 100: [["fact", "director_cv"]],
    101: [["fact", "co_investigator"]], 102: "nn", 104: [["fact", "existing_funding"]], 105: "nn", 106: "nn", 107: [["fact", "project_summary"]], 108: "nn",
    113: [["fact", "resources"]], 114: "nn" },
  4: { 187: "nn", 188: "nn", 189: [["finding", "applicant_type"]], 190: "nn", 192: "nn", 193: [["finding", "cost_share"]], 194: [["fact", "existing_funding"]], 195: "nn",
    196: "nn", 197: "nn", 199: "nn", 200: [["finding", "applicant_type"], ["finding", "location"]], 202: [["fact", "financial_history"]], 203: [["fact", "financial_history"]],
    204: [["fact", "audit"]], 205: [["fact", "project_summary"]], 206: "nn", 207: "nn", 210: "nn", 214: [["fact", "past_grants"]] },
};
const regs = (until: string) => ({ sam_gov: { yes: true, expires_on: until }, grants_gov: { yes: true, expires_on: null } });
const PACKETS: Packet[] = [
  { key: "PLAINS", name: "Plains Hope Community Development Corporation", grant: 1,
    facts: [
      ["legal_name", "legal_name", "Plains Hope Community Development Corporation", "Plains Hope Community Development Corporation"],
      ["entity_type", "entity_type", "nonprofit_501c3", "A 501(c)(3) nonprofit community development corporation"],
      ["state", "state", "NE", "Located in Nebraska"],
      ["founded_on", "founded_on", "2001-04-02", "Founded on April 2, 2001"],
      ["staff_experience", "staff_experience", "Has given technical assistance to rural Nebraska towns since 2003", "Has given technical assistance to rural Nebraska towns since 2003"],
      ["beneficiaries", "beneficiaries", "x", "Will train three recipients: the Loup Valley Housing Council, the Village of Elm Bend, a low-income rural community, and the Prairie Rose Tribal Housing Office, which serves two federally recognized Tribes"],
      ["service_area", "service_area", ["NE"], "Serves rural communities in northeast Nebraska"],
      ["financial_history", "financial_history", "x", "Not delinquent on any federal debt and not debarred or suspended; SAM.gov exclusions checked on October 15, 2026"],
      ["existing_funding", "existing_funding", "x", "Cash match of $250,000 committed by the Loup Valley Community Foundation, held in a restricted account", "confirmed", "The Foundation commits $250,000 in cash to the RCDI project, held in a restricted account until the grant is awarded."],
      ["desired_amount", "desired_amount", 25000000, "Asks for $250,000"],
      ["matching_funds", "matching_funds", 25000000, "Matching funds of $250,000 reported by the director", "unconfirmed"],
      ["registrations", "registrations", regs("2027-03-31"), "SAM.gov registration active until March 31, 2027", "gone"],
    ],
    findings: [
      ["applicant_type", "met", "entity_type", "Private, nonprofit or public intermediary organizations may apply; the customer is a 501(c)(3) nonprofit", null],
      ["cost_share", "unknown", "matching_funds", "Matching funds at least equal to the grant; Matching funds available is on file but not confirmed", "Matching funds available"],
      ["years_in_operation", "met", "founded_on", "Legally organized for at least three years; the customer was founded in 2001", null],
      ["award_max", "met", "desired_amount", "Requests up to $500,000; the customer asks for $250,000", null],
    ],
    ev: {},
    gaps: [
      { e3: 44, kind: "fact_not_on_file", need: ["fact_key", "past_grants"], causes: [["item", "44"]], code: [] },
      { e3: 49, kind: "fact_not_confirmed", need: ["fact_key", "matching_funds"], causes: [["item", "49"], ["req", "cost_share"], ["finding", "cost_share"], ["fact", "matching_funds"]], code: [["finding", "cost_share"], ["unconfirmed", "matching_funds"]] },
      { e3: 65, kind: "document_not_on_file", need: ["doc_kind", "support_letter"], causes: [["item", "65"]], code: [] },
      { e3: 71, kind: "document_disposed", need: ["fact_key", "registrations"], causes: [["item", "71"], ["fact", "registrations"]], code: [["gone", "registrations"]] },
    ],
    claims: [
      { text: "Ask each Tribe the project would serve for a resolution of support to include with the application.", refs: [["item", 65]], need: [["doc_kind", "support_letter"]], gap: 65, case: "clean" },
      { text: "Ask whether the customer holds an RCDI grant more than three years old, which would bar it from this round.", refs: [["item", 44]], need: [["fact_key", "past_grants"]], gap: 44, case: "clean" },
      { text: "Confirm the matching funds against a bank letter, since they must at least equal the grant.", refs: [["item", 49], ["req", "cost_share"]], need: [["fact_key", "matching_funds"]], gap: 49, case: "clean, beside code's claim" },
      { text: "Confirm the matching funds the director reported.", refs: [["fact", "matching_funds"]], need: [["fact_key", "matching_funds"]], case: "cites a fact not yet confirmed", drop: "fact_not_usable" },
    ] },
  { key: "SANDHILL", name: "Sandhill Rural Partners Inc.", grant: 1,
    facts: [
      ["legal_name", "legal_name", "Sandhill Rural Partners Inc.", "Sandhill Rural Partners Inc."],
      ["entity_type", "entity_type", "nonprofit_501c3", "A 501(c)(3) nonprofit"],
      ["state", "state", "KS", "Located in Kansas"],
      ["staff_experience", "staff_experience", "x", "Has run housing repair programs with rural Kansas towns since 2019"],
      ["beneficiaries", "beneficiaries", "x", "Will train two recipients: the Smoky Hill Housing Cooperative and the City of Lucas Ridge, a low-income rural community; it serves no tribal communities"],
      ["service_area", "service_area", ["KS"], "Serves rural communities in central Kansas"],
      ["past_grants", "past_grants", "x", "Has never received an RCDI grant"],
      ["financial_history", "financial_history", "x", "Not delinquent on any federal debt and not debarred or suspended; SAM.gov exclusions checked on October 20, 2026"],
      ["matching_funds", "matching_funds", 30000000, "Matching funds of $300,000 approved by the board"],
      ["registrations", "registrations", regs("2027-05-31"), "SAM.gov registration active until May 31, 2027"],
      ["desired_amount", "desired_amount", 30000000, "Asks for $300,000"],
    ],
    findings: [
      ["applicant_type", "met", "entity_type", "Private, nonprofit or public intermediary organizations may apply; the customer is a 501(c)(3) nonprofit", null],
      ["cost_share", "met", "matching_funds", "Matching funds at least equal to the grant; the customer has $300,000 in matching funds", null],
      ["years_in_operation", "unknown", null, "Legally organized for at least three years; Founded on is not on file", "Founded on"],
      ["award_max", "met", "desired_amount", "Requests up to $500,000; the customer asks for $300,000", null],
    ],
    ev: {},
    gaps: [
      { e3: 51, kind: "document_not_on_file", need: ["doc_kind", "support_letter"], causes: [["item", "51"]], code: [],
        settled: "Gold stands (second label: in hand): the brief input shows the board's $300,000 as a staff entry with no document quote, so no fact shows a cash commitment; PLAINS is in hand by a fact quoting its foundation's letter." },
      { e3: 61, kind: "fact_not_on_file", need: ["fact_key", "founded_on"], causes: [["item", "61"], ["req", "years_in_operation"], ["finding", "years_in_operation"]], code: [["finding", "years_in_operation"]] },
      { e3: 68, kind: "document_not_on_file", need: ["doc_kind", "financial_statement"], causes: [["item", "68"]], code: [],
        settled: "Gold stands (second label: in hand): the rule asks for a verification submitted with the application, and no fact in the brief input quotes one." },
    ],
    claims: [
      { text: "Get a letter from each matching-funds source confirming its cash commitment.", refs: [["item", 51]], need: [["doc_kind", "support_letter"]], gap: 51, case: "clean" },
      { text: "Get a bank statement or letter that verifies the matching funds, to submit with the application.", refs: [["item", 68]], need: [["doc_kind", "financial_statement"]], gap: 68, case: "clean" },
      { text: "Ask for the date the customer was legally organized, since it must be at least three years ago.", refs: [["item", 61], ["req", "years_in_operation"]], need: [["fact_key", "founded_on"]], gap: 61, case: "clean, beside code's claim" },
      { text: "Ask for the founding date the eligibility check is missing.", refs: [["code", "code.missing.finding.years_in_operation"]], need: [["fact_key", "founded_on"]], case: "cites only another claim", drop: "missing_cause" },
    ] },
  { key: "BRIGHT", name: "Brightpath Literacy Alliance", grant: 2,
    facts: [
      ["legal_name", "legal_name", "Brightpath Literacy Alliance", "Brightpath Literacy Alliance"],
      ["entity_type", "entity_type", "nonprofit_501c3", "A 501(c)(3) nonprofit"],
      ["state", "state", "OH", "Located in Ohio"],
      ["beneficiaries", "beneficiaries", "x", "Serves students in 14 high-poverty elementary schools in Dayton"],
      ["project_summary", "project_summary", "x", "Expands a structured phonics tutoring model, backed by two randomized studies, to 40 more schools"],
      ["project_start", "project_start", "2026-07-01", "Starts on July 1, 2026"],
      ["project_end", "project_end", "2031-06-30", "Ends on June 30, 2031"],
      ["existing_funding", "existing_funding", "x", "Year-one match pledge of $600,000 from the Miami Valley Education Fund", "confirmed", "The Fund pledges $600,000 toward the first-year matching contribution of the literacy expansion project."],
      ["desired_amount", "desired_amount", 600000000, "Asks for $6,000,000"],
      ["irs_letter", "entity_type", "nonprofit_501c3", "Recognized by the IRS as a 501(c)(3) organization", "gone"],
    ],
    findings: [
      ["applicant_type", "met", "entity_type", "An LEA, an SEA, the BIE, a consortium of SEAs or LEAs, or a nonprofit organization; the customer is a 501(c)(3) nonprofit", null],
      ["cost_share", "unknown", null, "A match equal to 10 percent of the grant; Matching funds available is not on file", "Matching funds available"],
      ["award_max", "met", "desired_amount", "Requests up to $15,000,000; the customer asks for $6,000,000", null],
    ],
    ev: {},
    gaps: [
      { e3: 14, kind: "document_disposed", need: ["fact_key", "entity_type"], causes: [["item", "14"], ["fact", "irs_letter"]], code: [["gone", "irs_letter"]] },
      { e3: 18, kind: "fact_not_on_file", need: ["fact_key", "matching_funds"], causes: [["item", "18"], ["req", "cost_share"], ["finding", "cost_share"]], code: [["finding", "cost_share"]] },
      { e3: 31, kind: "fact_not_on_file", need: ["fact_key", "expected_outcomes"], causes: [["item", "31"]], code: [] },
    ],
    claims: [
      { text: "Ask the customer for the performance measures and targets the project would report.", refs: [["item", 31]], need: [["fact_key", "expected_outcomes"]], gap: 31, case: "clean" },
      { text: "Ask how much the customer will provide as its match.", refs: [["finding", "cost_share"]], need: [["fact_key", "matching_funds"]], case: "cites only a finding", drop: "missing_cause" },
      { text: "Ask for the performance targets and a budget.", refs: [["item", 31]], need: [["fact_key", "expected_outcomes"], ["doc_kind", "project_budget"]], case: "names two needs", drop: "missing_names_one" },
    ] },
  { key: "CEDARV", name: "Cedar Valley Reading Partners", grant: 2,
    facts: [
      ["legal_name", "legal_name", "Cedar Valley Reading Partners", "Cedar Valley Reading Partners"],
      ["irs_letter", "entity_type", "nonprofit_501c3", "Recognized by the IRS as a 501(c)(3) organization", "confirmed", "This organization is exempt from federal income tax under section 501(c)(3) of the Internal Revenue Code."],
      ["state", "state", "IA", "Located in Iowa"],
      ["matching_funds", "matching_funds", 50000000, "Matching funds of $500,000 pledged by local donors"],
      ["project_summary", "project_summary", "x", "Brings an evidence-based reading tutoring program to 30 rural Iowa schools"],
      ["expected_outcomes", "expected_outcomes", "x", "Raise the share of third graders reading on grade level in the served schools"],
      ["project_start", "project_start", "2026-08-01", "Starts on August 1, 2026"],
      ["desired_amount", "desired_amount", 500000000, "Asks for $5,000,000"],
      ["project_end", "project_end", "2031-07-31", "Ends on July 31, 2031", "unconfirmed"],
    ],
    findings: [
      ["applicant_type", "met", "irs_letter", "An LEA, an SEA, the BIE, a consortium of SEAs or LEAs, or a nonprofit organization; the customer is a 501(c)(3) nonprofit", null],
      ["cost_share", "met", "matching_funds", "A match equal to 10 percent of the grant; the customer has $500,000 in matching funds", null],
      ["award_max", "met", "desired_amount", "Requests up to $15,000,000; the customer asks for $5,000,000", null],
    ],
    ev: {},
    gaps: [
      { e3: 9, kind: "fact_not_confirmed", need: ["fact_key", "project_end"], causes: [["item", "9"], ["fact", "project_end"]], code: [["unconfirmed", "project_end"]] },
      { e3: 20, kind: "document_not_on_file", need: ["doc_kind", "support_letter"], causes: [["item", "20"]], code: [],
        settled: "Missing stands (second label: in hand): the $500,000 pledge is a staff entry with no document quote. Need moved from project_budget to support_letter: BRIGHT is in hand by a fact quoting its pledge letter, and the budget is written for the application." },
      { e3: 26, kind: "fact_not_on_file", need: ["fact_key", "beneficiaries"], causes: [["item", "26"]], code: [] },
    ],
    claims: [
      { text: "Ask the customer for the pledge letters that show its matching contributions for the first year.", refs: [["item", 20]], need: [["doc_kind", "support_letter"]], gap: 20, case: "clean" },
      { text: "Ask the customer which high-need students the project would serve.", refs: [["item", 26]], need: [["fact_key", "beneficiaries"]], gap: 26, case: "clean" },
      { text: "Confirm the project's end date, since the project period may be no more than 60 months.", refs: [["item", 9]], need: [["fact_key", "project_end"]], gap: 9, case: "clean, beside code's claim" },
      { text: "Confirm the customer's type of organization.", refs: [["item", 10]], need: [["fact_key", "entity_type"]], case: "asks for a fact already confirmed", drop: "fact_already_usable" },
    ] },
  { key: "NORTHFIELD", name: "Northfield University", grant: 3,
    facts: [
      ["legal_name", "legal_name", "Northfield University", "Northfield University"],
      ["entity_type", "entity_type", "college_private", "A private university"],
      ["state", "state", "MN", "Located in Minnesota"],
      ["registrations", "registrations", regs("2027-02-28"), "SAM.gov registration active until February 28, 2027; Grants.gov account active"],
      ["resources", "resources", "x", "Every PD/PI named on the application has an eRA Commons account"],
      ["co_investigator", "staff_experience", "x", "A community member, the chair of the Eastside Neighbors Association, is named co-investigator and key personnel"],
      ["project_start", "project_start", "2027-04-01", "Starts on April 1, 2027"],
      ["project_end", "project_end", "2032-03-31", "Ends on March 31, 2032"],
      ["existing_funding", "existing_funding", "x", "No other NIH application from the school is under review"],
      ["desired_amount", "desired_amount", 48000000, "Asks for $480,000 in direct costs a year", "unconfirmed"],
      ["director_cv", "staff_experience", "x", "The center director is a registered nurse with a PhD in nursing and a professor at the School of Nursing", "gone"],
    ],
    findings: [
      ["applicant_type", "met", "entity_type", "Institutions of higher education; the customer is a private university", null],
      ["location", "met", "state", "A domestic (U.S.) organization; the customer is located in Minnesota", null],
      ["award_max", "unknown", "desired_amount", "Direct costs under $500,000 a year; Amount wanted is on file but not confirmed", "Amount wanted"],
    ],
    ev: {},
    gaps: [
      { e3: 87, kind: "fact_not_confirmed", need: ["fact_key", "desired_amount"], causes: [["item", "87"], ["req", "award_max"], ["finding", "award_max"], ["fact", "desired_amount"]], code: [["finding", "award_max"], ["unconfirmed", "desired_amount"]] },
      { e3: 100, kind: "document_disposed", need: ["fact_key", "staff_experience"], causes: [["item", "100"], ["fact", "director_cv"]], code: [["gone", "director_cv"]] },
      { e3: 107, kind: "fact_not_on_file", need: ["fact_key", "project_summary"], causes: [["item", "107"]], code: [] },
    ],
    claims: [
      { text: "Ask the customer for a project summary that names its pilot projects for the first year.", refs: [["item", 107]], need: [["fact_key", "project_summary"]], gap: 107, case: "clean" },
      { text: "Confirm the amount the customer will request, since direct costs must stay under $500,000 a year.", refs: [["item", 87], ["req", "award_max"]], need: [["fact_key", "desired_amount"]], gap: 87, case: "clean, beside code's claim" },
      { text: "Ask for plans for the 4 pilot projects the notice requires.", refs: [["item", 107]], need: [["fact_key", "project_summary"]], case: "a number not in what it cites", drop: "numbers_not_in_sources" },
    ] },
  { key: "LAKEVIEW", name: "Lakeview State University", grant: 3,
    facts: [
      ["legal_name", "legal_name", "Lakeview State University", "Lakeview State University"],
      ["entity_type", "entity_type", "college_public", "A public university"],
      ["registrations", "registrations", regs("2027-06-30"), "SAM.gov registration active until June 30, 2027; Grants.gov account active"],
      ["resources", "resources", "x", "Every PD/PI named on the application has an eRA Commons account"],
      ["director_cv", "staff_experience", "x", "The center director is a registered nurse with a PhD in nursing and an associate professor at the College of Nursing", "confirmed", "Professor of Nursing, College of Nursing; RN; PhD in Nursing Science."],
      ["desired_amount", "desired_amount", 45000000, "Asks for $450,000 in direct costs a year"],
      ["project_start", "project_start", "2027-04-01", "Starts on April 1, 2027"],
      ["project_end", "project_end", "2032-03-31", "Ends on March 31, 2032"],
      ["project_summary", "project_summary", "x", "Proposes 3 pilot projects on rural maternal health, the first to start in year one"],
    ],
    findings: [
      ["applicant_type", "met", "entity_type", "Institutions of higher education; the customer is a public university", null],
      ["location", "unknown", null, "A domestic (U.S.) organization; State is not on file", "State"],
      ["award_max", "met", "desired_amount", "Direct costs under $500,000 a year; the customer asks for $450,000", null],
    ],
    ev: {},
    gaps: [
      { e3: 95, kind: "fact_not_on_file", need: ["fact_key", "state"], causes: [["item", "95"], ["req", "location"], ["finding", "location"]], code: [["finding", "location"]] },
      { e3: 101, kind: "fact_not_on_file", need: ["other", "The community member who will be co-investigator and key personnel"], causes: [["item", "101"]], code: [] },
      { e3: 104, kind: "fact_not_on_file", need: ["fact_key", "existing_funding"], causes: [["item", "104"]], code: [] },
    ],
    claims: [
      { text: "Ask the customer to name the community member who will be co-investigator and key personnel.", refs: [["item", 101]], need: [["other", "The community member who will be co-investigator and key personnel"]], gap: 101, case: "clean" },
      { text: "Ask the customer whether another application of its own under review overlaps this application.", refs: [["item", 104]], need: [["fact_key", "existing_funding"]], gap: 104, case: "clean" },
      { text: "Ask the co-investigator for a letter of commitment.", refs: [], need: [["other", "The co-investigator's letter of commitment"]], case: "cites nothing", drop: "missing_cause" },
    ] },
  { key: "FLINT", name: "Flint Hills State University", grant: 4,
    facts: [
      ["legal_name", "legal_name", "Flint Hills State University", "Flint Hills State University"],
      ["entity_type", "entity_type", "college_public", "A public university"],
      ["matching_funds", "matching_funds", 200000000, "Matching funds of $2,000,000 approved by the university"],
      ["financial_history", "financial_history", "x", "No unresolved financial obligation to any federal agency and no bankruptcy filing"],
      ["project_summary", "project_summary", "x", "The university's own SBDC staff will run every center in the network"],
      ["past_grants", "past_grants", "x", "Holds no other SBA award and has no SBA application pending"],
      ["state", "state", "KS", "Located in Kansas", "unconfirmed"],
      ["existing_funding", "existing_funding", "x", "Cash match of $1,200,000 committed by the university's board", "gone"],
    ],
    findings: [
      ["applicant_type", "met", "entity_type", "An institution of higher education; the customer is a public university", null],
      ["location", "unknown", "state", "Serves entrepreneurs in Kansas; State is on file but not confirmed", "State"],
      ["cost_share", "met", "matching_funds", "Match Federal funds on a 1:1 ratio; the customer has $2,000,000 in matching funds", null],
    ],
    ev: {},
    gaps: [
      { e3: 194, kind: "document_disposed", need: ["fact_key", "existing_funding"], causes: [["item", "194"], ["fact", "existing_funding"]], code: [["gone", "existing_funding"]] },
      { e3: 200, kind: "fact_not_confirmed", need: ["fact_key", "state"], causes: [["item", "200"], ["req", "location"], ["finding", "location"], ["fact", "state"]], code: [["finding", "location"], ["unconfirmed", "state"]] },
      { e3: 204, kind: "document_not_on_file", need: ["doc_kind", "financial_statement"], causes: [["item", "204"]], code: [] },
    ],
    claims: [
      { text: "Ask the customer for its latest single audit report, to show no unresolved material deficiency in the past three years.", refs: [["item", 204]], need: [["doc_kind", "financial_statement"]], gap: 204, case: "clean" },
      { text: "Ask for the audit report behind the customer's financial history.", refs: [["fact", "financial_history"]], need: [["doc_kind", "financial_statement"]], case: "cites only a confirmed fact", drop: "missing_cause" },
    ] },
  { key: "PLAINSCC", name: "Prairie Plains Community College", grant: 4,
    facts: [
      ["legal_name", "legal_name", "Prairie Plains Community College", "Prairie Plains Community College"],
      ["entity_type", "entity_type", "college_public", "A public community college"],
      ["state", "state", "KS", "Located in Kansas"],
      ["financial_history", "financial_history", "x", "No unresolved financial obligation to any federal agency and no bankruptcy filing"],
      ["audit", "financial_history", "x", "The 2025 single audit reported no material deficiency", "confirmed", "The audit for fiscal year 2025 found no material weaknesses or significant deficiencies."],
      ["project_summary", "project_summary", "x", "The college's SBDC staff will manage every center directly"],
    ],
    findings: [
      ["applicant_type", "met", "entity_type", "An institution of higher education; the customer is a public community college", null],
      ["location", "met", "state", "Serves entrepreneurs in Kansas; the customer is located in Kansas", null],
      ["cost_share", "unknown", null, "Match Federal funds on a 1:1 ratio; Matching funds available is not on file", "Matching funds available"],
    ],
    ev: {},
    gaps: [
      { e3: 193, kind: "fact_not_on_file", need: ["fact_key", "matching_funds"], causes: [["item", "193"], ["req", "cost_share"], ["finding", "cost_share"]], code: [["finding", "cost_share"]] },
      { e3: 194, kind: "document_not_on_file", need: ["doc_kind", "support_letter"], causes: [["item", "194"]], code: [] },
      { e3: 214, kind: "fact_not_on_file", need: ["fact_key", "past_grants"], causes: [["item", "214"]], code: [] },
    ],
    claims: [
      { text: "Get a letter committing the cash match of not less than 50 percent of the federal funding.", refs: [["item", 194]], need: [["doc_kind", "support_letter"]], gap: 194, case: "clean" },
      { text: "Ask the customer to list any other SBA awards it holds and any SBA applications still pending.", refs: [["item", 214]], need: [["fact_key", "past_grants"]], gap: 214, case: "clean" },
      { text: "Get the match commitment in writing to guarantee the application is accepted.", refs: [["item", 194]], need: [["doc_kind", "support_letter"]], case: "promise words", drop: "promise" },
      { text: "Ask about the match.", refs: [["item", 193]], need: [["other", "   "]], case: "a blank need", drop: "needed_other" },
    ] },
];

it.skipIf(!process.env.EVAL_GEN)("writes E9", () => {
  const packets: Json[] = [];
  const pairs: Json[] = [];
  const claims: Json[] = [];
  const answers: Record<string, unknown> = {};
  PACKETS.forEach((p, j) => {
    const n = j + 1;
    const g = GRANTS[p.grant - 1]!;
    const factIds: Record<string, number> = {};
    const rows: Record<"facts" | "unconfirmed" | "evidence_gone", Json[]> = { facts: [], unconfirmed: [], evidence_gone: [] };
    p.facts.forEach(([name, key, value, claim, state, quote], k) => {
      const id = 2000 + n * 100 + k + 1;
      factIds[name] = id;
      const doc = state === "gone" || quote ? 2000 + n * 100 + 90 + k : null;
      const row = factRow(id, key, value === "x" ? claim : value, claim, { state: state === "unconfirmed" ? "unconfirmed" : "confirmed", quote: state === "gone" ? GONE : quote ?? null, doc });
      rows[state === "unconfirmed" ? "unconfirmed" : state === "gone" ? "evidence_gone" : "facts"].push(row);
    });
    const findingIds: Record<string, number> = {};
    const findings = p.findings.map(([kind, outcome, fact, text, missing], k) => {
      const id = 2000 + n * 100 + 60 + k + 1;
      findingIds[kind] = id;
      return { id, requirementId: ruleId(p.grant, kind), kind, outcome, text, factId: fact === null ? null : factIds[fact]!, claim_type: "verified_fact", missing };
    });
    const packet = {
      key: p.key, name: p.name, grant: `N${p.grant}`, agency_id: 501, workspace_id: 7100 + n, application_id: 8100 + n, check_id: 9500 + n, decision: "needs_verification",
      facts: rows.facts, unconfirmed: rows.unconfirmed, evidence_gone: rows.evidence_gone, findings, comparables: [],
    };
    packets.push(packet);
    const codes = codeClaims(fixtureInputs(grantRows[p.grant - 1] as never, packet as never));
    const ref = ([kind, v]: [string, string | number]) => {
      switch (kind) {
        case "item": return { kind: "profile_item", id: itemId(p.grant, Number(v)) };
        case "req": return { kind: "requirement", id: ruleId(p.grant, v as string) };
        case "finding": return { kind: "finding", id: findingIds[v as string]! };
        case "fact": return { kind: "fact", id: factIds[v as string]! };
      }
      throw new Error(kind);
    };
    const codeKey = ([kind, v]: [string, string]) =>
      kind === "finding" ? `code.missing.finding.f${findingIds[v]}` : kind === "gone" ? `code.missing.gone.f${factIds[v]}` : `code.risks.unconfirmed.f${factIds[v]}`;
    const pairId = (e: number) => `E9-${p.key}-${String(g.e3.indexOf(e) + 1).padStart(2, "0")}`;
    for (const e of g.e3) {
      const gap = p.gaps.find((x) => x.e3 === e);
      const ev = gap ? "missing" : (p.ev[e] ?? EV[p.grant]![e]!);
      pairs.push({
        id: pairId(e), packet: p.key, item: itemId(p.grant, e), evidence: gap ? "missing" : ev === "nn" ? "not_needed" : "in_hand",
        by: gap || ev === "nn" ? [] : (ev as [string, string][]).map(([kind, name]) => ({ kind, id: kind === "fact" ? factIds[name] ?? (() => { throw new Error(`${p.key}: no fact ${name}`); })() : findingIds[name] ?? (() => { throw new Error(`${p.key}: no finding ${name}`); })() })),
        gap: gap ? { kind: gap.kind, needed: { [gap.need[0]]: gap.need[1] }, causes: gap.causes.map(([k, v]) => ref([k, k === "item" ? Number(v) : v])), code_claims: gap.code.map(codeKey) } : null,
        ...(gap?.settled ? { settled: gap.settled } : {}),
      });
    }
    const recorded = p.claims.map((c) => ({
      section: "missing_evidence", claim_type: "missing_evidence", text: c.text, confidence: "medium",
      refs: c.refs.map(([kind, v]) => kind === "code"
        ? { kind: "claim", id: codes.findIndex((x) => x.key === `code.missing.finding.f${findingIds[(v as string).split(".").pop()!]}`) + 1, quote: null }
        : { ...ref([kind, v]), quote: null }),
      needed_fact_key: c.need.find(([k]) => k === "fact_key")?.[1] ?? null, needed_doc_kind: c.need.find(([k]) => k === "doc_kind")?.[1] ?? null,
      needed_other: c.need.find(([k]) => k === "other")?.[1] ?? null,
    }));
    answers[p.key] = { claims: recorded, recommendation: null, recommendation_refs: [] };
    p.claims.forEach((c, index) => claims.push({
      id: `E9-${p.key}-M${index + 1}`, packet: p.key, index, text: c.text, gap: c.gap === undefined ? null : pairId(c.gap), case: c.case,
      expected: c.drop ? "dropped" : "kept", reason: c.drop ?? null,
    }));
  });
  const lines = (xs: unknown[]) => xs.map((x) => `    ${JSON.stringify(x)}`).join(",\n");
  const rule = "A requirement needs evidence when the funder accepts an application only if the customer shows something: what it is, where it is, a date, an amount, a registration or a document. The evidence is in hand when a confirmed fact the brief may cite shows it, or a finding of the current eligibility check decided its rule (met or not met). It is missing when no confirmed fact shows it, when the only fact is not yet confirmed, or when the document behind the fact was disposed of. A requirement that asks for a document (a verification, a commitment, a pledge, a letter) is in hand only when a confirmed fact quotes that document: a fact a person entered with no document behind it shows the value, not the document. A rule on how to write, format, time or send the application, a rule that limits what the money may pay for, and a rule that applies only in a case the customer is not in, need no evidence (not_needed). What creates a missing-evidence need is the requirement: its official statement (profile_item) or its approved rule (requirement). Code's own claims may cite instead the unknown finding that rule gave, the fact whose document was disposed of, or (a risk, spec §10.1: whatever it rests on) the fact not yet confirmed. The need is one fact key, one document kind or other words; a document that was disposed of is asked for again by its fact's key.";
  const gold = [
    "{",
    `  "review_status": ${JSON.stringify(DRAFT)},`,
    `  "drafted_by": "build agent (Task 40b implementer, pass 1; pass 2 settled 3 disagreements of the blind second label and stated the document rule in need_rule)",`,
    `  "version": "v1",`,
    `  "note": ${JSON.stringify("E9 missing evidence (spec §17.3). Eight synthetic packets, two on each of four grants whose 20 requirements are statements of E3's recorded NOFOs (USDA RCDI, ED EIR, NIH PAR-25-439, SBA SBDC Kansas). A pair is one requirement against one packet; 25 pairs hold a planted gap. Every customer, fact, finding and document is invented. The claims are the model's hand-written answer to the brief's missing-evidence call; 10 of them are planted bad claims that answer no gap.")},`,
    `  "need_rule": ${JSON.stringify(rule)},`,
    `  "grants": [\n${lines(grantRows.map(({ items, ...rest }) => ({ ...rest, items: items.map((i) => Object.fromEntries(Object.entries(i).filter(([k]) => k !== "e3"))) })))}\n  ],`,
    `  "packets": [\n${lines(packets)}\n  ],`,
    `  "pairs": [\n${lines(pairs)}\n  ],`,
    `  "claims": [\n${lines(claims)}\n  ]`,
    "}",
    "",
  ].join("\n");
  writeFileSync(`${V1}/e9-missing-evidence/gold.json`, gold);
  writeFileSync(`${V1}/recorded/e9-answers.json`, [
    "{",
    `  "recorded": "hand-written by the Task 40b implementer; not model output",`,
    `  "answers": {\n${Object.entries(answers).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",\n")}\n  }`,
    "}",
    "",
  ].join("\n"));
});
