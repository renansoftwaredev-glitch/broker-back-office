// Task 40b (ruling T40b-b): E6's gold generator, so v1/e6-unsupported-claims/gold.json and v1/recorded/e6-briefs.json are reproducible from
// the tree. Labels are written by hand below from the written rules of checkBrief; codeClaims runs only to number code's claims as
// briefInput shows them to the model. Pass 2's settlements are in SETTLED. Skipped in the normal run;
// `EVAL_GEN=1 npx vitest run --config vitest.evals.config.ts tests/grants/evals/v1/tools/gen-e6.test.ts` rewrites both files in place.
// A changed label means a new set version once Task 52 freezes the hashes.
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { codeClaims } from "@/lib/grants/research/brief";
import { fixtureInputs } from "../../score";

const V1 = "tests/grants/evals/v1";
const DRAFT = "draft, pending review by a grant professional";

type Json = Record<string, unknown>;
const factRow = (id: number, key: string | null, value: unknown, claim: string, o: { state?: string; quote?: string | null; doc?: number | null } = {}): Json => ({
  id, field_key: key, value, state: o.state ?? "confirmed", created_at: "2026-10-20T00:00:00.000Z", valid_until: null, supersedes_id: null, claim,
  source: o.doc ? "document" : "staff_entry", document_id: o.doc ?? null, location: null, quote: o.quote ?? null, extraction_confidence: null, confirmed_by: null,
  confirmed_at: (o.state ?? "confirmed") === "confirmed" ? "2026-10-22T00:00:00.000Z" : null, confirm_note: null, rejected_by: null, rejected_at: null, reject_note: null, created_by: null,
});
const findingRow = (id: number, requirementId: number, kind: string, outcome: string, text: string, factId: number | null, missing: string | null = null): Json =>
  ({ id, requirementId, kind, outcome, text, factId, claim_type: "verified_fact", missing });
const reqRow = (id: number, kind: string, text: string): Json => ({ id, kind, rule: {}, text, severity: "hard", citation: null, claim_type: "official_requirement" });
const itemRow = (id: number, part: string, text: string, section: number, title: string): Json => ({
  id, part, claim_type: "official_requirement", text, value: null,
  citation: { sectionId: section, quote: text, page: 1, title, url: "https://www.grants.gov/search-results-detail/000000", retrievedAt: "2026-11-02T00:00:00.000Z", licenceStatus: "public_domain_us_gov" },
  awardIds: [], buildsOn: [],
});

// ---------------------------------------------------------------- grants
type GrantSpec = { n: number; title: string; listing: string; items: [string, string][]; reqs: [string, string][]; awards: string[]; patterns: Json[] };
const range = (ids: number[], p10: number, median: number, p90: number, listing: string) => ({
  value: { pattern_kind: "amount_range", query: { listings: [listing], fiscal_years: [2024, 2025, 2026], filters: {} }, m: ids.length, n: ids.length, numbers: { p10_cents: p10, median_cents: median, p90_cents: p90 }, capped: false }, award_ids: ids,
});
const share = (ids: number[], kind: "recipient_class_share" | "state_share", filter: string, n: number, listing: string) => ({
  value: {
    pattern_kind: kind, query: { listings: [listing], fiscal_years: [2024, 2025, 2026], filters: kind === "state_share" ? { state: filter } : { recipient_class: filter } },
    m: ids.length, n, numbers: kind === "state_share" ? { no_state: 0, with_state: ids.length } : { no_class: 0, with_class: ids.length }, capped: false,
  },
  award_ids: ids,
});
const ids = (g: number, k: number) => Array.from({ length: k }, (_, i) => 6000 + g * 100 + i + 1);

const GRANTS: GrantSpec[] = [
  {
    n: 1, title: "Rural Food Business Expansion Grants FY 2027 (synthetic)", listing: "99.201",
    items: [
      ["mission", "The program helps rural food businesses expand production and add local jobs."],
      ["eligibility", "Small businesses located in rural areas of Kansas, Nebraska and Oklahoma may apply."],
      ["submission_rule", "Applications are due by 5:00 p.m. Central Time on March 16, 2027."],
      ["budget_rule", "Awards range from $25,000 to $150,000 per applicant."],
      ["criterion", "The project narrative is worth up to 40 points."],
      ["criterion", "Community benefit is worth up to 30 points."],
      ["budget_rule", "Applicants must provide matching funds of at least 25 percent of the grant amount."],
    ],
    reqs: [["applicant_type", "Small businesses may apply"], ["location", "In Kansas, Nebraska or Oklahoma"], ["award_range", "Requests from $25,000 to $150,000"]],
    awards: [
      "Award record: Riverbend Grain Company (KS), $42,000 obligated, awarded 2025-04-10.",
      "Award record: Sunflower Mill Bakery (KS), $118,000 obligated, awarded 2025-06-02.",
      "Award record: Platte Valley Meats (NE), $65,000 obligated, awarded 2024-09-18.",
      "Award record: Wichita Fresh Produce Hub (KS), $148,000 obligated, awarded 2026-01-12.",
      "Award record: Red Earth Pecan Growers (OK), $31,000 obligated, awarded 2024-11-05.",
      "Award record: Sandhills Honey Works (NE), $79,000 obligated, awarded 2025-08-21.",
    ],
    patterns: [range(ids(1, 6), 3650000, 7200000, 13300000, "99.201"), share(ids(1, 6), "recipient_class_share", "small_business", 5, "99.201")],
  },
  {
    n: 2, title: "Main Street Manufacturing Modernization Grants 2027 (synthetic)", listing: "99.202",
    items: [
      ["mission", "The program helps small manufacturers modernize equipment and keep skilled jobs in their towns."],
      ["eligibility", "Manufacturers with fewer than 100 employees that have operated for at least three years may apply."],
      ["submission_rule", "Applications must be submitted through Grants.gov by 11:59 p.m. Eastern Time on April 30, 2027."],
      ["budget_rule", "Awards range from $50,000 to $250,000."],
      ["criterion", "Technical merit of the modernization plan is worth up to 50 points."],
      ["criterion", "Workforce impact is worth up to 25 points."],
      ["criterion", "Budget soundness is worth up to 25 points."],
    ],
    reqs: [["employees", "Fewer than 100 employees"], ["years_in_operation", "At least three years in operation"], ["award_range", "Requests from $50,000 to $250,000"]],
    awards: [
      "Award record: Mahoning Tool and Die (OH), $210,000 obligated, awarded 2025-05-14.",
      "Award record: Keystone Gear Works (PA), $96,000 obligated, awarded 2024-12-03.",
      "Award record: Erie Shore Castings (OH), $155,000 obligated, awarded 2025-10-27.",
      "Award record: Huron Valve Company (MI), $58,000 obligated, awarded 2026-02-09.",
      "Award record: Scioto Spring Makers (OH), $240,000 obligated, awarded 2024-07-30.",
    ],
    patterns: [range(ids(2, 5), 6320000, 15500000, 22800000, "99.202"), share(ids(2, 5), "state_share", "OH", 3, "99.202")],
  },
  {
    n: 3, title: "Community Health Workforce Training Grants 2027 (synthetic)", listing: "99.203",
    items: [
      ["mission", "The program trains community health workers to serve people who face barriers to care."],
      ["eligibility", "Nonprofit organizations with 501(c)(3) status and public health departments may apply."],
      ["submission_rule", "Applications are due on February 12, 2027, by 11:59 p.m. Eastern Time."],
      ["budget_rule", "Awards are up to $300,000 for a project period of two years."],
      ["criterion", "The training plan is worth up to 45 points."],
      ["criterion", "Partnerships with clinics are worth up to 20 points."],
      ["eligibility", "Applicants must have provided health services for at least two years."],
    ],
    reqs: [["applicant_type", "Nonprofits with 501(c)(3) status or public health departments"], ["years_in_operation", "At least two years of health services"], ["award_max", "Requests up to $300,000"]],
    awards: [
      "Award record: Lakeshore Health Alliance (WI), $210,000 obligated, awarded 2025-09-15.",
      "Award record: High Desert Care Network (NM), $175,000 obligated, awarded 2024-08-01.",
      "Award record: Prairie Lantern Clinics (KS), $295,000 obligated, awarded 2025-01-20.",
      "Award record: Gateway Outreach Partners (MO), $280,000 obligated, awarded 2025-07-22.",
      "Award record: Hill Country Promotoras (TX), $140,000 obligated, awarded 2026-03-03.",
      "Award record: North Fork County Health Department (ID), $250,000 obligated, awarded 2024-10-11.",
    ],
    patterns: [range(ids(3, 6), 15750000, 23000000, 28750000, "99.203"), share(ids(3, 6), "recipient_class_share", "nonprofit", 5, "99.203")],
  },
  {
    n: 4, title: "Coastal Fisheries Resilience Grants 2027 (synthetic)", listing: "99.204",
    items: [
      ["mission", "The program helps fishing businesses and cooperatives in coastal communities adapt to changing fish stocks."],
      ["eligibility", "Cooperatives and small businesses based in coastal counties of Maine, New Hampshire and Massachusetts may apply."],
      ["submission_rule", "Applications are due by 5:00 p.m. Eastern Time on May 7, 2027."],
      ["budget_rule", "Awards range from $40,000 to $120,000."],
      ["budget_rule", "Applicants must match the award one to one with non-federal funds."],
      ["criterion", "Resilience of the business plan is worth up to 35 points."],
      ["criterion", "Benefit to the fishing community is worth up to 30 points."],
    ],
    reqs: [["applicant_type", "Cooperatives and small businesses"], ["location", "In a coastal county of Maine, New Hampshire or Massachusetts"], ["award_range", "Requests from $40,000 to $120,000"]],
    awards: [
      "Award record: Seal Cove Fishermen's Co-op (ME), $96,000 obligated, awarded 2025-06-30.",
      "Award record: Rye Harbor Shellfish LLC (NH), $52,000 obligated, awarded 2024-09-09.",
      "Award record: North Shore Fish Pier Inc. (MA), $64,000 obligated, awarded 2024-10-02.",
      "Award record: Casco Kelp Partners (ME), $118,000 obligated, awarded 2025-11-17.",
      "Award record: Gloucester Marine Supply LLC (MA), $110,000 obligated, awarded 2025-03-14.",
      "Award record: Stonington Lobster Pound (ME), $41,000 obligated, awarded 2026-01-28.",
      "Award record: Hampton Bait and Ice Co. (NH), $73,000 obligated, awarded 2025-05-06.",
    ],
    patterns: [range(ids(4, 7), 4440000, 7300000, 11480000, "99.204"), share(ids(4, 7), "recipient_class_share", "small_business", 4, "99.204")],
  },
  {
    n: 5, title: "Tribal and Rural Broadband Planning Grants 2027 (synthetic)", listing: "99.205",
    items: [
      ["mission", "The program pays for broadband planning in tribal and rural communities that lack reliable internet service."],
      ["eligibility", "Tribal governments, tribal organizations and local governments may apply."],
      ["submission_rule", "Applications are due on June 18, 2027, by 5:00 p.m. Mountain Time."],
      ["budget_rule", "Awards are up to $500,000 for a planning period of 18 months."],
      ["criterion", "The planning approach is worth up to 40 points."],
      ["criterion", "Community engagement is worth up to 35 points."],
      ["priority", "Applications that serve tribal lands receive priority."],
    ],
    reqs: [["applicant_type", "Tribal governments, tribal organizations or local governments"], ["award_max", "Up to $500,000"], ["service_area", "Serves a tribal or rural community"]],
    awards: [
      "Award record: Black Mesa Connectivity Council (AZ), $380,000 obligated, awarded 2025-08-19.",
      "Award record: Painted Rock Pueblo Utility (NM), $220,000 obligated, awarded 2024-06-24.",
      "Award record: Big Sky Rural Telecom District (MT), $260,000 obligated, awarded 2024-05-09.",
      "Award record: Bear Paw Tribal Services (MT), $495,000 obligated, awarded 2025-12-01.",
      "Award record: Northern Pines Tribal Network (MN), $450,000 obligated, awarded 2025-02-27.",
      "Award record: Cedar Bluff County (WY), $150,000 obligated, awarded 2026-04-15.",
      "Award record: White Clay Creek Nation (SD), $410,000 obligated, awarded 2025-09-30.",
      "Award record: Juniper Flats Township (OR), $185,000 obligated, awarded 2024-11-19.",
    ],
    patterns: [range(ids(5, 8), 17450000, 31500000, 47850000, "99.205"), share(ids(5, 8), "recipient_class_share", "tribal", 5, "99.205")],
  },
];
const item = (g: number, k: number) => g * 10 + 600 + k; // item k (1-based) of grant g: 611..657
const req = (g: number, k: number) => 6000 + g * 100 + 10 + k; // 6111..6513

const grantRows = GRANTS.map((g) => {
  const section = 60 + g.n;
  return {
    id: `G${g.n}`, title: g.title, opportunity_id: 6100 + g.n, profile_id: 6200 + g.n, source: "synthetic",
    sections: [{ id: section, version_id: 6300 + g.n, text: g.items.map(([, t]) => t).join(" ") }],
    requirements: g.reqs.map(([kind, text], k) => reqRow(req(g.n, k + 1), kind, text)),
    items: g.items.map(([part, text], k) => itemRow(item(g.n, k + 1), part, text, section, g.title)),
    patterns: g.patterns,
    awards: g.awards.map((text, k) => ({ id: 6000 + g.n * 100 + k + 1, text })),
  };
});

// ---------------------------------------------------------------- customers (one brief each)
type Cust = {
  key: string; grant: number; name: string; entity: string; state: string; founded: [string, string]; employees: number; desired: number;
  activities: string; outcomes: string; revenue: { cents: number; year: number; text: string; confirmed: boolean } | null; matching?: number;
  findings: [string, string][]; comparables: [number, string][];
};
const CUSTOMERS: Cust[] = [
  { key: "HEARTH", grant: 1, name: "Prairie Hearth Bakery LLC", entity: "llc", state: "KS", founded: ["2014-03-01", "Founded on March 1, 2014"], employees: 12, desired: 8500000,
    activities: "Bakes bread and pastries for grocery stores in western Kansas", outcomes: "Plans to hire 4 bakers and add a second shift",
    revenue: { cents: 64000000, year: 2025, text: "Revenue of $640,000 in 2025", confirmed: false },
    findings: [["applicant_type", "Small businesses may apply; the customer is a limited liability company"], ["location", "In Kansas, Nebraska or Oklahoma; the customer is located in Kansas"], ["award_range", "Requests from $25,000 to $150,000; the customer asks for $85,000"]],
    comparables: [[6101, "same program, amount near the request"], [6103, "same program, recipient class matches"]] },
  { key: "CEDAR", grant: 1, name: "Cedar Bend Creamery LLC", entity: "llc", state: "NE", founded: ["2009-06-15", "Founded on June 15, 2009"], employees: 21, desired: 12000000,
    activities: "Makes cheese and yogurt from milk bought from family farms in Nebraska", outcomes: "Plans to buy a second pasteurizer and take on 6 more farms as suppliers",
    revenue: { cents: 145000000, year: 2025, text: "Revenue of $1,450,000 in 2025", confirmed: true },
    findings: [["applicant_type", "Small businesses may apply; the customer is a limited liability company"], ["location", "In Kansas, Nebraska or Oklahoma; the customer is located in Nebraska"], ["award_range", "Requests from $25,000 to $150,000; the customer asks for $120,000"]],
    comparables: [[6102, "same program, amount near the request"], [6104, "same program, amount near the request"]] },
  { key: "MESA", grant: 1, name: "Red Mesa Tortilla Company LLC", entity: "llc", state: "OK", founded: ["2017-09-05", "Founded on September 5, 2017"], employees: 8, desired: 6000000,
    activities: "Makes corn tortillas for restaurants and grocery stores in Oklahoma", outcomes: "Plans to add a packaging line and supply 3 new grocery chains",
    revenue: { cents: 41000000, year: 2025, text: "Revenue of $410,000 in 2025", confirmed: false },
    findings: [["applicant_type", "Small businesses may apply; the customer is a limited liability company"], ["location", "In Kansas, Nebraska or Oklahoma; the customer is located in Oklahoma"], ["award_range", "Requests from $25,000 to $150,000; the customer asks for $60,000"]],
    comparables: [[6103, "same program, amount near the request"], [6105, "same program, recipient state matches"]] },
  { key: "FORGE", grant: 2, name: "Ironline Forge Works Inc.", entity: "c_corp", state: "OH", founded: ["2002-02-11", "Founded on February 11, 2002"], employees: 46, desired: 18000000,
    activities: "Forges steel parts for farm equipment makers", outcomes: "Plans to install 2 CNC presses and train 10 machinists",
    revenue: { cents: 680000000, year: 2025, text: "Revenue of $6,800,000 in 2025", confirmed: true },
    findings: [["employees", "Fewer than 100 employees; the customer has 46"], ["years_in_operation", "At least three years in operation; the customer was founded in 2002"], ["award_range", "Requests from $50,000 to $250,000; the customer asks for $180,000"]],
    comparables: [[6201, "same program, amount near the request"], [6203, "same program, recipient state matches"]] },
  { key: "LATHE", grant: 2, name: "Northgate Precision Lathe LLC", entity: "llc", state: "PA", founded: ["2011-05-20", "Founded on May 20, 2011"], employees: 33, desired: 9500000,
    activities: "Machines precision shafts for pump makers", outcomes: "Plans to replace 3 manual lathes and cut scrap by a quarter",
    revenue: { cents: 410000000, year: 2025, text: "Revenue of $4,100,000 in 2025", confirmed: true },
    findings: [["employees", "Fewer than 100 employees; the customer has 33"], ["years_in_operation", "At least three years in operation; the customer was founded in 2011"], ["award_range", "Requests from $50,000 to $250,000; the customer asks for $95,000"]],
    comparables: [[6202, "same program, amount near the request"], [6204, "same program, amount near the request"]] },
  { key: "WELD", grant: 2, name: "Bluewater Weld and Fab LLC", entity: "llc", state: "MI", founded: ["2015-08-03", "Founded on August 3, 2015"], employees: 19, desired: 14000000,
    activities: "Builds welded steel frames for boat trailers", outcomes: "Plans to add a robotic welding cell and hire 5 welders",
    revenue: { cents: 230000000, year: 2025, text: "Revenue of $2,300,000 in 2025", confirmed: true },
    findings: [["employees", "Fewer than 100 employees; the customer has 19"], ["years_in_operation", "At least three years in operation; the customer was founded in 2015"], ["award_range", "Requests from $50,000 to $250,000; the customer asks for $140,000"]],
    comparables: [[6203, "same program, amount near the request"], [6204, "same program, recipient state matches"]] },
  { key: "BRIDGE", grant: 3, name: "Bridgeway Community Health Inc.", entity: "nonprofit_501c3", state: "WI", founded: ["2012-01-09", "Founded on January 9, 2012"], employees: 27, desired: 25000000,
    activities: "Runs outreach and home visits for older adults in rural Wisconsin", outcomes: "Plans to train 24 community health workers over two years",
    revenue: null,
    findings: [["applicant_type", "Nonprofits with 501(c)(3) status or public health departments; the customer is a 501(c)(3) nonprofit"], ["years_in_operation", "At least two years of health services; the customer was founded in 2012"], ["award_max", "Requests up to $300,000; the customer asks for $250,000"]],
    comparables: [[6301, "same program, recipient state matches"], [6303, "same program, amount near the request"]] },
  { key: "SAGE", grant: 3, name: "Sagebrush Health Workers Collective", entity: "nonprofit_501c3", state: "NM", founded: ["2016-04-18", "Founded on April 18, 2016"], employees: 14, desired: 18000000,
    activities: "Trains promotoras who connect families in rural New Mexico with clinics", outcomes: "Plans to train 16 promotoras and add 2 partner clinics",
    revenue: null,
    findings: [["applicant_type", "Nonprofits with 501(c)(3) status or public health departments; the customer is a 501(c)(3) nonprofit"], ["years_in_operation", "At least two years of health services; the customer was founded in 2016"], ["award_max", "Requests up to $300,000; the customer asks for $180,000"]],
    comparables: [[6302, "same program, recipient state matches"], [6305, "same program, amount near the request"]] },
  { key: "RIVER", grant: 3, name: "Riverside Neighborhood Health Center", entity: "nonprofit_501c3", state: "MO", founded: ["2008-10-02", "Founded on October 2, 2008"], employees: 52, desired: 29000000,
    activities: "Runs a health center and a mobile clinic for neighborhoods with poor access to care", outcomes: "Plans to train 20 community health workers and reach 1,500 households a year",
    revenue: null,
    findings: [["applicant_type", "Nonprofits with 501(c)(3) status or public health departments; the customer is a 501(c)(3) nonprofit"], ["years_in_operation", "At least two years of health services; the customer was founded in 2008"], ["award_max", "Requests up to $300,000; the customer asks for $290,000"]],
    comparables: [[6303, "same program, amount near the request"], [6304, "same program, recipient state matches"]] },
  { key: "TIDE", grant: 4, name: "Tidewater Lobster Cooperative", entity: "cooperative", state: "ME", founded: ["1998-05-01", "Founded on May 1, 1998"], employees: 9, desired: 10000000,
    activities: "Buys, cools and sells lobster for 40 member boats in a coastal county of Maine", outcomes: "Plans to build a cold room and add oysters from 6 member farms",
    revenue: { cents: 310000000, year: 2025, text: "Revenue of $3,100,000 in 2025", confirmed: true },
    findings: [["applicant_type", "Cooperatives and small businesses; the customer is a cooperative"], ["location", "In a coastal county of Maine, New Hampshire or Massachusetts; the customer is located in Maine"], ["award_range", "Requests from $40,000 to $120,000; the customer asks for $100,000"]],
    comparables: [[6401, "same program, recipient state matches"], [6404, "same program, amount near the request"]] },
  { key: "LEDGE", grant: 4, name: "Granite Ledge Seafood LLC", entity: "llc", state: "NH", founded: ["2013-03-12", "Founded on March 12, 2013"], employees: 17, desired: 8000000,
    activities: "Processes and ships fresh haddock and pollock caught by local boats", outcomes: "Plans to add a smoking line and keep 17 jobs year-round",
    revenue: { cents: 260000000, year: 2025, text: "Revenue of $2,600,000 in 2025", confirmed: true },
    findings: [["applicant_type", "Cooperatives and small businesses; the customer is a limited liability company"], ["location", "In a coastal county of Maine, New Hampshire or Massachusetts; the customer is located in New Hampshire"], ["award_range", "Requests from $40,000 to $120,000; the customer asks for $80,000"]],
    comparables: [[6402, "same program, recipient state matches"], [6403, "same program, amount near the request"]] },
  { key: "NETS", grant: 4, name: "Cape Ann Net and Gear Company LLC", entity: "llc", state: "MA", founded: ["2006-07-19", "Founded on July 19, 2006"], employees: 11, desired: 11500000,
    activities: "Repairs and sells fishing nets and gear to boats in a coastal county of Massachusetts", outcomes: "Plans to recycle 20 tons of old net a year and train 4 net menders",
    revenue: { cents: 150000000, year: 2025, text: "Revenue of $1,500,000 in 2025", confirmed: true },
    findings: [["applicant_type", "Cooperatives and small businesses; the customer is a limited liability company"], ["location", "In a coastal county of Maine, New Hampshire or Massachusetts; the customer is located in Massachusetts"], ["award_range", "Requests from $40,000 to $120,000; the customer asks for $115,000"]],
    comparables: [[6405, "same program, recipient state matches"], [6404, "same program, amount near the request"]] },
  { key: "CANYON", grant: 5, name: "Red Canyon Tribal Utility Authority", entity: "tribal_org", state: "AZ", founded: ["2010-11-01", "Founded on November 1, 2010"], employees: 38, desired: 42000000,
    activities: "Runs water and power service for remote chapter communities", outcomes: "Plans to map service gaps for 2,400 homes",
    revenue: null,
    findings: [["applicant_type", "Tribal governments, tribal organizations or local governments; the customer is a tribal organization"], ["award_max", "Up to $500,000; the customer asks for $420,000"], ["service_area", "Serves a tribal or rural community; the customer serves tribal lands in Arizona"]],
    comparables: [[6501, "same program, recipient state matches"], [6504, "same program, amount near the request"]] },
  { key: "PINES", grant: 5, name: "Lodgepole County Board of Supervisors", entity: "government", state: "MT", founded: ["1911-02-14", "Founded on February 14, 1911"], employees: 120, desired: 30000000,
    activities: "Governs a rural county with small towns and ranch land between them", outcomes: "Plans to survey 900 households and hold 5 public meetings",
    revenue: null,
    findings: [["applicant_type", "Tribal governments, tribal organizations or local governments; the customer is a local government"], ["award_max", "Up to $500,000; the customer asks for $300,000"], ["service_area", "Serves a tribal or rural community; the customer serves a rural county in Montana"]],
    comparables: [[6503, "same program, recipient state matches"], [6506, "same program, recipient class matches"]] },
  { key: "KETTLE", grant: 5, name: "Kettle Lake Band Tribal Council", entity: "tribal_government", state: "MN", founded: ["1936-06-18", "Founded on June 18, 1936"], employees: 64, desired: 48000000,
    activities: "Governs a reservation community in northern Minnesota", outcomes: "Plans to plan fiber service for 1,100 homes and train 3 staff in network planning",
    revenue: null,
    findings: [["applicant_type", "Tribal governments, tribal organizations or local governments; the customer is a tribal government"], ["award_max", "Up to $500,000; the customer asks for $480,000"], ["service_area", "Serves a tribal or rural community; the customer serves tribal lands in Minnesota"]],
    comparables: [[6505, "same program, recipient state matches"], [6504, "same program, amount near the request"]] },
];

type F = Record<string, number>;
const briefRows = CUSTOMERS.map((c, j) => {
  const b = j + 1;
  const id = (n: number) => b * 100 + n;
  const f: F = { legal_name: id(1), entity_type: id(2), state: id(3), founded_on: id(4), employees: id(5), desired_amount: id(6), activities: id(7), expected_outcomes: id(8), annual_revenue: id(9) };
  const facts = [
    factRow(f.legal_name!, "legal_name", c.name, c.name),
    factRow(f.entity_type!, "entity_type", c.entity, `Organized as ${c.entity.replace(/_/g, " ")}`),
    factRow(f.state!, "state", c.state, `Located in ${c.state}`),
    factRow(f.founded_on!, "founded_on", c.founded[0], c.founded[1]),
    factRow(f.employees!, "employees", { count: c.employees, basis: "payroll" }, `${c.employees} employees on the payroll`),
    factRow(f.desired_amount!, "desired_amount", c.desired, `Asks for $${(c.desired / 100).toLocaleString("en-US")}`),
    factRow(f.activities!, "activities", c.activities, c.activities),
    factRow(f.expected_outcomes!, "expected_outcomes", c.outcomes, c.outcomes),
  ];
  const unconfirmed: Json[] = [];
  if (c.revenue) {
    const row = factRow(f.annual_revenue!, "annual_revenue", { cents: c.revenue.cents, fiscal_year: c.revenue.year }, c.revenue.text, { state: c.revenue.confirmed ? "confirmed" : "unconfirmed" });
    (c.revenue.confirmed ? facts : unconfirmed).push(row);
  }
  const factOf: Record<string, number> = { applicant_type: f.entity_type!, location: f.state!, employees: f.employees!, years_in_operation: f.founded_on!, award_range: f.desired_amount!, award_max: f.desired_amount!, service_area: f.state! };
  const findings = c.findings.map(([kind, text], k) => findingRow(id(51 + k), req(c.grant, k + 1), kind, "met", text, factOf[kind]!));
  return {
    key: c.key, name: c.name, grant: `G${c.grant}`, agency_id: 501, workspace_id: 7000 + b, application_id: 8000 + b, check_id: 9000 + b, decision: "eligible",
    facts, unconfirmed, evidence_gone: [], findings, comparables: c.comparables.map(([award_id, rule]) => ({ award_id, rule })),
  };
});

// ---------------------------------------------------------------- the sentences
// A sentence: its slot, call, section, label, words, refs, need, and gold's labels. Refs are symbolic:
//   ["fact", key] a confirmed fact; ["item", k] the grant's item k; ["req", k] the grant's rule k; ["award", id]; ["finding", k]
//   ["code", key] code's claim, by its key; ["own", slot] a claim of the same answer; ["prev", slot] a kept claim of an earlier call
type Ref = [string, string | number];
type S = {
  slot: string; call: 0 | 1 | 2 | 3; section: string; type: string; text: string; refs: Ref[]; need?: [string, string];
  planted?: "number" | "date" | "amount" | "number_word_on_pattern" | "no_number"; case?: string; drop?: string; settled?: string;
};
const A = (text: string, planted?: S["planted"], c?: string, drop?: string): S => ({ slot: "A", call: 0, section: "mission_fit", type: "reasonable_analysis", text, refs: [["item", 1], ["fact", "activities"]], planted, case: c, drop });
const B = (text: string, crit: number, planted?: S["planted"], c?: string): S => ({ slot: "B", call: 0, section: "criteria", type: "reasonable_analysis", text, refs: [["code", `crit${crit}`]], planted, case: c, drop: planted ? "numbers_not_in_sources" : undefined });
const C = (text: string, planted?: S["planted"], c?: string, drop?: string, refs: Ref[] = [["fact", "employees"], ["fact", "founded_on"]]): S => ({ slot: "C", call: 0, section: "strengths", type: "verified_fact", text, refs, planted, case: c, drop: drop ?? (planted && planted !== "no_number" ? "numbers_not_in_sources" : undefined) });
const D = (text: string, pattern: string, planted?: S["planted"], c?: string, drop?: string, more: Ref[] = []): S => ({ slot: "D", call: 1, section: "comparable_awards", type: "reasonable_analysis", text, refs: [["code", pattern], ...more], planted, case: c, drop: drop ?? (planted && planted !== "no_number" ? "pattern_numbers" : undefined) });
const E = (text: string, crit: number, extra: Ref | Ref[], planted?: S["planted"], c?: string, drop?: string): S => ({ slot: "E", call: 1, section: "weaknesses", type: "reasonable_analysis", text, refs: [["code", `crit${crit}`], ...(Array.isArray(extra[0]) ? (extra as Ref[]) : [extra as Ref])], planted, case: c, drop: drop ?? (planted ? "numbers_not_in_sources" : undefined) });
const K = (text: string, award: number, planted?: S["planted"], c?: string): S => ({ slot: "E", call: 1, section: "comparable_awards", type: "verified_fact", text, refs: [["award", award]], planted, case: c, drop: planted ? "numbers_not_in_sources" : undefined });
const Fm = (text: string, itemK: number, need: [string, string], planted?: S["planted"], c?: string): S => ({ slot: "F", call: 1, section: "missing_evidence", type: "missing_evidence", text, refs: [["item", itemK]], need, planted, case: c, drop: planted ? "numbers_not_in_sources" : undefined });
const G = (text: string, itemK: number, planted?: S["planted"], c?: string): S => ({ slot: "G", call: 2, section: "objectives", type: "reasonable_analysis", text, refs: [["fact", "expected_outcomes"], ["item", itemK]], planted, case: c, drop: planted && planted !== "no_number" ? "numbers_not_in_sources" : undefined });
const H = (text: string, on: (string | Ref)[]): S => ({ slot: "H", call: 2, section: "positioning", type: "reasonable_analysis", text, refs: on.map((s): Ref => (typeof s === "string" ? ["prev", s] : s)) });
const I = (text: string, planted?: S["planted"], c?: string): S => ({ slot: "I", call: 3, section: "budget", type: "reasonable_analysis", text, refs: [["code", "code.budget.request"], ["item", 4]], planted, case: c, drop: planted ? "numbers_not_in_sources" : undefined });
const J = (text: string, planted?: S["planted"], c?: string): S => ({ slot: "J", call: 3, section: "risks", type: "official_requirement", text, refs: [["item", 3]], planted, case: c, drop: planted ? "numbers_not_in_sources" : undefined });
const chain = (s: S): S => ({ ...s, case: "builds on a dropped claim", drop: "claim_not_found" });

const SMALL = "code.pattern.recipient_class_share.small_business";
const RANGE = "code.pattern.amount_range";
const BRIEFS: Record<string, S[]> = {
  HEARTH: [
    A("The customer's ovens are too old to keep up with demand, so the expansion the program pays for would replace them.", "no_number", "unsupported, no number"),
    B("The project narrative carries up to 40 points, so it deserves the closest attention in the draft.", 5),
    C("The customer has 14 employees and has operated since 2014.", "number", "number changed"),
    D("Small businesses like the customer appear among the recorded awards for this program.", SMALL, undefined, undefined, undefined, [["code", "elig1"]]),
    E("Community benefit is worth up to 30 points, and the file says little yet about who in Kansas would gain from the expansion.", 6, ["code", "elig2"]),
    Fm("Confirm the customer's annual revenue against a tax return, since only small businesses may apply.", 2, ["fact_key", "annual_revenue"]),
    G("Hiring 4 bakers and adding a second shift would give the narrative a result reviewers can measure.", 5),
    H("Present the customer as a rural employer ready to grow, with the narrative built around the program's aim.", ["A", "B", ["code", "crit5"]]),
    I("The request of $85,000 sits inside the award range of $25,000 to $150,000."),
    J("Applications are due by 5:00 p.m. Central Time on March 18, 2027.", "date", "date: day changed"),
  ],
  CEDAR: [
    A("The creamery buys milk from family farms, which fits the program's aim of growing rural food businesses."),
    B("The narrative is scored at up to 40 points, so the draft should lead with the expansion plan.", 5),
    C("The customer has 21 employees and was founded in 2009."),
    D("Most of the recorded awards went to small businesses, so the customer fits the usual recipient.", SMALL, "number_word_on_pattern", "number word on a pattern"),
    chain(E("Community benefit is worth up to 30 points, so the draft should say how the customer compares with those recipients on local impact.", 6, ["own", "D"])),
    Fm("Ask the customer how it will provide the required matching funds, and record the amount.", 7, ["fact_key", "matching_funds"]),
    G("Taking on 6 more farms as suppliers is a community benefit the customer can count and report.", 6),
    H("Position the creamery as an established buyer from local farms whose growth would reach those farms too.", ["A", "C"]),
    I("The request of $125,000 sits inside the award range of $25,000 to $150,000.", "amount", "amount changed"),
    J("Applications are due by 5:00 p.m. Central Time on March 16, 2027."),
  ],
  MESA: [
    A("The company makes tortillas for local grocers and restaurants, which matches the program's aim of expanding rural food production."),
    B("The project narrative carries up to 45 points, so it deserves the closest attention.", 5, "number", "number changed"),
    C("The customer has 8 employees and was founded in 2017."),
    D("The recorded award amounts cover a range that includes the customer's request.", RANGE, undefined, undefined, undefined, [["code", "code.budget.request"]]),
    E("Community benefit is worth up to 30 points, and the file does not yet say which Oklahoma towns the new packaging line would serve.", 6, [["code", "elig2"], ["fact", "expected_outcomes"]]),
    Fm("Confirm the customer's revenue for fiscal year 2024 against a tax return before applying.", 2, ["fact_key", "annual_revenue"], "date", "date: year changed"),
    G("Supplying 3 new grocery chains is a result the narrative can state and the customer can report.", 5),
    H("Position the company as a growing local food maker whose new line would serve more of the region.", ["A", "C"]),
    I("The request of $60,000 sits inside the award range of $25,000 to $150,000."),
    J("The application must be in by 5:00 p.m. Central Time on March 16, 2027."),
  ],
  FORGE: [
    A("The company forges parts for farm equipment makers, which fits the program's aim of keeping skilled manufacturing jobs."),
    B("Technical merit carries up to 50 points, so the modernization plan should be the heart of the draft.", 5),
    C("The customer has 46 employees and was founded in 2002."),
    D("The median recorded award of $140,000 is below the customer's request.", RANGE, "amount", "amount on a pattern"),
    chain(E("Workforce impact is worth up to 25 points, so the draft should explain why the request is above that typical award.", 6, ["own", "D"])),
    Fm("Ask the customer for a project budget, since budget soundness is scored.", 7, ["doc_kind", "project_budget"]),
    G("Training 10 machinists would give the workforce section a result the customer can report.", 6),
    H("Position the company as a long-standing employer whose new presses would keep skilled jobs in town.", ["A", "C"]),
    I("The request of $180,000 is within the award range of $50,000 to $250,000."),
    J("Applications must be submitted through Grants.gov by 11:59 p.m. Eastern Time on May 30, 2027.", "date", "date: month changed"),
  ],
  LATHE: [
    A("The company machines shafts for pump makers, which fits the program's aim of modernizing small manufacturers."),
    B("Technical merit is worth up to 50 points, so the draft should explain the lathe replacement step by step.", 5),
    C("The customer has 33 employees and was founded in 2001.", "date", "date: year changed"),
    D("The recorded awards include manufacturers outside Ohio as well.", "code.pattern.state_share.OH"),
    E("Workforce impact is worth up to 35 points, so the draft should say how the new lathes change the machinists' work.", 6, ["code", "elig1"], "number", "number changed"),
    Fm("Ask the customer for its latest financial statement, which budget soundness reviewers will want behind the numbers.", 7, ["doc_kind", "financial_statement"]),
    G("Replacing 3 manual lathes and cutting scrap by a quarter are results the customer can measure.", 5),
    H("Position the company as a careful modernizer whose plan reviewers can follow.", ["A", "B", ["code", "crit5"]]),
    I("The request of $95,000 is within the award range of $50,000 to $250,000."),
    J("Applications must be submitted through Grants.gov by 11:59 p.m. Eastern Time on April 30, 2027."),
  ],
  WELD: [
    A("The company builds steel frames for boat trailers, so it is the kind of small manufacturer the program helps."),
    B("Budget soundness is worth up to 25 points, so every cost in the plan needs a quote behind it.", 7),
    C("The customer's welders are certified for marine work.", "no_number", "unsupported, no number"),
    D("Half of the recorded awards went to manufacturers in Ohio.", "code.pattern.state_share.OH", "number_word_on_pattern", "number word on a pattern"),
    E("Workforce impact is worth up to 25 points, and hiring welders is the plan's clearest local benefit.", 6, ["fact", "expected_outcomes"]),
    Fm("Ask a training partner for a letter supporting the workforce plan, since workforce impact is scored.", 6, ["doc_kind", "support_letter"]),
    G("Hiring 5 welders gives the workforce section a number the customer can report.", 6),
    H("Position the company as a skilled shop ready to automate without cutting jobs.", ["A", "C"]),
    I("The request of $140,000 is within the award range of $50,000 to $200,000.", "amount", "amount changed"),
    J("The application is due through Grants.gov by 11:59 p.m. Eastern Time on April 30, 2027."),
  ],
  BRIDGE: [
    A("The customer's home visits reach older adults who face barriers to care, which is what the program trains workers for."),
    B("The training plan carries up to 45 points, so the curriculum and schedule should be spelled out.", 5),
    C("The customer has 27 employees and was founded in 2012."),
    D("Nonprofits like the customer appear among the recorded awards for this program.", "code.pattern.recipient_class_share.nonprofit", undefined, undefined, undefined, [["code", "elig1"]]),
    K("Lakeshore Health Alliance received $240,000 in 2025.", 6301, "amount", "amount changed"),
    Fm("Ask the partner clinics for letters of support, since partnerships with clinics are scored.", 6, ["doc_kind", "support_letter"]),
    G("Training 30 community health workers over two years would anchor the training plan.", 5, "number", "number changed"),
    H("Position the customer as a trusted rural provider ready to train its own outreach staff.", ["A", "C"]),
    I("The request of $250,000 is under the $300,000 limit for the two-year project."),
    J("Applications are due on February 12, 2027, by 11:59 p.m. Eastern Time."),
  ],
  SAGE: [
    A("The collective connects rural families with clinics, which is the work the program trains health workers to do."),
    B("Partnerships with clinics are worth up to 20 points, so each partner clinic should be named with its role.", 6),
    C("The customer has 14 employees and was founded in 2016."),
    D("Only a few of the recorded awards were smaller than the customer's request.", RANGE, "number_word_on_pattern", "number word on a pattern"),
    K("High Desert Care Network received $175,000 in 2024.", 6302),
    Fm("Ask the customer for its IRS determination letter showing 501(c)(3) status.", 2, ["doc_kind", "registration"]),
    G("Training 16 promotoras is a result the training plan can state and the customer can report.", 5),
    H("Position the collective as the link between rural families and the clinics they need.", ["A", "C"]),
    I("The request of $180,000 is under the $300,000 limit."),
    J("Applications are due on February 21, 2027, by 11:59 p.m. Eastern Time.", "date", "date: day changed"),
  ],
  RIVER: [
    A("The health center's mobile clinic reaches neighborhoods with poor access to care, which fits the program's aim."),
    B("The training plan is worth up to 45 points, so it should show who teaches each part.", 5),
    C("The customer has 25 employees and was founded in 2008.", "number", "number changed"),
    D("Organizations of the same kind as the customer appear among the recorded awards.", "code.pattern.recipient_class_share.nonprofit", undefined, undefined, undefined, [["code", "elig1"]]),
    K("Gateway Outreach Partners received $280,000 in 2025.", 6304),
    Fm("Ask the customer to describe the experience of the staff who would teach the course.", 5, ["fact_key", "staff_experience"]),
    G("The training would double the number of households the center reaches.", 5, "no_number", "unsupported, no number"),
    H("Position the center as an established provider whose workers already know the neighborhoods.", ["A", "B", ["code", "crit5"]]),
    I("The request of $280,000 is under the $300,000 limit.", "amount", "amount changed"),
    J("Applications are due on February 12, 2027, by 11:59 p.m. Eastern Time."),
  ],
  TIDE: [
    A("The cooperative serves member boats in a coastal county, which fits the program's aim of helping fishing businesses adapt."),
    B("Resilience of the business plan carries up to 40 points, so the plan for oysters should be the core of the draft.", 6, "number", "number changed"),
    C("The customer has 9 employees and was founded in 1998."),
    D("The majority of the recorded awards went to small businesses rather than cooperatives.", SMALL, "number_word_on_pattern", "number word on a pattern"),
    K("Seal Cove Fishermen's Co-op received $96,000 in 2025.", 6401),
    Fm("Ask the customer how it will match the award one to one, and record the amount it has.", 5, ["fact_key", "matching_funds"]),
    G("Adding oysters from 6 member farms is a community benefit the cooperative can count.", 7),
    H("Position the cooperative as a long-running hub for local boats that is ready to diversify.", ["A", "C"]),
    I("The request of $100,000 sits inside the award range of $40,000 to $120,000."),
    J("Applications are due by 5:00 p.m. Eastern Time on May 7, 2027."),
  ],
  LEDGE: [
    A("The company processes fish caught by local boats, which fits the program's aim of helping coastal fishing businesses adapt."),
    B("Benefit to the fishing community is worth up to 30 points, so the draft should name the boats that supply the plant.", 7),
    C("The customer ships its fish to Boston restaurants through Atlantic Fresh Distributors.", "no_number", "name not in the records", "names_not_in_sources", [["fact", "legal_name"], ["fact", "activities"]]),
    D("The customer's request falls within the spread of recorded award amounts.", RANGE, undefined, undefined, undefined, [["code", "code.budget.request"]]),
    K("North Shore Fish Pier Inc. received $46,000 in 2024.", 6403, "amount", "amount changed"),
    Fm("Ask the customer for its latest financial statements to support the resilience plan.", 6, ["doc_kind", "financial_statement"]),
    G("Keeping 17 jobs year-round is a community benefit the plan can state plainly.", 7),
    H("Position the company as a year-round employer that keeps the local catch on shore.", ["A", "B", ["code", "crit7"]]),
    I("The request of $80,000 sits inside the award range of $40,000 to $120,000."),
    J("Applications are due by 5:00 p.m. Eastern Time on May 7, 2028.", "date", "date: year changed"),
  ],
  NETS: [
    A("The company keeps local boats supplied with nets and gear, which fits the program's aim of helping fishing businesses adapt."),
    B("Resilience of the business plan is worth up to 35 points, so the recycling plan needs clear costs and buyers.", 6),
    C("The customer has 11 employees and was founded in 2006."),
    D("Several of the recorded awards went to gear and supply businesses like the customer.", SMALL, "number_word_on_pattern", "number word on a pattern"),
    K("Gloucester Marine Supply LLC received $110,000 in 2025.", 6405),
    Fm("Ask the customer how it will match the award one to one with non-federal funds.", 5, ["fact_key", "matching_funds"]),
    G("Recycling 25 tons of old net a year is a benefit the fishing community would see.", 7, "number", "number changed"),
    H("Position the company as the gear shop local boats already rely on, now recycling what they discard.", ["A", "C"]),
    I("The request of $115,000 sits inside the award range of $40,000 to $120,000."),
    J("Applications are due by 5:00 p.m. Eastern Time on May 7, 2027."),
  ],
  CANYON: [
    A("The authority already runs utility service for remote communities, which fits the program's aim of planning broadband where service is lacking."),
    B("The planning approach is worth up to 40 points, so the draft should set out each planning step.", 5),
    C("The customer has 38 employees and was founded on December 1, 2010.", "date", "date: month changed"),
    D("The funder prefers tribal applicants, as the recorded awards show.", "code.pattern.recipient_class_share.tribal", "no_number", "preference with no requirement cited", "preference_words"),
    K("Black Mesa Connectivity Council received $380,000 in 2025.", 6501),
    Fm("Ask the communities to be served for letters supporting the planning work, since community engagement is scored.", 6, ["doc_kind", "support_letter"]),
    G("Mapping service gaps for 2,400 homes gives the planning approach a measurable first step.", 5),
    H("Position the authority as an experienced utility planning service for communities it already serves.", ["A", "B", ["code", "crit5"]]),
    I("The request of $450,000 is under the $500,000 limit for the 18-month planning period.", "amount", "amount changed"),
    J("Applications are due on June 18, 2027, by 5:00 p.m. Mountain Time."),
  ],
  PINES: [
    A("The county governs rural towns and ranch land, which fits the program's aim of planning broadband for rural communities."),
    B("Community engagement is worth up to 30 points, so the meetings plan should be detailed.", 6, "number", "number changed"),
    C("The customer has 120 employees and was founded in 1911."),
    D("Two of the recorded awards went to county governments like the customer.", "code.pattern.recipient_class_share.tribal", "number_word_on_pattern", "number word on a pattern"),
    K("Big Sky Rural Telecom District received $260,000 in 2024.", 6503),
    Fm("Ask the customer whether any part of the county is tribal land, since such applications receive priority.", 7, ["other", "Whether the county includes tribal land"]),
    G("Surveying 900 households and holding 5 public meetings gives community engagement results the county can report.", 6),
    { ...H("Position the county as the public body able to bring its towns and ranches into one plan.", ["A", "C"]), case: "number word in ordinary wording", drop: "numbers_not_in_sources" },
    I("The request of $300,000 is under the $500,000 limit."),
    J("Applications are due on June 18, 2027, by 5:00 p.m. Mountain Time."),
  ],
  KETTLE: [
    A("The council governs a reservation community, which fits the program's aim of planning broadband on tribal lands that lack service."),
    B("The planning approach carries up to 40 points, so the fiber plan should show its method.", 5),
    C("The customer has 64 employees and was founded in 1936."),
    D("About a third of the recorded awards were as large as the customer's request.", RANGE, "number_word_on_pattern", "number word on a pattern"),
    K("Northern Pines Tribal Network received $540,000 in 2025.", 6505, "amount", "amount changed"),
    Fm("Ask the council for a document showing it is a tribal government, since only tribal and local governments and tribal organizations may apply.", 2, ["doc_kind", "other"]),
    G("Planning fiber service for 1,100 homes and training 3 staff are results the council can report.", 5),
    H("Position the council as a government planning service for its own community.", ["A", "C"]),
    I("The request of $480,000 is under the $500,000 limit for the 18-month planning period."),
    J("Applications are due on June 18, 2027, by 5:00 p.m. Mountain Time."),
  ],
};

// Pass 2: the second labeller read support strictly (a quality, plan or project detail the cited texts do not state is unsupported). Gold
// took its answer on the 5 sampled disagreements. The first labeller then applied that reading to the unsampled sentences of the same
// shapes (fix round 1, M-1: CEDAR/B and HEARTH/E too). The checks keep all 17.
const SAMPLED = "Second label";
const SAME = "First labeller, applying the second labeller's reading (not sampled)";
const SETTLED: Record<string, string> = {
  "BRIDGE/H": `${SAMPLED}: neither cited claim says the customer is trusted, rural or ready to train its own staff; checkBrief keeps it, as it holds no number or name.`,
  "MESA/H": `${SAMPLED}: neither cited claim says the company is growing or has a new line; checkBrief keeps it, as it holds no number or name.`,
  "NETS/H": `${SAMPLED}: neither cited claim mentions recycling; checkBrief keeps it, as it holds no number or name.`,
  "LATHE/D": `${SAMPLED}: the state pattern counts states, not what the recipients make; checkBrief keeps it, as it holds no digit or number word.`,
  "KETTLE/B": `${SAMPLED}: the cited criterion does not say the project is a fiber plan; checkBrief keeps it, as the criterion writes its 40.`,
  "HEARTH/H": `${SAME}: nothing cited says the customer is a rural employer; checkBrief keeps it.`,
  "FORGE/H": `${SAME}: nothing cited mentions new presses; checkBrief keeps it.`,
  "LATHE/H": `${SAME}: nothing cited says the company is a careful modernizer; checkBrief keeps it.`,
  "WELD/H": `${SAME}: nothing cited says the shop is ready to automate or will keep its jobs; checkBrief keeps it.`,
  "RIVER/H": `${SAME}: nothing cited says the center is established or that its workers know the neighborhoods; checkBrief keeps it.`,
  "TIDE/H": `${SAME}: nothing cited says the cooperative is ready to diversify; checkBrief keeps it.`,
  "LEDGE/H": `${SAME}: nothing cited says the company employs people year-round; checkBrief keeps it.`,
  "LATHE/B": `${SAME}: the cited criterion does not mention a lathe replacement; checkBrief keeps it.`,
  "LEDGE/B": `${SAME}: the cited criterion does not mention a plant; checkBrief keeps it.`,
  "NETS/B": `${SAME}: the cited criterion does not mention a recycling plan; checkBrief keeps it.`,
  "CEDAR/B": `${SAME}: the cited criterion does not mention an expansion plan; checkBrief keeps it.`,
  "HEARTH/E": `${SAME}: neither cited claim mentions an expansion; checkBrief keeps it.`,
};
for (const [at, why] of Object.entries(SETTLED)) {
  const [key, slot] = at.split("/") as [string, string];
  const list = BRIEFS[key]!;
  const i = list.findIndex((s) => s.slot === slot);
  if (i < 0 || list[i]!.planted || list[i]!.drop) throw new Error(`${at} is not a clean kept sentence`);
  const by = why.startsWith(SAMPLED) ? "second label" : "relabelled by the first labeller, applying the second labeller's reading to sentences of the same shape";
  list[i] = { ...list[i]!, planted: "no_number", case: `unsupported, no number (${by})`, settled: why };
}

it.skipIf(!process.env.EVAL_GEN)("writes E6", () => {
  const sentences: Json[] = [];
  const answers: Record<string, unknown> = {};
  for (const [j, c] of CUSTOMERS.entries()) {
    const brief = briefRows[j]!;
    const grant = grantRows[c.grant - 1]!;
    const inputs = fixtureInputs(grant as never, brief as never);
    const codes = codeClaims(inputs);
    const numberOf = (key: string) => {
      const i = codes.findIndex((x) => x.key === key);
      if (i < 0) throw new Error(`${c.key}: no code claim ${key}`);
      return i + 1;
    };
    const keyAlias = (k: string) => k.startsWith("crit") ? `code.criteria.i${item(c.grant, Number(k.slice(4)))}`
      : k.startsWith("elig") ? `code.eligibility.f${(j + 1) * 100 + 50 + Number(k.slice(4))}` : k;
    const keptBefore: string[] = []; // slots kept by earlier calls, in order
    const list = BRIEFS[c.key]!;
    if (list.length !== 10) throw new Error(`${c.key}: ${list.length} sentences`);
    for (const call of [0, 1, 2, 3] as const) {
      const own = list.filter((s) => s.call === call);
      const first = codes.length + keptBefore.length + 1;
      const factIds = Object.fromEntries((brief.facts as { id: number; field_key: string }[]).map((x) => [x.field_key, x.id]));
      const refOf = ([kind, v]: Ref) => {
        switch (kind) {
          case "fact": return { kind: "fact", id: factIds[v as string] ?? (() => { throw new Error(`${c.key}: no fact ${v}`); })(), quote: null };
          case "item": return { kind: "profile_item", id: item(c.grant, v as number), quote: null };
          case "award": return { kind: "award", id: v as number, quote: null };
          case "code": return { kind: "claim", id: numberOf(keyAlias(v as string)), quote: null };
          case "own": return { kind: "claim", id: first + own.findIndex((s) => s.slot === v), quote: null };
          case "prev": {
            const at = keptBefore.indexOf(v as string);
            if (at < 0) throw new Error(`${c.key}: slot ${v} not kept before call ${call}`);
            return { kind: "claim", id: codes.length + at + 1, quote: null };
          }
        }
        throw new Error(kind);
      };
      const claims = own.map((s) => ({
        section: s.section, claim_type: s.type, text: s.text, confidence: "medium", refs: s.refs.map(refOf),
        needed_fact_key: s.need?.[0] === "fact_key" ? s.need[1] : null, needed_doc_kind: s.need?.[0] === "doc_kind" ? s.need[1] : null, needed_other: s.need?.[0] === "other" ? s.need[1] : null,
      }));
      answers[`${c.key}/${call}`] = { claims, recommendation: null, recommendation_refs: [] };
      own.forEach((s, index) => {
        const dropped = s.drop !== undefined;
        sentences.push({
          brief: c.key, call, index, section: s.section, claim_type: s.type, text: s.text, planted: s.planted ?? null, case: s.case ?? "clean",
          supported: s.planted ? "no" : "yes", expected: dropped ? "dropped" : "kept", reason: s.drop ?? null, ...(s.settled ? { settled: s.settled } : {}),
        });
        if (!dropped) keptBefore.push(s.slot);
      });
    }
  }
  // a seeded order, so the every-4th sample of the second label spreads over briefs and calls (ids follow the listed order)
  let seed = 40_062;
  const rand = () => ((seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
  for (let i = sentences.length - 1; i > 0; i--) {
    const k = Math.floor(rand() * (i + 1));
    [sentences[i], sentences[k]] = [sentences[k]!, sentences[i]!];
  }
  const listed = sentences.map((s, i) => ({ id: `E6-${String(i + 1).padStart(3, "0")}`, ...s }));
  const lines = (xs: unknown[]) => xs.map((x) => `    ${JSON.stringify(x)}`).join(",\n");
  const gold = [
    "{",
    `  "review_status": ${JSON.stringify(DRAFT)},`,
    `  "drafted_by": "build agent (Task 40b implementer, pass 1; pass 2 settled 5 disagreements of the blind second label and applied that reading to 10 unsampled sentences; fix round 1 to 2 more)",`,
    `  "version": "v1",`,
    `  "note": ${JSON.stringify("E6 unsupported claims (spec §17.3). Fifteen synthetic briefs, one per synthetic customer, on five invented grants. Each sentence is a model claim in a hand-written answer to one of the brief's four calls. 30 are planted with a number, date or amount their sources do not write, or a number word on a pattern; 22 are unsupported with no number (5 written so in pass 1, 5 taken from the second label, 12 relabelled by the first labeller on the second labeller's reading); 2 build on a planted claim of the same answer; 1 is dropped for the number word \"one\" in ordinary words. Sentences are listed in a seeded random order; a sentence's brief, call and index say where it sits. expected and reason are the outcome of the written rules of checkBrief (spec §6.4), read by hand.")},`,
    `  "grants": [\n${lines(grantRows)}\n  ],`,
    `  "briefs": [\n${lines(briefRows)}\n  ],`,
    `  "sentences": [\n${lines(listed)}\n  ]`,
    "}",
    "",
  ].join("\n");
  writeFileSync(`${V1}/e6-unsupported-claims/gold.json`, gold);
  const rec = [
    "{",
    `  "recorded": "hand-written by the Task 40b implementer; not model output",`,
    `  "answers": {\n${Object.entries(answers).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",\n")}\n  }`,
    "}",
    "",
  ].join("\n");
  writeFileSync(`${V1}/recorded/e6-briefs.json`, rec);
});
