// Phase 3 Task 9 (spec §5.8, §5.9; rulings P3-12, P3-13, T9-a to T9-d): the first knowledge items, as research left them. The migration
// 20261124000039_grants_knowledge_seed.sql writes the same rows (tests/unit/grants/knowledge-seed.test.ts compares them row for row), shared,
// live and unreviewed. Every item waits for its licence check as link only (spec §5.8: the third-party, logo and contractor check comes
// before public_domain_us_gov is recorded), so nothing is fetched or searched until a person records it. What was read, where and when:
// docs/grants/knowledge-seed.md.
//  * citation: the name the item is cited by (the tests' key). version_label, what the page shows after the title, holds it only when it is a
//    real identifier (a CFR range or an FR, NSF, NOT, PA, P.L., EO or OMB number); otherwise null (fix round 1, M2).
//  * evidence_label is reported unless the item passes verified (fix round 1, M3).
//  * CFR items (P3-13): source_url is the eCFR API (the part or subpart holding the range, T9-b); mirror_url, the Cornell LII copy research
//    read, is a fallback labelled "unofficial mirror", never the source. verified: LIVE CHECK 18 read each one on the eCFR API.
//  * superseded_by: the citation of the seeded item that replaces this one (T9-c: LIVE CHECK 9 read "Reissue of PA-24-245" on PA-27-100).
//  * The 7, 13 CFR and other reported items stay reported even where a LIVE CHECK read their official page: GR045 holds until the person
//    who records the licence check reads it and records verified.

export type SeedItem = {
  title: string;
  publisher: string;
  citation: string;
  version_label: string | null;
  source_url: string;
  mirror_url: string | null;
  mirror_label: "unofficial mirror" | null;
  doc_type: "regulation" | "policy_guide" | "nofo" | "application_guide" | "notice" | "form_instructions" | "guidance_page" | "program_page"
    | "sample_application" | "other";
  scope: "global" | "funder";
  funder_key: "us:nsf" | "us:hhs-nih" | null;
  evidence_label: "verified" | "reported";
  licence_status: "link_only";
  summary_note: string | null; // our own note; the only text a link-only item shows
  superseded: boolean;
  superseded_by: string | null;
};

const ECFR = "https://www.ecfr.gov/api/renderer/v1/content/enhanced/current";
const CORNELL = "https://www.law.cornell.edu/cfr/text";

const IDENTIFIER = /^(\d+ CFR |\d+ FR |NSF \d|NOT-|PA-|P\.L\. |EO |OMB )/;

type Base = Pick<SeedItem, "title" | "publisher" | "citation" | "source_url" | "doc_type">;
const item = (b: Base, more: Partial<SeedItem> = {}): SeedItem => ({
  version_label: IDENTIFIER.test(b.citation) ? b.citation : null, mirror_url: null, mirror_label: null, scope: "global", funder_key: null,
  evidence_label: "reported", licence_status: "link_only", summary_note: null, superseded: false, superseded_by: null, ...b, ...more,
});
const verified = { evidence_label: "verified" } as const;
const nsf = (b: Base, more: Partial<SeedItem> = {}) => item(b, { scope: "funder", funder_key: "us:nsf", ...more });
const nih = (b: Base, more: Partial<SeedItem> = {}) => item(b, { scope: "funder", funder_key: "us:hhs-nih", ...more });
const cfr = (title: string, publisher: string, citation: string, path: string, mirror: string) =>
  item({ title, publisher, citation, source_url: `${ECFR}/${path}`, doc_type: "regulation" },
       { ...verified, mirror_url: `${CORNELL}/${mirror}`, mirror_label: "unofficial mirror" });
const pappg = (n: string, slug: string, name: string) =>
  nsf({ title: `Proposal and Award Policies and Procedures Guide, Chapter ${n}: ${name}`, publisher: "National Science Foundation", citation: `NSF 24-1, Chapter ${n}`,
        source_url: `https://www.nsf.gov/policies/pappg/24-1/${slug}`, doc_type: "policy_guide" }, verified);

export const KNOWLEDGE_SEED: readonly SeedItem[] = [
  // ---------------------------------------------------------------- read on the official page (verified)
  item({ title: "Guidance for Federal Financial Assistance (the 2024 revision of 2 CFR)", publisher: "Office of Management and Budget", citation: "89 FR 30046",
         source_url: "https://www.govinfo.gov/content/pkg/FR-2024-04-22/html/2024-07496.htm", doc_type: "regulation" }, verified),
  pappg("I", "ch-1-pre-submission", "Pre-Submission Information"),
  pappg("II", "ch-2-proposal-preparation", "Proposal Preparation Instructions"),
  pappg("III", "ch-3-proposal-processing-review", "NSF Proposal Processing and Review"),
  pappg("IV", "ch-4-non-award-decisions-transactions", "Non-Award Decisions and Transactions"),
  pappg("X", "ch-10-allowability-of-costs", "Allowability of Costs"),
  nsf({ title: "NSF Small Business Innovation Research and Small Business Technology Transfer solicitation", publisher: "National Science Foundation",
        citation: "NSF 26-510", doc_type: "nofo",
        source_url: "https://www.nsf.gov/funding/opportunities/small-business-innovation-research-small-business-technology/nsf26-510/solicitation" }, verified),
  nsf({ title: "NSF notice to the research community on generative AI", publisher: "National Science Foundation", citation: "NSF notice on AI", doc_type: "notice",
        source_url: "https://www.nsf.gov/news/notice-to-the-research-community-on-ai" }, verified),
  nih({ title: "Simplified review framework for NIH research project grant applications", publisher: "National Institutes of Health", citation: "NOT-OD-24-010",
        doc_type: "notice", source_url: "https://grants.nih.gov/grants/guide/notice-files/NOT-OD-24-010.html" }, verified),
  nih({ title: "NIH policy on AI-written applications and the number of applications per investigator", publisher: "National Institutes of Health",
        citation: "NOT-OD-25-132", doc_type: "notice", source_url: "https://grants.nih.gov/grants/guide/notice-files/NOT-OD-25-132.html" }, verified),
  nih({ title: "NIH Grants Policy Statement 2.3.11: Availability and Confidentiality of Information", publisher: "National Institutes of Health",
        citation: "NIH GPS 2.3.11", doc_type: "policy_guide",
        source_url: "https://grants.nih.gov/grants/policy/nihgps/HTML5/section_2/2.3.11_availability_and_confidentiality_of_information.htm" }, verified),
  nih({ title: "SF424 (R&R) Application Guide, Forms I: G.400 PHS 398 Research Plan Form", publisher: "National Institutes of Health", citation: "G.400",
        doc_type: "application_guide",
        source_url: "https://grants.nih.gov/grants/how-to-apply-application-guide/forms-i/general/g.400-phs-398-research-plan-form.htm" }, verified),
  nih({ title: "PHS 2024-2 Omnibus Solicitation of the NIH, CDC and FDA for Small Business Innovation Research Grant Applications (Parent SBIR [R43/R44] Clinical Trial Not Allowed)",
        publisher: "National Institutes of Health", citation: "PA-24-245", doc_type: "nofo", source_url: "https://grants.nih.gov/grants/guide/pa-files/PA-24-245.html" },
      { ...verified, superseded: true, superseded_by: "PA-27-100", summary_note: "Expired. Reissued as PA-27-100, the parent SBIR notice posted May 28, 2026; kept for history." }),
  item({ title: "DOE SBIR/STTR Phase I tutorial", publisher: "Department of Energy, Office of Science", citation: "OSTI Phase I tutorial", doc_type: "guidance_page",
         source_url: "https://science.osti.gov/SBIRLearning/FAQs/Tutorial-7" },
       { ...verified, summary_note: "Who wrote it is not yet checked. A contractor may have, so confirm the author before recording it as public domain." }),
  item({ title: "Grant-related scams", publisher: "Grants.gov", citation: "Grants.gov scam page", doc_type: "guidance_page",
         source_url: "https://www.grants.gov/learn-grants/grant-fraud/grant-related-scams.html" }, verified),
  item({ title: "How to avoid government grant scams that offer free money for personal expenses", publisher: "Federal Trade Commission",
         citation: "FTC consumer alert, 2026-03-05", doc_type: "guidance_page",
         source_url: "https://www.consumer.ftc.gov/consumer-alerts/2026/03/how-avoid-government-grant-scams-offer-free-money-personal-expenses" }, verified),
  item({ title: "Grants (SBA funding programs)", publisher: "Small Business Administration", citation: "SBA grants page", doc_type: "guidance_page",
         source_url: "https://www.sba.gov/funding-programs/grants" }, verified),

  // ---------------------------------------------------------------- the CFR, read on the eCFR API (LIVE CHECK 18, ruling T9-b)
  cfr("Uniform Guidance, Subpart A: Acronyms and Definitions", "Office of Management and Budget", "2 CFR 200.1", "title-2?part=200&subpart=A", "2/200.1"),
  cfr("Uniform Guidance, Subpart C: Pre-Federal Award Requirements and Contents of Federal Awards", "Office of Management and Budget", "2 CFR 200.202–200.211",
      "title-2?part=200&subpart=C", "2/part-200/subpart-C"),
  cfr("Uniform Guidance, Subpart D: Post Federal Award Requirements", "Office of Management and Budget", "2 CFR 200.300–200.301", "title-2?part=200&subpart=D",
      "2/part-200/subpart-D"),
  cfr("Uniform Guidance, Subpart E: Cost Principles", "Office of Management and Budget", "2 CFR 200.400–200.476", "title-2?part=200&subpart=E", "2/part-200/subpart-E"),
  cfr("Uniform Guidance, Appendix I: Full Text of Notice of Funding Opportunity", "Office of Management and Budget", "2 CFR 200 Appendix I",
      "title-2?part=200&appendix=Appendix%20I%20to%20Part%20200", "2/appendix-I_to_part_200"),
  cfr("Department of Education grants, Subpart D: How Grants Are Made (general selection criteria)", "Department of Education", "34 CFR 75.210",
      "title-34?part=75&subpart=D", "34/75.210"),
  cfr("Definitions that apply to all Department of Education programs", "Department of Education", "34 CFR 77.1", "title-34?part=77", "34/77.1"),

  // ---------------------------------------------------------------- reported only (GR045 until a person reads the official page)
  nsf({ title: "Proposal and Award Policies and Procedures Guide 24-1, Supplement 1", publisher: "National Science Foundation", citation: "NSF 26-200",
        doc_type: "policy_guide", source_url: "https://www.nsf.gov/policies/document/pappg24-1-supplement-1" }),
  nsf({ title: "Proposal and Award Policies and Procedures Guide 24-1, Supplement 2", publisher: "National Science Foundation", citation: "NSF 26-202",
        doc_type: "policy_guide", source_url: "https://www.nsf.gov/policies/document/pappg24-1-supplement-2" }),
  nih({ title: "NIH, CDC and FDA Small Business Innovation Research Grant (Parent SBIR [R43/R44] Clinical Trial Optional)", publisher: "National Institutes of Health",
        citation: "PA-27-100", doc_type: "nofo", source_url: "https://simpler.grants.gov/opportunity/d1ba49e5-3684-4420-849a-ab2330ec493e" }),
  nih({ title: "NIH Small Business Technology Transfer Grant (Parent STTR [R41/R42] Clinical Trial Optional)", publisher: "National Institutes of Health",
        citation: "PA-27-102", doc_type: "nofo", source_url: "https://simpler.grants.gov/opportunity/ee37f2de-b959-4b45-86a9-43d06c944f24" }),
  item({ title: "SBIR and STTR Policy Directive (May 2023)", publisher: "Small Business Administration", citation: "SBA SBIR/STTR Policy Directive",
         doc_type: "policy_guide", source_url: "https://www.sbir.gov/sites/default/files/documents/SBA%20SBIR_STTR_POLICY_DIRECTIVE_May2023.pdf" }),
  item({ title: "Small Business Innovation and Economic Security Act", publisher: "United States Congress", citation: "P.L. 119-83", doc_type: "other",
         source_url: "https://www.govinfo.gov/content/pkg/PLAW-119publ83/html/PLAW-119publ83.htm" }),
  item({ title: "DOE SBIR and STTR programs", publisher: "Department of Energy", citation: "DOE SBIR/STTR FOA Part V.A", doc_type: "program_page",
         source_url: "https://www.energy.gov/technologycommercialization/doe-small-business-innovation-research-sbir-and-small-business" },
       { summary_note: "Research reported that Part V.A of DOE's current SBIR and STTR funding opportunity sets its merit review criteria; this is not yet read on the official page." }),
  item({ title: "Small Business Innovation Research and Technology Transfer Programs (SBIR/STTR)", publisher: "National Institute of Food and Agriculture",
         citation: "USDA NIFA SBIR", doc_type: "program_page",
         source_url: "https://www.nifa.usda.gov/grants/programs/small-business-innovation-research-program-sbir" }),
  item({ title: "Small Business Innovation Research Grants Program", publisher: "National Institute of Food and Agriculture", citation: "7 CFR 3403",
         doc_type: "regulation", source_url: `${ECFR}/title-7?part=3403` }),
  item({ title: "FY 2025 EDA Public Works and Economic Adjustment Assistance Programs", publisher: "Economic Development Administration",
         citation: "EDA PWEAA NOFO", doc_type: "nofo", source_url: "https://simpler.grants.gov/opportunity/b5365cea-b07c-4e8d-8313-e23ab0fd3766" }),
  item({ title: "Economic Development Administration regulations: eligibility, application requirements and evaluation criteria",
         publisher: "Economic Development Administration", citation: "13 CFR 301–307", doc_type: "regulation", source_url: `${ECFR}/title-13?chapter=III` }),
  item({ title: "Rural Business Development Grants", publisher: "USDA Rural Development", citation: "7 CFR 4280 subpart E", doc_type: "regulation",
         source_url: `${ECFR}/title-7?part=4280&subpart=E` }),
  item({ title: "Grants.gov Learning Center", publisher: "Grants.gov", citation: "Grants.gov Learning Center", doc_type: "guidance_page",
         source_url: "https://www.grants.gov/learn-grants" }),
  item({ title: "SF-424 family forms and instructions", publisher: "Grants.gov", citation: "OMB 4040-0004", doc_type: "form_instructions",
         source_url: "https://www.grants.gov/forms/forms-repository/sf-424-family" }),
  item({ title: "Improving Oversight of Federal Grantmaking (Executive Order 14332)", publisher: "Executive Office of the President", citation: "EO 14332",
         doc_type: "other", source_url: "https://www.govinfo.gov/content/pkg/FR-2025-08-12/html/2025-15344.htm" }),

  // ---------------------------------------------------------------- copyrighted samples: link only, our own note (spec §5.8, §7.2)
  nih({ title: "NIAID sample applications and summary statements", publisher: "National Institute of Allergy and Infectious Diseases",
        citation: "NIAID sample applications", doc_type: "sample_application", source_url: "https://www.niaid.nih.gov/grants-contracts/sample-applications" },
      { summary_note: "Funded NIH applications that NIAID posts with the applicants' permission, with their summary statements. The applicants hold the copyright, so we keep the link and this note only." }),
  item({ title: "NEH sample narrative: Summer Stipends (American history)", publisher: "National Endowment for the Humanities", citation: "NEH sample narratives",
         doc_type: "sample_application",
         source_url: "https://essentials.neh.gov/sites/default/files/inline-files/american_history_summer_stipends_sample_application.pdf" },
       { summary_note: "A funded applicant's narrative and bibliography that NEH posts as a sample, sometimes redacted; NEH says samples are not models. The applicant holds the copyright, so we keep the link and this note only." }),
];
