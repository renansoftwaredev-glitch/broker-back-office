// Phase 3 Task 5 (spec §7.2, §7.3, §24; ruling P3-12): what each licence status allows, the licence an attachment enters with, quote
// limits and re-check intervals.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  autoLicence,
  FEDERAL_DOMAINS,
  freshnessDays,
  isStale,
  LICENCE_USES,
  licenceAllows,
  mayFetchAgain,
  neverFetched,
  quoteWithinLimit,
  reviewChoices,
  stateLocalHost,
  type LicenceFields,
} from "@/lib/grants/knowledge/licence";

const TODAY = "2026-11-16";
const item = (licence_status: string, extra: Partial<LicenceFields> = {}): LicenceFields => ({
  licence_status, licence_scope: null, licence_expires_on: null, revoked_at: null, ...extra,
});
const allowed = (fields: LicenceFields) => LICENCE_USES.filter((use) => licenceAllows(fields, use, TODAY));
const ALL = ["store", "quote", "summarize", "model_processing"];

describe("licenceAllows", () => {
  test("each of the seven statuses against each use", () => {
    expect(allowed(item("public_domain_us_gov"))).toEqual(ALL);
    expect(allowed(item("agency_owned"))).toEqual(ALL);
    expect(allowed(item("open_licence", { licence_scope: ALL }))).toEqual(ALL);
    expect(allowed(item("licensed", { licence_scope: ["store", "quote"] }))).toEqual(["store", "quote"]);
    expect(allowed(item("permission_on_file", { licence_scope: ["summarize"] }))).toEqual(["summarize"]);
    expect(allowed(item("link_only", { licence_scope: ALL }))).toEqual([]);
    expect(allowed(item("excluded", { licence_scope: ALL }))).toEqual([]);
  });

  test("an open license without commercial use and derivatives behaves as link_only", () => {
    expect(allowed(item("open_licence"))).toEqual([]);
    expect(allowed(item("open_licence", { licence_scope: ["store", "quote"] }))).toEqual([]);
  });

  test("licensed and permission_on_file allow only what the scope names, and nothing without one", () => {
    expect(allowed(item("licensed"))).toEqual([]);
    expect(allowed(item("permission_on_file", { licence_scope: [] }))).toEqual([]);
    expect(allowed(item("licensed", { licence_scope: ["model_processing"] }))).toEqual(["model_processing"]);
  });

  test("an expired license or a revoked one allows nothing; the expiry day itself still allows", () => {
    expect(allowed(item("licensed", { licence_scope: ALL, licence_expires_on: "2026-11-15" }))).toEqual([]);
    expect(allowed(item("public_domain_us_gov", { revoked_at: "2026-11-01T00:00:00Z" }))).toEqual([]);
    expect(allowed(item("licensed", { licence_scope: ALL, licence_expires_on: TODAY }))).toEqual(ALL);
  });

  test("an unknown status allows nothing", () => {
    expect(allowed(item("client_confidential"))).toEqual([]);
  });
});

describe("autoLicence", () => {
  test("a federal host is public domain with no quote limit", () => {
    expect(autoLicence("grants.nih.gov")).toEqual({
      licence_status: "public_domain_us_gov", licence_basis: "17 U.S.C. 105; federal notice from grants.nih.gov", max_quote_words: null,
    });
    expect(autoLicence("NSF.gov").licence_status).toBe("public_domain_us_gov");
    expect(autoLicence("www.army.mil").licence_status).toBe("public_domain_us_gov");
    expect(autoLicence("www.fs.fed.us").licence_status).toBe("public_domain_us_gov");
  });

  test("a state or city site on .gov is not a federal work, and neither is any other host", () => {
    for (const host of ["www.energy.ca.gov", "boston.gov", "example.org", "wed.gov", "nsf.gov.example.org"]) {
      const licence = autoLicence(host);
      expect(licence.licence_status, host).toBe("link_only");
      expect(licence.max_quote_words, host).toBe(30);
      expect(licence.licence_basis, host).toContain(host);
    }
  });

  test("lookalikes are not federal; an upper-case federal host is, named in lower case (fix round 1, M1)", () => {
    for (const host of ["xnsf.gov", "nih.gov.evil.com"]) expect(autoLicence(host).licence_status, host).toBe("link_only");
    expect(autoLicence("WWW.NSF.GOV")).toMatchObject({ licence_status: "public_domain_us_gov", licence_basis: "17 U.S.C. 105; federal notice from www.nsf.gov" });
  });

  test("a host that is not a plain host name is refused, as the migration refuses its address (a trailing dot included)", () => {
    for (const host of ["nsf.gov.", "nsf.gov..", "www.energy.ca.gov\\@nsf.gov", "evil.com@nsf.gov", "", "nsf..gov"]) {
      expect(() => autoLicence(host), host).toThrow(RangeError);
    }
  });

  // Task 43a (Gate 3A M-3, ruling G3A-d): the cases grants_p3_programs.test.sql checks on private.grant_knowledge_state_local_host. A .gov
  // host the federal list does not name counts as state or local (ruling P3-12 lists only those as federal), and so does the .us locality
  // namespace (<place>.<state>.us); .fed.us is federal, and any other .us name is not a government's
  test("stateLocalHost: a .gov host federalHost does not name, or the .us locality namespace", () => {
    const hosts: [string, boolean][] = [
      ["www.energy.ca.gov", true], ["business.ca.gov", true], ["ca.gov", true], ["boston.gov", true], ["www.state.nj.us", true], ["ci.berkeley.ca.us", true],
      ["epa.gov", true], ["www.nsf.gov", false], ["grants.nih.gov", false], ["www.army.mil", false], ["www.fs.fed.us", false], ["example.org", false],
      ["example.us", false], ["nsf.gov.example.org", false],
      // Task 43a fix round 1 (M-1): the federal bodies the repo names are federal now; a contractor-run lab's and an HHS office's sites are not
      ["www.sbir.gov", false], ["essentials.neh.gov", false], ["id.doe.gov", false], ["neup.inl.gov", true], ["health.gov", true],
    ];
    for (const [host, expected] of hosts) expect(stateLocalHost(host), host).toBe(expected);
    expect(stateLocalHost("WWW.ENERGY.CA.GOV")).toBe(true);
    expect(stateLocalHost("ca.gov.")).toBe(false); // not a plain host name: the address check refuses it already
  });

  // Task 43a fix round 1 (M-1, ruling T43a-d): only federal grant-making bodies the repo itself names are added: sbir.gov and neh.gov (the
  // knowledge seed's own sources, SBA and the National Endowment for the Humanities) and doe.gov (the Department of Energy, on a recorded
  // Grants.gov notice, id.doe.gov). epa.gov is named nowhere in the repo, so it stays off the list (link only until the list names it).
  test("the federal bodies the repo names are public domain; epa.gov, which it does not name, is not", () => {
    for (const host of ["www.sbir.gov", "essentials.neh.gov", "id.doe.gov"]) expect(autoLicence(host).licence_status, host).toBe("public_domain_us_gov");
    for (const host of ["epa.gov", "neup.inl.gov", "health.gov"]) expect(autoLicence(host).licence_status, host).toBe("link_only");
  });

  test("the migration's federal list is FEDERAL_DOMAINS", () => {
    // Task 43a fix round 1 (M-1): the list's newest SQL body
    const sql = readFileSync("supabase/migrations/20261124100143_grants_programs_fix.sql", "utf8");
    const list = sql.match(/-- FEDERAL_DOMAINS\r?\n\s*array\[([^\]]+)\]/)?.[1];
    expect(list?.split(",").map((d) => d.trim().replace(/^'|'$/g, ""))).toEqual([...FEDERAL_DOMAINS]);
  });
});

describe("quoteWithinLimit and freshnessDays", () => {
  test("a quote of 30 words is within 30, one of 31 is not; null is no limit", () => {
    const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
    expect(quoteWithinLimit(words(30), 30)).toBe(true);
    expect(quoteWithinLimit(`  ${words(30)}\n`, 30)).toBe(true);
    expect(quoteWithinLimit(words(31), 30)).toBe(false);
    expect(quoteWithinLimit(words(500), null)).toBe(true);
    expect(quoteWithinLimit("one", 0)).toBe(false);
  });

  test("re-check intervals by document type", () => {
    expect(freshnessDays("nofo", true)).toBe(7);
    expect(freshnessDays("faq", true)).toBe(7);
    expect(freshnessDays("nofo", false)).toBeNull();
    expect(freshnessDays("policy_guide", false)).toBe(90);
    expect(freshnessDays("regulation", false)).toBe(180);
    expect(freshnessDays("playbook", false)).toBeNull();
    expect(freshnessDays("sample_application", true)).toBeNull();
  });

  // Task 13 fix round 1 (ruling T13-c): the cases grants_p3_research_cron.test.sql checks on private.grant_freshness_days
  test("a grant's own document (program scope) of a type with no rule is re-checked weekly, as a NOFO", () => {
    expect(freshnessDays("other", true, "program")).toBe(7);
    expect(freshnessDays("other", false, "program")).toBe(7);
    expect(freshnessDays("program_page", false, "program")).toBe(7);
    expect(freshnessDays("other", true, "global")).toBeNull();
    expect(freshnessDays("other", false, "funder")).toBeNull();
    expect(freshnessDays("other", true)).toBeNull();
    expect(freshnessDays("nofo", false, "program")).toBeNull(); // the NOFO rule itself: weekly only while the grant is pursued
    expect(freshnessDays("policy_guide", false, "program")).toBe(90);
    expect(freshnessDays("sample_application", true, "program")).toBeNull(); // never fetched (spec §7.3)
    expect(freshnessDays("playbook", true, "program")).toBeNull();
    expect(freshnessDays("nofo", true, "global")).toBe(7);
    expect(freshnessDays("regulation", false, "global")).toBe(180);
  });
});

// Task 9 fix round 1 (ruling T9-e, spec §5.8, §7.3): a sample application is the applicant's copyrighted work, so the licence check offers
// only Link only and Exclude for it and starts on Link only, even on a federal body's site; the fetch job never requests it.
describe("reviewChoices and neverFetched", () => {
  const ALL_STATUSES = ["public_domain_us_gov", "open_licence", "licensed", "permission_on_file", "link_only", "excluded"];
  test("a sample application starts on Link only and offers only Link only and Exclude, on nih.gov too", () => {
    expect(reviewChoices({ host: "www.niaid.nih.gov", docType: "sample_application", shared: true })).toEqual({ statuses: ["link_only", "excluded"], status: "link_only", basis: "" });
    expect(reviewChoices({ host: "www.example.org", docType: "sample_application", shared: false })).toEqual({ statuses: ["link_only", "excluded"], status: "link_only", basis: "" });
  });

  test("any other document: a federal body's page starts on Public domain with its basis, another on Link only; licensed and permission are an agency's", () => {
    expect(reviewChoices({ host: "www.nih.gov", docType: "notice", shared: true })).toEqual({
      statuses: ["public_domain_us_gov", "open_licence", "link_only", "excluded"], status: "public_domain_us_gov", basis: "17 U.S.C. 105; federal notice from www.nih.gov",
    });
    expect(reviewChoices({ host: "www.example.org", docType: "nofo", shared: false })).toEqual({ statuses: ALL_STATUSES, status: "link_only", basis: "" });
    expect(reviewChoices({ host: "nsf.gov.", docType: "nofo", shared: false })).toEqual({ statuses: ALL_STATUSES, status: "link_only", basis: "" });
    expect(reviewChoices({ host: null, docType: "playbook", shared: false })).toEqual({ statuses: ALL_STATUSES, status: "link_only", basis: "" });
  });

  // Task 43a (Gate 3A M-3, ruling G3A-d): 17 U.S.C. 105 covers works of the U.S. federal government only, so a state, county or city page is
  // never offered as public domain; grant_knowledge_item_review refuses it too (GR032)
  test("a state, county or city page is never offered as public domain", () => {
    const WITHOUT_PUBLIC = ALL_STATUSES.filter((s) => s !== "public_domain_us_gov");
    expect(reviewChoices({ host: "www.energy.ca.gov", docType: "nofo", shared: false })).toEqual({ statuses: WITHOUT_PUBLIC, status: "link_only", basis: "" });
    expect(reviewChoices({ host: "ci.berkeley.ca.us", docType: "program_page", shared: true })).toEqual({
      statuses: ["open_licence", "link_only", "excluded"], status: "link_only", basis: "",
    });
  });

  test("a sample application is never fetched, whatever its license; other documents only when their license is not link only or excluded", () => {
    expect(neverFetched("public_domain_us_gov", "sample_application", null)).toBe(true);
    expect(neverFetched("link_only", "notice", null)).toBe(true);
    expect(neverFetched("excluded", "notice", null)).toBe(true);
    expect(neverFetched("public_domain_us_gov", "notice", null)).toBe(false);
    expect(neverFetched("public_domain_us_gov", null, null)).toBe(false); // a licence alone (the search's licence filter)
  });

  // Gate 3A M-2 (spec §7.2): an open licence that does not permit commercial use and derivatives is treated as link only; the form records it
  // with an empty scope
  test("an open license that allows nothing (an empty or no scope) is never fetched; one that allows every use is", () => {
    expect(neverFetched("open_licence", "notice", [])).toBe(true);
    expect(neverFetched("open_licence", "notice", null)).toBe(true);
    expect(neverFetched("open_licence", "notice", ["store", "quote", "summarize", "model_processing"])).toBe(false);
    expect(neverFetched("licensed", "notice", [])).toBe(false); // a licence agreement says what it allows; its expiry and scope are read elsewhere
  });

  test("Check again is never offered for a sample application, whatever its license (Task 13b, T9-f N-2), nor for an open license that allows nothing", () => {
    const doc = { hasUrl: true, reviewed: true, licenceStatus: "public_domain_us_gov", licenceScope: null, revoked: false, expired: false, docType: "notice" };
    expect(mayFetchAgain(doc)).toBe(true);
    expect(mayFetchAgain({ ...doc, docType: "sample_application" })).toBe(false);
    expect(mayFetchAgain({ ...doc, licenceStatus: "open_licence", docType: "sample_application", licenceScope: ["store", "quote", "summarize", "model_processing"] })).toBe(false);
    expect(mayFetchAgain({ ...doc, licenceStatus: "open_licence", licenceScope: [] })).toBe(false);
    expect(mayFetchAgain({ ...doc, licenceStatus: "open_licence", licenceScope: ["store", "quote", "summarize", "model_processing"] })).toBe(true);
  });
});

// Task 28b (the 27a carry): one freshness helper for the profile page and the E5 eval. A document is past its window only when strictly more
// days than freshnessDays have passed since the later of its retrieval and a check that found it unchanged.
describe("isStale", () => {
  const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
  const policy = (retrievedAt: string, confirmedAt: string | null = null) => ({ retrievedAt: day(retrievedAt), confirmedAt: confirmedAt === null ? null : day(confirmedAt), docType: "policy_guide" });

  test("counts strictly more days than the window, from retrieval", () => {
    expect(isStale(policy("2026-01-01"), day("2026-04-01"))).toBe(false); // exactly 90 days
    expect(isStale(policy("2026-01-01"), new Date("2026-04-01T00:00:01Z"))).toBe(true);
    expect(isStale(policy("2026-01-01"), day("2026-04-02"))).toBe(true);
    expect(isStale({ retrievedAt: day("2026-01-01"), confirmedAt: null, docType: "regulation" }, day("2026-06-30"))).toBe(false); // 180 days
    expect(isStale({ retrievedAt: day("2026-01-01"), confirmedAt: null, docType: "regulation" }, day("2026-07-01"))).toBe(true);
  });

  test("counts from the later of retrieval and confirmation", () => {
    expect(isStale(policy("2026-01-01", "2026-03-01"), day("2026-04-02"))).toBe(false);
    expect(isStale(policy("2026-01-01", "2026-03-01"), day("2026-05-31"))).toBe(true);
    expect(isStale(policy("2026-03-01", "2026-01-01"), day("2026-05-30"))).toBe(false); // an older check never moves the date back
  });

  test("a document with no window is never stale, and a grant's own NOFO only while it is pursued", () => {
    expect(isStale({ retrievedAt: day("2020-01-01"), confirmedAt: null, docType: "playbook" }, day("2026-01-01"))).toBe(false);
    expect(isStale({ retrievedAt: day("2026-01-01"), confirmedAt: null, docType: "nofo" }, day("2026-02-01"))).toBe(false);
    expect(isStale({ retrievedAt: day("2026-01-01"), confirmedAt: null, docType: "nofo", pursued: true }, day("2026-01-09"))).toBe(true);
    expect(isStale({ retrievedAt: day("2026-01-01"), confirmedAt: null, docType: "other", scope: "program" }, day("2026-01-09"))).toBe(true);
  });
});
