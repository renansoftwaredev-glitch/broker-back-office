// Task R6a-4 (spec pipeline step 5): the site is the business's own when it shows the record's phone or one of its licence numbers, and every
// page read is on the record's registrable domain.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { parsePage } from "@/lib/business-audit/parse";
import { confirmOwnSite, registrableDomain } from "@/lib/outreach/site/confirm";

const fixture = (name: string) => readFileSync(`tests/fixtures/outreach/sites/${name}.html`, "utf8");
const home = parsePage("https://www.harbor-air.example/", fixture("harbor-air-home"));
const contact = parsePage("https://harbor-air.example/contact-us", fixture("harbor-air-contact"));
const about = parsePage("https://harbor-air.example/about", fixture("harbor-air-about"));
const rec = { licenceNumbers: [] as string[], host: "harbor-air.example" };

test("the record's phone (last 10 digits) in a tel link or in the text confirms", () => {
  expect(confirmOwnSite([home], { ...rec, phone10: "8135550142" })).toBe(true);
  expect(confirmOwnSite([about, contact], { ...rec, phone10: "8135550142" })).toBe(true); // "(813) 555-0142" in the text only
  expect(confirmOwnSite([home, contact], { ...rec, phone10: "8135550143" })).toBe(false);
});

test("a licence number of the record on the site confirms, written with or without spaces and dashes", () => {
  expect(confirmOwnSite([home], { ...rec, licenceNumbers: ["CAC1810001"] })).toBe(true);
  expect(confirmOwnSite([home], { ...rec, licenceNumbers: ["cac-1810001"] })).toBe(true);
  expect(confirmOwnSite([home], { ...rec, licenceNumbers: ["CAC1810002", "RA0020002"] })).toBe(false);
  const tx = parsePage("https://north-texas-cooling.example/", "<p>TACLA00012345C. Plumbing: RMP-40001. Ask for unit 1400012.</p>");
  const txRec = { host: "north-texas-cooling.example" };
  expect(confirmOwnSite([tx], { ...txRec, licenceNumbers: ["00012345"] })).toBe(true); // TDLR's number inside the A/C licence
  expect(confirmOwnSite([tx], { ...txRec, licenceNumbers: ["40001"] })).toBe(true); // TSBPE's
  expect(confirmOwnSite([tx], { ...txRec, licenceNumbers: ["40002", "140001"] })).toBe(false);
});

// review m7: a number of five digits or fewer with no board letters counts only beside a licence word, never as a ZIP code or street number
test("a short licence number needs its board letters or a licence word next to it", () => {
  const txRec = { host: "north-texas-cooling.example" };
  const page = (text: string) => parsePage("https://north-texas-cooling.example/", `<p>${text}</p>`);
  expect(confirmOwnSite([page("Visit us at 40001 Main St, Dallas TX 75201.")], { ...txRec, licenceNumbers: ["40001", "75201"] })).toBe(false);
  expect(confirmOwnSite([page("Master plumber, License # 40001.")], { ...txRec, licenceNumbers: ["40001"] })).toBe(true);
  expect(confirmOwnSite([page("Lic. 40001")], { ...txRec, licenceNumbers: ["40001"] })).toBe(true);
  expect(confirmOwnSite([page("M-40001")], { ...txRec, licenceNumbers: ["40001"] })).toBe(true);
  expect(confirmOwnSite([page("Suite 40001")], { ...txRec, licenceNumbers: ["40001"] })).toBe(false);
});

test("nothing to match, or nothing read, is not confirmed", () => {
  expect(confirmOwnSite([home, contact], rec)).toBe(false);
  expect(confirmOwnSite([], { ...rec, phone10: "8135550142" })).toBe(false);
  expect(confirmOwnSite([home], { ...rec, phone10: "555" })).toBe(false);
});

// fix round 1 (review I1): the home page decides; a later page on another domain (a hosted privacy policy) is read for its notice, but a phone
// or licence on it confirms nothing
test("a home page on another registrable domain fails, even with the phone on it; a later off-site page never confirms", () => {
  const elsewhere = parsePage("https://leads-hub.example/harbor-air", "<p>Harbor Air (813) 555-0142</p>");
  expect(confirmOwnSite([elsewhere], { ...rec, phone10: "8135550142" })).toBe(false);
  expect(confirmOwnSite([elsewhere, home], { ...rec, phone10: "8135550142" })).toBe(false);
  expect(confirmOwnSite([about, elsewhere], { ...rec, phone10: "8135550142" })).toBe(false);
  expect(confirmOwnSite([home, elsewhere], { ...rec, phone10: "8135550142" })).toBe(true);
  const shop = parsePage("https://shop.harbor-air.example/", "<p>(813) 555-0142</p>");
  expect(confirmOwnSite([shop], { ...rec, host: "www.Harbor-Air.example", phone10: "8135550142" })).toBe(true);
});

test("registrableDomain keeps the last two labels, three under a two-part country suffix", () => {
  expect(registrableDomain("www.harbor-air.example")).toBe("harbor-air.example");
  expect(registrableDomain("Shop.Harbor-Air.COM.")).toBe("harbor-air.com");
  expect(registrableDomain("a.b.acme.co.uk")).toBe("acme.co.uk");
  expect(registrableDomain("localhost")).toBe("localhost");
});

// review m5: a site builder's shared domain and a US state's locality domains are suffixes, so each site there is its own domain
test("registrableDomain keeps a site under a site builder's domain or a state's .us domain apart", () => {
  expect(registrableDomain("joes.wixsite.com")).toBe("joes.wixsite.com");
  expect(registrableDomain("www.joes.wixsite.com")).toBe("joes.wixsite.com");
  expect(registrableDomain("acme.github.io")).toBe("acme.github.io");
  expect(registrableDomain("acme.myshopify.com")).toBe("acme.myshopify.com");
  expect(registrableDomain("acme.godaddysites.com")).toBe("acme.godaddysites.com");
  expect(registrableDomain("acme.business.site")).toBe("acme.business.site");
  expect(registrableDomain("acme.square.site")).toBe("acme.square.site");
  expect(registrableDomain("acme.tampa.fl.us")).toBe("tampa.fl.us");
  expect(registrableDomain("wixsite.com")).toBe("wixsite.com");
});
