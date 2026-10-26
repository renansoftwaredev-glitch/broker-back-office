// Task R6a-4 (spec pipeline step 4, feasibility §6 item 1): the lead-generation pattern is a flag for a person, never a drop. Domains below are the
// sample's (appendix rows), judged by hand there.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { parsePage } from "@/lib/business-audit/parse";
import { keywordDomain, leadGenPattern } from "@/lib/outreach/site/leadgen";

const fixture = (name: string) => readFileSync(`tests/fixtures/outreach/sites/${name}.html`, "utf8");

test.each(["plumbing--repair.com", "airconditioningrepairdallastx.com", "dallasplumbing.repair", "24hourhvacnearme.com", "planohvaccontractor.com",
  "dallaswaterheaterspro.com", "hvacrepairandinstalldallas.com", "bestzonedhvacsystem.com", "www.ac.repair"])("a keyword domain: %s", (host) => {
  expect(keywordDomain(host)).toBe(true);
});

test.each(["rightwayplumbing.com", "dallasplumbing.com", "everydayplumber.com", "hawkinsserviceco.com", "polarbear-air.com", "allmastersplumbing.com",
  "jerrysplumbingheating.com", "hot2coldairconditioning.com", "harbor-air.example"])("an own site's domain is not one: %s", (host) => {
  expect(keywordDomain(host)).toBe(false);
});

test("flagged: a keyword domain or a broad list of cities, with no licence number shown", () => {
  const leadgen = parsePage("https://airconditioningrepairdallastx.com/", fixture("leadgen"));
  expect(leadGenPattern("airconditioningrepairdallastx.com", leadgen)).toBe(true);
  expect(leadGenPattern("north-texas-cooling.example", leadgen)).toBe(true); // the city list alone
  const plain = parsePage("https://planohvaccontractor.com/", "<p>We fix air conditioners.</p>");
  expect(leadGenPattern("planohvaccontractor.com", plain)).toBe(true); // the domain alone
});

test("not flagged: an own site, or a keyword domain that shows a licence number", () => {
  expect(leadGenPattern("harbor-air.example", parsePage("https://harbor-air.example/", fixture("harbor-air-home")))).toBe(false);
  const licensed = parsePage("https://planohvaccontractor.com/", "<p>We fix air conditioners. License TACLA00012345C.</p>");
  expect(leadGenPattern("planohvaccontractor.com", licensed)).toBe(false);
});

// review m4: a year after "licensed" is no licence number
test("\"licensed since 2005\" is no licence number: a city list still flags the site", () => {
  const cities = "Dallas, Plano, Irving, Garland, Mesquite, Richardson, Carrollton, Frisco, McKinney, Allen, Rowlett and nearby.";
  const page = parsePage("https://north-texas-cooling.example/", `<p>All technicians licensed since 2005.</p><p>We serve ${cities}</p>`);
  expect(leadGenPattern("north-texas-cooling.example", page)).toBe(true);
  const licensed = parsePage("https://north-texas-cooling.example/", `<p>Licensed: Lic. # 40001.</p><p>We serve ${cities}</p>`);
  expect(leadGenPattern("north-texas-cooling.example", licensed)).toBe(false);
});

// review m5: a site under a site builder's domain is judged by its own name
test("a keyword name under a site builder's domain is a keyword domain; an own name there is not", () => {
  expect(keywordDomain("dallas-ac-repair.wixsite.com")).toBe(true);
  expect(keywordDomain("joes-plumbing.wixsite.com")).toBe(false);
});
